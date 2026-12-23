import { Fzf } from "fzf";
import { useEffect, useMemo, useRef, useState } from "react";

interface Props<T> {
  items: T[];
  toText: (item: T) => string;
  onPick: (item: T) => void;
  onClose: () => void;
  prompt: string;
}

const MAX_SHOWN = 50;

export function Highlighted({
  text,
  positions,
}: {
  text: string;
  positions?: Set<number>;
}) {
  if (!positions?.size) return <>{text}</>;
  return (
    <>
      {[...text].map((ch, i) =>
        positions.has(i) ? <mark key={i}>{ch}</mark> : ch,
      )}
    </>
  );
}

/** Returns +1/-1 for keys that move a list selection, as in fzf. */
export function listMove(e: {
  key: string;
  ctrlKey: boolean;
}): 1 | -1 | undefined {
  if (e.key === "ArrowDown" || (e.ctrlKey && (e.key === "n" || e.key === "j")))
    return 1;
  if (e.key === "ArrowUp" || (e.ctrlKey && (e.key === "p" || e.key === "k")))
    return -1;
  return undefined;
}

export function FuzzyPicker<T>({
  items,
  toText,
  onPick,
  onClose,
  prompt,
}: Props<T>) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const fzf = useMemo(
    () =>
      new Fzf(
        items.map((item, index) => ({ text: toText(item), index })),
        { selector: (e) => e.text, casing: "smart-case" },
      ),
    [items, toText],
  );
  const results = useMemo(
    () =>
      query
        ? fzf
            .find(query)
            .slice(0, MAX_SHOWN)
            .map((r) => ({
              item: items[r.item.index]!,
              positions: r.positions,
            }))
        : items
            .slice(0, MAX_SHOWN)
            .map((item) => ({ item, positions: new Set<number>() })),
    [fzf, items, query],
  );
  const selected = Math.min(index, results.length - 1);

  useEffect(() => {
    list.current
      ?.querySelector(".selected")
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const move = listMove(e);
    if (move) {
      e.preventDefault();
      setIndex(
        (selected + move + results.length) % Math.max(1, results.length),
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const hit = results[selected];
      if (hit) onPick(hit.item);
    } else if (e.key === "Escape" || (e.ctrlKey && e.key === "c")) {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div className="overlay picker-overlay" onMouseDown={onClose}>
      <div className="picker" onMouseDown={(e) => e.stopPropagation()}>
        <div className="picker-input">
          <span className="picker-prompt">{prompt}</span>
          <input
            autoFocus
            value={query}
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={onKeyDown}
          />
          <span className="picker-count">
            {results.length}/{items.length}
          </span>
        </div>
        <ul ref={list}>
          {results.map((r, i) => (
            <li
              key={i}
              className={i === selected ? "selected" : undefined}
              onMouseMove={() => setIndex(i)}
              onClick={() => onPick(r.item)}
            >
              <Highlighted text={toText(r.item)} positions={r.positions} />
            </li>
          ))}
          {results.length === 0 && <li className="empty">No matches</li>}
        </ul>
      </div>
    </div>
  );
}
