import { expect, test } from "vitest";
import { addressesIn, insertContact, tokenAt } from "./addressCompletion.ts";

const ada = { name: "Ada Lovelace", email: "ada@example.com" };

test("finds the entry under the cursor, ignoring quoted commas", () => {
  const value = '"Lovelace, Ada" <ada@example.com>, gra';
  expect(tokenAt(value, value.length)).toEqual({
    start: 34,
    end: value.length,
    text: "gra",
  });
  expect(tokenAt(value, 5).text).toBe('"Lovelace, Ada" <ada@example.com>');
  expect(tokenAt("", 0)).toEqual({ start: 0, end: 0, text: "" });
});

test("inserts a contact at the end with a trailing separator", () => {
  const value = "bob@example.com, ad";
  const result = insertContact(value, tokenAt(value, value.length), ada);
  expect(result.value).toBe(
    "bob@example.com, Ada Lovelace <ada@example.com>, ",
  );
  expect(result.cursor).toBe(result.value.length);
  const first = insertContact("ad", tokenAt("ad", 2), ada);
  expect(first.value).toBe("Ada Lovelace <ada@example.com>, ");
});

test("inserts a contact in the middle without doubling commas", () => {
  const value = "ad, bob@example.com";
  const result = insertContact(value, tokenAt(value, 2), ada);
  expect(result.value).toBe("Ada Lovelace <ada@example.com>, bob@example.com");
  expect(result.value.slice(result.cursor)).toBe(" bob@example.com");
});

test("lists addresses already entered", () => {
  expect(
    addressesIn("Ada <ADA@example.com>, bob@example.com, partial"),
  ).toEqual(new Set(["ada@example.com", "bob@example.com"]));
});
