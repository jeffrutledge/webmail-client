import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { createApp, type Deps } from "./app.js";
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
      attachment: vi.fn(async () => new Uint8Array()),
    },
    trusted: stateTrustedSenders(store),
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
