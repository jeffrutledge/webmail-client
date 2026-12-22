import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, AuthError } from "./api.ts";
import { prepareEmail, textToHtml } from "./emailHtml.ts";
import {
  decodeEntities,
  displayName,
  emailAddress,
  formatDate,
  formatFullDate,
  participants,
} from "./format.ts";
import { eventToKey, KeySequencer } from "./keymap.ts";
import { MessageFrame, type MessageFrameHandle } from "./MessageFrame.tsx";
import type {
  Label,
  MessageView,
  ThreadDetail,
  ThreadSummary,
} from "./types.ts";

type Pane = 0 | 1 | 2;

const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));

const cls = (...names: (string | false | undefined)[]) =>
  names.filter(Boolean).join(" ");

const HELP: [string, string][] = [
  ["j / k", "Down / up in the focused panel (scrolls the message)"],
  ["h / l", "Focus the panel to the left / right"],
  ["Enter / o", "Open: focus the next panel"],
  ["u", "Back to the thread list"],
  ["n / p", "Next / previous message in the thread"],
  ["gg / G", "First / last"],
  ["Ctrl-d / Ctrl-u", "Half page down / up"],
  ["\\i", "Show images in this message"],
  ["\\I", "Always / no longer show images from this sender"],
  ["?", "Toggle this help"],
];

function renderMessage(message: MessageView, allowRemote: boolean) {
  const inline = new Map(
    message.attachments.flatMap((a) =>
      a.contentId ? [[a.contentId, a.attachmentId] as const] : [],
    ),
  );
  return prepareEmail(
    message.html ?? textToHtml(message.text ?? message.snippet),
    {
      allowRemote,
      inlineImageUrl: (cid) => {
        const attachmentId = inline.get(cid);
        return attachmentId
          ? `/api/messages/${encodeURIComponent(message.id)}/attachments/${encodeURIComponent(attachmentId)}/image`
          : undefined;
      },
    },
  );
}

