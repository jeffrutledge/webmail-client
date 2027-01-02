import {
  defaultKeymap,
  deleteGroupBackward,
  history,
  historyKeymap,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  keymap,
  placeholder,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { getCM, Vim, vim } from "@replit/codemirror-vim";
import { useEffect, useRef } from "react";

export interface EditorCommands {
  /** `:w` */
  save: () => void;
  /** `:q`, or `:q!` with force */
  quit: (force: boolean) => void;
  /** `:wq`, `:x`, `ZZ` */
  saveAndQuit: () => void;
  /** `:attach`, `\a` */
  attach?: () => void;
}

let active: EditorCommands | undefined;
let exDefined = false;

function defineExCommands() {
  if (exDefined) return;
  exDefined = true;
  Vim.defineEx("write", "w", () => active?.save());
  Vim.defineEx("quit", "q", (_cm, params) =>
    active?.quit(params.argString?.trim() === "!"),
  );
  Vim.defineEx("wq", "wq", () => active?.saveAndQuit());
  Vim.defineEx("xit", "x", () => active?.saveAndQuit());
  Vim.map("ZZ", ":x<CR>", "normal");
  Vim.defineEx("attach", "att", () => active?.attach?.());
  Vim.map("\\a", ":attach<CR>", "normal");
}

const theme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--fg)",
    backgroundColor: "var(--bg)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: "13px",
    lineHeight: "1.5",
  },
  ".cm-content": { padding: "12px 16px", caretColor: "var(--cursor)" },
  ".cm-cursor": { borderLeftColor: "var(--cursor)" },
  ".cm-fat-cursor": {
    background: "var(--cursor) !important",
    color: "var(--bg) !important",
  },
  "&:not(.cm-focused) .cm-fat-cursor": {
    background: "none !important",
    outline: "solid 1px var(--cursor) !important",
  },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    background: "var(--selected) !important",
  },
  ".cm-panels": {
    backgroundColor: "var(--bg-alt)",
    color: "var(--fg)",
  },
  ".cm-panels input": { color: "var(--fg)" },
});

const markdownHighlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: "bold", color: "var(--syntax-heading)" },
  { tag: t.strong, fontWeight: "bold", color: "var(--syntax-emphasis)" },
  { tag: t.emphasis, fontStyle: "italic", color: "var(--syntax-emphasis)" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--syntax-link)" },
  { tag: t.monospace, color: "var(--syntax-code)" },
  { tag: t.quote, color: "var(--syntax-quote)" },
  {
    tag: [t.processingInstruction, t.contentSeparator, t.meta],
    color: "var(--syntax-markup)",
  },
]);

interface Props {
  initialDoc: string;
  onChange?: (doc: string) => void;
  commands: EditorCommands;
  autoFocus?: boolean;
  startInInsertMode?: boolean;
  cursorAtEnd?: boolean;
  markdown?: boolean;
  /** The browser's spell checker. */
  spellcheck?: boolean;
  placeholder?: string;
  extensions?: Extension[];
  /** Esc pressed while vim is already in normal mode. */
  onNormalEscape?: () => void;
}

interface VimState {
  insertMode?: boolean;
  visualMode?: boolean;
}

export function Editor({
  initialDoc,
  onChange,
  commands,
  autoFocus,
  startInInsertMode,
  cursorAtEnd,
  markdown: useMarkdown,
  spellcheck,
  placeholder: placeholderText,
  extensions = [],
  onNormalEscape,
}: Props) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(undefined);
  const changeHandler = useRef(onChange);
  changeHandler.current = onChange;
  const commandsRef = useRef(commands);
  commandsRef.current = commands;
  const escapeHandler = useRef(onNormalEscape);
  escapeHandler.current = onNormalEscape;

  useEffect(() => {
    defineExCommands();
    const proxy: EditorCommands = {
      save: () => commandsRef.current.save(),
      quit: (force) => commandsRef.current.quit(force),
      saveAndQuit: () => commandsRef.current.saveAndQuit(),
      attach: () => commandsRef.current.attach?.(),
    };
    active = proxy;
    const editor = new EditorView({
      parent: parent.current!,
      state: EditorState.create({
        doc: initialDoc,
        selection: { anchor: cursorAtEnd ? initialDoc.length : 0 },
        extensions: [
          ...extensions,
          vim(),
          history(),
          drawSelection(),
          keymap.of([
            { key: "Ctrl-w", run: deleteGroupBackward },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          ...(useMarkdown
            ? [
                markdown({ addKeymap: false }),
                syntaxHighlighting(markdownHighlight),
              ]
            : []),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            spellcheck: spellcheck ? "true" : "false",
          }),
          ...(placeholderText ? [placeholder(placeholderText)] : []),
          theme,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) changeHandler.current?.(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    if (autoFocus) {
      editor.focus();
      if (startInInsertMode) {
        const cm = getCM(editor);
        if (cm) Vim.handleKey(cm, "i", "user");
      }
    }
    return () => {
      if (active === proxy) active = undefined;
      view.current = undefined;
      editor.destroy();
    };
    // Uncontrolled: initialDoc and extensions only seed the editor.
  }, []);

  const onKeyDownCapture = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || !escapeHandler.current || !view.current) return;
    if ((e.target as Element).closest(".cm-panels")) return;
    const vimState = (getCM(view.current)?.state as { vim?: VimState })?.vim;
    if (vimState && !vimState.insertMode && !vimState.visualMode) {
      e.preventDefault();
      e.stopPropagation();
      escapeHandler.current();
    }
  };

  return (
    <div className="editor" ref={parent} onKeyDownCapture={onKeyDownCapture} />
  );
}
