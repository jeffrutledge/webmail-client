import { formatAddress, parseAddressList } from "../../server/src/addresses.ts";
import type { Contact } from "./types.ts";

export interface Token {
  start: number;
  end: number;
  text: string;
}

/** The comma-separated entry of an address field that contains `cursor`. */
export function tokenAt(value: string, cursor: number): Token {
  let start = 0;
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "\\" && quoted) {
      i++;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if ((ch === "," || ch === ";") && !quoted) {
      if (i >= cursor) return token(value, start, i);
      start = i + 1;
    }
  }
  return token(value, start, value.length);
}

function token(value: string, start: number, end: number): Token {
  return { start, end, text: value.slice(start, end).trim() };
}

/** Replaces `tok` with `contact`; returns the new value and cursor position. */
export function insertContact(
  value: string,
  tok: Token,
  contact: Contact,
): { value: string; cursor: number } {
  const before = value.slice(0, tok.start);
  const after = value.slice(tok.end);
  const lead = tok.start > 0 ? " " : "";
  const inserted = `${lead}${formatAddress(contact)}${after ? "" : ", "}`;
  return {
    value: before + inserted + after,
    cursor: before.length + inserted.length + (after ? 1 : 0),
  };
}

export function addressesIn(value: string): Set<string> {
  return new Set(parseAddressList(value).map((a) => a.email.toLowerCase()));
}

export const contactText = (c: Contact) =>
  c.name ? `${c.name} <${c.email}>` : c.email;
