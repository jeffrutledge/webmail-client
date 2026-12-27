import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { attachmentDisposition, createApp, type Deps } from "./app.js";
import { GMAIL_SCOPE } from "./auth.js";
import { Store } from "./store.js";
import { stateTrustedSenders } from "./trustedSenders.js";

const HOST = "localhost:5173";
let deps: Deps;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  const store = new Store(await mkdtemp(join(tmpdir(), "app-")));
  deps = {
    config: { port: 8787, appOrigin: `http://${HOST}` },
    store,
    oauth: {
      generateAuthUrl: vi.fn(() => "https://accounts.google.com/auth"),
      getToken: vi.fn(async () => ({
        tokens: { refresh_token: "r", access_token: "a", scope: GMAIL_SCOPE },
      })) as unknown as Deps["oauth"]["getToken"],
      setCredentials: vi.fn(),
    },
    gmail: {
      labels: vi.fn(async () => [
        { id: "INBOX", name: "INBOX", type: "system" as const },
      ]),
      listThreads: vi.fn(async () => ({ threads: [] })),
      getThread: vi.fn(async (id: string) => ({ id, messages: [] })),
      getMessage: vi.fn(async (id: string) => ({
        id,
        threadId: "t1",
        labelIds: [],
        from: "Ada <ada@example.com>",
        replyTo: "",
        to: "me@example.com",
        cc: "",
        subject: "Plans",
        date: "2026-12-01T12:00:00.000Z",
        snippet: "",
        messageId: "<m1@example.com>",
        references: "",
        html: "<html><body><p>Original <b>text</b></p></body></html>",
        attachments: [
          {
            filename: "logo.png",
            mimeType: "image/png",
            size: 3,
            attachmentId: "inl",
            contentId: "logo@x",
          },
          {
            filename: "report.pdf",
            mimeType: "application/pdf",
            size: 3,
            attachmentId: "pdf",
          },
        ],
      })),
      profile: vi.fn(async () => ({ email: "me@example.com" })),
      attachment: vi.fn(async () => new Uint8Array()),
      messageHeaders: vi.fn(async () => []),
      createDraft: vi.fn(async () => ({ id: "d1", messageId: "dm1" })),
      updateDraft: vi.fn(async () => ({ messageId: "dm2" })),
      findDraft: vi.fn(async () => undefined),
      deleteDraft: vi.fn(async () => {}),
      sendDraft: vi.fn(async () => {}),
      threadLabelIds: vi.fn(async () => ["INBOX", "Label_1"]),
      modifyThreadLabels: vi.fn(async () => {}),
      createLabel: vi.fn(async (name: string) => ({
        id: "Label_new",
        name,
        type: "user" as const,
      })),
    },
    trusted: stateTrustedSenders(store),
    contacts: {
      list: vi.fn(async () => [{ name: "Ada", email: "ada@example.com" }]),
    },
    sendDelayMs: 60_000,
  };
  app = createApp(deps);
});

const req = (path: string, init: RequestInit & { host?: string } = {}) => {
  const headers = new Headers(init.headers);
  headers.set("host", init.host ?? HOST);
  return app.request(path, { ...init, headers });
};

