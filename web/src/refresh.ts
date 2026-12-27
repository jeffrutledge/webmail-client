import type { ThreadPage, ThreadSummary } from "./types.ts";

export interface Refreshed {
  threads: ThreadSummary[];
  nextPageToken?: string;
  /** Conversations that weren't in the list before. */
  added: number;
  /** Conversations whose messages may have changed. */
  changed: string[];
}

/**
 * Replaces the list's first page with a freshly fetched one, keeping any
 * further pages already loaded.
 */
export function mergeRefresh(
  prev: ThreadSummary[],
  prevToken: string | undefined,
  page: ThreadPage,
): Refreshed {
  const fresh = new Map(page.threads.map((t) => [t.id, t]));
  const old = new Map(prev.map((t) => [t.id, t]));

  let tail: ThreadSummary[] = [];
  let nextPageToken = page.nextPageToken;
  if (page.nextPageToken !== undefined) {
    const lastShared = prev.findLastIndex((t) => fresh.has(t.id));
    tail = prev.slice(lastShared + 1);
    if (tail.length > 0) nextPageToken = prevToken;
  }

  return {
    threads: [...page.threads, ...tail],
    nextPageToken,
    added: page.threads.filter((t) => !old.has(t.id)).length,
    changed: page.threads
      .filter((t) => {
        const before = old.get(t.id);
        return before && before.messageCount !== t.messageCount;
      })
      .map((t) => t.id),
  };
}
