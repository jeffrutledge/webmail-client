import { crc32, deflateSync } from "node:zlib";
import type { Deps } from "./app.js";
import type {
  Label,
  MessageView,
  ThreadDetail,
  ThreadPage,
} from "./api-types.js";
import { GMAIL_SCOPE } from "./auth.js";
import type { PeopleApi } from "./contacts.js";
import type { GmailApi, ListThreadsOptions } from "./gmail.js";

const PEOPLE = [
  "Ada Lovelace <ada@example.com>",
  "Grace Hopper <grace@example.com>",
  "Alan Turing <alan@example.com>",
  "Katherine Johnson <katherine@example.com>",
  "Linus Torvalds <linus@example.com>",
];
const ME = "Me <me@example.com>";
const TOPICS = [
  "Lunch on Friday?",
  "Quarterly report draft",
  "Re: build is broken again",
  "Trip photos",
  "Invoice #4821",
  "Book club: next pick",
];
const PAGE_SIZE = 25;
const THREAD_COUNT = 60;

function solidPng(
  width: number,
  height: number,
  rgb: [number, number, number],
) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.from([
    0,
    ...Array.from({ length: width }, () => rgb).flat(),
  ]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const INLINE_LOGO = solidPng(120, 40, [11, 87, 208]);

const IMAGE_DEMO_HTML = `
  <p>This message has an inline image, which always shows:</p>
  <p><img src="cid:logo@demo" alt="inline logo"></p>
  <p>…and remote content, which is blocked until you allow it:</p>
  <p><img src="https://images.example.invalid/photo.png" alt="remote photo" width="200" height="100"></p>
  <div style="background-image: url(https://images.example.invalid/bg.png); padding: 8px">styled div</div>
  <img src="https://tracker.example.invalid/open.gif" width="1" height="1">`;

const LABELS: Label[] = [
  { id: "INBOX", name: "INBOX", type: "system" },
  { id: "STARRED", name: "STARRED", type: "system" },
  { id: "IMPORTANT", name: "IMPORTANT", type: "system" },
  { id: "SENT", name: "SENT", type: "system" },
  { id: "DRAFT", name: "DRAFT", type: "system" },
  { id: "SPAM", name: "SPAM", type: "system" },
  { id: "TRASH", name: "TRASH", type: "system" },
  { id: "UNREAD", name: "UNREAD", type: "system" },
  { id: "CATEGORY_SOCIAL", name: "CATEGORY_SOCIAL", type: "system" },
  { id: "CATEGORY_UPDATES", name: "CATEGORY_UPDATES", type: "system" },
  { id: "Label_1", name: "Receipts", type: "user" },
  { id: "Label_2", name: "Travel", type: "user" },
  { id: "Label_3", name: "Work", type: "user" },
  { id: "Label_4", name: "Work/Hiring", type: "user" },
  { id: "Label_5", name: "Work/Projects/Apollo", type: "user" },
  { id: "Label_6", name: "Family", type: "user" },
];

function buildThread(i: number): ThreadDetail {
  const id = `demo-thread-${i}`;
  const subject = `${TOPICS[i % TOPICS.length]} (${i + 1})`;
  const count = (i % 4) + 1;
  const base = Date.now() - i * 5 * 60 * 60 * 1000;
  const messages: MessageView[] = Array.from({ length: count }, (_, j) => {
    const from = j % 2 === 0 ? PEOPLE[i % PEOPLE.length]! : ME;
    const text = `Message ${j + 1} of ${count} in thread ${i + 1}.\n\n${"Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(20)}`;
    return {
      id: `${id}-m${j}`,
      threadId: id,
      labelIds: [
        ...(from === ME ? ["SENT"] : ["INBOX"]),
        ...(i % 3 === 0 && j === count - 1 ? ["UNREAD"] : []),
        ...LABELS.flatMap((l, k) =>
          l.type === "user" && i % (k + 2) === 0 ? [l.id] : [],
        ),
      ],
      from,
      replyTo: "",
      to: from === ME ? PEOPLE[i % PEOPLE.length]! : ME,
      cc: "",
      subject: j === 0 ? subject : `Re: ${subject}`,
      date: new Date(base - (count - j) * 30 * 60 * 1000).toISOString(),
      snippet: `Message ${j + 1} of ${count} in thread ${i + 1} &amp; more…`,
      messageId: `<${id}-m${j}@example.com>`,
      references: "",
      ...(i === 0
        ? { html: IMAGE_DEMO_HTML }
        : i % 2 === 0
          ? {
              html: `<h2>Hello from thread ${i + 1}</h2><p>${text.replace(/\n/g, "<br>")}</p><p><a href="https://example.com">A link</a></p>`,
            }
          : { text }),
      attachments:
        i === 0
          ? [
              {
                filename: "logo.png",
                mimeType: "image/png",
                size: INLINE_LOGO.length,
                attachmentId: "logo",
                contentId: "logo@demo",
              },
              {
                filename: "notes.txt",
                mimeType: "text/plain",
                size: 26,
                attachmentId: "part:3",
                contentId: "notes@demo",
              },
            ]
          : i % 5 === 0
            ? [
                {
                  filename: "report.pdf",
                  mimeType: "application/pdf",
                  size: 12345,
                  attachmentId: "att",
                },
              ]
            : [],
    };
  });
  return { id, messages };
}

const THREADS = Array.from({ length: THREAD_COUNT }, (_, i) => buildThread(i));

function inLabel(t: ThreadDetail, labelId: string): boolean {
  return t.messages.some((m) => m.labelIds.includes(labelId));
}

function matches(t: ThreadDetail, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const text = t.messages
    .map((m) => `${m.subject} ${m.from} ${m.to} ${m.text ?? m.html ?? ""}`)
    .join(" ")
    .toLowerCase();
  return words.every((w) => text.includes(w));
}

export const demoPeople: PeopleApi = {
  contacts: async () => ({
    saved: [
      { name: "Ada Lovelace", email: "ada@example.com" },
      { name: "Barbara Liskov", email: "barbara@example.com" },
      { name: "Edsger Dijkstra", email: "edsger@example.com" },
    ],
    other: [
      { name: "Donald Knuth", email: "knuth@example.com" },
      { name: "", email: "no-reply@example.com" },
    ],
  }),
};

export class DemoGmail implements GmailApi {
  private drafts = new Map<string, string>();
  private draftCount = 0;

  async labels(): Promise<Label[]> {
    return LABELS;
  }

  async listThreads({
    labelId,
    q,
    pageToken,
  }: ListThreadsOptions): Promise<ThreadPage> {
    const all = THREADS.filter(
      (t) => (!labelId || inLabel(t, labelId)) && (!q || matches(t, q)),
    );
    const start = Number(pageToken ?? 0);
    const slice = all.slice(start, start + PAGE_SIZE);
    const next = start + PAGE_SIZE;
    return {
      threads: slice.map((t) => {
        const last = t.messages.at(-1)!;
        return {
          id: t.id,
          subject: t.messages[0]!.subject,
          from: t.messages.map((m) => m.from),
          date: last.date,
          snippet: last.snippet,
          unread: t.messages.some((m) => m.labelIds.includes("UNREAD")),
          messageCount: t.messages.length,
          labelIds: [...new Set(t.messages.flatMap((m) => m.labelIds))],
        };
      }),
      ...(next < all.length ? { nextPageToken: String(next) } : {}),
    };
  }

  async getThread(id: string): Promise<ThreadDetail> {
    const thread = THREADS.find((t) => t.id === id);
    if (!thread) throw Object.assign(new Error("not found"), { status: 404 });
    return thread;
  }

  async getMessage(id: string): Promise<MessageView> {
    const message = THREADS.flatMap((t) => t.messages).find((m) => m.id === id);
    if (!message) throw Object.assign(new Error("not found"), { status: 404 });
    return message;
  }

  async profile() {
    return { email: "me@example.com" };
  }

  async attachment(_messageId: string, id: string): Promise<Uint8Array> {
    if (id === "logo") return INLINE_LOGO;
    return new TextEncoder().encode(`demo attachment ${id}\n`);
  }

  async messageHeaders(q: string, max: number) {
    const messages = THREADS.flatMap((t) => t.messages);
    const sent = q.includes("in:sent") && !q.includes("-in:sent");
    return messages
      .filter((m) => (m.from === ME) === sent)
      .slice(0, max)
      .map((m) => ({ from: m.from, to: m.to, cc: m.cc }));
  }

  async threadLabelIds(id: string) {
    const thread = await this.getThread(id);
    return [...new Set(thread.messages.flatMap((m) => m.labelIds))];
  }

  async modifyThreadLabels(id: string, add: string[], remove: string[]) {
    const thread = await this.getThread(id);
    for (const m of thread.messages) {
      m.labelIds = [
        ...m.labelIds.filter((l) => !remove.includes(l) && !add.includes(l)),
        ...add,
      ];
    }
    console.log(`demo: ${id} +[${add}] -[${remove}]`);
  }

  async createLabel(name: string) {
    const label: Label = {
      id: `Label_${LABELS.length + 1}`,
      name,
      type: "user",
    };
    LABELS.push(label);
    console.log(`demo: created label ${name}`);
    return label;
  }

  async createDraft(raw: string) {
    const id = `demo-draft-${++this.draftCount}`;
    this.drafts.set(id, raw);
    console.log(`demo: created ${id}`);
    return { id };
  }

  async updateDraft(id: string, raw: string) {
    if (!this.drafts.has(id)) {
      throw Object.assign(new Error("not found"), { status: 404 });
    }
    this.drafts.set(id, raw);
    console.log(`demo: updated ${id}`);
  }

  async deleteDraft(id: string) {
    this.drafts.delete(id);
    console.log(`demo: deleted ${id}`);
  }

  async sendDraft(id: string) {
    const raw = this.drafts.get(id);
    if (raw === undefined) {
      throw Object.assign(new Error("not found"), { status: 404 });
    }
    this.drafts.delete(id);
    console.log(`demo: sent ${id}:\n${Buffer.from(raw, "base64url")}`);
  }

  async sendMessage(raw: string) {
    console.log(`demo: sent:\n${Buffer.from(raw, "base64url")}`);
  }
}

export function demoOAuth(appOrigin: string): Deps["oauth"] {
  return {
    generateAuthUrl: (opts) =>
      `${appOrigin}/auth/callback?code=demo&state=${encodeURIComponent(String(opts?.state))}`,
    getToken: (async () => ({
      tokens: {
        refresh_token: "demo",
        access_token: "demo",
        scope: GMAIL_SCOPE,
      },
    })) as unknown as Deps["oauth"]["getToken"],
    setCredentials: () => {},
  };
}
