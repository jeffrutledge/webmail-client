import { expect, test } from "vitest";
import type { ThreadSummary } from "./types.ts";
import { applyDelta, labelDelta, restoreThread } from "./undo.ts";

const thread = (id: string, labelIds: string[] = ["INBOX"]): ThreadSummary => ({
  id,
  subject: id,
  from: [],
  date: "",
  snippet: "",
  unread: labelIds.includes("UNREAD"),
  messageCount: 1,
  labelIds,
});

test("labelDelta reverses a change", () => {
  const delta = labelDelta(["L1", "UNREAD"], ["INBOX", "L1"]);
  expect(delta).toEqual({ add: ["INBOX"], remove: ["UNREAD"] });
  expect(applyDelta(["L1", "UNREAD", "L2"], delta)).toEqual([
    "L1",
    "L2",
    "INBOX",
  ]);
});

test("restoreThread reinserts a thread that left the list", () => {
  const list = [thread("a"), thread("c")];
  const b = thread("b");
  const delta = { add: ["INBOX"], remove: [] };
  const opts = { labelId: "INBOX", reinsert: true };
  const ids = (l: ThreadSummary[]) => l.map((t) => t.id);
  expect(ids(restoreThread(list, b, 1, delta, opts))).toEqual(["a", "b", "c"]);
  expect(ids(restoreThread(list, b, 9, delta, opts))).toEqual(["a", "c", "b"]);
  expect(restoreThread(list, b, 1, delta, { ...opts, reinsert: false })).toBe(
    list,
  );
  expect(restoreThread(list, thread("b", ["L1"]), 1, delta, opts)).toBe(list);
});

test("restoreThread updates a listed thread, or drops it from the view", () => {
  const list = [thread("a", ["INBOX", "L2"]), thread("c")];
  const marked = restoreThread(
    list,
    thread("a"),
    0,
    { add: ["UNREAD"], remove: [] },
    { labelId: "INBOX", reinsert: true },
  );
  expect(marked[0]).toMatchObject({
    labelIds: ["INBOX", "L2", "UNREAD"],
    unread: true,
  });
  const dropped = restoreThread(
    list,
    thread("a"),
    0,
    { add: [], remove: ["INBOX"] },
    { labelId: "INBOX", reinsert: true },
  );
  expect(dropped.map((t) => t.id)).toEqual(["c"]);
});
