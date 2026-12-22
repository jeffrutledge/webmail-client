import type { Deps } from "./app.js";
import type {
  Label,
  MessageView,
  ThreadDetail,
  ThreadPage,
} from "./api-types.js";
import { GMAIL_SCOPE } from "./auth.js";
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
        "INBOX",
        ...(i % 3 === 0 && j === count - 1 ? ["UNREAD"] : []),
      ],
      from,
      to: from === ME ? PEOPLE[i % PEOPLE.length]! : ME,
      cc: "",
      subject: j === 0 ? subject : `Re: ${subject}`,
      date: new Date(base - (count - j) * 30 * 60 * 1000).toISOString(),
      snippet: `Message ${j + 1} of ${count} in thread ${i + 1} &amp; more…`,
      messageId: `<${id}-m${j}@example.com>`,
      references: "",
      ...(i % 2 === 0
        ? {
            html: `<h2>Hello from thread ${i + 1}</h2><p>${text.replace(/\n/g, "<br>")}</p><p><a href="https://example.com">A link</a></p>`,
          }
        : { text }),
      attachments:
        i % 5 === 0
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

export class DemoGmail implements GmailApi {
  async labels(): Promise<Label[]> {
    return [
      { id: "INBOX", name: "INBOX", type: "system" },
      { id: "SENT", name: "SENT", type: "system" },
      { id: "Label_1", name: "Receipts", type: "user" },
    ];
  }

  async listThreads({ pageToken }: ListThreadsOptions): Promise<ThreadPage> {
    const start = Number(pageToken ?? 0);
    const slice = THREADS.slice(start, start + PAGE_SIZE);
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
      ...(next < THREADS.length ? { nextPageToken: String(next) } : {}),
    };
  }

  async getThread(id: string): Promise<ThreadDetail> {
    const thread = THREADS.find((t) => t.id === id);
    if (!thread) throw Object.assign(new Error("not found"), { status: 404 });
    return thread;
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