const cookieValue = (res: Response, name: string) =>
  res.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${name}=`))
    ?.split(";")[0]
    ?.slice(name.length + 1);

async function login() {
  const start = await req("/auth/login");
  const state = cookieValue(start, "oauth_state")!;
  const res = await req(`/auth/callback?code=c&state=${state}`, {
    headers: { cookie: `oauth_state=${state}` },
  });
  return { res, session: cookieValue(res, "session") };
}

test("rejects unknown Host headers", async () => {
  const res = await req("/api/labels", { host: "evil.example:5173" });
  expect(res.status).toBe(403);
});

test("rejects cross-origin mutating requests", async () => {
  const res = await req("/auth/logout", {
    method: "POST",
    headers: { origin: "https://evil.example" },
  });
  expect(res.status).toBe(403);
});

test("api requires a session", async () => {
  expect((await req("/api/labels")).status).toBe(401);
  expect(
    (await req("/api/labels", { headers: { cookie: "session=bogus" } })).status,
  ).toBe(401);
});

test("callback rejects mismatched state", async () => {
  await req("/auth/login");
  const res = await req("/auth/callback?code=c&state=wrong", {
    headers: { cookie: "oauth_state=right" },
  });
  expect(res.status).toBe(400);
  expect(deps.oauth.getToken).not.toHaveBeenCalled();
});

test("callback rejects tokens without the gmail scope", async () => {
  vi.mocked(deps.oauth.getToken).mockResolvedValueOnce({
    tokens: { refresh_token: "r", scope: "openid" },
  } as never);
  const { res, session } = await login();
  expect(res.status).toBe(400);
  expect(session).toBeUndefined();
});

test("login issues a strict session cookie that unlocks the api", async () => {
  const { res, session } = await login();
  expect(res.status).toBe(302);
  const setCookie = res.headers
    .getSetCookie()
    .find((c) => c.startsWith("session="))!;
  expect(setCookie).toMatch(/HttpOnly/i);
  expect(setCookie).toMatch(/SameSite=Strict/i);

  const state = await deps.store.read();
  expect(state.tokens?.refresh_token).toBe("r");
  expect(JSON.stringify(state)).not.toContain(session!);

  const labels = await req("/api/labels", {
    headers: { cookie: `session=${session}` },
  });
  expect(labels.status).toBe(200);

  await req("/auth/logout", {
    method: "POST",
    headers: { cookie: `session=${session}`, origin: `http://${HOST}` },
  });
  expect(
    (await req("/api/labels", { headers: { cookie: `session=${session}` } }))
      .status,
  ).toBe(401);
});

test("maps revoked refresh tokens to reauth", async () => {
  const { session } = await login();
  vi.mocked(deps.gmail.labels).mockRejectedValueOnce(
    new Error("invalid_grant"),
  );
  const res = await req("/api/labels", {
    headers: { cookie: `session=${session}` },
  });
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ error: "reauth" });
});

test("serves inline images only when the bytes are a raster image", async () => {
  const { session } = await login();
  const headers = { cookie: `session=${session}` };
  const url = "/api/messages/m1/attachments/a1/image";

  vi.mocked(deps.gmail.attachment).mockResolvedValueOnce(
    Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]),
  );
  const ok = await req(url, { headers });
  expect(ok.status).toBe(200);
  expect(ok.headers.get("content-type")).toBe("image/jpeg");
  expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
  expect(deps.gmail.attachment).toHaveBeenCalledWith("m1", "a1");

  vi.mocked(deps.gmail.attachment).mockResolvedValueOnce(
    new TextEncoder().encode("<html><script>alert(1)</script>"),
  );
  expect((await req(url, { headers })).status).toBe(415);
});

test("serves attachments as downloads", async () => {
  const { session } = await login();
  const headers = { cookie: `session=${session}` };
  vi.mocked(deps.gmail.attachment).mockResolvedValueOnce(
    new TextEncoder().encode("<html><script>alert(1)</script>"),
  );
  const res = await req(
    `/api/messages/m1/attachments/a1?name=${encodeURIComponent("rëport (1).html")}`,
    { headers },
  );
  expect(res.status).toBe(200);
  expect(deps.gmail.attachment).toHaveBeenCalledWith("m1", "a1");
  expect(res.headers.get("content-type")).toBe("application/octet-stream");
  expect(res.headers.get("content-disposition")).toBe(
    `attachment; filename="r_port (1).html"; filename*=UTF-8''r%C3%ABport%20%281%29.html`,
  );
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await res.text()).toBe("<html><script>alert(1)</script>");
  expect((await req("/api/messages/m1/attachments/a1?name=x", {})).status).toBe(
    401,
  );
});

test("attachment names cannot break the header or pick a path", () => {
  expect(attachmentDisposition('../a"b\r\nX: y.txt')).toBe(
    `attachment; filename="..a'bX: y.txt"; filename*=UTF-8''..a%22bX%3A%20y.txt`,
  );
  expect(attachmentDisposition("")).toBe(
    `attachment; filename="attachment"; filename*=UTF-8''attachment`,
  );
});

