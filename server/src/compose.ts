import { randomBytes } from "node:crypto";
import { marked } from "marked";
import { formatAddress, parseAddress, splitAddressList } from "./addresses.js";
import type {
  Attachment,
  MessageView,
  OpenedDraft,
  OutgoingMessage,
  Quote,
  Upload,
} from "./api-types.js";
import type { DraftMessage } from "./gmail.js";
import { UPLOAD_ID } from "./uploads.js";

const MAX_BODY = 1_000_000;

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

function str(v: unknown, max: number): string | undefined {
  if (v === undefined || v === null) return "";
  return typeof v === "string" && v.length <= max ? v : undefined;
}

/**
 * Validates an outgoing message from a request body; returns an error message if invalid.
 * Drafts may hold half-typed addresses, so `strict` (address checking) is for sending.
 */
export function parseOutgoing(
  input: unknown,
  { strict = true } = {},
): OutgoingMessage | string {
  if (typeof input !== "object" || input === null) return "invalid body";
  const o = input as Record<string, unknown>;
  const fields = {
    to: str(o.to, 10_000),
    cc: str(o.cc, 10_000),
    bcc: str(o.bcc, 10_000),
    subject: str(o.subject, 2_000),
    body: str(o.body, MAX_BODY),
    threadId: str(o.threadId, 200),
    inReplyTo: str(o.inReplyTo, 2_000),
    references: str(o.references, 20_000),
  };
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) return `invalid ${k}`;
  }
  const msg = fields as Required<{ [K in keyof typeof fields]: string }>;
  for (const field of strict ? (["to", "cc", "bcc"] as const) : []) {
    for (const part of splitAddressList(msg[field])) {
      if (!parseAddress(part)) return `Invalid address: ${part}`;
    }
  }
  let quote: Quote | undefined;
  if (o.quote !== undefined && o.quote !== null) {
    const q = o.quote as Record<string, unknown>;
    if (
      typeof q !== "object" ||
      typeof q.messageId !== "string" ||
      !/^[\w-]{1,200}$/.test(q.messageId) ||
      (q.mode !== "reply" && q.mode !== "forward")
    ) {
      return "invalid quote";
    }
    quote = { messageId: q.messageId, mode: q.mode };
  }
  const attachments: Upload[] = [];
  if (o.attachments !== undefined && o.attachments !== null) {
    if (!Array.isArray(o.attachments) || o.attachments.length > 100) {
      return "invalid attachments";
    }
    for (const a of o.attachments as Record<string, unknown>[]) {
      if (
        typeof a !== "object" ||
        a === null ||
        typeof a.id !== "string" ||
        !UPLOAD_ID.test(a.id) ||
        typeof a.filename !== "string" ||
        a.filename.length > 255 ||
        typeof a.mimeType !== "string" ||
        a.mimeType.length > 255 ||
        !Number.isSafeInteger(a.size) ||
        (a.size as number) < 0
      ) {
        return "invalid attachments";
      }
      attachments.push({
        id: a.id,
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.size as number,
      });
    }
  }
  return {
    to: msg.to,
    cc: msg.cc,
    bcc: msg.bcc,
    subject: msg.subject,
    body: msg.body,
    ...(quote ? { quote } : {}),
    ...(msg.threadId ? { threadId: msg.threadId } : {}),
    ...(msg.inReplyTo ? { inReplyTo: msg.inReplyTo } : {}),
    ...(msg.references ? { references: msg.references } : {}),
    ...(attachments.length ? { attachments } : {}),
  };
}

