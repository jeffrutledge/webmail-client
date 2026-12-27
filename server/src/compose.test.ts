import { describe, expect, test } from "vitest";
import type { MessageView } from "./api-types.js";
import {
  buildMime,
  buildQuote,
  draftToOutgoing,
  encodeHeaderText,
  findQuote,
  htmlBody,
  htmlToText,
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
  const mime = buildMime({ ...base, to: "a@b.co, Zoë" }, { boundary: "B" });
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
    { boundary: "BOUNDARY" },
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

const original = {
  from: "Ada <ada@example.com>",
  to: "me@example.com",
  cc: "bob@example.com",
  subject: "Plans",
  date: "2026-12-01T12:00:00.000Z",
};

test("converts html to plain text", () => {
  expect(
    htmlToText(
      "<html><head><style>p{}</style></head><body><p>One &amp; <b>two</b></p><ul><li>a</li><li>b</li></ul>x<br>y&#x1F600;</body></html>",
    ),
  ).toBe("One & two\n- a\n- b\nx\ny\u{1F600}");
  expect(htmlToText("<p>\n    indented\n    source</p>\n  <p>next</p>")).toBe(
    "indented source\nnext",
  );
  expect(
    htmlBody(
      "<html><head><title>t</title></head><body class=x><p>hi</p><script>bad()</script></body></html>",
    ),
  ).toBe("<p>hi</p>");
});

test("quotes a reply like Gmail", () => {
  const q = buildQuote({ ...original, text: "line 1\nline 2" }, "reply");
  expect(q.text).toMatch(
    /^On .*2026.*, Ada <ada@example.com> wrote:\n> line 1\n> line 2$/,
  );
  expect(q.html).toContain("Ada &lt;ada@example.com&gt; wrote:");
  expect(q.html).toMatch(
    /<blockquote class="gmail_quote"[^>]*>line 1<br>line 2<\/blockquote>/,
  );
});

test("inlines a forward with its headers", () => {
  const q = buildQuote(
    { ...original, html: "<body><p>Hello</p></body>" },
    "forward",
  );
  expect(q.text).toMatch(
    /^---------- Forwarded message ---------\nFrom: Ada <ada@example.com>\nDate: .*\nSubject: Plans\nTo: me@example.com\nCc: bob@example.com\n\nHello$/,
  );
  expect(q.html).toContain("From: <b>Ada &lt;ada@example.com&gt;</b>");
  expect(q.html).toContain("<p>Hello</p>");
});

test("nests related and mixed parts for quoted attachments", () => {
  const quote = buildQuote({ ...original, text: "hi" }, "forward", [
    {
      filename: "logo.png",
      mimeType: "image/png",
      contentId: "logo@x",
      data: Uint8Array.from([1, 2, 3]),
    },
    {
      filename: "Grüße\r\n.pdf",
      mimeType: "application/pdf",
      data: Uint8Array.from([4]),
    },
    {
      filename: "evil",
      mimeType: "text/html\r\nX: y",
      data: Uint8Array.from([5]),
    },
  ]);
  const mime = buildMime(
    { ...base, to: "a@b.co", body: "note" },
    { boundary: "B", quote },
  );
  const [head] = mime.split("\r\n\r\n");
  expect(head).toContain('Content-Type: multipart/mixed; boundary="B_mix"');
  expect(mime).toContain('Content-Type: multipart/related; boundary="B_rel"');
  expect(mime).toContain('Content-Type: multipart/alternative; boundary="B"');
  expect(mime).toContain("Content-ID: <logo@x>");
  expect(mime).toContain('Content-Disposition: inline; filename="logo.png"');
  expect(mime).toContain(
    `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent("Grüße .pdf")}`,
  );
  expect(mime).toContain('Content-Type: application/octet-stream; name="evil"');
  expect(mime).not.toMatch(/^X: y/m);
  expect(decodePart(mime, "text/plain")).toMatch(
    /^note\n\n---------- Forwarded message/,
  );
  const order = [
    "--B_mix",
    "--B_rel",
    "--B\r\n",
    "--B--",
    "Content-ID",
    "--B_rel--",
    "application/pdf",
    "--B_mix--",
  ];
  const positions = order.map((m) => mime.indexOf(m));
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
});

describe("draftToOutgoing", () => {
  const quoted: MessageView = {
    ...original,
    id: "m1",
    threadId: "t1",
    labelIds: [],
    replyTo: "",
    snippet: "",
    messageId: "<m1@example.com>",
    references: "",
    text: "Lunch?",
    attachments: [],
  };
  const draft = (message: Partial<MessageView>) => ({
    id: "d1",
    bcc: "eve@example.com",
    inReplyTo: "<m1@example.com>",
    message: {
      ...quoted,
      id: "m2",
      labelIds: ["DRAFT"],
      from: "me@example.com",
      to: "Ada <ada@example.com>",
      cc: "",
      subject: "Re: Plans",
      references: "<m1@example.com>",
      ...message,
    },
  });

  test("recovers the Markdown body and the quote", () => {
    for (const mode of ["reply", "forward"] as const) {
      const q = buildQuote(quoted, mode);
      const body = "**Yes**\n\nSee you";
      const opened = draftToOutgoing(
        draft({
          text: `${body}\n\n${q.text}`.replace(/\n/g, "\r\n"),
          html: markdownToHtml(body) + q.html,
        }),
        [quoted],
      );
      expect(opened).toEqual({
        message: {
          to: "Ada <ada@example.com>",
          cc: "",
          bcc: "eve@example.com",
          subject: "Re: Plans",
          body,
          threadId: "t1",
          inReplyTo: "<m1@example.com>",
          references: "<m1@example.com>",
          quote: { messageId: "m1", mode },
        },
        attachments: [],
      });
    }
    const empty = draftToOutgoing(
      draft({ text: `\n\n${buildQuote(quoted, "reply").text}` }),
      [quoted],
    );
    expect(empty.message).toMatchObject({ body: "", quote: { mode: "reply" } });
  });

  test("keeps the draft's own attachments, not the quote's", () => {
    const pdf = { filename: "a.pdf", mimeType: "application/pdf", size: 3 };
    const original = {
      ...quoted,
      attachments: [{ ...pdf, attachmentId: "o1" }],
    };
    const own = {
      filename: "b.txt",
      mimeType: "text/plain",
      size: 1,
      attachmentId: "d2",
    };
    const opened = draftToOutgoing(
      draft({
        text: `FYI\n\n${buildQuote(original, "forward").text}`,
        attachments: [{ ...pdf, attachmentId: "d1" }, own],
      }),
      [original],
    );
    expect(opened.message.quote?.mode).toBe("forward");
    expect(opened.attachments).toEqual([own]);
  });

  test("regenerates a quote that was edited or written elsewhere", () => {
    const opened = draftToOutgoing(
      draft({
        text: "Hi\n\nOn Mon, Dec 1, 2026 at 12:00 PM Ada <\nada@example.com> wrote:\n\n> Lun\n>",
      }),
      [quoted],
    );
    expect(opened.message).toMatchObject({
      body: "Hi",
      quote: { messageId: "m1", mode: "reply" },
    });
    expect(opened.warning).toBeUndefined();
  });

  test("keeps the text whole without the quoted message, and warns about other drafts", () => {
    const text = "Hi\n\nOn a day, Ada wrote:\n> Lunch?";
    const opened = draftToOutgoing(
      draft({
        text,
        html: "<div dir=ltr>Hi</div>",
        attachments: [
          {
            filename: "a.pdf",
            mimeType: "application/pdf",
            size: 1,
            attachmentId: "a",
          },
        ],
      }),
      [],
    );
    expect(opened.message.body).toBe(text);
    expect(opened.message.quote).toBeUndefined();
    expect(opened.warning).toMatch(/formatting/);
    expect(opened.attachments).toHaveLength(1);
  });
});

test("finds the quote at the end of a message", () => {
  const reply = "Yes\n\nOn Mon, Ada wrote:\n> > nested\n> Lunch?\n";
  expect(findQuote(reply)).toEqual({ at: 5, mode: "reply" });
  const fwd = `FYI\n\n${buildQuote({ ...original, text: "On x, Bo wrote:\n> hi" }, "forward").text}`;
  expect(findQuote(fwd)).toEqual({ at: 5, mode: "forward" });
  const replyToForward = `Ok\n\nOn Tue, Ada wrote:\n> ---------- Forwarded message ---------\n> From: Bo`;
  expect(findQuote(replyToForward)?.mode).toBe("reply");
  expect(findQuote("Note:\n> a blockquote")).toBeUndefined();
  expect(findQuote("On Monday I wrote:\nmore text")).toBeUndefined();
});

test("attaches uploaded files", () => {
  const id = "0b6f6a8e-0c52-4f0e-9d3c-6d9d6a0e7f11";
  const upload = { id, filename: "ünï.txt", mimeType: "text/plain", size: 2 };
  expect(parseOutgoing({ ...base, attachments: [upload] })).toEqual({
    ...base,
    attachments: [upload],
  });
  expect(
    parseOutgoing({ ...base, attachments: [{ ...upload, id: "../x" }] }),
  ).toBe("invalid attachments");
  expect(parseOutgoing({ ...base, attachments: "x" })).toBe(
    "invalid attachments",
  );

  const mime = buildMime(base, {
    boundary: "B",
    attachments: [
      { filename: "ünï.txt", mimeType: "text/plain", data: Buffer.from("hi") },
    ],
  });
  expect(mime).toContain('Content-Type: multipart/mixed; boundary="B_mix"');
  expect(mime).toContain(
    "Content-Disposition: attachment; filename*=UTF-8''%C3%BCn%C3%AF.txt",
  );
  expect(mime).toContain(Buffer.from("hi").toString("base64"));
});
