import type { Label } from "./api-types.js";
import type { GmailApi } from "./gmail.js";

const MAX_LABELS = 200;
const MAX_NAME = 225;

/** Validates a request body of the form { names: string[] }. */
export function parseLabelNames(input: unknown): string[] | string {
  const names = (input as { names?: unknown } | null)?.names;
  if (!Array.isArray(names) || names.length > MAX_LABELS) {
    return "invalid label list";
  }
  const out = new Map<string, string>();
  for (const raw of names) {
    if (typeof raw !== "string") return "invalid label list";
    const name = raw.trim();
    if (!name) continue;
    if (name.length > MAX_NAME || /[\x00-\x1f\x7f]/.test(name)) {
      return `Invalid label: ${name.slice(0, 40)}`;
    }
    out.set(name.toLowerCase(), name);
  }
  return [...out.values()];
}

/** Validates a request body of the form { add: string[], remove: string[] } of label IDs. */
export function parseLabelChange(
  input: unknown,
): { add: string[]; remove: string[] } | string {
  const o = input as { add?: unknown; remove?: unknown } | null;
  const ids = (v: unknown) =>
    Array.isArray(v) &&
    v.length <= MAX_LABELS &&
    v.every((id) => typeof id === "string" && /^[\w-]{1,200}$/.test(id))
      ? (v as string[])
      : undefined;
  const add = ids(o?.add);
  const remove = ids(o?.remove);
  if (!add || !remove || add.some((id) => remove.includes(id))) {
    return "invalid label change";
  }
  return { add, remove };
}

/**
 * Makes `names` the thread's user labels, creating labels that don't exist yet.
 * System labels (Inbox, Starred, …) are left as they are.
 */
export async function setThreadLabels(
  gmail: Pick<
    GmailApi,
    "labels" | "createLabel" | "threadLabelIds" | "modifyThreadLabels"
  >,
  threadId: string,
  names: string[],
): Promise<{ labelIds: string[]; created: Label[] } | { error: string }> {
  const [all, current] = await Promise.all([
    gmail.labels(),
    gmail.threadLabelIds(threadId),
  ]);
  const userByName = new Map(
    all.filter((l) => l.type === "user").map((l) => [l.name.toLowerCase(), l]),
  );
  const systemNames = new Set(
    all.filter((l) => l.type === "system").map((l) => l.name.toLowerCase()),
  );
  const reserved = names.filter(
    (n) => !userByName.has(n.toLowerCase()) && systemNames.has(n.toLowerCase()),
  );
  if (reserved.length) {
    return {
      error: `System labels can't be edited here: ${reserved.join(", ")}`,
    };
  }

  const created: Label[] = [];
  const desired = new Set<string>();
  for (const name of names) {
    let label = userByName.get(name.toLowerCase());
    if (!label) {
      label = await gmail.createLabel(name);
      userByName.set(name.toLowerCase(), label);
      created.push(label);
    }
    desired.add(label.id);
  }

  const userIds = new Set([...userByName.values()].map((l) => l.id));
  const currentSet = new Set(current);
  const add = [...desired].filter((id) => !currentSet.has(id));
  const remove = current.filter((id) => userIds.has(id) && !desired.has(id));
  if (add.length || remove.length) {
    await gmail.modifyThreadLabels(threadId, add, remove);
  }
  return {
    labelIds: [...current.filter((id) => !remove.includes(id)), ...add],
    created,
  };
}
