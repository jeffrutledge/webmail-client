import type { OAuth2Client } from "google-auth-library";
import type {
  Label,
  MessageView,
  Profile,
  SavedDraft,
  ThreadDetail,
  ThreadPage,
  ThreadSummary,
} from "./api-types.js";
import type {
  GmailDraft,
  GmailLabel,
  GmailMessage,
  GmailThread,
} from "./gmail-types.js";
import {
  findPart,
  header,
  PART_PREFIX,
  toMessageView,
  toThreadSummary,
} from "./mime.js";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
const UPLOAD_BASE = "https://gmail.googleapis.com/upload/gmail/v1/users/me";
/** Larger messages (e.g. forwards with attachments) go through the upload endpoint. */
const UPLOAD_THRESHOLD = 4 * 1024 * 1024;
const SUMMARY_HEADERS = ["Subject", "From", "To", "Date"];
const MAX_RETRIES = 3;
const SUMMARY_CACHE_SIZE = 5000;

const RATE_LIMIT_REASON =
  /rateLimitExceeded|userRateLimitExceeded|quotaExceeded|RATE_LIMIT_EXCEEDED|Quota exceeded/;

/** The error message Gmail sent with a failed request, if any. */
export function gmailMessage(err: unknown): string | undefined {
  const e = err as { response?: { data?: { error?: { message?: unknown } } } };
  const message = e?.response?.data?.error?.message;
  return typeof message === "string" ? message : undefined;
}

export function isRateLimited(err: unknown): boolean {
  const e = err as {
    status?: number;
    message?: unknown;
    response?: { status?: number; data?: unknown };
  };
  const status = e?.response?.status ?? e?.status;
  if (status === 429) return true;
  if (status !== 403) return false;
  return RATE_LIMIT_REASON.test(
    `${String(e.message ?? "")} ${JSON.stringify(e.response?.data ?? "")}`,
  );
}

