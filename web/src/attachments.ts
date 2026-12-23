import type { Attachment, MessageView } from "./types.ts";

/** Attachments to list: everything except inline images the body shows. */
export function listedAttachments(message: MessageView): Attachment[] {
  const html = message.html ?? "";
  return message.attachments.filter(
    (a) => !a.contentId || !html.includes(`cid:${a.contentId}`),
  );
}

export function attachmentUrl(messageId: string, a: Attachment): string {
  const name = a.filename || "attachment";
  return `/api/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(a.attachmentId)}?name=${encodeURIComponent(name)}`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}
