import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { OAuth2Client } from "google-auth-library";
import { GMAIL_SCOPE, LOGIN_SCOPES, randomToken } from "./auth.js";
import type { Quote, Upload } from "./api-types.js";
import {
  buildMime,
  buildQuote,
  draftToOutgoing,
  encodeRaw,
  parseOutgoing,
  type QuoteMaterial,
} from "./compose.js";
import type { Config } from "./config.js";
import type { ContactSource } from "./contacts.js";
import { type GmailApi, gmailMessage, isRateLimited } from "./gmail.js";
import { Outbox } from "./outbox.js";
import { sniffImage } from "./image.js";
import { hashSession, type Store } from "./store.js";
import {
  parseLabelChange,
  parseLabelNames,
  setThreadLabels,
} from "./threadLabels.js";
import type { TrustedSenders } from "./trustedSenders.js";
import { MAX_ATTACHMENTS_SIZE, Uploads } from "./uploads.js";

export interface Deps {
  config: Pick<Config, "port" | "appOrigin" | "themeFile">;
  store: Store;
  oauth: Pick<OAuth2Client, "generateAuthUrl" | "getToken" | "setCredentials">;
  gmail: GmailApi;
  trusted: TrustedSenders;
  contacts: ContactSource;
  /** How long a sent message waits, so it can be stopped. */
  sendDelayMs?: number;
  /** Defaults to an `uploads` folder in the store's directory. */
  uploads?: Uploads;
}

const SESSION_COOKIE = "session";
const STATE_COOKIE = "oauth_state";
const SESSION_MAX_AGE = 400 * 24 * 60 * 60;
const QUOTE_CACHE_MS = 10 * 60 * 1000;
const QUOTE_CACHE_SIZE = 8;

function normalizeAddress(raw: string): string | undefined {
  const address = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(address) && address.length <= 320
    ? address
    : undefined;
}

