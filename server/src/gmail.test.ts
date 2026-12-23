import { expect, test, vi } from "vitest";
import { Gmail, isRateLimited } from "./gmail.js";

const quotaError = () =>
  Object.assign(
    new Error("Quota exceeded for quota metric 'Total Query Cost'"),
    {
      status: 403,
      response: {
        status: 403,
        data: { error: { errors: [{ reason: "rateLimitExceeded" }] } },
      },
    },
  );

function fakeAuth(handler: (url: URL) => unknown) {
  return {
    request: vi.fn(async (opts: { url?: unknown }) => ({
      data: handler(new URL(String(opts.url))),
    })),
  } as unknown as ConstructorParameters<typeof Gmail>[0] & {
    request: ReturnType<typeof vi.fn>;
  };
}

test("recognises rate limit errors", () => {
  expect(isRateLimited(quotaError())).toBe(true);
  expect(isRateLimited({ response: { status: 429 } })).toBe(true);
  expect(
    isRateLimited({ response: { status: 403, data: { error: "forbidden" } } }),
  ).toBe(false);
  expect(isRateLimited(new Error("boom"))).toBe(false);
});

test("retries rate-limited requests with backoff", async () => {
  let calls = 0;
  const auth = fakeAuth(() => {
    if (++calls < 3) throw quotaError();
    return { labels: [{ id: "INBOX", name: "INBOX", type: "system" }] };
  });
  const gmail = new Gmail(auth, 1);
  expect(await gmail.labels()).toEqual([
    { id: "INBOX", name: "INBOX", type: "system" },
  ]);
  expect(calls).toBe(3);
});

test("gives up after repeated rate limits, and does not retry other errors", async () => {
  const limited = new Gmail(
    fakeAuth(() => {
      throw quotaError();
    }),
    1,
  );
  await expect(limited.labels()).rejects.toThrow(/Quota exceeded/);

  let calls = 0;
  const broken = new Gmail(
    fakeAuth(() => {
      calls++;
      throw Object.assign(new Error("nope"), { status: 500 });
    }),
    1,
  );
  await expect(broken.labels()).rejects.toThrow("nope");
  expect(calls).toBe(1);
});

test("reuses thread summaries until their historyId changes", async () => {
  const history: Record<string, string> = { a: "1", b: "1" };
  const fetched: string[] = [];
  const auth = fakeAuth((url) => {
    if (url.pathname.endsWith("/threads")) {
      return {
        threads: Object.entries(history).map(([id, historyId]) => ({
          id,
          historyId,
        })),
      };
    }
    const id = url.pathname.split("/").at(-1)!;
    fetched.push(id);
    return {
      id,
      messages: [
        {
          id: `${id}-m`,
          threadId: id,
          internalDate: "0",
          payload: {
            mimeType: "text/plain",
            headers: [{ name: "Subject", value: `${id} v${history[id]}` }],
          },
        },
      ],
    };
  });
  const gmail = new Gmail(auth, 1);

  const first = await gmail.listThreads({ labelId: "INBOX" });
  expect(first.threads.map((t) => t.subject)).toEqual(["a v1", "b v1"]);
  expect(fetched).toEqual(["a", "b"]);

  history.b = "2";
  const second = await gmail.listThreads({ labelId: "INBOX" });
  expect(second.threads.map((t) => t.subject)).toEqual(["a v1", "b v2"]);
  expect(fetched).toEqual(["a", "b", "b"]);
});
