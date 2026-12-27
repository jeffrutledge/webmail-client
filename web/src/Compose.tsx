import { useEffect, useRef, useState } from "react";
import { AddressInput } from "./AddressInput.tsx";
import { api, AuthError } from "./api.ts";
import { Editor, type EditorCommands } from "./Editor.tsx";
import type { Contact, OutboxEntry, OutgoingMessage } from "./types.ts";

export type ComposeInit = Partial<OutgoingMessage> & {
  /** Describes the quoted message, e.g. "Quoting Ada". */
  context?: string;
  /** The Gmail draft this message is already saved as. */
  draftId?: string;
  /** Shown in the status line when it opens. */
  warning?: string;
};

interface Props {
  init: ComposeInit;
  contacts: Contact[];
  /** In the message pane rather than a window over the page. */
  inline?: boolean;
  /** `messageId` is the Gmail message the draft was last saved as, if this page saved it. */
  onClose: (notice?: string, messageId?: string) => void;
  /** The message was queued to send; `context` is `init.context`, for reopening it. */
  onQueued: (entry: OutboxEntry, context?: string) => void;
  onAuthError: () => void;
}

const AUTOSAVE_MS = 2000;

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

const isBlank = (m: OutgoingMessage) =>
  ![m.to, m.cc, m.bcc, m.subject, m.body].some((s) => s.trim());

