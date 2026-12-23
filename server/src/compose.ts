import { randomBytes } from "node:crypto";
import { marked } from "marked";
import { formatAddress, parseAddress, splitAddressList } from "./addresses.js";
import type { OutgoingMessage } from "./api-types.js";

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
  return {
    to: msg.to,
    cc: msg.cc,
    bcc: msg.bcc,
    subject: msg.subject,
    body: msg.body,
    ...(msg.threadId ? { threadId: msg.threadId } : {}),
    ...(msg.inReplyTo ? { inReplyTo: msg.inReplyTo } : {}),
    ...(msg.references ? { references: msg.references } : {}),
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
  return `<div style="font-family: ${FONT}; font-size: 14px; line-height: 1.5; color: #1f1f1f">${html}</div>`;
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

const base64Lines = (s: string) =>
  Buffer.from(s).toString("base64").replace(/.{76}/g, "$&\r\n");

export function buildMime(
  msg: OutgoingMessage,
  boundary = `b_${randomBytes(12).toString("hex")}`,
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
  headers.push([
    "Content-Type",
    `multipart/alternative; boundary="${boundary}"`,
  ]);

  const part = (type: string, content: string) =>
    [
      `--${boundary}`,
      `Content-Type: ${type}; charset="UTF-8"`,
      "Content-Transfer-Encoding: base64",
      "",
      base64Lines(content),
    ].join("\r\n");

  return [
    ...headers.map(([k, v]) => `${k}: ${v}`),
    "",
    part("text/plain", msg.body),
    part("text/html", markdownToHtml(msg.body)),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

export const encodeRaw = (mime: string) =>
  Buffer.from(mime).toString("base64url");
