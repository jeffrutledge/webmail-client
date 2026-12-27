import { randomUUID } from "node:crypto";
import type { OutboxEntry, OutgoingMessage } from "./api-types.js";
import { type GmailApi, gmailMessage } from "./gmail.js";
import type { Store } from "./store.js";

export const SEND_DELAY_MS = 15_000;

/** A message saved as a draft, to be sent at `sendAt` unless cancelled. */
export interface QueuedSend {
  id: string;
  draftId: string;
  message: OutgoingMessage;
  sendAt: number;
  error?: string;
}

const errorText = (err: unknown) =>
  /invalid_grant/.test(String(err))
    ? "Gmail sign-in expired. Sign in again, then send."
    : (gmailMessage(err) ?? (err instanceof Error ? err.message : String(err)));

/** Sends queued drafts after a delay. The queue lives in the store, so it survives restarts. */
export class Outbox {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private sending = new Set<string>();

  constructor(
    private store: Store,
    private gmail: Pick<GmailApi, "sendDraft">,
    private delayMs = SEND_DELAY_MS,
  ) {}

  async resume(): Promise<void> {
    for (const q of await this.queued()) if (!q.error) this.schedule(q);
  }

  async list(): Promise<OutboxEntry[]> {
    return (await this.queued()).map((q) => this.view(q));
  }

  async enqueue(draftId: string, message: OutgoingMessage) {
    const q: QueuedSend = {
      id: randomUUID(),
      draftId,
      message,
      sendAt: Date.now() + this.delayMs,
    };
    await this.store.update((s) => ({
      ...s,
      outbox: [...(s.outbox ?? []), q],
    }));
    this.schedule(q);
    return this.view(q);
  }

  async hasDraft(draftId: string): Promise<boolean> {
    return (await this.queued()).some((q) => q.draftId === draftId);
  }

  /** Takes a queued or failed send off the queue; its draft stays in Gmail. */
  async cancel(id: string): Promise<QueuedSend | "sending" | undefined> {
    if (this.sending.has(id)) return "sending";
    const q = (await this.queued()).find((x) => x.id === id);
    if (this.sending.has(id)) return "sending";
    if (!q) return undefined;
    this.unschedule(id);
    await this.remove(id);
    return q;
  }

  /** Sends a queued message at once. Returns the error, if sending failed. */
  async sendNow(
    id: string,
  ): Promise<{ error: string } | "sending" | "sent" | undefined> {
    if (this.sending.has(id)) return "sending";
    const q = (await this.queued()).find((x) => x.id === id);
    if (this.sending.has(id)) return "sending";
    if (!q) return undefined;
    this.unschedule(id);
    const error = await this.send(q);
    return error === undefined ? "sent" : { error };
  }

  private async queued() {
    return (await this.store.read()).outbox ?? [];
  }

  private view(q: QueuedSend): OutboxEntry {
    const { to, cc, bcc, subject } = q.message;
    return {
      id: q.id,
      subject,
      to: [to, cc, bcc].filter((s) => s.trim()).join(", "),
      sendAt: q.sendAt,
      sending: this.sending.has(q.id),
      ...(q.error ? { error: q.error } : {}),
    };
  }

  private schedule(q: QueuedSend) {
    const timer = setTimeout(
      () => void this.send(q).catch((err: unknown) => console.error(err)),
      Math.max(0, q.sendAt - Date.now()),
    );
    timer.unref?.();
    this.timers.set(q.id, timer);
  }

  private unschedule(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }

  private async send(q: QueuedSend): Promise<string | undefined> {
    this.timers.delete(q.id);
    this.sending.add(q.id);
    try {
      await this.gmail.sendDraft(q.draftId);
      await this.remove(q.id);
      return undefined;
    } catch (err) {
      console.error(err);
      const error = errorText(err);
      await this.store.update((s) => ({
        ...s,
        outbox: (s.outbox ?? []).map((x) =>
          x.id === q.id ? { ...x, error } : x,
        ),
      }));
      return error;
    } finally {
      this.sending.delete(q.id);
    }
  }

  private remove(id: string) {
    return this.store.update((s) => ({
      ...s,
      outbox: (s.outbox ?? []).filter((x) => x.id !== id),
    }));
  }
}
