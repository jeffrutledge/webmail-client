import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import type { MessageView } from "./types.ts";

export interface MessageFrameHandle {
  scrollBy(dy: number): void;
  scrollTo(where: "top" | "bottom"): void;
  pageHeight(): number;
}

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

const BASE_STYLE = `
  body { margin: 16px; font: 14px/1.5 system-ui, sans-serif; color: #202124; background: #fff; word-wrap: break-word; }
  pre.plain { white-space: pre-wrap; font: inherit; margin: 0; }
  img { max-width: 100%; height: auto; }
`;

function buildDoc(message: MessageView): string {
  const body =
    message.html ??
    `<pre class="plain">${escapeHtml(message.text ?? message.snippet)}</pre>`;
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'">
<base target="_blank"><style>${BASE_STYLE}</style></head><body>${body}</body></html>`;
}

interface Props {
  message: MessageView;
  onKeyDown: (e: KeyboardEvent) => void;
  ref?: Ref<MessageFrameHandle>;
}

export function MessageFrame({ message, onKeyDown, ref }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const keyHandler = useRef(onKeyDown);
  keyHandler.current = onKeyDown;

  useImperativeHandle(ref, () => ({
    scrollBy: (dy) => frame.current?.contentWindow?.scrollBy({ top: dy }),
    scrollTo: (where) => {
      const win = frame.current?.contentWindow;
      win?.scrollTo({
        top: where === "top" ? 0 : win.document.body.scrollHeight,
      });
    },
    pageHeight: () => frame.current?.clientHeight ?? 0,
  }));

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onLoad = () => {
      el.contentDocument?.addEventListener("keydown", (e) =>
        keyHandler.current(e),
      );
    };
    el.addEventListener("load", onLoad);
    return () => el.removeEventListener("load", onLoad);
  }, []);

  return (
    <iframe
      ref={frame}
      className="message-frame"
      title="Message body"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={buildDoc(message)}
    />
  );
}
