import {
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import { readContentColors, themedEmailCss } from "./emailHtml.ts";

const THEME_STYLE_ID = "webmail-theme";

export interface MessageFrameHandle {
  scrollBy(dy: number): void;
  scrollTo(where: "top" | "bottom"): void;
  pageHeight(): number;
}

interface Props {
  doc: string;
  /** Recolor the message with the app theme. */
  themed: boolean;
  onKeyDown: (e: KeyboardEvent) => void;
  onMouseDown?: () => void;
  ref?: Ref<MessageFrameHandle>;
}

export function MessageFrame({
  doc,
  themed,
  onKeyDown,
  onMouseDown,
  ref,
}: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const keyHandler = useRef(onKeyDown);
  keyHandler.current = onKeyDown;
  const mouseHandler = useRef(onMouseDown);
  mouseHandler.current = onMouseDown;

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

  const themedRef = useRef(themed);
  themedRef.current = themed;
  const applyTheme = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc?.head) return;
    let style = doc.getElementById(THEME_STYLE_ID);
    if (!themedRef.current) {
      style?.remove();
      return;
    }
    if (!style) {
      style = doc.createElement("style");
      style.id = THEME_STYLE_ID;
      doc.head.append(style);
    }
    style.textContent = themedEmailCss(
      readContentColors(document.documentElement),
    );
  }, []);

  useEffect(applyTheme, [themed, applyTheme]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onLoad = () => {
      el.contentDocument?.addEventListener("keydown", (e) =>
        keyHandler.current(e),
      );
      el.contentDocument?.addEventListener("mousedown", () =>
        mouseHandler.current?.(),
      );
      applyTheme();
    };
    el.addEventListener("load", onLoad);
    const dark = matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", applyTheme);
    const themeLink = document.getElementById("theme-css");
    themeLink?.addEventListener("load", applyTheme);
    return () => {
      el.removeEventListener("load", onLoad);
      dark.removeEventListener("change", applyTheme);
      themeLink?.removeEventListener("load", applyTheme);
    };
  }, [applyTheme]);

  return (
    <iframe
      ref={frame}
      className={themed ? "message-frame themed" : "message-frame"}
      title="Message body"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={doc}
    />
  );
}
