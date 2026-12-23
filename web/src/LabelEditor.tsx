import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  type CompletionContext,
  moveCompletionSelection,
  startCompletion,
} from "@codemirror/autocomplete";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { Fzf } from "fzf";
import { useMemo, useState } from "react";
import { Editor, type EditorCommands } from "./Editor.tsx";

interface Props {
  subject: string;
  current: string[];
  /** Names of all user labels, for completion. */
  available: string[];
  onSave: (names: string[]) => Promise<void>;
  onClose: () => void;
}

const MAX_OPTIONS = 30;

export const labelLines = (doc: string) =>
  doc
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

const sameLabels = (a: string[], b: string[]) => {
  const norm = (l: string[]) =>
    [...new Set(l.map((s) => s.toLowerCase()))].sort().join("\n");
  return norm(a) === norm(b);
};

function completions(available: string[]) {
  const fzf = new Fzf(available, { casing: "case-insensitive" });
  return (ctx: CompletionContext) => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const typed = line.text.slice(0, ctx.pos - line.from).trim();
    if (!typed && !ctx.explicit) return null;
    const taken = new Set(
      labelLines(ctx.state.doc.toString()).map((l) => l.toLowerCase()),
    );
    taken.delete(line.text.trim().toLowerCase());
    const matches = typed ? fzf.find(typed).map((r) => r.item) : [...available];
    const options = matches
      .filter((name) => !taken.has(name.toLowerCase()))
      .slice(0, MAX_OPTIONS)
      .map((name) => ({ label: name }));
    return options.length
      ? { from: line.from, to: line.to, options, filter: false }
      : null;
  };
}

export function LabelEditor({
  subject,
  current,
  available,
  onSave,
  onClose,
}: Props) {
  const [status, setStatus] = useState<string>();
  const [doc, setDoc] = useState(
    current.length ? `${current.join("\n")}\n` : "",
  );
  const [busy, setBusy] = useState(false);

  const extensions = useMemo(
    () => [
      Prec.highest(
        keymap.of([
          { key: "Tab", run: acceptCompletion },
          { key: "Ctrl-n", run: moveCompletionSelection(true) },
          { key: "Ctrl-p", run: moveCompletionSelection(false) },
          { key: "Ctrl-j", run: moveCompletionSelection(true) },
          { key: "Ctrl-k", run: moveCompletionSelection(false) },
          { key: "ArrowDown", run: moveCompletionSelection(true) },
          { key: "ArrowUp", run: moveCompletionSelection(false) },
          { key: "Ctrl-Space", run: startCompletion },
        ]),
      ),
      autocompletion({
        override: [completions(available)],
        defaultKeymap: false,
        icons: false,
        activateOnTyping: true,
      }),
      EditorView.domEventHandlers({
        keydown: (e, view) => {
          if (e.key === "Escape") closeCompletion(view);
          return false;
        },
      }),
    ],
    [available],
  );

  const save = async () => {
    if (busy) return;
    const names = labelLines(doc);
    if (sameLabels(names, current)) {
      onClose();
      return;
    }
    setBusy(true);
    setStatus("Saving…");
    try {
      await onSave(names);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const commands: EditorCommands = {
    save: () => void save(),
    quit: (force) => (force ? onClose() : void save()),
    saveAndQuit: () => void save(),
  };

  return (
    <div className="overlay picker-overlay">
      <div className="labels-pane" role="dialog" aria-label="Edit labels">
        <header className="compose-header">
          <span>Labels · {subject || "(no subject)"}</span>
        </header>
        <Editor
          initialDoc={doc}
          onChange={setDoc}
          commands={commands}
          extensions={extensions}
          autoFocus
          startInInsertMode
          cursorAtEnd
          placeholder="One label per line"
          onNormalEscape={() => void save()}
        />
        <footer className="compose-footer">
          <span className="compose-status">{status}</span>
          <span className="hint">
            <kbd>Enter</kbd> new label · <kbd>Tab</kbd> complete (
            <kbd>Ctrl-j</kbd>/<kbd>Ctrl-k</kbd> choose) · <kbd>Esc</kbd> in
            normal mode saves · <kbd>:q!</kbd> cancels
          </span>
        </footer>
      </div>
    </div>
  );
}