/** A Gmail draft, with the headers that `MessageView` leaves out. */
export interface DraftMessage {
  id: string;
  message: MessageView;
  bcc: string;
  inReplyTo: string;
}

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
  createDraft(raw: string, threadId?: string): Promise<SavedDraft>;
  /** Gmail gives the draft a new message each time; returns its id. */
  updateDraft(
    id: string,
    raw: string,
    threadId?: string,
  ): Promise<{ messageId: string }>;
  /** The draft whose current message is `messageId`. */
  findDraft(messageId: string): Promise<DraftMessage | undefined>;
  deleteDraft(id: string): Promise<void>;
  sendDraft(id: string): Promise<void>;
  threadLabelIds(id: string): Promise<string[]>;
  modifyThreadLabels(
    id: string,
    add: string[],
    remove: string[],
  ): Promise<void>;
  createLabel(name: string): Promise<Label>;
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
  private summaries = new Map<
    string,
    { historyId: string; summary: ThreadSummary }
  >();

  constructor(
    private auth: Pick<OAuth2Client, "request">,
    private retryDelayMs = 1000,
  ) {}

  private async request<T>(
    opts: Parameters<OAuth2Client["request"]>[0],
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return (await this.auth.request<T>(opts)).data;
      } catch (err) {
        if (attempt >= MAX_RETRIES || !isRateLimited(err)) throw err;
        const delay = this.retryDelayMs * 2 ** attempt * (1 + Math.random());
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }

  private async get<T>(
    path: string,
    params: [string, string | undefined][] = [],
  ): Promise<T> {
    const search = new URLSearchParams();
    for (const [k, v] of params) if (v !== undefined) search.append(k, v);
    const qs = search.size ? `?${search}` : "";
    return this.request<T>({ url: `${BASE}${path}${qs}` });
  }

  private async call<T>(
    method: "POST" | "PUT" | "DELETE",
    path: string,
    data?: unknown,
  ): Promise<T> {
    return this.request<T>({
      url: `${BASE}${path}`,
      method,
      ...(data === undefined ? {} : { data }),
    });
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
      threads?: { id: string; historyId?: string }[];
      nextPageToken?: string;
    }>("/threads", [
      ["maxResults", "50"],
      ["labelIds", labelId],
      [
        "includeSpamTrash",
        labelId === "SPAM" || labelId === "TRASH" ? "true" : undefined,
      ],
      ["q", q],
      ["pageToken", pageToken],
    ]);
    const threads = await mapLimit(res.threads ?? [], 10, async (t) => {
      const cached = this.summaries.get(t.id);
      if (cached && t.historyId && cached.historyId === t.historyId) {
        return cached.summary;
      }
      const summary = toThreadSummary(
        await this.get<GmailThread>(`/threads/${encodeURIComponent(t.id)}`, [
          ["format", "metadata"],
          ...SUMMARY_HEADERS.map((h): [string, string] => [
            "metadataHeaders",
            h,
          ]),
        ]),
      );
      if (t.historyId) {
        this.summaries.delete(t.id);
        this.summaries.set(t.id, { historyId: t.historyId, summary });
        if (this.summaries.size > SUMMARY_CACHE_SIZE) {
          this.summaries.delete(this.summaries.keys().next().value!);
        }
      }
      return summary;
    });
    return {
      threads,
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

  async threadLabelIds(id: string) {
    const t = await this.get<GmailThread>(
      `/threads/${encodeURIComponent(id)}`,
      [["format", "minimal"]],
    );
    return [...new Set((t.messages ?? []).flatMap((m) => m.labelIds ?? []))];
  }

  async modifyThreadLabels(id: string, add: string[], remove: string[]) {
    await this.call("POST", `/threads/${encodeURIComponent(id)}/modify`, {
      addLabelIds: add,
      removeLabelIds: remove,
    });
  }

  async createLabel(name: string) {
    const l = await this.call<GmailLabel>("POST", "/labels", {
      name,
      labelListVisibility: "labelShow",
      messageListVisibility: "show",
    });
    return { id: l.id, name: l.name, type: l.type };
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
    if (attachmentId.startsWith(PART_PREFIX)) {
      const message = await this.get<GmailMessage>(
        `/messages/${encodeURIComponent(messageId)}`,
        [["format", "full"]],
      );
      const data = findPart(
        message.payload,
        attachmentId.slice(PART_PREFIX.length),
      )?.body?.data;
      if (data === undefined) {
        throw Object.assign(new Error("attachment not found"), {
          response: { status: 404 },
        });
      }
      return Buffer.from(data, "base64url");
    }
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

    const messages = await mapLimit(ids, 4, (id) =>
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
    return this.request<T>({
      url: `${UPLOAD_BASE}${path}?uploadType=multipart`,
      method,
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      data: body,
    });
  }

  async createDraft(raw: string, threadId?: string) {
    const res =
      raw.length > UPLOAD_THRESHOLD
        ? await this.upload<GmailDraft>("POST", "/drafts", raw, {
            message: { threadId },
          })
        : await this.call<GmailDraft>("POST", "/drafts", {
            message: { raw, threadId },
          });
    return { id: res.id, messageId: res.message.id };
  }

  async updateDraft(id: string, raw: string, threadId?: string) {
    const path = `/drafts/${encodeURIComponent(id)}`;
    const res =
      raw.length > UPLOAD_THRESHOLD
        ? await this.upload<GmailDraft>("PUT", path, raw, {
            id,
            message: { threadId },
          })
        : await this.call<GmailDraft>("PUT", path, {
            message: { raw, threadId },
          });
    return { messageId: res.message.id };
  }

  async findDraft(messageId: string) {
    let pageToken: string | undefined;
    do {
      const res = await this.get<{
        drafts?: GmailDraft[];
        nextPageToken?: string;
      }>("/drafts", [
        ["maxResults", "500"],
        ["pageToken", pageToken],
      ]);
      const hit = res.drafts?.find((d) => d.message.id === messageId);
      if (hit) {
        const d = await this.get<GmailDraft>(
          `/drafts/${encodeURIComponent(hit.id)}`,
          [["format", "full"]],
        );
        return {
          id: d.id,
          message: toMessageView(d.message),
          bcc: header(d.message.payload, "Bcc"),
          inReplyTo: header(d.message.payload, "In-Reply-To"),
        };
      }
      pageToken = res.nextPageToken;
    } while (pageToken);
    return undefined;
  }

  async deleteDraft(id: string) {
    await this.call("DELETE", `/drafts/${encodeURIComponent(id)}`);
  }

  async sendDraft(id: string) {
    await this.call("POST", "/drafts/send", { id });
  }
}