const FONT = "Arial, Helvetica, sans-serif";
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
const STYLES: Record<string, string> = {
  p: "margin: 0 0 1em",
  blockquote:
    "margin: 0 0 1em; padding: 0 0 0 1em; border-left: 3px solid #d0d7de; color: #57606a",
  pre: `margin: 0 0 1em; padding: 12px; background: #f6f8fa; border-radius: 6px; overflow-x: auto; font-family: ${MONO}; font-size: 13px; line-height: 1.45`,
  code: `padding: 0.1em 0.35em; background: #f0f2f4; border-radius: 4px; font-family: ${MONO}; font-size: 90%`,
  ul: "margin: 0 0 1em; padding-left: 1.6em",
  ol: "margin: 0 0 1em; padding-left: 1.6em",
  h1: "margin: 0.8em 0 0.4em; font-size: 1.6em",
  h2: "margin: 0.8em 0 0.4em; font-size: 1.35em",
  h3: "margin: 0.8em 0 0.4em; font-size: 1.15em",
  table: "margin: 0 0 1em; border-collapse: collapse",
  th: "padding: 4px 10px; border: 1px solid #d0d7de; background: #f6f8fa; text-align: left",
  td: "padding: 4px 10px; border: 1px solid #d0d7de",
  hr: "margin: 1em 0; border: none; border-top: 1px solid #d0d7de",
  img: "max-width: 100%",
  a: "color: #0b57d0",
};
const STYLED_TAG = new RegExp(
  `<(${Object.keys(STYLES).join("|")})(?=[\\s>/])([^>]*)>`,
  "g",
);

const BODY_OPEN = `<div style="font-family: ${FONT}; font-size: 14px; line-height: 1.5; color: #1f1f1f">`;

export function markdownToHtml(markdown: string): string {
  const html = (
    marked.parse(markdown, { async: false, gfm: true, breaks: true }) as string
  )
    .replace(
      /<pre><code/g,
      `<pre><code style="font-family: ${MONO}; background: none; padding: 0"`,
    )
    .replace(STYLED_TAG, (m, tag: string, attrs: string) =>
      /\sstyle=/.test(attrs) ? m : `<${tag} style="${STYLES[tag]}"${attrs}>`,
    );
  return `${BODY_OPEN}${html}</div>`;
}

