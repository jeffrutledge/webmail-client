import { type Context, Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { OAuth2Client } from "google-auth-library";
import { GMAIL_SCOPE, randomToken } from "./auth.js";
import type { Config } from "./config.js";
import type { GmailApi } from "./gmail.js";
import { sniffImage } from "./image.js";
import { hashSession, type Store } from "./store.js";

export interface Deps {
  config: Pick<Config, "port" | "appOrigin">;
  store: Store;
  oauth: Pick<OAuth2Client, "generateAuthUrl" | "getToken" | "setCredentials">;
  gmail: GmailApi;
}

const SESSION_COOKIE = "session";
const STATE_COOKIE = "oauth_state";
const SESSION_MAX_AGE = 400 * 24 * 60 * 60;

function normalizeAddress(raw: string): string | undefined {
  const address = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(address) && address.length <= 320
    ? address
    : undefined;
}

function statusOf(err: unknown): number | undefined {
  const e = err as { status?: number; response?: { status?: number } };
  return e?.response?.status ?? e?.status;
}

export function createApp({ config, store, oauth, gmail }: Deps) {
  const app = new Hono();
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
        scope: [GMAIL_SCOPE],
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

  api.get("/trusted-senders", async (c) =>
    c.json((await store.read()).trustedImageSenders ?? []),
  );
  const updateTrusted = (add: boolean) => async (c: Context) => {
    const address = normalizeAddress(c.req.param("address") ?? "");
    if (!address) return c.json({ error: "invalid address" }, 400);
    await store.update((s) => {
      const set = new Set(s.trustedImageSenders);
      if (add) set.add(address);
      else set.delete(address);
      return { ...s, trustedImageSenders: [...set].sort() };
    });
    return c.body(null, 204);
  };
  api.put("/trusted-senders/:address", updateTrusted(true));
  api.delete("/trusted-senders/:address", updateTrusted(false));

  api.get("/threads", async (c) => {
    const { labelId, q, pageToken } = c.req.query();
    return c.json(await gmail.listThreads({ labelId, q, pageToken }));
  });
  api.get("/threads/:id", async (c) =>
    c.json(await gmail.getThread(c.req.param("id"))),
  );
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
    console.error(err);
    if (status === 404) return c.json({ error: "not found" }, 404);
    if (status === 429) return c.json({ error: "rate limited" }, 429);
    return c.json({ error: "gmail request failed" }, 502);
  });
  app.route("/api", api);

  return app;
}
