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
  attachments?: Upload[];
}

/** A file attached in compose, held by the backend until it is sent. */
export interface Upload {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface Quote {
  messageId: string;
  mode: "reply" | "forward";
}

/** A message waiting out the send delay, or one that failed to send. */
export interface OutboxEntry {
  id: string;
  subject: string;
  /** All recipients: to, cc and bcc. */
  to: string;
  /** Epoch milliseconds. */
  sendAt: number;
  sending: boolean;
  error?: string;
}

/** A send taken off the queue, to edit again. */
export interface CancelledSend {
  draftId: string;
  message: OutgoingMessage;
}

/** A draft from Gmail, to edit again. */
export interface OpenedDraft extends CancelledSend {
  /** What saving it would change, if it wasn't written here. */
  warning?: string;
}

export interface SavedDraft {
  id: string;
  /** The Gmail message the draft is now. */
  messageId: string;
}

export interface Profile {
  email: string;
}

export interface Contact {
  name: string;
  email: string;
}
