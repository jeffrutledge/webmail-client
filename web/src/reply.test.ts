import { expect, test } from "vitest";
import { replyInit } from "./reply.ts";
import type { MessageView } from "./types.ts";

const message: MessageView = {
  id: "m2",
  threadId: "t1",
  labelIds: [],
  from: "Ada Lovelace <ada@example.com>",
  replyTo: "",
  to: "Me <ME@example.com>, Bob <bob@example.com>",
  cc: "carol@example.com, me@example.com, bob@example.com",
  subject: "Plans",
  date: "2026-12-01T12:00:00.000Z",
  snippet: "",
  messageId: "<m2@example.com>",
  references: "<m1@example.com>",
  attachments: [],
};
const me = "me@example.com";

test("reply goes to the sender", () => {
  const init = replyInit(message, "reply", me);
  expect(init).toMatchObject({
    to: "Ada Lovelace <ada@example.com>",
    cc: "",
    subject: "Re: Plans",
    threadId: "t1",
    inReplyTo: "<m2@example.com>",
    references: "<m1@example.com> <m2@example.com>",
    quote: { messageId: "m2", mode: "reply" },
  });
});

test("reply prefers Reply-To", () => {
  const init = replyInit(
    { ...message, replyTo: "list@example.com" },
    "reply",
    me,
  );
  expect(init.to).toBe("list@example.com");
});

test("reply all keeps everyone but me, without duplicates", () => {
  const init = replyInit(message, "replyAll", me);
  expect(init.to).toBe("Ada Lovelace <ada@example.com>, Bob <bob@example.com>");
  expect(init.cc).toBe("carol@example.com");
});

test("replying to my own message goes to its recipients", () => {
  const mine = {
    ...message,
    from: "Me <me@example.com>",
    subject: "Re: Plans",
  };
  expect(replyInit(mine, "reply", me)).toMatchObject({
    to: "Bob <bob@example.com>",
    subject: "Re: Plans",
  });
  expect(replyInit(mine, "replyAll", me)).toMatchObject({
    to: "Bob <bob@example.com>",
    cc: "carol@example.com",
  });
});

test("forward starts with no recipients", () => {
  const init = replyInit(
    {
      ...message,
      subject: "FW: Plans",
      attachments: [
        {
          filename: "a.pdf",
          mimeType: "application/pdf",
          size: 1,
          attachmentId: "x",
        },
      ],
    },
    "forward",
    me,
  );
  expect(init).toMatchObject({
    to: "",
    cc: "",
    subject: "FW: Plans",
    quote: { messageId: "m2", mode: "forward" },
    context: "Forwarding “FW: Plans” with 1 attachment(s)",
  });
  expect(replyInit(message, "forward", me).subject).toBe("Fwd: Plans");
});
