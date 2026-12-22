import type { Label, ThreadDetail, ThreadPage } from "./types.ts";

export class AuthError extends Error {}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (res.status === 401) throw new AuthError();
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

export const api = {
  labels: () => getJson<Label[]>("/api/labels"),
  threads: (labelId: string, pageToken?: string) => {
    const params = new URLSearchParams({ labelId });
    if (pageToken) params.set("pageToken", pageToken);
    return getJson<ThreadPage>(`/api/threads?${params}`);
  },
  thread: (id: string) =>
    getJson<ThreadDetail>(`/api/threads/${encodeURIComponent(id)}`),
  logout: () => fetch("/auth/logout", { method: "POST" }),
};
