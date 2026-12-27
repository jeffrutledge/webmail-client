import {
  autocompletion,
  closeCompletion,
  type CompletionContext,
  completionStatus,
  currentCompletions,
  selectedCompletionIndex,
  setSelectedCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import {
  type EditorState,
  Prec,
  StateEffect,
  StateField,
} from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { Fzf } from "fzf";
import { useMemo, useState } from "react";
import { cycle } from "./completionCycle.ts";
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

/** The line as typed, while Ctrl-j / Ctrl-k cycle completions into it. */
const setCycling = StateEffect.define<string | null>();
const cycling = StateField.define<string | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setCycling)) return e.value;
    return tr.docChanged ? null : value;
  },
});
const isCycling = (_t: string, _f: number, _to: number, state: EditorState) =>
  state.field(cycling) !== null;

const active = (view: EditorView) => completionStatus(view.state) === "active";

function cycleCompletion(dir: 1 | -1) {
  return (view: EditorView) => {
    if (!active(view)) return false;
    const { state } = view;
    const options = currentCompletions(state);
    const next = cycle(selectedCompletionIndex(state), dir, options.length);
    if (next === null) return false;
    const line = state.doc.lineAt(state.selection.main.head);
    const label = options[next]!.label;
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: label },
      selection: { anchor: line.from + label.length },
      userEvent: "input.type",
      effects: [
        setCycling.of(state.field(cycling) ?? line.text),
        setSelectedCompletion(next),
      ],
    });
    return true;
  };
}

function acceptSelected(view: EditorView) {
  if (!active(view)) return false;
  if (selectedCompletionIndex(view.state) === null) return true;
  view.dispatch({ effects: setCycling.of(null) });
  closeCompletion(view);
  return true;
}

function cancelCompletion(view: EditorView) {
  if (!active(view)) return false;
  const original = view.state.field(cycling);
  if (original !== null) {
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: original },
      selection: { anchor: line.from + original.length },
    });
  }
  closeCompletion(view);
  return true;
}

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
      ? {
          from: line.from,
          to: line.to,
          options,
          filter: false,
          validFor: isCycling,
        }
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
      cycling,
      Prec.highest(
        keymap.of([
          { key: "Tab", run: acceptSelected },
          { key: "Ctrl-l", run: acceptSelected },
          { key: "Ctrl-e", run: cancelCompletion },
          { key: "Ctrl-j", run: cycleCompletion(1) },
          { key: "Ctrl-k", run: cycleCompletion(-1) },
          { key: "Ctrl-n", run: cycleCompletion(1) },
          { key: "Ctrl-p", run: cycleCompletion(-1) },
          { key: "ArrowDown", run: cycleCompletion(1) },
          { key: "ArrowUp", run: cycleCompletion(-1) },
          { key: "Ctrl-Space", run: startCompletion },
        ]),
      ),
      autocompletion({
        override: [completions(available)],
        defaultKeymap: false,
        icons: false,
        activateOnTyping: true,
        selectOnOpen: false,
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
            <kbd>Enter</kbd> new label · <kbd>Ctrl-j</kbd>/<kbd>Ctrl-k</kbd>{" "}
            complete · <kbd>Esc</kbd>/<kbd>ZZ</kbd> in normal mode saves ·{" "}
            <kbd>:q!</kbd> cancels
          </span>
        </footer>
      </div>
    </div>
  );
}
