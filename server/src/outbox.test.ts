import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { Outbox } from "./outbox.js";
import { Store } from "./store.js";

const message = {
  to: "ada@example.com",
  cc: "",
  bcc: "bob@example.com",
  subject: "Hi",
  body: "Hello",
};
const tempStore = async () =>
  new Store(await mkdtemp(join(tmpdir(), "outbox-")));

test("sends a queued draft after the delay", async () => {
  const gmail = { sendDraft: vi.fn(async () => {}) };
  const outbox = new Outbox(await tempStore(), gmail, 20);
  const entry = await outbox.enqueue("d1", message);
  expect(entry).toMatchObject({
    subject: "Hi",
    to: "ada@example.com, bob@example.com",
    sending: false,
  });
  expect(gmail.sendDraft).not.toHaveBeenCalled();
  await vi.waitFor(async () => expect(await outbox.list()).toEqual([]));
  expect(gmail.sendDraft).toHaveBeenCalledWith("d1");
});

test("a cancelled send is not sent", async () => {
  const gmail = { sendDraft: vi.fn(async () => {}) };
  const outbox = new Outbox(await tempStore(), gmail, 20);
  const { id } = await outbox.enqueue("d1", message);
  expect(await outbox.cancel(id)).toMatchObject({ draftId: "d1", message });
  await new Promise((r) => setTimeout(r, 50));
  expect(gmail.sendDraft).not.toHaveBeenCalled();
  expect(await outbox.cancel(id)).toBeUndefined();
});

test("a failed send stays queued with its error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const gmail = {
    sendDraft: vi.fn(async () => {
      throw Object.assign(new Error("Bad Request"), {
        response: { data: { error: { message: "Invalid To header" } } },
      });
    }),
  };
  const outbox = new Outbox(await tempStore(), gmail, 0);
  const { id } = await outbox.enqueue("d1", message);
  await vi.waitFor(async () =>
    expect(await outbox.list()).toEqual([
      expect.objectContaining({ id, error: "Invalid To header" }),
    ]),
  );
  expect(await outbox.cancel(id)).toMatchObject({ draftId: "d1" });
});

test("resumes queued sends after a restart", async () => {
  const store = await tempStore();
  const before = { sendDraft: vi.fn(async () => {}) };
  await new Outbox(store, before, 60_000).enqueue("d1", message);

  const after = { sendDraft: vi.fn(async () => {}) };
  const restarted = new Outbox(store, after, 60_000);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    await restarted.resume();
    await vi.advanceTimersByTimeAsync(60_000);
  } finally {
    vi.useRealTimers();
  }
  await vi.waitFor(() => expect(after.sendDraft).toHaveBeenCalledWith("d1"));
  expect(before.sendDraft).not.toHaveBeenCalled();
});
