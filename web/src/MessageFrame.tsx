import { type Ref, useEffect, useImperativeHandle, useRef } from "react";

export interface MessageFrameHandle {
  scrollBy(dy: number): void;
  scrollTo(where: "top" | "bottom"): void;
  pageHeight(): number;
}

interface Props {
  doc: string;
  onKeyDown: (e: KeyboardEvent) => void;
  ref?: Ref<MessageFrameHandle>;
}

export function MessageFrame({ doc, onKeyDown, ref }: Props) {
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
      srcDoc={doc}
    />
  );
}
