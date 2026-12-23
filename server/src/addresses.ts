export interface Address {
  name: string;
  email: string;
}

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

export const isEmail = (s: string) => EMAIL.test(s) && s.length <= 320;

/** Splits an address list on top-level commas, respecting quotes and angle brackets. */
export function splitAddressList(header: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let angle = false;
  let comment = 0;
  for (let i = 0; i < header.length; i++) {
    const ch = header[i]!;
    if (quoted) {
      current += ch;
      if (ch === "\\" && i + 1 < header.length) current += header[++i];
      else if (ch === '"') quoted = false;
      continue;
    }
    if (comment > 0) {
      if (ch === "(") comment++;
      else if (ch === ")") comment--;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === "(" && !angle) {
      comment++;
      continue;
    } else if (ch === "<") angle = true;
    else if (ch === ">") angle = false;
    else if ((ch === "," || ch === ";") && !angle) {
      if (current.trim()) parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function unquote(name: string): string {
  const trimmed = name.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length > 1) {
    return trimmed.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  return trimmed;
}

/** Parses one mailbox ("Name <a@b.c>" or "a@b.c"); undefined if it is not valid. */
export function parseAddress(raw: string): Address | undefined {
  const group = /^[^"<]*:\s*(.*)$/.exec(raw);
  const text = group ? group[1]! : raw;
  const angle = /^(.*)<([^<>]*)>\s*$/.exec(text);
  const name = angle ? unquote(angle[1]!) : "";
  const email = (angle ? angle[2]! : text).trim();
  return isEmail(email) ? { name, email } : undefined;
}

export function parseAddressList(header: string): Address[] {
  return splitAddressList(header).flatMap((part) => {
    const address = parseAddress(part);
    return address ? [address] : [];
  });
}

export function formatAddress({ name, email }: Address): string {
  if (!name) return email;
  const safe = /^[\p{L}\p{N} .'_-]*$/u.test(name);
  return safe
    ? `${name} <${email}>`
    : `"${name.replace(/[\\"]/g, "\\$&")}" <${email}>`;
}
