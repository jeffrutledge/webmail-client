import { expect, test } from "vitest";
import { mergeRefresh } from "./refresh.ts";
import type { ThreadSummary } from "./types.ts";

const thread = (id: string, messageCount = 1): ThreadSummary => ({
  id,
  subject: id,
  from: [],
  date: "",
  snippet: "",
  unread: false,
  messageCount,
  labelIds: ["INBOX"],
});
const ids = (list: ThreadSummary[]) => list.map((t) => t.id);

test("the last page replaces the whole list", () => {
  const prev = [thread("a"), thread("b"), thread("c")];
  const result = mergeRefresh(prev, undefined, {
    threads: [thread("new"), thread("a"), thread("c")],
  });
  expect(ids(result.threads)).toEqual(["new", "a", "c"]);
  expect(result.nextPageToken).toBeUndefined();
  expect(result.added).toBe(1);
});

test("keeps pages loaded past the first", () => {
  const prev = ["a", "b", "c", "d", "e"].map((id) => thread(id));
  const result = mergeRefresh(prev, "page3", {
    threads: [thread("new"), thread("a")],
    nextPageToken: "page2",
  });
  expect(ids(result.threads)).toEqual(["new", "a", "b", "c", "d", "e"]);
  expect(result.nextPageToken).toBe("page3");
});

test("takes the new token when nothing was loaded past the first page", () => {
  const prev = [thread("a"), thread("b")];
  const result = mergeRefresh(prev, "old", {
    threads: [thread("new"), thread("a"), thread("b")],
    nextPageToken: "fresh",
  });
  expect(ids(result.threads)).toEqual(["new", "a", "b"]);
  expect(result.nextPageToken).toBe("fresh");
});

test("reports conversations with new messages", () => {
  const prev = [thread("a"), thread("b", 2)];
  const result = mergeRefresh(prev, undefined, {
    threads: [thread("a", 2), thread("b", 2)],
  });
  expect(result.changed).toEqual(["a"]);
  expect(result.added).toBe(0);
});
