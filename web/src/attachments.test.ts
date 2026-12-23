import { expect, test } from "vitest";
import type { MessageView } from "./types.ts";
import { attachmentUrl, formatSize, listedAttachments } from "./attachments.ts";

const message = (html: string | undefined): MessageView =>
  ({
    id: "m 1",
    html,
    attachments: [
      {
        filename: "logo.png",
        mimeType: "image/png",
        size: 1,
        attachmentId: "a",
        contentId: "logo@x",
      },
      {
        filename: "photo.jpg",
        mimeType: "image/jpeg",
        size: 1,
        attachmentId: "b",
        contentId: "photo@x",
      },
      {
        filename: "report.pdf",
        mimeType: "application/pdf",
        size: 1,
        attachmentId: "c",
      },
    ],
  }) as MessageView;

test("lists all but the inline images the body shows", () => {
  const names = (html?: string) =>
    listedAttachments(message(html)).map((a) => a.filename);
  expect(names('<img src="cid:logo@x">')).toEqual(["photo.jpg", "report.pdf"]);
  expect(names(undefined)).toEqual(["logo.png", "photo.jpg", "report.pdf"]);
});

test("download urls carry the file name", () => {
  expect(
    attachmentUrl("m 1", {
      filename: "a b&c.pdf",
      mimeType: "application/pdf",
      size: 1,
      attachmentId: "x/y",
    }),
  ).toBe("/api/messages/m%201/attachments/x%2Fy?name=a%20b%26c.pdf");
});

test("formats sizes", () => {
  expect(formatSize(512)).toBe("512 B");
  expect(formatSize(1536)).toBe("1.5 KB");
  expect(formatSize(12345)).toBe("12 KB");
  expect(formatSize(5 * 1024 * 1024)).toBe("5.0 MB");
});