test("trusted image senders persist in the store", async () => {
  const { session } = await login();
  const headers = { cookie: `session=${session}`, origin: `http://${HOST}` };
  const list = async () =>
    (await req("/api/trusted-senders", { headers })).json();

  expect(await list()).toEqual([]);
  const put = (addr: string) =>
    req(`/api/trusted-senders/${encodeURIComponent(addr)}`, {
      method: "PUT",
      headers,
    });
  expect((await put("Ada@Example.com")).status).toBe(204);
  expect((await put("bob@example.com")).status).toBe(204);
  expect((await put("not an address")).status).toBe(400);
  expect(await list()).toEqual(["ada@example.com", "bob@example.com"]);
  expect((await deps.store.read()).trustedImageSenders).toEqual([
    "ada@example.com",
    "bob@example.com",
  ]);

  await req("/api/trusted-senders/ada%40example.com", {
    method: "DELETE",
    headers,
  });
  expect(await list()).toEqual(["bob@example.com"]);
});

test("trusted sender changes require a session and same origin", async () => {
  const { session } = await login();
  const url = "/api/trusted-senders/ada%40example.com";
  expect((await req(url, { method: "PUT" })).status).toBe(401);
  expect(
    (
      await req(url, {
        method: "PUT",
        headers: {
          cookie: `session=${session}`,
          origin: "https://evil.example",
        },
      })
    ).status,
  ).toBe(403);
});

test("logging in again keeps trusted senders", async () => {
  const { session } = await login();
  await req("/api/trusted-senders/ada%40example.com", {
    method: "PUT",
    headers: { cookie: `session=${session}`, origin: `http://${HOST}` },
  });
  await login();
  expect((await deps.store.read()).trustedImageSenders).toEqual([
    "ada@example.com",
  ]);
});

test("login asks for gmail and contacts scopes", async () => {
  await req("/auth/login");
  const scope = vi.mocked(deps.oauth.generateAuthUrl).mock.calls[0]![0]!.scope;
  expect(scope).toContain(GMAIL_SCOPE);
  expect(scope).toEqual(
    expect.arrayContaining([
      expect.stringContaining("contacts.readonly"),
      expect.stringContaining("contacts.other.readonly"),
    ]),
  );
});

test("drafts and send build a MIME message for Gmail", async () => {
  const { session } = await login();
  const headers = {
    cookie: `session=${session}`,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  };
  const message = {
    to: "Ada <ada@example.com>",
    cc: "",
    bcc: "",
    subject: "Hi",
    body: "**bold**",
  };
  const decode = (raw: string) => Buffer.from(raw, "base64url").toString();

  const created = await req("/api/drafts", {
    method: "POST",
    headers,
    body: JSON.stringify(message),
  });
  expect(await created.json()).toEqual({ id: "d1", messageId: "dm1" });
  const partial = await req("/api/drafts/d1", {
    method: "PUT",
    headers,
    body: JSON.stringify({ ...message, to: "ad" }),
  });
  expect(await partial.json()).toEqual({ messageId: "dm2" });
  const raw = vi.mocked(deps.gmail.createDraft).mock.calls[0]![0];
  expect(decode(raw)).toContain("To: Ada <ada@example.com>");

  const sent = await req("/api/send", {
    method: "POST",
    headers,
    body: JSON.stringify({ ...message, draftId: "d1" }),
  });
  expect(sent.status).toBe(202);
  expect(await sent.json()).toMatchObject({
    subject: "Hi",
    to: "Ada <ada@example.com>",
    sending: false,
  });
  expect(deps.gmail.updateDraft).toHaveBeenCalledWith(
    "d1",
    expect.any(String),
    undefined,
  );
  expect(deps.gmail.sendDraft).not.toHaveBeenCalled();

  const direct = await req("/api/send", {
    method: "POST",
    headers,
    body: JSON.stringify({ ...message, threadId: "t1" }),
  });
  expect(direct.status).toBe(202);
  expect(deps.gmail.createDraft).toHaveBeenLastCalledWith(
    expect.any(String),
    "t1",
  );
});