/** RFC 2047 encoded words, split so no word exceeds 75 characters. */
export function encodeHeaderText(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words: string[] = [];
  let chunk = "";
  for (const ch of text) {
    if (Buffer.byteLength(chunk + ch) > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words
    .map((w) => `=?UTF-8?B?${Buffer.from(w).toString("base64")}?=`)
    .join("\r\n ");
}

function encodeAddressList(list: string): string {
  return splitAddressList(list)
    .map((part) => {
      const a = parseAddress(part);
      if (!a) return encodeHeaderText(part);
      const formatted = formatAddress(a);
      return /^[\x20-\x7e]*$/.test(formatted)
        ? formatted
        : `${encodeHeaderText(a.name)} <${a.email}>`;
    })
    .join(", ");
}

const base64Lines = (data: string | Uint8Array) =>
  Buffer.from(data).toString("base64").replace(/.{76}/g, "$&\r\n");

export interface QuoteAttachment {
  filename: string;
  mimeType: string;
  contentId?: string;
  data: Uint8Array;
}

export interface QuoteMaterial {
  text: string;
  html: string;
  attachments: QuoteAttachment[];
}

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function htmlToText(html: string): string {
  return html
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/\s+/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table|pre)\s*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "- ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
      const code =
        e[1] === "x" || e[1] === "X"
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10);
      return Number.isNaN(code) || code > 0x10ffff
        ? m
        : String.fromCodePoint(code);
    })
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function htmlBody(html: string): string {
  const body = /<body\b[^>]*>([\s\S]*?)(<\/body\s*>|$)/i.exec(html);
  return (body ? body[1]! : html)
    .replace(/<(head|script|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(html|body|meta|link|base)\b[^>]*>/gi, "");
}

function quoteDate(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const FORWARD_RULE = "---------- Forwarded message ---------";

export function buildQuote(
  original: Pick<
    MessageView,
    "from" | "to" | "cc" | "subject" | "date" | "html" | "text"
  >,
  mode: Quote["mode"],
  attachments: QuoteAttachment[] = [],
): QuoteMaterial {
  const text = original.text ?? htmlToText(original.html ?? "");
  const html = original.html
    ? htmlBody(original.html)
    : escapeHtml(original.text ?? "").replace(/\r?\n/g, "<br>");
  const date = quoteDate(original.date);

  if (mode === "reply") {
    const attribution = `On ${date}, ${original.from} wrote:`;
    return {
      text: `${attribution}\n${text.replace(/^/gm, "> ")}`,
      html:
        `<br><div class="gmail_quote"><div>${escapeHtml(attribution)}</div>` +
        `<blockquote class="gmail_quote" style="margin: 0 0 0 0.8ex; border-left: 1px solid #ccc; padding-left: 1ex">${html}</blockquote></div>`,
      attachments,
    };
  }
  const fields: [string, string][] = [
    ["From", original.from],
    ["Date", date],
    ["Subject", original.subject],
    ["To", original.to],
    ...(original.cc ? [["Cc", original.cc] as [string, string]] : []),
  ];
  const rule = FORWARD_RULE;
  return {
    text: `${rule}\n${fields.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${text}`,
    html:
      `<br><div class="gmail_quote"><div>${rule}<br>` +
      fields
        .map(
          ([k, v]) =>
            `${k}: ${k === "From" ? `<b>${escapeHtml(v)}</b>` : escapeHtml(v)}`,
        )
        .join("<br>") +
      `</div><br>${html}</div>`,
    attachments,
  };
}

const lf = (s: string) => s.replace(/\r\n?/g, "\n");

/**
 * Where the quote at the end of a plain-text message starts: a forwarded
 * message, or an "On …, Ada wrote:" line followed only by "> " lines.
 */
export function findQuote(
  text: string,
): { at: number; mode: Quote["mode"] } | undefined {
  const lines = text.split("\n");
  const offset = (line: number) =>
    lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
  const found: { line: number; mode: Quote["mode"] }[] = [];

  const rule = lines.findIndex((l) => l.trim() === FORWARD_RULE);
  if (rule >= 0) found.push({ line: rule, mode: "forward" });

  let end = lines.length;
  while (end > 0 && /^(>|\s*$)/.test(lines[end - 1]!)) end--;
  const quoted = lines.slice(end).some((l) => l.startsWith(">"));
  if (quoted && lines[end - 1]?.trimEnd().endsWith("wrote:")) {
    for (let i = end - 1; i >= Math.max(0, end - 3); i--) {
      if (lines[i]!.startsWith("On ")) {
        found.push({ line: i, mode: "reply" });
        break;
      }
    }
  }

  const first = found.sort((a, b) => a.line - b.line)[0];
  return first && { at: offset(first.line), mode: first.mode };
}

/**
 * Turns a Gmail draft back into a message to edit: its text as the Markdown
 * body and, if it ends with a quote of the message it replies to, that quote
 * cut off and regenerated when saved. `thread` is the draft's conversation,
 * to find the quoted message in.
 */
export function draftToOutgoing(
  draft: DraftMessage,
  thread: MessageView[],
): Omit<OpenedDraft, "draftId"> & {
  /** The draft's own attachments, not those its quote brings. */
  attachments: Attachment[];
} {
  const v = draft.message;
  let body = lf(v.text ?? htmlToText(v.html ?? "")).trimEnd();
  let quote: Quote | undefined;
  const original = draft.inReplyTo
    ? thread.find((m) => m.messageId === draft.inReplyTo && m.id !== v.id)
    : undefined;
  const found = original && findQuote(body);
  if (found) {
    body = body.slice(0, found.at).trimEnd();
    quote = { messageId: original!.id, mode: found.mode };
  }

  const fromQuote = quote
    ? original!.attachments.filter(
        (a) => quote.mode === "forward" || a.contentId,
      )
    : [];
  const attachments = v.attachments.filter((a) => {
    const i = fromQuote.findIndex(
      (q) => q.filename === a.filename && q.size === a.size,
    );
    if (i >= 0) fromQuote.splice(i, 1);
    return i < 0;
  });
  return {
    message: {
      to: v.to,
      cc: v.cc,
      bcc: draft.bcc,
      subject: v.subject,
      body,
      threadId: v.threadId,
      ...(draft.inReplyTo ? { inReplyTo: draft.inReplyTo } : {}),
      ...(v.references ? { references: v.references } : {}),
      ...(quote ? { quote } : {}),
    },
    attachments,
    ...(v.html && !v.html.startsWith(BODY_OPEN)
      ? {
          warning: "Saving replaces this draft's formatting with your Markdown",
        }
      : {}),
  };
}

interface Part {
  headers: string[];
  body: string;
}

function multipart(subtype: string, boundary: string, parts: Part[]): Part {
  return {
    headers: [`Content-Type: multipart/${subtype}; boundary="${boundary}"`],
    body:
      parts
        .map(
          (p) => `--${boundary}\r\n${p.headers.join("\r\n")}\r\n\r\n${p.body}`,
        )
        .join("\r\n") + `\r\n--${boundary}--`,
  };
}

const textPart = (type: string, content: string): Part => ({
  headers: [
    `Content-Type: ${type}; charset="UTF-8"`,
    "Content-Transfer-Encoding: base64",
  ],
  body: base64Lines(content),
});

function filenameParam(param: string, name: string): string {
  const clean = oneLine(name).replace(/[\\/]/g, "_") || "attachment";
  return /^[\x20-\x7e]*$/.test(clean)
    ? `${param}="${clean.replace(/"/g, "'")}"`
    : `${param}*=UTF-8''${encodeURIComponent(clean)}`;
}

function attachmentPart(a: QuoteAttachment): Part {
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(a.mimeType)
    ? a.mimeType
    : "application/octet-stream";
  const cid = a.contentId?.replace(/[<>\r\n]/g, "");
  return {
    headers: [
      `Content-Type: ${type}; ${filenameParam("name", a.filename)}`,
      `Content-Disposition: ${cid ? "inline" : "attachment"}; ${filenameParam("filename", a.filename)}`,
      "Content-Transfer-Encoding: base64",
      ...(cid ? [`Content-ID: <${cid}>`] : []),
    ],
    body: base64Lines(a.data),
  };
}

export function buildMime(
  msg: OutgoingMessage,
  {
    boundary = `b_${randomBytes(12).toString("hex")}`,
    quote,
    attachments = [],
  }: {
    boundary?: string;
    quote?: QuoteMaterial;
    /** Files attached to the message itself. */
    attachments?: QuoteAttachment[];
  } = {},
): string {
  const headers: [string, string][] = [];
  for (const [name, field] of [
    ["To", msg.to],
    ["Cc", msg.cc],
    ["Bcc", msg.bcc],
  ] as const) {
    if (field.trim()) headers.push([name, encodeAddressList(oneLine(field))]);
  }
  headers.push(["Subject", encodeHeaderText(oneLine(msg.subject))]);
  if (msg.inReplyTo) headers.push(["In-Reply-To", oneLine(msg.inReplyTo)]);
  if (msg.references) headers.push(["References", oneLine(msg.references)]);
  headers.push(["MIME-Version", "1.0"]);

  const text = quote ? `${msg.body}\n\n${quote.text}` : msg.body;
  const html = markdownToHtml(msg.body) + (quote?.html ?? "");
  let body = multipart("alternative", boundary, [
    textPart("text/plain", text),
    textPart("text/html", html),
  ]);
  const inline = quote?.attachments.filter((a) => a.contentId) ?? [];
  const regular = [
    ...(quote?.attachments.filter((a) => !a.contentId) ?? []),
    ...attachments,
  ];
  if (inline.length) {
    body = multipart("related", `${boundary}_rel`, [
      body,
      ...inline.map(attachmentPart),
    ]);
  }
  if (regular.length) {
    body = multipart("mixed", `${boundary}_mix`, [
      body,
      ...regular.map(attachmentPart),
    ]);
  }

  return [
    ...headers.map(([k, v]) => `${k}: ${v}`),
    ...body.headers,
    "",
    body.body,
    "",
  ].join("\r\n");
}

export const encodeRaw = (mime: string) =>
  Buffer.from(mime).toString("base64url");
