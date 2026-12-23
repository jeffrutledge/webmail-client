import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import {
  defaultHighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  keymap,
  placeholder,
} from "@codemirror/view";
import { getCM, Vim, vim } from "@replit/codemirror-vim";
import { useEffect, useRef } from "react";

export interface EditorCommands {
  /** `:w` */
  save: () => void;
  /** `:q`, or `:q!` with force */
  quit: (force: boolean) => void;
  /** `:wq`, `:x` */
  saveAndQuit: () => void;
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
  ".cm-content": { padding: "12px 16px", caretColor: "var(--fg)" },
  ".cm-cursor": { borderLeftColor: "var(--fg)" },
  ".cm-panels": {
    backgroundColor: "var(--bg-alt)",
    color: "var(--fg)",
  },
  ".cm-panels input": { color: "var(--fg)" },
});

interface Props {
  initialDoc: string;
  onChange: (doc: string) => void;
  commands: EditorCommands;
  autoFocus?: boolean;
  startInInsertMode?: boolean;
}

export function Editor({
  initialDoc,
  onChange,
  commands,
  autoFocus,
  startInInsertMode,
}: Props) {
  const parent = useRef<HTMLDivElement>(null);
  const changeHandler = useRef(onChange);
  changeHandler.current = onChange;
  const commandsRef = useRef(commands);
  commandsRef.current = commands;

  useEffect(() => {
    defineExCommands();
    const proxy: EditorCommands = {
      save: () => commandsRef.current.save(),
      quit: (force) => commandsRef.current.quit(force),
      saveAndQuit: () => commandsRef.current.saveAndQuit(),
    };
    active = proxy;
    const view = new EditorView({
      parent: parent.current!,
      state: EditorState.create({
        doc: initialDoc,
        extensions: [
          vim(),
          history(),
          drawSelection(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          markdown({ addKeymap: false }),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          EditorView.lineWrapping,
          placeholder(
            "Write in Markdown. :w saves, :q closes, Ctrl-Enter sends",
          ),
          theme,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) changeHandler.current(u.state.doc.toString());
          }),
        ],
      }),
    });
    if (autoFocus) {
      view.focus();
      if (startInInsertMode) {
        const cm = getCM(view);
        if (cm) Vim.handleKey(cm, "i", "user");
      }
    }
    return () => {
      if (active === proxy) active = undefined;
      view.destroy();
    };
    // Uncontrolled: initialDoc only seeds the editor.
  }, []);

  return <div className="editor" ref={parent} />;
}
