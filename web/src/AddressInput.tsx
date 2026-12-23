import { Fzf, type FzfResultItem } from "fzf";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  addressesIn,
  contactText,
  insertContact,
  type Token,
  tokenAt,
} from "./addressCompletion.ts";
import { cycle } from "./completionCycle.ts";
import { Highlighted, listMove } from "./FuzzyPicker.tsx";
import type { Contact } from "./types.ts";

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  contacts: Contact[];
  autoFocus?: boolean;
}

const MAX_SUGGESTIONS = 8;

export function AddressInput({
  label,
  value,
  onChange,
  contacts,
  autoFocus,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const pendingCursor = useRef<number>(undefined);
  const [cursor, setCursor] = useState(0);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [index, setIndex] = useState<number | null>(null);
  /** While cycling, the field as typed and the list being cycled through. */
  const [frozen, setFrozen] = useState<{
    value: string;
    cursor: number;
    tok: Token;
    suggestions: FzfResultItem<Contact>[];
  }>();

  const fzf = useMemo(() => {
    const rank = new Map(contacts.map((c, i) => [c, i]));
    return new Fzf(contacts, {
      selector: contactText,
      casing: "case-insensitive",
      tiebreakers: [(a, b) => rank.get(a.item)! - rank.get(b.item)!],
    });
  }, [contacts]);
  const tok = tokenAt(value, cursor);
  const suggestions: FzfResultItem<Contact>[] = useMemo(() => {
    if (!focused || dismissed || tok.text.length < 1) return [];
    const present = addressesIn(value);
    return fzf
      .find(tok.text)
      .filter((r) => !present.has(r.item.email.toLowerCase()))
      .slice(0, MAX_SUGGESTIONS);
  }, [fzf, tok.text, value, focused, dismissed]);
  const shown = frozen?.suggestions ?? suggestions;

  useLayoutEffect(() => {
    if (pendingCursor.current === undefined) return;
    input.current?.setSelectionRange(
      pendingCursor.current,
      pendingCursor.current,
    );
    setCursor(pendingCursor.current);
    pendingCursor.current = undefined;
  }, [value]);

  const finish = () => {
    setFrozen(undefined);
    setIndex(null);
  };

  const accept = (contact: Contact) => {
    const base = frozen ?? { value, tok };
    const next = insertContact(base.value, base.tok, contact);
    pendingCursor.current = next.cursor;
    onChange(next.value);
    finish();
  };

  const syncCursor = () =>
    setCursor(input.current?.selectionStart ?? value.length);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (shown.length === 0) return;
    const move = listMove(e);
    if (move) {
      e.preventDefault();
      const base = frozen ?? { value, cursor, tok, suggestions };
      const next = cycle(index, move, shown.length)!;
      const result = insertContact(base.value, base.tok, shown[next]!.item);
      pendingCursor.current = result.cursor;
      setFrozen(base);
      setIndex(next);
      onChange(result.value);
    } else if (
      (e.key === "Tab" && !e.shiftKey) ||
      e.key === "Enter" ||
      (e.ctrlKey && e.key === "l")
    ) {
      if (index === null) return;
      e.preventDefault();
      finish();
    } else if (e.ctrlKey && e.key === "e") {
      e.preventDefault();
      if (frozen) {
        pendingCursor.current = frozen.cursor;
        onChange(frozen.value);
      }
      finish();
      setDismissed(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish();
      setDismissed(true);
    }
  };

  return (
    <label className="compose-field">
      <span>{label}</span>
      <div className="address-input">
        <input
          ref={input}
          value={value}
          autoFocus={autoFocus}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            onChange(e.target.value);
            setCursor(e.target.selectionStart ?? e.target.value.length);
            setDismissed(false);
            finish();
          }}
          onKeyDown={onKeyDown}
          onKeyUp={syncCursor}
          onClick={syncCursor}
          onFocus={() => {
            setFocused(true);
            syncCursor();
          }}
          onBlur={() => {
            setFocused(false);
            finish();
          }}
        />
        {shown.length > 0 && (
          <ul className="suggestions">
            {shown.map((r, i) => (
              <li
                key={r.item.email}
                className={i === index ? "selected" : undefined}
                onMouseDown={(e) => {
                  e.preventDefault();
                  accept(r.item);
                }}
              >
                <Highlighted
                  text={contactText(r.item)}
                  positions={r.positions}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </label>
  );
}
