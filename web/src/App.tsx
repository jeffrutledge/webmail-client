import {
  lazy,
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api, AuthError, type ThreadQuery } from "./api.ts";
import type { ComposeInit } from "./Compose.tsx";
import { prepareEmail, textToHtml } from "./emailHtml.ts";
import { attachmentUrl, formatSize, listedAttachments } from "./attachments.ts";
import {
  decodeEntities,
  displayName,
  emailAddress,
  formatDate,
  formatFullDate,
  participants,
} from "./format.ts";
import { FuzzyPicker } from "./FuzzyPicker.tsx";
import { eventToKey, KeySequencer } from "./keymap.ts";
import {
  labelName,
  commonLabels,
  mergeLabelEdit,
  pickableLabels,
} from "./labels.ts";
import { mergeRefresh } from "./refresh.ts";
import { quoteContext, replyInit, type ReplyMode } from "./reply.ts";
import { MessageFrame, type MessageFrameHandle } from "./MessageFrame.tsx";
import { applyDelta, labelDelta, restoreThread } from "./undo.ts";
import { moveWindow, type Pane, type WindowLayout } from "./windows.ts";
import type {
  Contact,
  Label,
  MessageView,
  OutboxEntry,
  ThreadDetail,
  ThreadSummary,
} from "./types.ts";

const Compose = lazy(() =>
  import("./Compose.tsx").then((m) => ({ default: m.Compose })),
);
const LabelEditor = lazy(() =>
  import("./LabelEditor.tsx").then((m) => ({ default: m.LabelEditor })),
);

interface LabelEdit {
  /** Each thread with its current user label names. */
  threads: {
    id: string;
    names: string[];
    thread: ThreadSummary;
    index: number;
  }[];
  subject: string;
  /** Labels shown for editing: those every thread has. */
  current: string[];
}

/** A label change that `u` can reverse. */
interface LabelUndo {
  kind: "labels";
  /** What was done, e.g. "archive". */
  what: string;
  view: View;
  /** Each thread as it was, where it was listed, and its labels after. */
  changes: { thread: ThreadSummary; index: number; after: string[] }[];
}
/** A reply or draft being edited in the message pane. */
interface InlineCompose {
  init: ComposeInit;
  threadId: string;
  /** The draft message it was opened from, if any. */
  replaces?: string;
}

type UndoEntry = LabelUndo | { kind: "send"; id: string };

const UNDO_DEPTH = 50;

type View =
  | { kind: "label"; labelId: string }
  | { kind: "search"; q: string }
  | { kind: "all" };

const INBOX: View = { kind: "label", labelId: "INBOX" };
const labelView = (labelId: string): View => ({ kind: "label", labelId });
const viewQuery = (v: View): ThreadQuery =>
  v.kind === "label"
    ? { labelId: v.labelId }
    : v.kind === "search"
      ? { q: v.q }
      : {};

const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));

const cls = (...names: (string | false | undefined)[]) =>
  names.filter(Boolean).join(" ");

const HELP: [string, string][] = [
  [
    "j / k",
    "Next / previous conversation (scrolls when the message is focused)",
  ],
  ["J / K", "Next / previous message"],
  ["h / l", "Focus the list / the message"],
  ["Ctrl-w h/j/k/l", "Move between the list, the message and the reply"],
  ["Ctrl-w w / W", "Next / previous window"],
  ["gg / G", "First / last conversation"],
  ["c", "Compose"],
  ["R", "Refresh (also every minute and when the tab regains focus)"],
  ["Enter", "Open the message; on a draft, edit it"],
  ["r / a / f", "Reply / reply all / forward, in the conversation"],
  ["x", "Select / unselect conversation (Esc clears)"],
  ["e", "Archive (the selection, if any)"],
  ["u / z", "Undo: archive, labels, read / unread, or stop a send"],
  ["\\u", "Stop the latest send and edit it (or click its banner)"],
  ["I / U", "Mark read / unread (opening a thread marks it read)"],
  ["L", "Edit labels (of the selection: the labels they share)"],
  ["/", "Search (Gmail search syntax)"],
  ["\\fl", "Go to a label (fuzzy finder)"],
  ["gi / gs / gd", "Go to inbox / sent / drafts"],
  ["gp / ga", "Go to spam / all mail"],
  ["Ctrl-d / Ctrl-u", "Half page down / up"],
  ["\\i", "Show images in this message"],
  ["\\I", "Always / no longer show images from this sender"],
  ["\\t", "Toggle theme colors in messages / their own colors"],
  ["?", "Toggle this help"],
];

