import { expect, test } from "vitest";
import { parseBody, toThreadSummary } from "./mime.js";

const b64 = (s: string, enc: BufferEncoding = "utf8") =>
  Buffer.from(s, enc).toString("base64url");

test("prefers first html and text parts and collects attachments", () => {
  const body = parseBody({
    mimeType: "multipart/mixed",
    parts: [
      {
        mimeType: "multipart/alternative",
        parts: [
          { mimeType: "text/plain", body: { size: 2, data: b64("hi ✓") } },
          { mimeType: "text/html", body: { size: 9, data: b64("<b>hi</b>") } },
        ],
      },
      {
        mimeType: "image/png",
        filename: "a.png",
        headers: [{ name: "Content-ID", value: "<img1@x>" }],
        body: { size: 100, attachmentId: "att1" },
      },
      {
        partId: "2",
        mimeType: "text/plain",
        filename: "notes.txt",
        body: { size: 4, data: b64("nope") },
      },
    ],
  });
  expect(body.text).toBe("hi ✓");
  expect(body.html).toBe("<b>hi</b>");
  expect(body.attachments).toEqual([
    {
      filename: "a.png",
      mimeType: "image/png",
      size: 100,
      attachmentId: "att1",
      contentId: "img1@x",
    },
    {
      filename: "notes.txt",
      mimeType: "text/plain",
      size: 4,
      attachmentId: "part:2",
    },
  ]);
});

test("decodes non-utf8 charsets", () => {
  const body = parseBody({
    mimeType: "text/plain",
    headers: [
      { name: "Content-Type", value: 'text/plain; charset="iso-8859-1"' },
    ],
    body: { size: 4, data: b64("café", "latin1") },
  });
  expect(body.text).toBe("café");
});

test("thread summary uses first subject and last message date", () => {
  const summary = toThreadSummary({
    id: "t1",
    messages: [
      {
        id: "m1",
        threadId: "t1",
        labelIds: ["INBOX"],
        internalDate: "1000",
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "Subject", value: "Hello" },
            { name: "From", value: "A <a@x>" },
          ],
        },
      },
      {
        id: "m2",
        threadId: "t1",
        labelIds: ["INBOX", "UNREAD"],
        internalDate: "2000",
        snippet: "latest",
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "Subject", value: "Re: Hello" },
            { name: "From", value: "B <b@x>" },
          ],
        },
      },
    ],
  });
  expect(summary).toMatchObject({
    subject: "Hello",
    from: ["A <a@x>", "B <b@x>"],
    date: new Date(2000).toISOString(),
    snippet: "latest",
    unread: true,
    messageCount: 2,
  });
});
