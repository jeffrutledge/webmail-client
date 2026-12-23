// Shared with web/: must not depend on Node.

export interface Attachment {
  filename: string;
  mimeType: string;
  size: number;
  attachmentId: string;
  contentId?: string;
}

export interface MessageView {
  id: string;
  threadId: string;
  labelIds: string[];
  from: string;
  replyTo: string;
  to: string;
  cc: string;
  subject: string;
  date: string;
  snippet: string;
  messageId: string;
  references: string;
  html?: string;
  text?: string;
  attachments: Attachment[];
}

export interface ThreadSummary {
  id: string;
  subject: string;
  from: string[];
  date: string;
  snippet: string;
  unread: boolean;
  messageCount: number;
  labelIds: string[];
}

export interface Label {
  id: string;
  name: string;
  type: "system" | "user";
}

export interface ThreadPage {
  threads: ThreadSummary[];
  nextPageToken?: string;
}

export interface ThreadDetail {
  id: string;
  messages: MessageView[];
}

export interface OutgoingMessage {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  /** Markdown; sent as text/plain alongside the rendered HTML. */
  body: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  /** Appends this message Gmail-style: quoted for a reply, inline with its attachments for a forward. */
  quote?: Quote;
}

export interface Quote {
  messageId: string;
  mode: "reply" | "forward";
}

export interface Profile {
  email: string;
}

export interface Contact {
  name: string;
  email: string;
}
