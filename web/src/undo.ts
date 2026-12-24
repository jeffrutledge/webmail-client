import type { ThreadSummary } from "./types.ts";

export interface LabelDelta {
  add: string[];
  remove: string[];
}

/** The labels to add and remove to go from `from` back to `to`. */
export function labelDelta(from: string[], to: string[]): LabelDelta {
  return {
    add: to.filter((l) => !from.includes(l)),
    remove: from.filter((l) => !to.includes(l)),
  };
}

export function applyDelta(labelIds: string[], { add, remove }: LabelDelta) {
  return [
    ...labelIds.filter((l) => !remove.includes(l)),
    ...add.filter((l) => !labelIds.includes(l)),
  ];
}

/**
 * Undoes a label change on a listed thread, or puts `before` back at `index`
 * if it is gone and `reinsert`. `labelId` is the view's label, if any: a
 * thread without it is dropped.
 */
export function restoreThread(
  threads: ThreadSummary[],
  before: ThreadSummary,
  index: number,
  delta: LabelDelta,
  { labelId, reinsert }: { labelId?: string; reinsert: boolean },
): ThreadSummary[] {
  const at = threads.findIndex((t) => t.id === before.id);
  if (at >= 0) {
    const labelIds = applyDelta(threads[at]!.labelIds, delta);
    if (labelId && !labelIds.includes(labelId)) {
      return threads.filter((t) => t.id !== before.id);
    }
    const next = [...threads];
    next[at] = {
      ...threads[at]!,
      labelIds,
      unread: labelIds.includes("UNREAD"),
    };
    return next;
  }
  if (!reinsert || (labelId && !before.labelIds.includes(labelId))) {
    return threads;
  }
  const i = Math.min(index, threads.length);
  return [...threads.slice(0, i), before, ...threads.slice(i)];
}
