import { expect, test } from "vitest";
import {
  buildMime,
  encodeHeaderText,
  markdownToHtml,
  parseOutgoing,
} from "./compose.js";

const base = { to: "", cc: "", bcc: "", subject: "", body: "" };

function decodePart(mime: string, type: string): string {
  const m = new RegExp(
    `Content-Type: ${type}; charset="UTF-8"\\r\\nContent-Transfer-Encoding: base64\\r\\n\\r\\n([A-Za-z0-9+/=\\r\\n]+)`,
  ).exec(mime);
  return Buffer.from(m![1]!.replace(/\r\n/g, ""), "base64").toString();
}

test("validates outgoing messages", () => {
  expect(parseOutgoing(null)).toBe("invalid body");
  expect(parseOutgoing({ ...base, subject: 3 })).toBe("invalid subject");
  expect(parseOutgoing({ ...base, cc: "a@b.co, bogus" })).toBe(
    "Invalid address: bogus",
  );
  expect(parseOutgoing({ to: "a@b.co" })).toEqual({ ...base, to: "a@b.co" });
  expect(parseOutgoing({ to: "a@b.co, ad" }, { strict: false })).toEqual({
    ...base,
    to: "a@b.co, ad",
  });
});

test("keeps half-typed addresses in drafts", () => {
  const mime = buildMime({ ...base, to: "a@b.co, Zoë" }, "B");
  expect(mime).toContain(
    `To: a@b.co, =?UTF-8?B?${Buffer.from("Zoë").toString("base64")}?=`,
  );
});

test("renders markdown to styled html", () => {
  const html = markdownToHtml(
    "Hi **there**\nline two\n\n> quoted\n\n```\n<b>x</b>\n```\n\nuse `code`",
  );
  expect(html).toMatch(/^<div style="font-family:/);
  expect(html).toContain("<strong>there</strong><br>");
  expect(html).toMatch(/<blockquote style="[^"]*border-left/);
  expect(html).toMatch(
    /<pre style="[^"]*"><code style="[^"]*background: none[^"]*">&lt;b&gt;x&lt;\/b&gt;/,
  );
  expect(html).toMatch(/<code style="[^"]*background: #f0f2f4[^"]*">code/);
});

test("encodes non-ASCII header text as RFC 2047 words", () => {
  expect(encodeHeaderText("Plain")).toBe("Plain");
  const encoded = encodeHeaderText("Grüße ".repeat(20));
  const words = encoded.split("\r\n ");
  expect(words.length).toBeGreaterThan(1);
  for (const w of words) expect(w.length).toBeLessThanOrEqual(75);
  const decoded = words
    .map((w) => Buffer.from(/=\?UTF-8\?B\?(.*)\?=/.exec(w)![1]!, "base64"))
    .map(String)
    .join("");
  expect(decoded).toBe("Grüße ".repeat(20));
});

test("builds a multipart/alternative message", () => {
  const mime = buildMime(
    {
      ...base,
      to: '"Lovelace, Ada" <ada@example.com>, bob@example.com',
      bcc: "Zoë <zoe@example.com>",
      subject: "Re: hello\r\nBcc: evil@example.com",
      body: "# Title\n\nbody",
      inReplyTo: "<m1@example.com>",
      references: "<m0@example.com> <m1@example.com>",
    },
    "BOUNDARY",
  );
  const [head] = mime.split("\r\n\r\n");
  expect(head).toContain(
    'To: "Lovelace, Ada" <ada@example.com>, bob@example.com',
  );
  expect(head).toContain(
    `Bcc: =?UTF-8?B?${Buffer.from("Zoë").toString("base64")}?= <zoe@example.com>`,
  );
  expect(head).toContain("Subject: Re: hello Bcc: evil@example.com");
  expect(head).not.toMatch(/^Bcc: evil/m);
  expect(head).not.toMatch(/^Cc:/m);
  expect(head).toContain("In-Reply-To: <m1@example.com>");
  expect(head).toContain(
    'Content-Type: multipart/alternative; boundary="BOUNDARY"',
  );
  expect(decodePart(mime, "text/plain")).toBe("# Title\n\nbody");
  expect(decodePart(mime, "text/html")).toMatch(
    /<h1 style="[^"]*">Title<\/h1>/,
  );
  expect(mime.endsWith("--BOUNDARY--\r\n")).toBe(true);
});
