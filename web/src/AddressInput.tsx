import { Fzf, type FzfResultItem } from "fzf";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  addressesIn,
  contactText,
  insertContact,
  tokenAt,
} from "./addressCompletion.ts";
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
  const [index, setIndex] = useState(0);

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
  const selected = Math.min(index, suggestions.length - 1);

  useLayoutEffect(() => {
    if (pendingCursor.current === undefined) return;
    input.current?.setSelectionRange(
      pendingCursor.current,
      pendingCursor.current,
    );
    setCursor(pendingCursor.current);
    pendingCursor.current = undefined;
  }, [value]);

  const accept = (contact: Contact) => {
    const next = insertContact(value, tok, contact);
    pendingCursor.current = next.cursor;
    onChange(next.value);
    setIndex(0);
  };

  const syncCursor = () =>
    setCursor(input.current?.selectionStart ?? value.length);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (suggestions.length === 0) return;
    const move = listMove(e);
    if (move) {
      e.preventDefault();
      setIndex((selected + move + suggestions.length) % suggestions.length);
    } else if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
      e.preventDefault();
      accept(suggestions[selected]!.item);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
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
            setIndex(0);
          }}
          onKeyDown={onKeyDown}
          onKeyUp={syncCursor}
          onClick={syncCursor}
          onFocus={() => {
            setFocused(true);
            syncCursor();
          }}
          onBlur={() => setFocused(false)}
        />
        {suggestions.length > 0 && (
          <ul className="suggestions">
            {suggestions.map((r, i) => (
              <li
                key={r.item.email}
                className={i === selected ? "selected" : undefined}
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
