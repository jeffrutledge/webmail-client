import type { Label } from "./types.ts";

const SYSTEM_NAMES: Record<string, string> = {
  INBOX: "Inbox",
  STARRED: "Starred",
  IMPORTANT: "Important",
  SNOOZED: "Snoozed",
  SENT: "Sent",
  DRAFT: "Drafts",
  UNREAD: "Unread",
  SPAM: "Spam",
  TRASH: "Trash",
  CATEGORY_PERSONAL: "Primary",
  CATEGORY_SOCIAL: "Social",
  CATEGORY_PROMOTIONS: "Promotions",
  CATEGORY_UPDATES: "Updates",
  CATEGORY_FORUMS: "Forums",
};
const SYSTEM_ORDER = Object.keys(SYSTEM_NAMES);
const HIDDEN = new Set(["CHAT", "YELLOW_STAR", "BLUE_STAR"]);

export function labelName(label: Pick<Label, "id" | "name" | "type">): string {
  if (label.type === "user") return label.name;
  return (
    SYSTEM_NAMES[label.id] ??
    label.name.charAt(0) + label.name.slice(1).toLowerCase()
  );
}

/** System labels in Gmail's sidebar order, then user labels alphabetically. */
export function pickableLabels(labels: Label[]): Label[] {
  const rank = (l: Label) => {
    const i = SYSTEM_ORDER.indexOf(l.id);
    return i === -1 ? SYSTEM_ORDER.length : i;
  };
  return labels
    .filter((l) => !HIDDEN.has(l.id) && !l.id.endsWith("_STAR"))
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === "system" ? -1 : 1;
      if (a.type === "system") return rank(a) - rank(b);
      return a.name.localeCompare(b.name);
    });
}

const lower = (names: string[]) => new Set(names.map((n) => n.toLowerCase()));

/** User label names on every one of the threads. */
export function commonLabels(perThread: string[][]): string[] {
  const [first = [], ...rest] = perThread;
  const others = rest.map(lower);
  return first
    .filter((n) => others.every((s) => s.has(n.toLowerCase())))
    .sort((a, b) => a.localeCompare(b));
}

/**
 * A thread's labels after editing the labels several threads share: labels
 * dropped from `common` are removed, new ones added, others left alone.
 */
export function mergeLabelEdit(
  thread: string[],
  common: string[],
  edited: string[],
): string[] {
  const editedSet = lower(edited);
  const removed = new Set(
    common.map((n) => n.toLowerCase()).filter((n) => !editedSet.has(n)),
  );
  const kept = thread.filter((n) => !removed.has(n.toLowerCase()));
  const keptSet = lower(kept);
  return [...kept, ...edited.filter((n) => !keptSet.has(n.toLowerCase()))];
}