export function Compose({
  init,
  contacts,
  inline,
  onClose,
  onQueued,
  onAuthError,
}: Props) {
  const [to, setTo] = useState(init.to ?? "");
  const [cc, setCc] = useState(init.cc ?? "");
  const [bcc, setBcc] = useState(init.bcc ?? "");
  const [subject, setSubject] = useState(init.subject ?? "");
  const [keepQuote, setKeepQuote] = useState(true);
  const [status, setStatus] = useState(init.warning);
  const [busy, setBusy] = useState(false);

  const fields = useRef({ to, cc, bcc, subject });
  fields.current = { to, cc, bcc, subject };
  const quote = useRef(init.quote);
  quote.current = keepQuote ? init.quote : undefined;
  const body = useRef(init.body ?? "");
  const draftId = useRef(init.draftId);
  const messageId = useRef<string>(undefined);
  const version = useRef(0);
  const savedVersion = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const done = useRef(false);

  const message = (): OutgoingMessage => ({
    ...fields.current,
    body: body.current,
    ...(init.threadId ? { threadId: init.threadId } : {}),
    ...(init.inReplyTo ? { inReplyTo: init.inReplyTo } : {}),
    ...(init.references ? { references: init.references } : {}),
    ...(quote.current ? { quote: quote.current } : {}),
  });

  const report = (prefix: string) => (err: unknown) => {
    if (err instanceof AuthError) onAuthError();
    else setStatus(`${prefix}: ${errorText(err)}`);
  };

  const save = (): Promise<void> => {
    clearTimeout(timer.current);
    const run = queue.current.then(async () => {
      const v = version.current;
      if (v === savedVersion.current) return;
      const m = message();
      if (!draftId.current && isBlank(m)) {
        savedVersion.current = v;
        return;
      }
      setStatus("Saving…");
      if (draftId.current) {
        messageId.current = (
          await api.updateDraft(draftId.current, m)
        ).messageId;
      } else {
        const saved = await api.createDraft(m);
        draftId.current = saved.id;
        messageId.current = saved.messageId;
      }
      savedVersion.current = v;
      setStatus("Draft saved");
    });
    queue.current = run.catch(() => {});
    return run;
  };

  const changed = () => {
    if (done.current) return;
    version.current++;
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => void save().catch(report("Save failed")),
      AUTOSAVE_MS,
    );
  };

  const finish = (notice?: string, keep = true) => {
    done.current = true;
    clearTimeout(timer.current);
    onClose(notice, keep ? messageId.current : undefined);
  };

  const send = async () => {
    if (busy || done.current) return;
    setBusy(true);
    setStatus("Sending…");
    clearTimeout(timer.current);
    await queue.current;
    try {
      const m = message();
      const entry = await api.send({
        ...m,
        ...(draftId.current ? { draftId: draftId.current } : {}),
      });
      onQueued(entry, init.context);
      finish();
    } catch (err) {
      report("Send failed")(err);
      setBusy(false);
    }
  };

  const close = async () => {
    if (busy || done.current) return;
    try {
      await save();
      finish(draftId.current ? "Draft saved" : undefined);
    } catch (err) {
      report("Save failed (:q! discards)")(err);
    }
  };

  const discard = async () => {
    if (busy || done.current) return;
    setBusy(true);
    clearTimeout(timer.current);
    await queue.current;
    const id = draftId.current;
    if (id) await api.deleteDraft(id).catch(() => {});
    finish(id ? "Draft discarded" : undefined, false);
  };

  const commands: EditorCommands = {
    save: () => void save().catch(report("Save failed")),
    quit: (force) => void (force ? discard() : close()),
    saveAndQuit: () => void close(),
  };

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (version.current !== savedVersion.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      clearTimeout(timer.current);
    };
  }, []);

  const field =
    (set: (v: string) => void) =>
    (value: string): void => {
      set(value);
      changed();
    };

  const panel = (
    <div
      className={inline ? "compose inline" : "compose"}
      role={inline ? "region" : "dialog"}
      aria-label={inline ? "Reply" : "New message"}
      onKeyDownCapture={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.stopPropagation();
          void send();
        }
      }}
      onKeyDown={(e) => {
        const inEditor = (e.target as Element).closest(".cm-editor");
        if (e.key === "Escape" && !inEditor) {
          e.preventDefault();
          void close();
        }
      }}
    >
      <header className="compose-header">
        <span>{subject.trim() || (inline ? "Draft" : "New message")}</span>
        <span className="compose-actions">
          <button type="button" onClick={() => void discard()}>
            Discard
          </button>
          <button type="button" onClick={() => void close()}>
            Close
          </button>
        </span>
      </header>
      <AddressInput
        label="To"
        value={to}
        onChange={field(setTo)}
        contacts={contacts}
        autoFocus={!init.to}
      />
      <AddressInput
        label="Cc"
        value={cc}
        onChange={field(setCc)}
        contacts={contacts}
      />
      <AddressInput
        label="Bcc"
        value={bcc}
        onChange={field(setBcc)}
        contacts={contacts}
      />
      <label className="compose-field">
        <span>Subject</span>
        <input
          value={subject}
          onChange={(e) => field(setSubject)(e.target.value)}
        />
      </label>
      {init.quote && keepQuote && (
        <div className="compose-quote">
          <span>{init.context ?? "Quoting the original message"}</span>
          <button
            type="button"
            onClick={() => {
              setKeepQuote(false);
              quote.current = undefined;
              changed();
            }}
          >
            Remove
          </button>
        </div>
      )}
      <Editor
        initialDoc={body.current}
        onChange={(doc) => {
          body.current = doc;
          changed();
        }}
        commands={commands}
        markdown
        placeholder="Write in Markdown. :w saves, :q closes, Ctrl-Enter sends"
        autoFocus={!!init.to}
        startInInsertMode={!!init.to && !init.body}
      />
      <footer className="compose-footer">
        <button
          type="button"
          className="send"
          disabled={busy}
          onClick={() => void send()}
        >
          Send <kbd>Ctrl-Enter</kbd>
        </button>
        <span className="compose-status">{status}</span>
        <span className="hint">
          <kbd>:w</kbd> save · <kbd>:q</kbd>/<kbd>ZZ</kbd> close ·{" "}
          <kbd>:q!</kbd> discard
        </span>
      </footer>
    </div>
  );
  return inline ? (
    panel
  ) : (
    <div className="overlay compose-overlay">{panel}</div>
  );
}
