import type { Attachment, MessageView, ThreadSummary } from "./api-types.js";
import type { GmailMessage, GmailPart, GmailThread } from "./gmail-types.js";

export type { Attachment, MessageView, ThreadSummary };

export function header(part: GmailPart | undefined, name: string): string {
  const lower = name.toLowerCase();
  return (
    part?.headers?.find((h) => h.name.toLowerCase() === lower)?.value ?? ""
  );
}

function decode(data: string, contentType: string): string {
  const bytes = Buffer.from(data, "base64url");
  const charset = /charset="?([^";\s]+)"?/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/**
 * Gmail includes small attachments' bytes in the message instead of giving
 * them an attachment id; those are addressed by part id with this prefix.
 */
export const PART_PREFIX = "part:";

export function findPart(
  part: GmailPart | undefined,
  partId: string,
): GmailPart | undefined {
  if (!part) return undefined;
  if (part.partId === partId) return part;
  for (const child of part.parts ?? []) {
    const found = findPart(child, partId);
    if (found) return found;
  }
  return undefined;
}

export function parseBody(payload: GmailPart): {
  html?: string;
  text?: string;
  attachments: Attachment[];
} {
  let html: string | undefined;
  let text: string | undefined;
  const attachments: Attachment[] = [];

  const walk = (part: GmailPart) => {
    if (part.mimeType.startsWith("multipart/")) {
      part.parts?.forEach(walk);
      return;
    }
    if (part.body?.attachmentId) {
      const contentId = header(part, "Content-ID").replace(/^<|>$/g, "");
      attachments.push({
        filename: part.filename ?? "",
        mimeType: part.mimeType,
        size: part.body.size,
        attachmentId: part.body.attachmentId,
        ...(contentId ? { contentId } : {}),
      });
      return;
    }
    const isAttachment =
      !!part.filename ||
      /^attachment/i.test(header(part, "Content-Disposition"));
    if (isAttachment && part.body?.data && part.partId) {
      attachments.push({
        filename: part.filename ?? "",
        mimeType: part.mimeType,
        size: part.body.size,
        attachmentId: `${PART_PREFIX}${part.partId}`,
      });
      return;
    }
    if (isAttachment || !part.body?.data) return;
    const contentType = header(part, "Content-Type");
    if (part.mimeType === "text/html" && html === undefined) {
      html = decode(part.body.data, contentType);
    } else if (part.mimeType === "text/plain" && text === undefined) {
      text = decode(part.body.data, contentType);
    }
  };

  walk(payload);
  return { html, text, attachments };
}

const isoDate = (m: GmailMessage) =>
  new Date(Number(m.internalDate ?? 0)).toISOString();

export function toMessageView(m: GmailMessage): MessageView {
  const p = m.payload;
  return {
    id: m.id,
    threadId: m.threadId,
    labelIds: m.labelIds ?? [],
    from: header(p, "From"),
    replyTo: header(p, "Reply-To"),
    to: header(p, "To"),
    cc: header(p, "Cc"),
    subject: header(p, "Subject"),
    date: isoDate(m),
    snippet: m.snippet ?? "",
    messageId: header(p, "Message-ID"),
    references: header(p, "References"),
    ...(p ? parseBody(p) : { attachments: [] }),
  };
}

export function toThreadSummary(t: GmailThread): ThreadSummary {
  const messages = t.messages ?? [];
  const last = messages.at(-1);
  const labelIds = new Set(messages.flatMap((m) => m.labelIds ?? []));
  return {
    id: t.id,
    subject: header(messages[0]?.payload, "Subject"),
    from: messages.map((m) => header(m.payload, "From")),
    date: last ? isoDate(last) : new Date(0).toISOString(),
    snippet: last?.snippet ?? t.snippet ?? "",
    unread: labelIds.has("UNREAD"),
    messageCount: messages.length,
    labelIds: [...labelIds],
  };
}
