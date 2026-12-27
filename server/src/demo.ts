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
import type { DraftMessage, GmailApi, ListThreadsOptions } from "./gmail.js";

const PEOPLE = [
  "Ada Lovelace <ada@example.com>",
  "Grace Hopper <grace@example.com>",
  "Alan Turing <alan@example.com>",
  "Katherine Johnson <katherine@example.com>",
  "Linus Torvalds <linus@example.com>",
];
const ME = "Me <me@example.com>";
/** Each topic's messages alternate between a correspondent and me. */
const TOPICS: { subject: string; lines: string[] }[] = [
  {
    subject: "Photos from the offsite",
    lines: [
      "Here are a few shots from last week. The group photo turned out great!",
      "These are fantastic, thank you! Can you share the full album?",
      "Sure, I'll put them all in the shared folder tonight.",
      "Perfect, thanks again.",
    ],
  },
  {
    subject: "Quarterly report draft",
    lines: [
      "I've attached the first draft of the Q4 report. Could you look over the numbers in section 3 before Thursday?",
      "Looks good overall. The churn figure in table 2 seems off: I think it's using November's data.",
      "Good catch, fixed. I also tightened up the summary.",
      "Great, ship it.",
    ],
  },
  {
    subject: "Re: build is broken again",
    lines: [
      "CI has been red since this morning. Looks like the integration tests time out on the new runner.",
      "I bumped the timeout and pinned the runner image. Can you retry?",
      "Green now. Thanks for the quick fix!",
      "No problem. I'll open an issue to find the real cause.",
    ],
  },
  {
    subject: "Lunch on Friday?",
    lines: [
      "Want to grab lunch on Friday? There's a new ramen place near the office.",
      "I'm in! Noon works for me.",
      "Great, I'll book a table for two.",
      "See you there.",
    ],
  },
  {
    subject: "Invoice #4821",
    lines: [
      "Please find attached invoice #4821 for December. Payment is due within 30 days.",
      "Thanks, received. I'll process it this week.",
      "Much appreciated.",
      "Paid today; you should see it in two or three business days.",
    ],
  },
  {
    subject: "Book club: next pick",
    lines: [
      "Time to choose the next book! Nominations so far: Piranesi, The Dispossessed and Project Hail Mary.",
      "My vote goes to The Dispossessed.",
      "That makes three votes for The Dispossessed. We'll meet on the 15th.",
      "Looking forward to it!",
    ],
  },
  {
    subject: "Interview loop for Friday",
    lines: [
      "We have a strong candidate for the backend role. Can you take the system design interview at 2pm on Friday?",
      "Yes, put me down for 2pm. Any focus areas?",
      "Mostly distributed caching; their background is in ad serving.",
      "Got it, I'll prepare some questions.",
    ],
  },
  {
    subject: "Flight confirmation: SFO → BOS",
    lines: [
      "Your trip is confirmed. Departure: Jan 14, 8:05 AM from SFO, seat 21C.",
      "Could you change my seat to a window?",
      "Done: you're now in seat 18A.",
      "Thanks!",
    ],
  },
  {
    subject: "Apollo: design review notes",
    lines: [
      "Notes from today's review: we agreed on the event-sourced approach and will revisit storage costs in January.",
      "Thanks for writing these up. I'll draft the migration plan.",
      "Sounds good. Let's sync on Tuesday.",
      "Tuesday works.",
    ],
  },
  {
    subject: "Holiday plans",
    lines: [
      "Are you coming home for the holidays? Mom wants to know how many to cook for.",
      "Yes! Arriving on the 23rd, staying through New Year's.",
      "Wonderful, I'll let her know.",
      "Can't wait to see everyone.",
    ],
  },
];
const SPAM_TOPIC = {
  subject: "Congratulations! You've won a $500 gift card",
  lines: [
    "Claim your reward now by confirming your details at the link below.",
  ],
};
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
  <p>Here are a few shots from last week. The group photo turned out great!</p>
  <p>The attached image always shows:</p>
  <p><img src="cid:logo@demo" alt="inline logo"></p>
  <p>…but remote images are blocked until you allow them:</p>
  <p><img src="https://images.example.invalid/photo.png" alt="remote photo" width="200" height="100"></p>
  <div style="background-image: url(https://images.example.invalid/bg.png); padding: 8px">More in the shared album.</div>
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
  const spam = i % 13 === 12;
  const topic = spam ? SPAM_TOPIC : TOPICS[i % TOPICS.length]!;
  const subject = topic.subject;
  const count = spam ? 1 : (i % 4) + 1;
  const base = Date.now() - i * 5 * 60 * 60 * 1000;
  const messages: MessageView[] = Array.from({ length: count }, (_, j) => {
    const from = j % 2 === 0 ? PEOPLE[i % PEOPLE.length]! : ME;
    const line = topic.lines[j]!;
    const text = from === ME ? line : `${line}\n\n${from.replace(/ .*/, "")}`;
    return {
      id: `${id}-m${j}`,
      threadId: id,
      labelIds: [
        ...(spam
          ? ["SPAM"]
          : from !== ME
            ? ["INBOX"]
            : i % 10 === 7 && j === count - 1
              ? ["DRAFT"]
              : ["SENT"]),
        ...(i % 3 === 0 && j === count - 1 ? ["UNREAD"] : []),
        ...LABELS.flatMap((l, k) =>
          l.type === "user" && i % (k + 2) === 0 ? [l.id] : [],
        ),
      ],
      from,
      replyTo: "",
      to: from === ME ? PEOPLE[i % PEOPLE.length]! : ME,
      cc: "",
      subject:
        j === 0 || subject.startsWith("Re:") ? subject : `Re: ${subject}`,
      date: new Date(base - (count - j) * 30 * 60 * 1000).toISOString(),
      snippet: line,
      messageId: `<${id}-m${j}@example.com>`,
      references: "",
      ...(i === 0
        ? { html: IMAGE_DEMO_HTML }
        : i % 2 === 0
          ? {
              html: `<p>${text.replace(/\n/g, "<br>")}</p>`,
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
                size: 23,
                attachmentId: "part:3",
                contentId: "notes@demo",
              },
            ]
          : i % 5 === 0
            ? [
                {
                  filename: "report.pdf",
                  mimeType: "application/pdf",
                  size: 20,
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

/** Reads back the parts of a message built by `buildMime` that the demo shows. */
function parseDemoMime(raw: string) {
  const mime = Buffer.from(raw, "base64url").toString();
  const head = mime.slice(0, mime.indexOf("\r\n\r\n"));
  const headers = new Map<string, string>();
  for (const line of head.replace(/\r\n[ \t]/g, " ").split("\r\n")) {
    const i = line.indexOf(":");
    headers.set(
      line.slice(0, i).toLowerCase(),
      line
        .slice(i + 1)
        .trim()
        .replace(/=\?UTF-8\?B\?([^?]*)\?=\s*/g, (_, b: string) =>
          Buffer.from(b, "base64").toString(),
        ),
    );
  }
  const part = (type: string) => {
    const m = new RegExp(
      `Content-Type: ${type}; charset="UTF-8"\\r\\nContent-Transfer-Encoding: base64\\r\\n\\r\\n([A-Za-z0-9+/=\\r\\n]+)`,
    ).exec(mime);
    return m ? Buffer.from(m[1]!, "base64").toString() : undefined;
  };
  const attachments = [
    ...mime.matchAll(
      /Content-Type: ([^;\r\n]+);[^\r\n]*\r\nContent-Disposition: attachment; filename(?:="([^"]*)"|\*=UTF-8''([^\r\n]*))\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/g,
    ),
  ].map((m) => ({
    mimeType: m[1]!,
    filename: m[2] ?? decodeURIComponent(m[3]!),
    data: Buffer.from(m[4]!, "base64"),
  }));
  return {
    header: (name: string) => headers.get(name) ?? "",
    part,
    attachments,
  };
}

export class DemoGmail implements GmailApi {
  private drafts = new Map<string, Omit<DraftMessage, "id">>();
  private draftCount = 0;
  private versions = 0;
  private files = new Map<string, Uint8Array>();

  constructor() {
    for (const t of THREADS) {
      t.messages.forEach((m, j) => {
        if (!m.labelIds.includes("DRAFT")) return;
        this.drafts.set(`demo-draft-${++this.draftCount}`, {
          message: m,
          bcc: "",
          inReplyTo: t.messages[j - 1]?.messageId ?? "",
        });
      });
    }
  }

  private unlink(message: MessageView, dropEmpty: boolean) {
    const i = THREADS.findIndex((t) => t.id === message.threadId);
    const thread = THREADS[i];
    if (!thread) return;
    thread.messages = thread.messages.filter((m) => m.id !== message.id);
    if (dropEmpty && thread.messages.length === 0) THREADS.splice(i, 1);
  }

  private saveDraft(id: string, raw: string, threadId?: string) {
    const old = this.drafts.get(id);
    if (old) this.unlink(old.message, false);
    const { header, part, attachments } = parseDemoMime(raw);
    const wanted = threadId ?? old?.message.threadId;
    let thread = THREADS.find((t) => t.id === wanted);
    if (!thread) {
      thread = { id: `demo-thread-${id}`, messages: [] };
      THREADS.unshift(thread);
    }
    const messageId = `${id}-v${++this.versions}`;
    const text = part("text/plain") ?? "";
    const message: MessageView = {
      id: messageId,
      threadId: thread.id,
      labelIds: ["DRAFT"],
      from: ME,
      replyTo: "",
      to: header("to"),
      cc: header("cc"),
      subject: header("subject"),
      date: new Date().toISOString(),
      snippet: text.slice(0, 120).replace(/\s+/g, " "),
      messageId: `<${messageId}@example.com>`,
      references: header("references"),
      text,
      ...(part("text/html") ? { html: part("text/html")! } : {}),
      attachments: attachments.map((a, i) => {
        const attachmentId = `${messageId}-a${i}`;
        this.files.set(attachmentId, a.data);
        return {
          filename: a.filename,
          mimeType: a.mimeType,
          size: a.data.length,
          attachmentId,
        };
      }),
    };
    thread.messages.push(message);
    this.drafts.set(id, {
      message,
      bcc: header("bcc"),
      inReplyTo: header("in-reply-to"),
    });
    return { messageId };
  }

  async labels(): Promise<Label[]> {
    return LABELS;
  }

  async listThreads({
    labelId,
    q,
    pageToken,
  }: ListThreadsOptions): Promise<ThreadPage> {
    const all = THREADS.filter(
      (t) =>
        (labelId ? inLabel(t, labelId) : !inLabel(t, "SPAM")) &&
        (!q || matches(t, q)),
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
    const file = this.files.get(id);
    if (file) return file;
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

  async createDraft(raw: string, threadId?: string) {
    const id = `demo-draft-${++this.draftCount}`;
    console.log(`demo: created ${id}`);
    return { id, ...this.saveDraft(id, raw, threadId) };
  }

  async updateDraft(id: string, raw: string, threadId?: string) {
    if (!this.drafts.has(id)) {
      throw Object.assign(new Error("not found"), { status: 404 });
    }
    console.log(`demo: updated ${id}`);
    return this.saveDraft(id, raw, threadId);
  }

  async findDraft(messageId: string) {
    for (const [id, d] of this.drafts) {
      if (d.message.id === messageId) return { id, ...d };
    }
    return undefined;
  }

  async deleteDraft(id: string) {
    const d = this.drafts.get(id);
    if (d) this.unlink(d.message, true);
    this.drafts.delete(id);
    console.log(`demo: deleted ${id}`);
  }

  async sendDraft(id: string) {
    const d = this.drafts.get(id);
    if (!d) throw Object.assign(new Error("not found"), { status: 404 });
    d.message.labelIds = ["SENT"];
    this.drafts.delete(id);
    console.log(`demo: sent ${id}: ${d.message.subject}`);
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