const MESSAGE_THEME_KEY = "webmail.messageTheme";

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
  const [notice, setNotice] = useState<string>();
  const [labels, setLabels] = useState<Label[]>([]);
  const [view, setView] = useState<View>(INBOX);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [labelPicker, setLabelPicker] = useState(false);
  const [search, setSearch] = useState<string>();
  const [compose, setCompose] = useState<ComposeInit>();
  const [inline, setInline] = useState<InlineCompose>();
  const [labelEdit, setLabelEdit] = useState<LabelEdit>();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [me, setMe] = useState("");
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [threadIdx, setThreadIdx] = useState(0);
  const [details, setDetails] = useState<Record<string, ThreadDetail>>({});
  const [messageIdx, setMessageIdx] = useState(0);
  const [pane, setPane] = useState<Pane>(0);
  const lastRight = useRef<1 | 2>(1);
  const composeWindow = useRef<HTMLDivElement>(null);
  const composeFocus = useRef<HTMLElement>(undefined);
  const [help, setHelp] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [shownImages, setShownImages] = useState<Set<string>>(new Set());
  const [trustedSenders, setTrustedSenders] = useState<Set<string>>(new Set());
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
  const [now, setNow] = useState(Date.now);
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
    api.labels().then(setLabels).catch(fail);
  }, [fail]);

  useEffect(() => {
    if (auth !== "in") return;
    api
      .profile()
      .then((p) => setMe(p.email))
      .catch(fail);
  }, [auth, fail]);

  const contactsLoaded = useRef(false);
  useEffect(() => {
    const composing = compose !== undefined || inline !== undefined;
    if (auth !== "in" || !composing || contactsLoaded.current) return;
    contactsLoaded.current = true;
    api
      .contacts()
      .then(setContacts)
      .catch((err: unknown) => {
        contactsLoaded.current = false;
        if (err instanceof AuthError) setAuth("out");
      });
  }, [auth, compose, inline]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const viewRef = useRef(view);
  viewRef.current = view;
  const lastThreadsRefresh = useRef(0);
  useEffect(() => {
    let current = true;
    setLoadingThreads(true);
    setThreads([]);
    setNextPageToken(undefined);
    setThreadIdx(0);
    setPane(0);
    api
      .threads(viewQuery(view))
      .then((page) => {
        if (!current) return;
        lastThreadsRefresh.current = Date.now();
        setThreads(page.threads);
        setNextPageToken(page.nextPageToken);
        setAuth("in");
      })
      .catch(fail)
      .finally(() => current && setLoadingThreads(false));
    return () => {
      current = false;
    };
  }, [view, fail]);

  useEffect(() => {
    setChecked((prev) => {
      if (prev.size === 0) return prev;
      const ids = new Set(threads.map((t) => t.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [threads]);

  const selectedThread = threads[threadIdx];
  const selectedId = selectedThread?.id;
  const detail = selectedId ? details[selectedId] : undefined;
  const messages = detail?.messages ?? [];
  const message = messages[messageIdx];
  /** With a reply open, the message shown above it; hidden if it's the draft being edited. */
  const showMessage = !!message && message.id !== inline?.replaces;
  const sender = message ? emailAddress(message.from) : "";
  const senderTrusted = trustedSenders.has(sender);
  const allowRemote =
    !!message && (senderTrusted || shownImages.has(message.id));
  const threadLabels = useMemo(
    () =>
      (selectedThread?.labelIds ?? []).flatMap((id) => {
        const l = labels.find((x) => x.id === id);
        return l?.type === "user" ? [l] : [];
      }),
    [selectedThread, labels],
  );
  const attachments = useMemo(
    () => (message ? listedAttachments(message) : []),
    [message],
  );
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

  /** Which message to select once the newly selected thread has loaded. */
  const entry = useRef<"first" | "last">("last");
  const detailLoaded = !!detail;
  useEffect(() => {
    if (!detailLoaded) return;
    const count = live.current.messages.length;
    setMessageIdx(entry.current === "first" ? 0 : Math.max(0, count - 1));
    entry.current = "last";
  }, [selectedId, detailLoaded]);

  useEffect(() => {
    if (loadingMore || !nextPageToken || threadIdx < threads.length - 5) {
      return;
    }
    setLoadingMore(true);
    const forView = view;
    api
      .threads(viewQuery(view), nextPageToken)
      .then((page) => {
        if (viewRef.current !== forView) return;
        setThreads((prev) => {
          const seen = new Set(prev.map((t) => t.id));
          return [...prev, ...page.threads.filter((t) => !seen.has(t.id))];
        });
        setNextPageToken(page.nextPageToken);
      })
      .catch(fail)
      .finally(() => setLoadingMore(false));
  }, [threadIdx, threads.length, nextPageToken, loadingMore, view, fail]);

  useEffect(() => {
    document
      .querySelector('[data-pane="0"] .row.selected')
      ?.scrollIntoView({ block: "nearest" });
    document
      .querySelector('[data-pane="0"] .msg-row.selected')
      ?.scrollIntoView({ block: "nearest" });
  }, [threadIdx, messageIdx, detailLoaded, auth]);

  const [themedMessages, setThemedMessages] = useState(
    () => localStorage.getItem(MESSAGE_THEME_KEY) !== "off",
  );
  useEffect(() => {
    localStorage.setItem(MESSAGE_THEME_KEY, themedMessages ? "on" : "off");
  }, [themedMessages]);

  const live = useRef({
    pane,
    threads,
    messages,
    message,
    sender,
    trustedSenders,
    view,
    me,
    threadIdx,
    messageIdx,
    labels,
    nextPageToken: undefined as string | undefined,
    loadingThreads: true,
    themedMessages: true,
    checked: new Set<string>(),
    help: false,
    outbox: [] as OutboxEntry[],
    inline: undefined as InlineCompose | undefined,
    showMessage: false,
    composing: false,
    modal: false,
  });
  live.current = {
    pane,
    threads,
    messages,
    message,
    sender,
    trustedSenders,
    view,
    me,
    threadIdx,
    messageIdx,
    labels,
    nextPageToken,
    loadingThreads,
    themedMessages,
    checked,
    help,
    outbox,
    inline,
    showMessage,
    composing: compose !== undefined || inline !== undefined,
    modal:
      labelPicker ||
      search !== undefined ||
      compose !== undefined ||
      labelEdit !== undefined,
  };
  const pickable = useMemo(() => pickableLabels(labels), [labels]);
  const userLabelNames = useMemo(
    () =>
      labels
        .filter((l) => l.type === "user")
        .map((l) => l.name)
        .sort((a, b) => a.localeCompare(b)),
    [labels],
  );

  /** Marks a thread read or unread, locally at once and then in Gmail. */
  const markRead = useCallback(
    (threadId: string, unread: boolean) => {
      const apply = (unread: boolean) => {
        const relabel = (labelIds: string[]) =>
          unread
            ? [...new Set([...labelIds, "UNREAD"])]
            : labelIds.filter((l) => l !== "UNREAD");
        setThreads((prev) =>
          prev.map((t) =>
            t.id === threadId
              ? { ...t, unread, labelIds: relabel(t.labelIds) }
              : t,
          ),
        );
        setDetails((prev) => {
          const d = prev[threadId];
          if (!d) return prev;
          const messages = d.messages.map((m) => ({
            ...m,
            labelIds: relabel(m.labelIds),
          }));
          return { ...prev, [threadId]: { ...d, messages } };
        });
      };
      apply(unread);
      api
        .threadAction(threadId, unread ? "unread" : "read")
        .catch((err: unknown) => {
          apply(!unread);
          fail(err);
        });
    },
    [fail],
  );

  const openedUnread =
    pane === 1 && selectedThread?.unread ? selectedThread.id : undefined;
  const autoRead = useRef<string>(undefined);
  useEffect(() => {
    if (pane === 0) {
      autoRead.current = undefined;
      return;
    }
    if (!openedUnread || autoRead.current === openedUnread) return;
    autoRead.current = openedUnread;
    markRead(openedUnread, false);
  }, [pane, openedUnread, markRead]);

  /** Updates a thread's labels, dropping it from a label view it no longer belongs to. */
  const applyLabels = useCallback((threadId: string, labelIds: string[]) => {
    const view = viewRef.current;
    const keep = view.kind !== "label" || labelIds.includes(view.labelId);
    setThreads((prev) => {
      const next = keep
        ? prev.map((t) => (t.id === threadId ? { ...t, labelIds } : t))
        : prev.filter((t) => t.id !== threadId);
      setThreadIdx((i) => clamp(i, 0, Math.max(0, next.length - 1)));
      return next;
    });
  }, []);

  /** Fetches a conversation again, selecting `select` if it's the open one. */
  const reloadThread = useCallback(
    (threadId: string, select?: string) => {
      api
        .thread(threadId)
        .then((d) => {
          setDetails((prev) => ({ ...prev, [threadId]: d }));
          const { threads, threadIdx } = live.current;
          if (threads[threadIdx]?.id !== threadId) return;
          const i = select ? d.messages.findIndex((m) => m.id === select) : -1;
          setMessageIdx((prev) =>
            i >= 0 ? i : clamp(prev, 0, Math.max(0, d.messages.length - 1)),
          );
        })
        .catch(fail);
    },
    [fail],
  );

  const stopping = useRef(new Set<string>());
  const refreshing = useRef(false);
  const refreshOutbox = useCallback(() => {
    if (refreshing.current) return;
    refreshing.current = true;
    api
      .outbox()
      .then((list) => {
        const ids = new Set(list.map((e) => e.id));
        const sent = live.current.outbox.filter(
          (e) => !ids.has(e.id) && !e.error && !stopping.current.has(e.id),
        ).length;
        if (sent > 0) {
          setNotice(sent === 1 ? "Message sent" : `${sent} messages sent`);
          const { threads, threadIdx, inline } = live.current;
          const keep = [threads[threadIdx]?.id, inline?.threadId];
          setDetails((prev) =>
            Object.fromEntries(
              Object.entries(prev).filter(([id]) => keep.includes(id)),
            ),
          );
          if (keep[0] && keep[0] !== keep[1]) reloadThread(keep[0]);
        }
        setOutbox(list.filter((e) => !stopping.current.has(e.id)));
      })
      .catch(fail)
      .finally(() => (refreshing.current = false));
  }, [fail, reloadThread]);

  useEffect(() => {
    if (auth === "in") refreshOutbox();
  }, [auth, refreshOutbox]);

  const refreshingThreads = useRef(false);
  /** Reloads the current view's first page, keeping the selected conversation. */
  const refreshThreads = useCallback(
    (manual: boolean) => {
      if (manual) setNotice("Refreshing…");
      if (refreshingThreads.current || live.current.loadingThreads) return;
      if (!manual && Date.now() - lastThreadsRefresh.current < 30_000) return;
      refreshingThreads.current = true;
      lastThreadsRefresh.current = Date.now();
      const forView = viewRef.current;
      api
        .threads(viewQuery(forView))
        .then((page) => {
          if (viewRef.current !== forView) return;
          const { threads, threadIdx, nextPageToken, inline } = live.current;
          const selected = threads[threadIdx]?.id;
          const editing = inline?.threadId;
          const result = mergeRefresh(threads, nextPageToken, page);
          const idx = result.threads.findIndex((t) => t.id === selected);
          setThreads(result.threads);
          setNextPageToken(result.nextPageToken);
          setThreadIdx(
            idx >= 0
              ? idx
              : clamp(threadIdx, 0, Math.max(0, result.threads.length - 1)),
          );
          if (result.changed.length > 0) {
            setDetails((prev) => {
              const next = { ...prev };
              for (const id of result.changed) {
                if (id !== selected && id !== editing) delete next[id];
              }
              return next;
            });
          }
          if (
            selected &&
            selected !== editing &&
            result.changed.includes(selected)
          ) {
            reloadThread(selected);
          }
          if (manual) {
            const n = result.added;
            setNotice(
              n === 0
                ? "No new conversations"
                : n === 1
                  ? "1 new conversation"
                  : `${n} new conversations`,
            );
          }
        })
        .catch((err: unknown) => {
          if (manual || err instanceof AuthError) fail(err);
        })
        .finally(() => (refreshingThreads.current = false));
    },
    [fail, reloadThread],
  );

  useEffect(() => {
    if (auth !== "in") return;
    const onFocus = () => {
      if (document.visibilityState === "visible") refreshThreads(false);
    };
    const timer = setInterval(onFocus, 60_000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [auth, refreshThreads]);

  const waiting = outbox.some((e) => !e.error);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (live.current.outbox.some((e) => !e.error && e.sendAt <= t)) {
        refreshOutbox();
      }
    }, 500);
    return () => clearInterval(timer);
  }, [waiting, refreshOutbox]);

  /** Contexts ("Quoting Ada") of messages queued from this page, for reopening them. */
  const sendContexts = useRef(new Map<string, string>());

  /** Takes a queued (or failed) send off the queue and reopens it in compose. */
  const stopSend = useCallback(
    (id: string) => {
      if (live.current.composing) {
        setNotice("Close the open message first");
        return;
      }
      if (stopping.current.has(id)) return;
      stopping.current.add(id);
      api
        .stopSend(id)
        .then(({ draftId, message }) => {
          setOutbox((prev) => prev.filter((e) => e.id !== id));
          const context =
            sendContexts.current.get(id) ??
            (message.quote?.mode === "forward"
              ? "Forwarding the original message"
              : undefined);
          setCompose({ ...message, draftId, ...(context ? { context } : {}) });
          setNotice("Sending stopped");
        })
        .catch((err: unknown) => {
          fail(err);
          refreshOutbox();
        })
        .finally(() => {
          stopping.current.delete(id);
          sendContexts.current.delete(id);
        });
    },
    [fail, refreshOutbox],
  );

  const sendNow = useCallback(
    (id: string) => {
      setOutbox((prev) =>
        prev.map((e) => (e.id === id ? { ...e, sending: true } : e)),
      );
      api.sendNow(id).catch(fail).finally(refreshOutbox);
    },
    [fail, refreshOutbox],
  );

  const relabelDetail = useCallback(
    (threadId: string, delta: { add: string[]; remove: string[] }) =>
      setDetails((prev) => {
        const d = prev[threadId];
        if (!d) return prev;
        const messages = d.messages.map((m) => ({
          ...m,
          labelIds: applyDelta(m.labelIds, delta),
        }));
        return { ...prev, [threadId]: { ...d, messages } };
      }),
    [],
  );

  const undoStack = useRef<UndoEntry[]>([]);
  const pushUndo = useCallback((entry: UndoEntry) => {
    if (entry.kind === "labels") {
      const changes = entry.changes.filter(({ thread, after }) => {
        const { add, remove } = labelDelta(thread.labelIds, after);
        return add.length + remove.length > 0;
      });
      if (changes.length === 0) return;
      entry = { ...entry, changes };
    }
    undoStack.current = [...undoStack.current.slice(1 - UNDO_DEPTH), entry];
  }, []);

  const undo = useCallback(() => {
    let top = undoStack.current.pop();
    const queued = (e: UndoEntry) =>
      e.kind === "labels" || live.current.outbox.some((q) => q.id === e.id);
    while (top && !queued(top)) top = undoStack.current.pop();
    if (!top) {
      setNotice("Nothing to undo");
      return;
    }
    if (top.kind === "send") {
      stopSend(top.id);
      return;
    }
    const view = viewRef.current;
    const labelId = view.kind === "label" ? view.labelId : undefined;
    const reinsert = view === top.view;
    for (const { thread, index, after } of top.changes) {
      const delta = labelDelta(after, thread.labelIds);
      setThreads((prev) =>
        restoreThread(prev, thread, index, delta, {
          ...(labelId ? { labelId } : {}),
          reinsert,
        }),
      );
      relabelDetail(thread.id, delta);
      api
        .changeThreadLabels(thread.id, delta.add, delta.remove)
        .catch((err: unknown) => {
          relabelDetail(thread.id, labelDelta(thread.labelIds, after));
          fail(err);
        });
    }
    const first = top.changes[0];
    if (reinsert && first) {
      const count = live.current.threads.length + top.changes.length;
      setThreadIdx(clamp(first.index, 0, count - 1));
    }
    setNotice(`Undid ${top.what}`);
  }, [fail, relabelDetail, stopSend]);

  const { sequencer, actions } = useMemo(() => {
    const goToThread = (index: number, at: "first" | "last" = "last") => {
      const { threads, threadIdx } = live.current;
      const next = clamp(index, 0, threads.length - 1);
      if (next === threadIdx || next < 0) return;
      entry.current = at;
      setThreadIdx(next);
    };
    const moveThread = (delta: number) =>
      goToThread(live.current.threadIdx + delta);
    /** Steps through messages in list order, crossing into the next or previous thread. */
    const moveMessage = (dir: 1 | -1) => {
      const { messages, messageIdx, threadIdx } = live.current;
      const next = messageIdx + dir;
      if (next >= 0 && next < messages.length) setMessageIdx(next);
      else goToThread(threadIdx + dir, dir > 0 ? "first" : "last");
    };
    const scroll = (dir: 1 | -1) => {
      if (live.current.pane === 1) frame.current?.scrollBy(dir * 60);
      else moveThread(dir);
    };
    const half = (dir: 1 | -1) => {
      if (live.current.pane === 1) {
        frame.current?.scrollBy((dir * (frame.current?.pageHeight() ?? 0)) / 2);
      } else {
        moveThread(dir * 10);
      }
    };
    const jump = (where: "top" | "bottom") => {
      const { pane, threads } = live.current;
      if (pane === 1) frame.current?.scrollTo(where);
      else goToThread(where === "top" ? 0 : threads.length - 1);
    };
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
    const layout = (): WindowLayout => ({
      message: live.current.showMessage,
      compose: live.current.inline !== undefined,
      lastRight: lastRight.current,
    });
    const right = () => {
      if (live.current.pane !== 0) return;
      const next = moveWindow(0, "l", layout());
      if (next !== undefined) setPane(next);
    };
    const composeElsewhere = () => {
      if (!live.current.inline) return false;
      setNotice("Close the open reply first");
      return true;
    };
    /** The selected threads, or else the one under the cursor. */
    const targets = () => {
      const { threads, threadIdx, checked } = live.current;
      if (checked.size > 0) {
        return threads.flatMap((thread, index) =>
          checked.has(thread.id) ? [{ thread, index }] : [],
        );
      }
      const thread = threads[threadIdx];
      return thread ? [{ thread, index: threadIdx }] : [];
    };
    const toggleChecked = () => {
      const thread = live.current.threads[live.current.threadIdx];
      if (!thread) return;
      setChecked((prev) => {
        const next = new Set(prev);
        if (!next.delete(thread.id)) next.add(thread.id);
        return next;
      });
    };
    const archive = () => {
      const list = targets();
      if (list.length === 0) return;
      const { view } = live.current;
      pushUndo({
        kind: "labels",
        what: "archive",
        view,
        changes: list.map(({ thread, index }) => ({
          thread,
          index,
          after: thread.labelIds.filter((l) => l !== "INBOX"),
        })),
      });
      for (const { thread } of list) {
        applyLabels(
          thread.id,
          thread.labelIds.filter((l) => l !== "INBOX"),
        );
      }
      setChecked(new Set());
      setNotice(
        `${list.length === 1 ? "Archived" : `Archived ${list.length} conversations`} · u to undo`,
      );
      for (const { thread, index } of list) {
        api.threadAction(thread.id, "archive").catch((err: unknown) => {
          fail(err);
          if (viewRef.current !== view) return;
          setThreads((prev) =>
            prev.some((t) => t.id === thread.id)
              ? prev
              : [...prev.slice(0, index), thread, ...prev.slice(index)],
          );
        });
      }
    };
    const editLabels = () => {
      const list = targets();
      if (list.length === 0) return;
      const user = new Map(
        live.current.labels
          .filter((l) => l.type === "user")
          .map((l) => [l.id, l.name]),
      );
      const threads = list.map(({ thread, index }) => ({
        id: thread.id,
        names: thread.labelIds.flatMap((id) => user.get(id) ?? []),
        thread,
        index,
      }));
      setLabelEdit({
        threads,
        subject:
          list.length === 1
            ? list[0]!.thread.subject
            : `${list.length} conversations`,
        current: commonLabels(threads.map((t) => t.names)),
      });
    };
    const setRead = (unread: boolean) => {
      const list = targets();
      pushUndo({
        kind: "labels",
        what: unread ? "mark as unread" : "mark as read",
        view: live.current.view,
        changes: list.map(({ thread, index }) => ({
          thread,
          index,
          after: unread
            ? [...new Set([...thread.labelIds, "UNREAD"])]
            : thread.labelIds.filter((l) => l !== "UNREAD"),
        })),
      });
      for (const { thread } of list) markRead(thread.id, unread);
      if (unread && list.length > 0) setPane(0);
    };
    const reply = (mode: ReplyMode) => {
      const { message, me, inline } = live.current;
      if (inline) {
        setPane(2);
        return;
      }
      if (!message) return;
      setInline({
        init: replyInit(message, mode, me),
        threadId: message.threadId,
      });
      setPane(2);
    };
    /** Opens the message, or a draft in the editor. */
    const open = () => {
      const { message, messages } = live.current;
      if (!message) return;
      if (!message.labelIds.includes("DRAFT")) {
        setPane(1);
        return;
      }
      if (live.current.inline?.replaces === message.id) {
        setPane(2);
        return;
      }
      if (composeElsewhere()) return;
      setNotice("Opening draft…");
      api
        .openDraft(message.id)
        .then(({ draftId, message: m, warning }) => {
          if (live.current.composing || live.current.message !== message) {
            return;
          }
          const original =
            m.quote && messages.find((x) => x.id === m.quote!.messageId);
          setInline({
            init: {
              ...m,
              draftId,
              ...(m.quote && original
                ? { context: quoteContext(original, m.quote.mode) }
                : {}),
              ...(warning ? { warning } : {}),
            },
            threadId: message.threadId,
            replaces: message.id,
          });
          if (original) setMessageIdx(messages.indexOf(original));
          setPane(2);
          setNotice(undefined);
        })
        .catch(fail);
    };

    const toggleMessageTheme = () => {
      const next = !live.current.themedMessages;
      setThemedMessages(next);
      setNotice(
        next ? "Messages in theme colors" : "Messages in their own colors",
      );
    };

    const actions = { showImages, toggleTrust, open };
    const sequencer = new KeySequencer({
      j: () => scroll(1),
      k: () => scroll(-1),
      h: () => setPane(0),
      J: () => moveMessage(1),
      K: () => moveMessage(-1),
      l: right,
      gg: () => jump("top"),
      G: () => jump("bottom"),
      "<C-d>": () => half(1),
      "<C-u>": () => half(-1),
      "<leader>i": showImages,
      "<leader>I": toggleTrust,
      "<leader>t": toggleMessageTheme,
      "?": () => setHelp((h) => !h),
      "<Esc>": () => {
        if (live.current.help) setHelp(false);
        else setChecked(new Set());
      },
      x: toggleChecked,
      "<Enter>": open,
      c: () => {
        if (!composeElsewhere()) setCompose({});
      },
      R: () => refreshThreads(true),
      r: () => reply("reply"),
      a: () => reply("replyAll"),
      f: () => reply("forward"),
      e: archive,
      I: () => setRead(false),
      U: () => setRead(true),
      u: undo,
      z: undo,
      "<leader>u": () => {
        const latest = live.current.outbox.filter((e) => !e.sending).at(-1);
        if (latest) stopSend(latest.id);
        else setNotice("No messages waiting to send");
      },
      L: editLabels,
      "/": () => {
        const { view } = live.current;
        setSearch(view.kind === "search" ? view.q : "");
      },
      "<leader>fl": () => setLabelPicker(true),
      gi: () => setView(INBOX),
      gs: () => setView(labelView("SENT")),
      gd: () => setView(labelView("DRAFT")),
      gp: () => setView(labelView("SPAM")),
      ga: () => setView({ kind: "all" }),
    });
    return { sequencer, actions };
  }, [fail, applyLabels, markRead, pushUndo, undo, stopSend, refreshThreads]);

  const onQueued = useCallback(
    (entry: OutboxEntry, context?: string) => {
      if (context) sendContexts.current.set(entry.id, context);
      setNow(Date.now());
      setOutbox((prev) => [...prev.filter((e) => e.id !== entry.id), entry]);
      pushUndo({ kind: "send", id: entry.id });
    },
    [pushUndo],
  );

  const handleKey = useCallback(
    (e: KeyboardEvent) => {
      const target = e.target as Element | null;
      if (live.current.modal || live.current.pane === 2) return;
      if (target?.closest?.("input, textarea, [contenteditable], .compose")) {
        return;
      }
      const key = eventToKey(e);
      if (key && sequencer.feed(key)) e.preventDefault();
    },
    [sequencer],
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [handleKey]);

  const windowPending = useRef(false);
  const windowTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** `Ctrl-w` window commands, ahead of the editor. Returns true if it took the key. */
  const windowKey = useCallback((e: KeyboardEvent): boolean => {
    const key = eventToKey(e);
    if (!key) return false;
    if (windowPending.current) {
      windowPending.current = false;
      clearTimeout(windowTimer.current);
      e.preventDefault();
      e.stopPropagation();
      const { pane, inline, showMessage } = live.current;
      const next = moveWindow(pane, key.replace(/^C-/, ""), {
        message: showMessage,
        compose: inline !== undefined,
        lastRight: lastRight.current,
      });
      if (next !== undefined) setPane(next);
      return true;
    }
    if (key !== "C-w") return false;
    const scroller = (e.target as Element | null)?.closest?.(".cm-scroller");
    if (scroller && !scroller.classList.contains("cm-vimMode")) return false;
    e.preventDefault();
    e.stopPropagation();
    if (live.current.modal) return true;
    windowPending.current = true;
    windowTimer.current = setTimeout(() => {
      windowPending.current = false;
    }, 1000);
    return true;
  }, []);

  useEffect(() => {
    window.addEventListener("keydown", windowKey, true);
    return () => window.removeEventListener("keydown", windowKey, true);
  }, [windowKey]);

  const frameKey = useCallback(
    (e: KeyboardEvent) => {
      if (!windowKey(e)) handleKey(e);
    },
    [windowKey, handleKey],
  );

  useEffect(() => {
    if (pane === 2 && !inline) setPane(1);
    else if (pane === 1 && inline && !showMessage) setPane(2);
  }, [pane, inline, showMessage]);

  useEffect(() => {
    if (pane !== 0) lastRight.current = pane;
    const win = composeWindow.current;
    const active = document.activeElement;
    const inCompose = !!win && !!active && win.contains(active);
    if (pane === 2 && win && !inCompose) {
      const last = composeFocus.current;
      (last && win.contains(last)
        ? last
        : win.querySelector<HTMLElement>(".cm-content")
      )?.focus();
    } else if (pane !== 2 && inCompose && active instanceof HTMLElement) {
      active.blur();
    }
  }, [pane, inline]);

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

  const title =
    view.kind === "search"
      ? `Search: ${view.q}`
      : view.kind === "all"
        ? "All Mail"
        : labelName(
            labels.find((l) => l.id === view.labelId) ?? {
              id: view.labelId,
              name: view.labelId,
              type: "system",
            },
          );

  return (
    <div className="app">
      <header className="topbar">
        {search === undefined ? (
          <span className="label-name">{title}</span>
        ) : (
          <form
            className="search"
            onSubmit={(e) => {
              e.preventDefault();
              const q = search.trim();
              setSearch(undefined);
              setView(q ? { kind: "search", q } : INBOX);
            }}
          >
            <span>/</span>
            <input
              autoFocus
              value={search}
              placeholder="Search mail"
              spellCheck={false}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setSearch(undefined);
                }
              }}
              onBlur={() => setSearch(undefined)}
            />
          </form>
        )}
        <span className="hint">
          {checked.size > 0
            ? `${checked.size} selected · Esc to clear`
            : "? for keys"}
        </span>
      </header>
      <main className="panes">
        <section className={cls("pane", pane === 0 && "focused")} data-pane="0">
          {threads.map((t, i) => {
            const draftRow =
              inline?.threadId === t.id && !inline.replaces && i === threadIdx;
            const expanded =
              i === threadIdx && (messages.length > 1 || draftRow);
            return (
              <Fragment key={t.id}>
                <div
                  className={cls(
                    "row",
                    i === threadIdx && "selected",
                    expanded && "expanded",
                    checked.has(t.id) && "checked",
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
                  {!expanded && (
                    <div className="snippet">{decodeEntities(t.snippet)}</div>
                  )}
                </div>
                {expanded && (
                  <div className="thread-messages">
                    {messages.map((m, j) => (
                      <div
                        key={m.id}
                        className={cls(
                          "msg-row",
                          (inline?.replaces === m.id
                            ? pane === 2
                            : j === messageIdx && pane !== 2) && "selected",
                          inline?.replaces === m.id && "editing",
                          m.labelIds.includes("UNREAD") && "unread",
                        )}
                        onClick={() => {
                          if (inline?.replaces === m.id) {
                            setPane(2);
                            return;
                          }
                          setMessageIdx(j);
                          setPane(0);
                        }}
                      >
                        <div className="row-top">
                          <span className="who">
                            {m.labelIds.includes("DRAFT") ? (
                              <span className="draft">Draft</span>
                            ) : (
                              displayName(m.from)
                            )}
                          </span>
                          <span className="date">{formatDate(m.date)}</span>
                        </div>
                        <div className="snippet">
                          {decodeEntities(m.snippet)}
                        </div>
                      </div>
                    ))}
                    {draftRow && (
                      <div
                        className={cls(
                          "msg-row",
                          "editing",
                          pane === 2 && "selected",
                        )}
                        onClick={() => setPane(2)}
                      >
                        <div className="row-top">
                          <span className="who">
                            <span className="draft">Draft</span>
                          </span>
                        </div>
                        <div className="snippet">Editing</div>
                      </div>
                    )}
                  </div>
                )}
              </Fragment>
            );
          })}
          {(loadingMore || loadingThreads) && (
            <div className="empty">Loading…</div>
          )}
          {threads.length === 0 && !loadingThreads && (
            <div className="empty">No conversations</div>
          )}
        </section>

        <section
          className={cls(
            "pane",
            "message",
            inline ? "split" : pane === 1 && "focused",
          )}
          data-pane="1"
        >
          {showMessage && message && (
            <div
              className={cls("message-view", inline && pane === 1 && "focused")}
              onMouseDown={() => setPane(1)}
            >
              <div className="message-header">
                <h2>{message.subject || "(no subject)"}</h2>
                {threadLabels.length > 0 && (
                  <div className="chips">
                    {threadLabels.map((l) => (
                      <span key={l.id} className="chip">
                        {l.name}
                      </span>
                    ))}
                  </div>
                )}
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
                {attachments.length > 0 && (
                  <ul className="attachments">
                    {attachments.map((a) => (
                      <li key={a.attachmentId}>
                        <a
                          href={attachmentUrl(message.id, a)}
                          download={a.filename || "attachment"}
                          title={`Download ${a.filename || a.mimeType}`}
                        >
                          📎 {a.filename || a.mimeType}
                          <span className="size">{formatSize(a.size)}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {message.labelIds.includes("DRAFT") && (
                <div className="images-banner">
                  <span>This is a draft.</span>
                  <button onClick={actions.open}>
                    Edit <kbd>Enter</kbd>
                  </button>
                </div>
              )}
              {prepared && prepared.remoteCount > 0 && !allowRemote && (
                <div className="images-banner">
                  <span>Images in this message are hidden.</span>
                  <button onClick={actions.showImages}>
                    Show images <kbd>{"\\i"}</kbd>
                  </button>
                  <button onClick={actions.toggleTrust}>
                    Always show from {sender} <kbd>{"\\I"}</kbd>
                  </button>
                </div>
              )}
              {prepared && (
                <MessageFrame
                  ref={frame}
                  doc={prepared.doc}
                  themed={themedMessages}
                  onKeyDown={frameKey}
                  onMouseDown={() => setPane(1)}
                />
              )}
            </div>
          )}
          {inline && (
            <div
              ref={composeWindow}
              className={cls("compose-window", pane === 2 && "focused")}
              onFocusCapture={(e) => {
                composeFocus.current = e.target;
                setPane(2);
              }}
            >
              <Suspense>
                <Compose
                  inline
                  init={inline.init}
                  contacts={contacts}
                  onAuthError={() => setAuth("out")}
                  onQueued={onQueued}
                  onClose={(n, messageId) => {
                    setInline(undefined);
                    setNotice(n);
                    reloadThread(inline.threadId, messageId ?? inline.replaces);
                  }}
                />
              </Suspense>
            </div>
          )}
        </section>
      </main>
      {outbox.length > 0 && (
        <div className="outbox">
          {outbox.map((e) => {
            const subject = `“${e.subject || "(no subject)"}”`;
            const secs = Math.ceil((e.sendAt - now) / 1000);
            return (
              <div
                key={e.id}
                className={cls("outbox-row", e.error && "failed")}
                role="button"
                title="Stop sending and edit"
                onClick={() => stopSend(e.id)}
              >
                <span className="outbox-text">
                  {e.error
                    ? `Couldn't send ${subject}: ${e.error}`
                    : e.sending || secs <= 0
                      ? `Sending ${subject}…`
                      : `Sending ${subject} to ${e.to} in ${secs}s`}
                </span>
                {!e.sending && (
                  <span className="hint">
                    Click or <kbd>{"\\u"}</kbd> to edit
                  </span>
                )}
                {!e.error && !e.sending && secs > 0 && (
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      sendNow(e.id);
                    }}
                  >
                    Send now
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {error && (
        <footer className="statusline" onClick={() => setError(undefined)}>
          {error}
        </footer>
      )}
      {notice && !error && (
        <footer className="statusline notice">{notice}</footer>
      )}
      {labelPicker && (
        <FuzzyPicker
          items={pickable}
          toText={labelName}
          prompt="Label"
          onClose={() => setLabelPicker(false)}
          onPick={(l) => {
            setLabelPicker(false);
            setView({ kind: "label", labelId: l.id });
          }}
        />
      )}
      {labelEdit && (
        <Suspense>
          <LabelEditor
            subject={labelEdit.subject}
            current={labelEdit.current}
            available={userLabelNames}
            onClose={() => setLabelEdit(undefined)}
            onSave={async (names) => {
              const changes: LabelUndo["changes"] = [];
              try {
                const created: Label[] = [];
                const single = labelEdit.threads.length === 1;
                for (const t of labelEdit.threads) {
                  const result = await api.setThreadLabels(
                    t.id,
                    single
                      ? names
                      : mergeLabelEdit(t.names, labelEdit.current, names),
                  );
                  created.push(...result.created);
                  setLabels((prev) => [...prev, ...result.created]);
                  applyLabels(t.id, result.labelIds);
                  changes.push({
                    thread: t.thread,
                    index: t.index,
                    after: result.labelIds,
                  });
                }
                setLabelEdit(undefined);
                setNotice(
                  created.length
                    ? `Labels updated; created ${created.map((l) => l.name).join(", ")}`
                    : "Labels updated",
                );
              } catch (err) {
                if (err instanceof AuthError) setAuth("out");
                throw err;
              } finally {
                pushUndo({
                  kind: "labels",
                  what: "label change",
                  view,
                  changes,
                });
              }
            }}
          />
        </Suspense>
      )}
      {compose && (
        <Suspense>
          <Compose
            init={compose}
            contacts={contacts}
            onAuthError={() => setAuth("out")}
            onQueued={onQueued}
            onClose={(n) => {
              setCompose(undefined);
              setNotice(n);
            }}
          />
        </Suspense>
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
