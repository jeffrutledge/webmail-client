import { expect, test, vi } from "vitest";
import { createContacts, rankContacts } from "./contacts.js";

test("merges addresses case-insensitively and ranks by weight", () => {
  expect(
    rankContacts([
      { name: "", email: "Bob@Example.com", weight: 1 },
      { name: "Ada", email: "ada@example.com", weight: 2 },
      { name: "Bobby", email: "bob@example.com", weight: 3 },
      { name: "Robert", email: "bob@example.com", weight: 1 },
      { name: "bob@example.com", email: "bob@example.com", weight: 5 },
      { name: "", email: "noreply@example.com", weight: 50 },
      { name: "", email: "notifications@github.com", weight: 50 },
    ]),
  ).toEqual([
    { name: "Bobby", email: "bob@example.com" },
    { name: "Ada", email: "ada@example.com" },
  ]);
});

test("combines Google contacts with addresses from mail, and caches", async () => {
  const messageHeaders = vi.fn(async (q: string) =>
    q === "in:sent"
      ? [{ to: "Grace <grace@example.com>, ada@example.com", cc: "" }]
      : [{ from: "Alan <alan@example.com>" }],
  );
  const people = {
    contacts: vi.fn(async () => ({
      saved: [{ name: "Ada Lovelace", email: "ada@example.com" }],
      other: [],
    })),
  };
  const contacts = createContacts({ gmail: { messageHeaders }, people });
  const list = await contacts.list();
  expect(list).toEqual([
    { name: "Ada Lovelace", email: "ada@example.com" },
    { name: "Grace", email: "grace@example.com" },
    { name: "Alan", email: "alan@example.com" },
  ]);
  await contacts.list();
  expect(people.contacts).toHaveBeenCalledTimes(1);
});

test("falls back to mail when the People API fails", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const contacts = createContacts({
    gmail: {
      messageHeaders: async (q) =>
        q === "in:sent" ? [{ to: "grace@example.com" }] : [],
    },
    people: {
      contacts: async () => {
        throw new Error("SERVICE_DISABLED");
      },
    },
  });
  expect(await contacts.list()).toEqual([
    { name: "", email: "grace@example.com" },
  ]);
});
