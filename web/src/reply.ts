import {
  type Address,
  formatAddress,
  parseAddressList,
} from "../../server/src/addresses.ts";
import type { ComposeInit } from "./Compose.tsx";
import { displayName } from "./format.ts";
import type { MessageView } from "./types.ts";

export type ReplyMode = "reply" | "replyAll" | "forward";

const prefixed = (subject: string, prefix: string, already: RegExp) =>
  already.test(subject) ? subject : `${prefix} ${subject}`;

/** Describes a quote of `m` for the compose window, e.g. "Quoting Ada". */
export function quoteContext(m: MessageView, mode: "reply" | "forward") {
  const attached = m.attachments.filter((a) => !a.contentId).length;
  return mode === "forward"
    ? `Forwarding “${m.subject || "(no subject)"}”${
        attached ? ` with ${attached} attachment(s)` : ""
      }`
    : `Quoting ${displayName(m.from)}`;
}

export function replyInit(
  m: MessageView,
  mode: ReplyMode,
  me: string,
): ComposeInit {
  const myEmail = me.toLowerCase();
  const seen = new Set(myEmail ? [myEmail] : []);
  const take = (list: Address[]) =>
    list.filter((a) => {
      const key = a.email.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const format = (list: Address[]) => list.map(formatAddress).join(", ");

  const fromMe =
    !!myEmail &&
    parseAddressList(m.from).some((a) => a.email.toLowerCase() === myEmail);
  const sender = parseAddressList(m.replyTo || m.from);
  const originalTo = parseAddressList(m.to);

  let to: Address[] = [];
  let cc: Address[] = [];
  if (mode === "reply") {
    to = take(fromMe ? originalTo : sender);
  } else if (mode === "replyAll") {
    to = take(fromMe ? originalTo : [...sender, ...originalTo]);
    cc = take(parseAddressList(m.cc));
  }

  const forward = mode === "forward";
  return {
    to: format(to),
    cc: format(cc),
    subject: forward
      ? prefixed(m.subject, "Fwd:", /^fwd?:/i)
      : prefixed(m.subject, "Re:", /^re:/i),
    threadId: m.threadId,
    ...(m.messageId
      ? {
          inReplyTo: m.messageId,
          references: [m.references, m.messageId].filter(Boolean).join(" "),
        }
      : {}),
    quote: { messageId: m.id, mode: forward ? "forward" : "reply" },
    context: quoteContext(m, forward ? "forward" : "reply"),
  };
}