/** RFC 6266 header that makes the browser save the file instead of rendering it. */
export function attachmentDisposition(name: string): string {
  const clean = name.replace(/[\x00-\x1f\x7f/\\]/g, "").trim() || "attachment";
  const ascii = clean.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
  const encoded = encodeURIComponent(clean).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function statusOf(err: unknown): number | undefined {
  const e = err as { status?: number; response?: { status?: number } };
  return e?.response?.status ?? e?.status;
}

export function createApp({
  config,
  store,
  oauth,
  gmail,
  trusted,
  contacts,
  sendDelayMs,
  uploads = new Uploads(join(store.dir, "uploads")),
}: Deps) {
  const app = new Hono();
  const prune = () =>
    uploads.prune().catch((err: unknown) => console.error(err));
  void prune();
  setInterval(prune, 60 * 60 * 1000).unref?.();
  const outbox = new Outbox(store, gmail, sendDelayMs);
  outbox.resume().catch((err: unknown) => console.error(err));
  const appOrigin = new URL(config.appOrigin);
  const allowedHosts = new Set([
    appOrigin.host,
    `localhost:${config.port}`,
    `127.0.0.1:${config.port}`,
  ]);

  app.use(async (c, next) => {
    if (!allowedHosts.has(c.req.header("host") ?? "")) {
      return c.text("Forbidden host", 403);
    }
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.req.header("origin");
      if (origin !== undefined && origin !== appOrigin.origin) {
        return c.text("Forbidden origin", 403);
      }
    }
    await next();
  });

  const requireSession: MiddlewareHandler = async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const state = await store.read();
    if (!token || !state.sessionHashes.includes(hashSession(token))) {
      return c.json({ error: "unauthenticated" }, 401);
    }
    if (!state.tokens?.refresh_token) {
      return c.json({ error: "reauth" }, 401);
    }
    await next();
  };

  app.get("/theme.css", async (c) => {
    let css = "";
    if (config.themeFile) {
      try {
        css = await readFile(config.themeFile, "utf8");
      } catch (err) {
        console.warn(`THEME_FILE: ${String(err)}`);
        css = "/* THEME_FILE could not be read */";
      }
    }
    return c.body(css, 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
  });

  app.get("/auth/login", (c) => {
    const state = randomToken();
    setCookie(c, STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/auth",
      maxAge: 600,
    });
    return c.redirect(
      oauth.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: LOGIN_SCOPES,
        state,
      }),
    );
  });

  app.get("/auth/callback", async (c) => {
    const expected = getCookie(c, STATE_COOKIE);
    deleteCookie(c, STATE_COOKIE, { path: "/auth" });
    const { state, code, error } = c.req.query();
    if (error) return c.text(`Google sign-in failed: ${error}`, 400);
    if (!expected || state !== expected || !code) {
      return c.text("Invalid OAuth state. Try signing in again.", 400);
    }

    const { tokens } = await oauth.getToken(code);
    if (!tokens.refresh_token) {
      return c.text("Google did not return a refresh token.", 400);
    }
    if (!tokens.scope?.split(" ").includes(GMAIL_SCOPE)) {
      return c.text(
        "Gmail access was not granted. Sign in again and allow access to Gmail.",
        400,
      );
    }
    oauth.setCredentials(tokens);

    const session = randomToken();
    await store.update((s) => ({
      ...s,
      tokens,
      sessionHashes: [...s.sessionHashes, hashSession(session)],
    }));
    setCookie(c, SESSION_COOKIE, session, {
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
      maxAge: SESSION_MAX_AGE,
    });
    return c.redirect("/");
  });

  app.post("/auth/logout", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) {
      const hash = hashSession(token);
      await store.update((s) => ({
        ...s,
        sessionHashes: s.sessionHashes.filter((h) => h !== hash),
      }));
    }
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  const api = new Hono();
  api.use(requireSession);
  api.get("/labels", async (c) => c.json(await gmail.labels()));

  api.get("/trusted-senders", async (c) => c.json(await trusted.list()));
  const updateTrusted = (add: boolean) => async (c: Context) => {
    const address = normalizeAddress(c.req.param("address") ?? "");
    if (!address) return c.json({ error: "invalid address" }, 400);
    await trusted.set(address, add);
    return c.body(null, 204);
  };
  api.put("/trusted-senders/:address", updateTrusted(true));
  api.delete("/trusted-senders/:address", updateTrusted(false));

  api.get("/contacts", async (c) => c.json(await contacts.list()));

  let profile: ReturnType<GmailApi["profile"]> | undefined;
  api.get("/profile", async (c) => {
    profile ??= gmail.profile();
    profile.catch(() => (profile = undefined));
    return c.json(await profile);
  });

  const quotes = new Map<
    string,
    { at: number; value: Promise<QuoteMaterial> }
  >();
  const resolveQuote = (quote: Quote): Promise<QuoteMaterial> => {
    const key = `${quote.mode}:${quote.messageId}`;
    const hit = quotes.get(key);
    if (hit && Date.now() - hit.at < QUOTE_CACHE_MS) return hit.value;
    const value = (async () => {
      const original = await gmail.getMessage(quote.messageId);
      const wanted = original.attachments.filter(
        (a) => quote.mode === "forward" || a.contentId,
      );
      const attachments = await Promise.all(
        wanted.map(async (a) => ({
          filename: a.filename,
          mimeType: a.mimeType,
          ...(a.contentId ? { contentId: a.contentId } : {}),
          data: await gmail.attachment(original.id, a.attachmentId),
        })),
      );
      return buildQuote(original, quote.mode, attachments);
    })();
    quotes.delete(key);
    quotes.set(key, { at: Date.now(), value });
    value.catch(() => quotes.delete(key));
    while (quotes.size > QUOTE_CACHE_SIZE) {
      quotes.delete(quotes.keys().next().value!);
    }
    return value;
  };

  const outgoing = async (c: Context, strict = false) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const msg = parseOutgoing(body, { strict });
    if (typeof msg === "string") return { error: msg } as const;
    const draftId = (body as { draftId?: unknown }).draftId;
    const files = await Promise.all(
      (msg.attachments ?? []).map(async (a) => ({
        filename: a.filename,
        mimeType: a.mimeType,
        data: await uploads.get(a.id),
      })),
    );
    const lost = files.find((f) => !f.data);
    if (lost) {
      return {
        error: `${lost.filename || "An attachment"} is no longer available: attach it again`,
      } as const;
    }
    const quote = msg.quote ? await resolveQuote(msg.quote) : undefined;
    const size = [...files, ...(quote?.attachments ?? [])].reduce(
      (n, f) => n + f.data!.length,
      0,
    );
    if (size > MAX_ATTACHMENTS_SIZE) {
      return { error: "Attachments add up to more than 25 MB" } as const;
    }
    return {
      msg,
      raw: encodeRaw(
        buildMime(msg, {
          ...(quote ? { quote } : {}),
          attachments: files.map((f) => ({ ...f, data: f.data! })),
        }),
      ),
      draftId: typeof draftId === "string" && draftId ? draftId : undefined,
    } as const;
  };
  const composeRoutes = new Hono();
  composeRoutes.use(bodyLimit({ maxSize: 4 * 1024 * 1024 }));
  composeRoutes.post("/drafts", async (c) => {
    const o = await outgoing(c);
    if ("error" in o) return c.json({ error: o.error }, 400);
    return c.json(await gmail.createDraft(o.raw, o.msg.threadId));
  });
  composeRoutes.put("/drafts/:id", async (c) => {
    const o = await outgoing(c);
    if ("error" in o) return c.json({ error: o.error }, 400);
    return c.json(
      await gmail.updateDraft(c.req.param("id"), o.raw, o.msg.threadId),
    );
  });
  composeRoutes.delete("/drafts/:id", async (c) => {
    await gmail.deleteDraft(c.req.param("id"));
    return c.body(null, 204);
  });
  composeRoutes.post("/send", async (c) => {
    const o = await outgoing(c, true);
    if ("error" in o) return c.json({ error: o.error }, 400);
    if (!o.msg.to.trim() && !o.msg.cc.trim() && !o.msg.bcc.trim()) {
      return c.json({ error: "Add at least one recipient" }, 400);
    }
    let draftId = o.draftId;
    if (draftId) await gmail.updateDraft(draftId, o.raw, o.msg.threadId);
    else draftId = (await gmail.createDraft(o.raw, o.msg.threadId)).id;
    return c.json(await outbox.enqueue(draftId, o.msg), 202);
  });
  api.route("/", composeRoutes);

  api.post(
    "/uploads",
    bodyLimit({
      maxSize: MAX_ATTACHMENTS_SIZE,
      onError: (c) =>
        c.json({ error: "Attachments can be at most 25 MB" }, 413),
    }),
    async (c) => {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      const type = c.req.header("content-type")?.split(";")[0]?.trim() ?? "";
      const upload: Upload = {
        id: await uploads.put(bytes),
        filename: (c.req.query("name") ?? "").slice(0, 255),
        mimeType: /^[\w.+-]+\/[\w.+-]+$/.test(type)
          ? type
          : "application/octet-stream",
        size: bytes.length,
      };
      return c.json(upload);
    },
  );

  api.get("/outbox", async (c) => c.json(await outbox.list()));
  api.delete("/outbox/:id", async (c) => {
    const q = await outbox.cancel(c.req.param("id"));
    if (q === "sending") return c.json({ error: "Already sending" }, 409);
    if (!q) return c.json({ error: "Already sent" }, 404);
    return c.json({ draftId: q.draftId, message: q.message });
  });
  api.post("/outbox/:id/send", async (c) => {
    const result = await outbox.sendNow(c.req.param("id"));
    if (result === "sending") return c.json({ error: "Already sending" }, 409);
    if (!result) return c.json({ error: "Already sent" }, 404);
    if (result !== "sent") return c.json(result, 502);
    return c.body(null, 204);
  });

  api.get("/messages/:id/draft", async (c) => {
    const draft = await gmail.findDraft(c.req.param("id"));
    if (!draft) return c.json({ error: "Draft not found" }, 404);
    if (await outbox.hasDraft(draft.id)) {
      return c.json({ error: "This draft is waiting to send" }, 409);
    }
    const thread = draft.inReplyTo
      ? (await gmail.getThread(draft.message.threadId)).messages
      : [];
    const { attachments, ...opened } = draftToOutgoing(draft, thread);
    const uploaded = await Promise.all(
      attachments.map(async (a): Promise<Upload> => ({
        id: await uploads.put(
          await gmail.attachment(draft.message.id, a.attachmentId),
        ),
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.size,
      })),
    );
    if (uploaded.length) opened.message.attachments = uploaded;
    return c.json({ draftId: draft.id, ...opened });
  });

  api.get("/threads", async (c) => {
    const { labelId, q, pageToken } = c.req.query();
    return c.json(await gmail.listThreads({ labelId, q, pageToken }));
  });
  api.get("/threads/:id", async (c) =>
    c.json(await gmail.getThread(c.req.param("id"))),
  );
  api.put("/threads/:id/labels", async (c) => {
    const names = parseLabelNames(await c.req.json().catch(() => undefined));
    if (typeof names === "string") return c.json({ error: names }, 400);
    const result = await setThreadLabels(gmail, c.req.param("id"), names);
    if ("error" in result) return c.json({ error: result.error }, 400);
    return c.json(result);
  });
  api.patch("/threads/:id/labels", async (c) => {
    const change = parseLabelChange(await c.req.json().catch(() => undefined));
    if (typeof change === "string") return c.json({ error: change }, 400);
    if (change.add.length || change.remove.length) {
      await gmail.modifyThreadLabels(
        c.req.param("id"),
        change.add,
        change.remove,
      );
    }
    return c.body(null, 204);
  });
  const threadActions: Record<string, [add: string[], remove: string[]]> = {
    archive: [[], ["INBOX"]],
    read: [[], ["UNREAD"]],
    unread: [["UNREAD"], []],
  };
  api.post("/threads/:id/:action", async (c) => {
    const change = threadActions[c.req.param("action")];
    if (!change) return c.json({ error: "not found" }, 404);
    await gmail.modifyThreadLabels(c.req.param("id"), ...change);
    return c.body(null, 204);
  });
  api.get("/messages/:id/attachments/:attachmentId", async (c) => {
    const bytes = await gmail.attachment(
      c.req.param("id"),
      c.req.param("attachmentId"),
    );
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": attachmentDisposition(c.req.query("name") ?? ""),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, max-age=86400",
    });
  });
  api.get("/messages/:id/attachments/:attachmentId/image", async (c) => {
    const bytes = await gmail.attachment(
      c.req.param("id"),
      c.req.param("attachmentId"),
    );
    const type = sniffImage(bytes);
    if (!type) return c.json({ error: "not a supported image" }, 415);
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, max-age=86400",
    });
  });
  api.onError((err, c) => {
    const status = statusOf(err);
    if (status === 401 || /invalid_grant/.test(String(err))) {
      return c.json({ error: "reauth" }, 401);
    }
    if (isRateLimited(err)) {
      console.warn(`Gmail rate limit: ${c.req.method} ${c.req.path}`);
      return c.json(
        { error: "Gmail rate limit reached. Try again in a minute." },
        429,
      );
    }
    console.error(err);
    if (status === 404) return c.json({ error: "not found" }, 404);
    if (status === 400) {
      return c.json(
        { error: `Gmail: ${gmailMessage(err) ?? "bad request"}` },
        400,
      );
    }
    if (status === 429) return c.json({ error: "rate limited" }, 429);
    return c.json({ error: "gmail request failed" }, 502);
  });
  app.route("/api", api);

  return app;
}