test("queued sends can be listed, stopped and sent at once", async () => {
  const { session } = await login();
  const headers = {
    cookie: `session=${session}`,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  };
  const message = {
    to: "ada@example.com",
    cc: "",
    bcc: "",
    subject: "Hi",
    body: "Hello",
  };
  const send = async () =>
    (
      (await (
        await req("/api/send", {
          method: "POST",
          headers,
          body: JSON.stringify(message),
        })
      ).json()) as { id: string }
    ).id;
  const first = await send();
  const second = await send();
  const listed = (await (await req("/api/outbox", { headers })).json()) as {
    id: string;
  }[];
  expect(listed.map((e) => e.id)).toEqual([first, second]);

  const stopped = await req(`/api/outbox/${first}`, {
    method: "DELETE",
    headers,
  });
  expect(await stopped.json()).toEqual({
    draftId: "d1",
    message: expect.objectContaining({ body: "Hello" }),
  });
  expect(
    (await req(`/api/outbox/${first}`, { method: "DELETE", headers })).status,
  ).toBe(404);

  const now = await req(`/api/outbox/${second}/send`, {
    method: "POST",
    headers,
  });
  expect(now.status).toBe(204);
  expect(deps.gmail.sendDraft).toHaveBeenCalledTimes(1);
  expect(await (await req("/api/outbox", { headers })).json()).toEqual([]);
  expect(
    (await req(`/api/outbox/${second}/send`, { method: "POST", headers }))
      .status,
  ).toBe(404);
});

test("opens a Gmail draft for editing, unless it is waiting to send", async () => {
  const { session } = await login();
  const headers = {
    cookie: `session=${session}`,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  };
  expect((await req("/api/messages/x/draft", { headers })).status).toBe(404);

  const original = await deps.gmail.getMessage("m1");
  vi.mocked(deps.gmail.findDraft).mockResolvedValue({
    id: "d1",
    bcc: "",
    inReplyTo: "",
    message: {
      ...original,
      id: "dm1",
      html: undefined,
      text: "Draft text",
      attachments: [],
    },
  });
  const opened = await req("/api/messages/dm1/draft", { headers });
  expect(await opened.json()).toEqual({
    draftId: "d1",
    message: expect.objectContaining({ body: "Draft text", threadId: "t1" }),
  });
  expect(deps.gmail.findDraft).toHaveBeenCalledWith("dm1");

  await req("/api/send", {
    method: "POST",
    headers,
    body: JSON.stringify({ to: "ada@example.com", body: "x", draftId: "d1" }),
  });
  const queued = await req("/api/messages/dm1/draft", { headers });
  expect(queued.status).toBe(409);
});

test("uploaded files are attached, and a reopened draft keeps its own", async () => {
  const { session } = await login();
  const headers = {
    cookie: `session=${session}`,
    origin: `http://${HOST}`,
  };
  const uploaded = await req("/api/uploads?name=notes.txt", {
    method: "POST",
    headers: { ...headers, "content-type": "text/plain" },
    body: "hello",
  });
  const upload = (await uploaded.json()) as { id: string };
  expect(upload).toEqual({
    id: expect.any(String),
    filename: "notes.txt",
    mimeType: "text/plain",
    size: 5,
  });

  const draft = (attachments: unknown) =>
    req("/api/drafts", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ to: "", body: "x", attachments }),
    });
  expect((await draft([upload])).status).toBe(200);
  const raw = Buffer.from(
    vi.mocked(deps.gmail.createDraft).mock.calls[0]![0],
    "base64url",
  ).toString();
  expect(raw).toContain('filename="notes.txt"');
  expect(raw).toContain(Buffer.from("hello").toString("base64"));

  const lost = await draft([
    { ...upload, id: "0b6f6a8e-0c52-4f0e-9d3c-6d9d6a0e7f11" },
  ]);
  expect(await lost.json()).toEqual({
    error: "notes.txt is no longer available: attach it again",
  });

  const original = await deps.gmail.getMessage("m1");
  vi.mocked(deps.gmail.findDraft).mockResolvedValue({
    id: "d1",
    bcc: "",
    inReplyTo: "",
    message: { ...original, id: "dm1", text: "Draft" },
  });
  vi.mocked(deps.gmail.attachment).mockResolvedValue(Buffer.from("pdf"));
  const opened = (await (
    await req("/api/messages/dm1/draft", { headers })
  ).json()) as { message: { attachments: { id: string }[] } };
  expect(opened.message.attachments).toEqual([
    expect.objectContaining({ filename: "logo.png" }),
    expect.objectContaining({ filename: "report.pdf", size: 3 }),
  ]);
  expect(deps.gmail.attachment).toHaveBeenCalledWith("dm1", "pdf");
});