export function App() {
  const [auth, setAuth] = useState<"loading" | "in" | "out">("loading");
  const [error, setError] = useState<string>();
  const [labels, setLabels] = useState<Label[]>([]);
  const [labelId] = useState("INBOX");
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [threadIdx, setThreadIdx] = useState(0);
  const [details, setDetails] = useState<Record<string, ThreadDetail>>({});
  const [messageIdx, setMessageIdx] = useState(0);
  const [pane, setPane] = useState<Pane>(0);
  const [help, setHelp] = useState(false);
  const [shownImages, setShownImages] = useState<Set<string>>(new Set());
  const [trustedSenders, setTrustedSenders] = useState<Set<string>>(new Set());
  const frame = useRef<MessageFrameHandle>(null);

  const fail = useCallback((err: unknown) => {
    if (err instanceof AuthError) setAuth("out");
    else setError(err instanceof Error ? err.message : String(err));
  }, []);

  useEffect(() => {
    api
      .trustedSenders()
      .then((list) => setTrustedSenders(new Set(list)))
      .catch(fail);
  }, [fail]);

  useEffect(() => {
    Promise.all([api.labels(), api.threads(labelId)])
      .then(([labels, page]) => {
        setLabels(labels);
        setThreads(page.threads);
        setNextPageToken(page.nextPageToken);
        setThreadIdx(0);
        setAuth("in");
      })
      .catch(fail);
  }, [labelId, fail]);

  const selectedThread = threads[threadIdx];
  const selectedId = selectedThread?.id;
  const detail = selectedId ? details[selectedId] : undefined;
  const messages = detail?.messages ?? [];
  const message = messages[messageIdx];
  const sender = message ? emailAddress(message.from) : "";
  const senderTrusted = trustedSenders.has(sender);
  const allowRemote =
    !!message && (senderTrusted || shownImages.has(message.id));
  const prepared = useMemo(
    () => (message ? renderMessage(message, allowRemote) : undefined),
    [message, allowRemote],
  );

  useEffect(() => {
    if (!selectedId || details[selectedId]) return;
    const timer = setTimeout(() => {
      api
        .thread(selectedId)
        .then((d) => setDetails((prev) => ({ ...prev, [selectedId]: d })))
        .catch(fail);
    }, 120);
    return () => clearTimeout(timer);
  }, [selectedId, details, fail]);

  useEffect(() => {
    setMessageIdx(Math.max(0, (detail?.messages.length ?? 0) - 1));
  }, [detail]);

  useEffect(() => {
    if (loadingMore || !nextPageToken || threadIdx < threads.length - 5) {
      return;
    }
    setLoadingMore(true);
    api
      .threads(labelId, nextPageToken)
      .then((page) => {
        setThreads((prev) => {
          const seen = new Set(prev.map((t) => t.id));
          return [...prev, ...page.threads.filter((t) => !seen.has(t.id))];
        });
        setNextPageToken(page.nextPageToken);
      })
      .catch(fail)
      .finally(() => setLoadingMore(false));
  }, [threadIdx, threads.length, nextPageToken, loadingMore, labelId, fail]);

  useEffect(() => {
    document
      .querySelector('[data-pane="0"] .selected')
      ?.scrollIntoView({ block: "nearest" });
  }, [threadIdx, auth]);
  useEffect(() => {
    document
      .querySelector('[data-pane="1"] .selected')
      ?.scrollIntoView({ block: "nearest" });
  }, [messageIdx, detail]);

  const live = useRef({
    pane,
    threads,
    messages,
    message,
    sender,
    trustedSenders,
  });
  live.current = { pane, threads, messages, message, sender, trustedSenders };

  const { sequencer, actions } = useMemo(() => {
    const move = (delta: number) => {
      const { pane, threads, messages } = live.current;
      if (pane === 0) {
        setThreadIdx((i) => clamp(i + delta, 0, threads.length - 1));
      } else if (pane === 1) {
        setMessageIdx((i) => clamp(i + delta, 0, messages.length - 1));
      }
    };
    const scroll = (lines: number) => {
      if (live.current.pane === 2) frame.current?.scrollBy(lines * 60);
      else move(lines);
    };
    const half = (dir: 1 | -1) => {
      if (live.current.pane === 2) {
        frame.current?.scrollBy((dir * (frame.current?.pageHeight() ?? 0)) / 2);
      } else {
        move(dir * 10);
      }
    };
    const jump = (where: "top" | "bottom") => {
      const { pane, threads, messages } = live.current;
      if (pane === 2) frame.current?.scrollTo(where);
      else if (pane === 0)
        setThreadIdx(where === "top" ? 0 : threads.length - 1);
      else setMessageIdx(where === "top" ? 0 : messages.length - 1);
    };
    const nextMessage = (delta: number) =>
      setMessageIdx((i) =>
        clamp(i + delta, 0, live.current.messages.length - 1),
      );
    const showImages = () => {
      const id = live.current.message?.id;
      if (id) setShownImages((prev) => new Set(prev).add(id));
    };
    const toggleTrust = () => {
      const { sender, trustedSenders } = live.current;
      if (!sender) return;
      const trust = !trustedSenders.has(sender);
      const apply = (add: boolean) =>
        setTrustedSenders((prev) => {
          const next = new Set(prev);
          if (add) next.add(sender);
          else next.delete(sender);
          return next;
        });
      apply(trust);
      (trust ? api.trustSender(sender) : api.untrustSender(sender)).catch(
        (err: unknown) => {
          apply(!trust);
          fail(err);
        },
      );
    };
    const right = () => setPane((p) => Math.min(2, p + 1) as Pane);

    const actions = { showImages, toggleTrust };
    const sequencer = new KeySequencer({
      j: () => scroll(1),
      k: () => scroll(-1),
      h: () => setPane((p) => Math.max(0, p - 1) as Pane),
      l: right,
      "<Enter>": right,
      o: right,
      u: () => setPane(0),
      n: () => nextMessage(1),
      p: () => nextMessage(-1),
      gg: () => jump("top"),
      G: () => jump("bottom"),
      "<C-d>": () => half(1),
      "<C-u>": () => half(-1),
      "<leader>i": showImages,
      "<leader>I": toggleTrust,
      "?": () => setHelp((h) => !h),
      "<Esc>": () => setHelp(false),
    });
    return { sequencer, actions };
  }, [fail]);

  const handleKey = useCallback(
    (e: KeyboardEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.("input, textarea, [contenteditable]")) return;
      const key = eventToKey(e);
      if (key && sequencer.feed(key)) e.preventDefault();
    },
    [sequencer],
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [handleKey]);

  if (auth === "loading") {
    return <div className="center">{error ?? "Loading…"}</div>;
  }
  if (auth === "out") {
    return (
      <div className="center">
        <a className="button" href="/auth/login">
          Sign in with Google
        </a>
      </div>
    );
  }

  const labelName = labels.find((l) => l.id === labelId)?.name ?? labelId;

  return (
    <div className="app">
      <header className="topbar">
        <span className="label-name">{labelName}</span>
        <span className="hint">? for keys</span>
      </header>
      <main className="panes">
        <section className={cls("pane", pane === 0 && "focused")} data-pane="0">
          {threads.map((t, i) => (
            <div
              key={t.id}
              className={cls(
                "row",
                i === threadIdx && "selected",
                t.unread && "unread",
              )}
              onClick={() => {
                setThreadIdx(i);
                setPane(0);
              }}
            >
              <div className="row-top">
                <span className="who">{participants(t.from)}</span>
                <span className="date">{formatDate(t.date)}</span>
              </div>
              <div className="subject">{t.subject || "(no subject)"}</div>
              <div className="snippet">{decodeEntities(t.snippet)}</div>
            </div>
          ))}
          {loadingMore && <div className="empty">Loading…</div>}
          {threads.length === 0 && (
            <div className="empty">No conversations</div>
          )}
        </section>

        <section className={cls("pane", pane === 1 && "focused")} data-pane="1">
          {selectedThread && (
            <h2 className="thread-subject">
              {selectedThread.subject || "(no subject)"}
            </h2>
          )}
          {selectedThread && !detail && <div className="empty">Loading…</div>}
          {messages.map((m, i) => (
            <div
              key={m.id}
              className={cls(
                "row",
                i === messageIdx && "selected",
                m.labelIds.includes("UNREAD") && "unread",
              )}
              onClick={() => {
                setMessageIdx(i);
                setPane(1);
              }}
            >
              <div className="row-top">
                <span className="who">{displayName(m.from)}</span>
                <span className="date">{formatDate(m.date)}</span>
              </div>
              <div className="snippet">{decodeEntities(m.snippet)}</div>
            </div>
          ))}
        </section>

        <section
          className={cls("pane", "message", pane === 2 && "focused")}
          data-pane="2"
        >
          {message && (
            <>
              <div className="message-header">
                <h2>{message.subject || "(no subject)"}</h2>
                <dl>
                  <dt>From</dt>
                  <dd>{message.from}</dd>
                  <dt>To</dt>
                  <dd>{message.to}</dd>
                  {message.cc && (
                    <>
                      <dt>Cc</dt>
                      <dd>{message.cc}</dd>
                    </>
                  )}
                  <dt>Date</dt>
                  <dd>{formatFullDate(message.date)}</dd>
                </dl>
                {message.attachments.some((a) => !a.contentId) && (
                  <ul className="attachments">
                    {message.attachments
                      .filter((a) => !a.contentId)
                      .map((a) => (
                        <li key={a.attachmentId}>
                          📎 {a.filename || a.mimeType}
                        </li>
                      ))}
                  </ul>
                )}
              </div>
              {prepared && prepared.remoteCount > 0 && (
                <div className="images-banner">
                  {allowRemote ? (
                    <span>
                      {senderTrusted
                        ? `Images from ${sender} are always shown.`
                        : "Images are shown for this message."}
                    </span>
                  ) : (
                    <>
                      <span>Images in this message are hidden.</span>
                      <button onClick={actions.showImages}>
                        Show images <kbd>{"\\i"}</kbd>
                      </button>
                    </>
                  )}
                  <button onClick={actions.toggleTrust}>
                    {senderTrusted
                      ? "Stop always showing"
                      : `Always show from ${sender}`}{" "}
                    <kbd>{"\\I"}</kbd>
                  </button>
                </div>
              )}
              {prepared && (
                <MessageFrame
                  ref={frame}
                  doc={prepared.doc}
                  onKeyDown={handleKey}
                />
              )}
            </>
          )}
        </section>
      </main>
      {error && (
        <footer className="statusline" onClick={() => setError(undefined)}>
          {error}
        </footer>
      )}
      {help && (
        <div className="overlay" onClick={() => setHelp(false)}>
          <div className="help">
            <h2>Keys</h2>
            <dl>
              {HELP.map(([k, d]) => (
                <div key={k}>
                  <dt>
                    <kbd>{k}</kbd>
                  </dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}
