import type { OAuth2Client } from "google-auth-library";
import type {
  Label,
  MessageView,
  Profile,
  ThreadDetail,
  ThreadPage,
} from "./api-types.js";
import type { GmailLabel, GmailMessage, GmailThread } from "./gmail-types.js";
import { toMessageView, toThreadSummary } from "./mime.js";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
const UPLOAD_BASE = "https://gmail.googleapis.com/upload/gmail/v1/users/me";
/** Larger messages (e.g. forwards with attachments) go through the upload endpoint. */
const UPLOAD_THRESHOLD = 4 * 1024 * 1024;
const SUMMARY_HEADERS = ["Subject", "From", "To", "Date"];

export interface ListThreadsOptions {
  labelId?: string;
  q?: string;
  pageToken?: string;
}

export interface GmailApi {
  labels(): Promise<Label[]>;
  listThreads(opts: ListThreadsOptions): Promise<ThreadPage>;
  getThread(id: string): Promise<ThreadDetail>;
  getMessage(id: string): Promise<MessageView>;
  profile(): Promise<Profile>;
  attachment(messageId: string, attachmentId: string): Promise<Uint8Array>;
  /** Up to `max` messages matching `q`, as maps of the requested headers. */
  messageHeaders(
    q: string,
    max: number,
    headers: string[],
  ): Promise<Record<string, string>[]>;
  createDraft(raw: string, threadId?: string): Promise<{ id: string }>;
  updateDraft(id: string, raw: string, threadId?: string): Promise<void>;
  deleteDraft(id: string): Promise<void>;
  sendDraft(id: string): Promise<void>;
  sendMessage(raw: string, threadId?: string): Promise<void>;
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

export class Gmail implements GmailApi {
  constructor(private auth: OAuth2Client) {}

  private async get<T>(
    path: string,
    params: [string, string | undefined][] = [],
  ): Promise<T> {
    const search = new URLSearchParams();
    for (const [k, v] of params) if (v !== undefined) search.append(k, v);
    const qs = search.size ? `?${search}` : "";
    const res = await this.auth.request<T>({ url: `${BASE}${path}${qs}` });
    return res.data;
  }

  private async call<T>(
    method: "POST" | "PUT" | "DELETE",
    path: string,
    data?: unknown,
  ): Promise<T> {
    const res = await this.auth.request<T>({
      url: `${BASE}${path}`,
      method,
      ...(data === undefined ? {} : { data }),
    });
    return res.data;
  }

  async labels() {
    const res = await this.get<{ labels?: GmailLabel[] }>("/labels");
    return (res.labels ?? []).map(({ id, name, type }) => ({ id, name, type }));
  }

  async listThreads({
    labelId,
    q,
    pageToken,
  }: ListThreadsOptions): Promise<ThreadPage> {
    const res = await this.get<{
      threads?: { id: string }[];
      nextPageToken?: string;
    }>("/threads", [
      ["maxResults", "50"],
      ["labelIds", labelId],
      ["q", q],
      ["pageToken", pageToken],
    ]);
    const threads = await mapLimit(res.threads ?? [], 10, (t) =>
      this.get<GmailThread>(`/threads/${encodeURIComponent(t.id)}`, [
        ["format", "metadata"],
        ...SUMMARY_HEADERS.map((h): [string, string] => ["metadataHeaders", h]),
      ]),
    );
    return {
      threads: threads.map(toThreadSummary),
      ...(res.nextPageToken ? { nextPageToken: res.nextPageToken } : {}),
    };
  }

  async getThread(id: string) {
    const t = await this.get<GmailThread>(
      `/threads/${encodeURIComponent(id)}`,
      [["format", "full"]],
    );
    return { id: t.id, messages: (t.messages ?? []).map(toMessageView) };
  }

  async getMessage(id: string) {
    return toMessageView(
      await this.get<GmailMessage>(`/messages/${encodeURIComponent(id)}`, [
        ["format", "full"],
      ]),
    );
  }

  async profile() {
    const res = await this.get<{ emailAddress: string }>("/profile");
    return { email: res.emailAddress };
  }

  async attachment(messageId: string, attachmentId: string) {
    const res = await this.get<{ data: string }>(
      `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    );
    return Buffer.from(res.data, "base64url");
  }

  async messageHeaders(q: string, max: number, headers: string[]) {
    const ids: string[] = [];
    let pageToken: string | undefined;
    do {
      const res = await this.get<{
        messages?: { id: string }[];
        nextPageToken?: string;
      }>("/messages", [
        ["q", q],
        ["maxResults", String(Math.min(500, max - ids.length))],
        ["pageToken", pageToken],
      ]);
      ids.push(...(res.messages ?? []).map((m) => m.id));
      pageToken = res.nextPageToken;
    } while (pageToken && ids.length < max);

    const messages = await mapLimit(ids, 10, (id) =>
      this.get<GmailMessage>(`/messages/${encodeURIComponent(id)}`, [
        ["format", "metadata"],
        ...headers.map((h): [string, string] => ["metadataHeaders", h]),
      ]),
    );
    return messages.map((m) =>
      Object.fromEntries(
        (m.payload?.headers ?? []).map((h) => [h.name.toLowerCase(), h.value]),
      ),
    );
  }

  private async upload<T>(
    method: "POST" | "PUT",
    path: string,
    raw: string,
    metadata: unknown,
  ): Promise<T> {
    const boundary = `upload_${Date.now().toString(36)}`;
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
          `--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`,
      ),
      Buffer.from(raw, "base64url"),
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const res = await this.auth.request<T>({
      url: `${UPLOAD_BASE}${path}?uploadType=multipart`,
      method,
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      data: body,
    });
    return res.data;
  }

  async createDraft(raw: string, threadId?: string) {
    const res =
      raw.length > UPLOAD_THRESHOLD
        ? await this.upload<{ id: string }>("POST", "/drafts", raw, {
            message: { threadId },
          })
        : await this.call<{ id: string }>("POST", "/drafts", {
            message: { raw, threadId },
          });
    return { id: res.id };
  }

  async updateDraft(id: string, raw: string, threadId?: string) {
    const path = `/drafts/${encodeURIComponent(id)}`;
    if (raw.length > UPLOAD_THRESHOLD) {
      await this.upload("PUT", path, raw, { id, message: { threadId } });
    } else {
      await this.call("PUT", path, { message: { raw, threadId } });
    }
  }

  async deleteDraft(id: string) {
    await this.call("DELETE", `/drafts/${encodeURIComponent(id)}`);
  }

  async sendDraft(id: string) {
    await this.call("POST", "/drafts/send", { id });
  }

  async sendMessage(raw: string, threadId?: string) {
    if (raw.length > UPLOAD_THRESHOLD) {
      await this.upload("POST", "/messages/send", raw, { threadId });
    } else {
      await this.call("POST", "/messages/send", { raw, threadId });
    }
  }
}
