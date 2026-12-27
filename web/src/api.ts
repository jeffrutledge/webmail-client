import type {
  CancelledSend,
  Contact,
  Label,
  OpenedDraft,
  OutboxEntry,
  OutgoingMessage,
  Profile,
  SavedDraft,
  ThreadDetail,
  ThreadPage,
  Upload,
} from "./types.ts";

export class AuthError extends Error {}

/** A label, a search, or (empty) all mail except spam and trash. */
export type ThreadQuery =
  { labelId: string } | { q: string } | Record<string, never>;

async function request<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<T> {
  return parse<T>(
    await fetch(path, {
      method,
      ...(body === undefined
        ? {}
        : {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
    }),
  );
}

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 401) throw new AuthError();
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `${res.status} ${res.statusText}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const inFlight = new Map<string, Promise<unknown>>();

/** Identical GETs already in flight share one request (React runs effects twice in dev). */
function getJson<T>(path: string): Promise<T> {
  const pending = inFlight.get(path);
  if (pending) return pending as Promise<T>;
  const p = request<T>("GET", path).finally(() => inFlight.delete(path));
  inFlight.set(path, p);
  return p;
}

const trustedSenderPath = (address: string) =>
  `/api/trusted-senders/${encodeURIComponent(address)}`;
const draftPath = (id: string) => `/api/drafts/${encodeURIComponent(id)}`;

export const api = {
  labels: () => getJson<Label[]>("/api/labels"),
  threads: (query: ThreadQuery, pageToken?: string) => {
    const params = new URLSearchParams(query);
    if (pageToken) params.set("pageToken", pageToken);
    return getJson<ThreadPage>(`/api/threads?${params}`);
  },
  thread: (id: string) =>
    getJson<ThreadDetail>(`/api/threads/${encodeURIComponent(id)}`),
  trustedSenders: () => getJson<string[]>("/api/trusted-senders"),
  trustSender: (address: string) =>
    request<void>("PUT", trustedSenderPath(address)),
  untrustSender: (address: string) =>
    request<void>("DELETE", trustedSenderPath(address)),
  contacts: () => getJson<Contact[]>("/api/contacts"),
  profile: () => getJson<Profile>("/api/profile"),
  createDraft: (msg: OutgoingMessage) =>
    request<SavedDraft>("POST", "/api/drafts", msg),
  updateDraft: (id: string, msg: OutgoingMessage) =>
    request<{ messageId: string }>("PUT", draftPath(id), msg),
  openDraft: (messageId: string) =>
    request<OpenedDraft>(
      "GET",
      `/api/messages/${encodeURIComponent(messageId)}/draft`,
    ),
  deleteDraft: (id: string) => request<void>("DELETE", draftPath(id)),
  setThreadLabels: (id: string, names: string[]) =>
    request<{ labelIds: string[]; created: Label[] }>(
      "PUT",
      `/api/threads/${encodeURIComponent(id)}/labels`,
      { names },
    ),
  changeThreadLabels: (id: string, add: string[], remove: string[]) =>
    request<void>("PATCH", `/api/threads/${encodeURIComponent(id)}/labels`, {
      add,
      remove,
    }),
  threadAction: (id: string, action: "archive" | "read" | "unread") =>
    request<void>("POST", `/api/threads/${encodeURIComponent(id)}/${action}`),
  send: (msg: OutgoingMessage & { draftId?: string }) =>
    request<OutboxEntry>("POST", "/api/send", msg),
  outbox: () => request<OutboxEntry[]>("GET", "/api/outbox"),
  stopSend: (id: string) =>
    request<CancelledSend>("DELETE", `/api/outbox/${encodeURIComponent(id)}`),
  sendNow: (id: string) =>
    request<void>("POST", `/api/outbox/${encodeURIComponent(id)}/send`),
  upload: async (file: File) =>
    parse<Upload>(
      await fetch(`/api/uploads?name=${encodeURIComponent(file.name)}`, {
        method: "POST",
        headers: {
          "content-type": file.type || "application/octet-stream",
        },
        body: file,
      }),
    ),
  logout: () => fetch("/auth/logout", { method: "POST" }),
};