test("send rejects invalid recipients and cross-origin requests", async () => {
  const { session } = await login();
  const post = (body: unknown, origin = `http://${HOST}`) =>
    req("/api/send", {
      method: "POST",
      headers: {
        cookie: `session=${session}`,
        origin,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const base = { to: "", cc: "", bcc: "", subject: "", body: "" };

  const bad = await post({ ...base, to: "ada@example.com, nope" });
  expect(bad.status).toBe(400);
  expect(await bad.json()).toEqual({ error: "Invalid address: nope" });
  expect((await post(base)).status).toBe(400);
  expect(
    (await post({ ...base, to: "ada@example.com" }, "https://evil.example"))
      .status,
  ).toBe(403);
  expect(deps.gmail.createDraft).not.toHaveBeenCalled();
});

test("passes Gmail's message through for rejected requests", async () => {
  const { session } = await login();
  vi.mocked(deps.gmail.createDraft).mockRejectedValueOnce(
    Object.assign(new Error("Bad Request"), {
      response: {
        status: 400,
        data: { error: { message: "Invalid To header" } },
      },
    }),
  );
  const res = await req("/api/send", {
    method: "POST",
    headers: {
      cookie: `session=${session}`,
      origin: `http://${HOST}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      to: "ada@example.com",
      cc: "",
      bcc: "",
      subject: "",
      body: "",
    }),
  });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "Gmail: Invalid To header" });
});

test("serves contacts", async () => {
  const { session } = await login();
  const res = await req("/api/contacts", {
    headers: { cookie: `session=${session}` },
  });
  expect(await res.json()).toEqual([{ name: "Ada", email: "ada@example.com" }]);
});

test("replies and forwards quote the original from Gmail", async () => {
  const { session } = await login();
  vi.mocked(deps.gmail.attachment).mockImplementation(async (_m, id) =>
    new TextEncoder().encode(id),
  );
  const post = (quote: unknown) =>
    req("/api/send", {
      method: "POST",
      headers: {
        cookie: `session=${session}`,
        origin: `http://${HOST}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        to: "ada@example.com",
        cc: "",
        bcc: "",
        subject: "Re: Plans",
        body: "Sounds good",
        quote,
      }),
    });
  const sentMime = (n: number) =>
    Buffer.from(
      vi.mocked(deps.gmail.createDraft).mock.calls[n]![0],
      "base64url",
    ).toString();

  expect((await post({ messageId: "m1", mode: "reply" })).status).toBe(202);
  const reply = sentMime(0);
  expect(reply).toContain("multipart/related");
  expect(reply).not.toContain("multipart/mixed");
  expect(reply).toContain("Content-ID: <logo@x>");
  expect(deps.gmail.attachment).toHaveBeenCalledWith("m1", "inl");
  expect(deps.gmail.attachment).not.toHaveBeenCalledWith("m1", "pdf");

  expect((await post({ messageId: "m1", mode: "forward" })).status).toBe(202);
  const forward = sentMime(1);
  expect(forward).toContain("multipart/mixed");
  expect(forward).toContain('filename="report.pdf"');

  expect((await post({ messageId: "m1", mode: "reply" })).status).toBe(202);
  expect(deps.gmail.getMessage).toHaveBeenCalledTimes(2);

  expect((await post({ messageId: "../x", mode: "reply" })).status).toBe(400);
  expect((await post({ messageId: "m1", mode: "bounce" })).status).toBe(400);
});

test("serves the profile", async () => {
  const { session } = await login();
  const res = await req("/api/profile", {
    headers: { cookie: `session=${session}` },
  });
  expect(await res.json()).toEqual({ email: "me@example.com" });
});

test("reports Gmail quota errors as rate limiting", async () => {
  const { session } = await login();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.mocked(deps.gmail.labels).mockRejectedValueOnce(
    Object.assign(new Error("Quota exceeded for quota metric"), {
      response: { status: 403, data: {} },
    }),
  );
  const res = await req("/api/labels", {
    headers: { cookie: `session=${session}` },
  });
  expect(res.status).toBe(429);
  expect(await res.json()).toEqual({
    error: "Gmail rate limit reached. Try again in a minute.",
  });
});

test("sets a thread's labels and archives", async () => {
  const { session } = await login();
  const headers = {
    cookie: `session=${session}`,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  };
  const put = (body: unknown) =>
    req("/api/threads/t1/labels", {
      method: "PUT",
      headers,
      body: JSON.stringify(body),
    });

  const res = await put({ names: ["Travel"] });
  expect(await res.json()).toEqual({
    labelIds: ["INBOX", "Label_1", "Label_new"],
    created: [{ id: "Label_new", name: "Travel", type: "user" }],
  });
  expect((await put({ names: "x" })).status).toBe(400);

  expect(
    (await req("/api/threads/t1/archive", { method: "POST", headers })).status,
  ).toBe(204);
  expect(deps.gmail.modifyThreadLabels).toHaveBeenLastCalledWith(
    "t1",
    [],
    ["INBOX"],
  );

  await req("/api/threads/t1/read", { method: "POST", headers });
  expect(deps.gmail.modifyThreadLabels).toHaveBeenLastCalledWith(
    "t1",
    [],
    ["UNREAD"],
  );
  await req("/api/threads/t1/unread", { method: "POST", headers });
  expect(deps.gmail.modifyThreadLabels).toHaveBeenLastCalledWith(
    "t1",
    ["UNREAD"],
    [],
  );
  expect(
    (await req("/api/threads/t1/delete", { method: "POST", headers })).status,
  ).toBe(404);
});

test("adds and removes label ids on a thread", async () => {
  const { session } = await login();
  const patch = (body: unknown) =>
    req("/api/threads/t1/labels", {
      method: "PATCH",
      headers: {
        cookie: `session=${session}`,
        origin: `http://${HOST}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });

  expect((await patch({ add: ["INBOX"], remove: ["Label_1"] })).status).toBe(
    204,
  );
  expect(deps.gmail.modifyThreadLabels).toHaveBeenCalledWith(
    "t1",
    ["INBOX"],
    ["Label_1"],
  );
  for (const bad of [
    { add: ["INBOX"] },
    { add: ["a b"], remove: [] },
    { add: ["INBOX"], remove: ["INBOX"] },
  ]) {
    expect((await patch(bad)).status).toBe(400);
  }
  expect((await patch({ add: [], remove: [] })).status).toBe(204);
  expect(deps.gmail.modifyThreadLabels).toHaveBeenCalledTimes(1);
});

test("serves THEME_FILE as css without a session", async () => {
  expect(await (await req("/theme.css")).text()).toBe("");

  const file = join(await mkdtemp(join(tmpdir(), "theme-")), "theme.css");
  await writeFile(file, ":root { --accent: hotpink; }");
  deps.config.themeFile = file;
  app = createApp(deps);
  const res = await req("/theme.css");
  expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
  expect(await res.text()).toBe(":root { --accent: hotpink; }");

  vi.spyOn(console, "warn").mockImplementation(() => {});
  deps.config.themeFile = `${file}.missing`;
  app = createApp(deps);
  expect(await (await req("/theme.css")).text()).toContain("could not be read");
});
