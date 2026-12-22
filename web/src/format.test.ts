import { expect, test } from "vitest";
import {
  decodeEntities,
  displayName,
  emailAddress,
  participants,
} from "./format.ts";

test("decodes html entities in snippets", () => {
  expect(decodeEntities("it&#39;s &lt;b&gt; &amp; &#x2713; &bogus;")).toBe(
    "it's <b> & ✓ &bogus;",
  );
});

test("extracts display names", () => {
  expect(displayName("Ada Lovelace <ada@x.com>")).toBe("Ada Lovelace");
  expect(displayName('"Doe, Jane" <jane@x.com>')).toBe("Doe, Jane");
  expect(displayName("<bob@x.com>")).toBe("bob@x.com");
  expect(displayName("bob@x.com")).toBe("bob@x.com");
});

test("summarizes thread participants", () => {
  expect(participants(["A <a@x>"])).toBe("A");
  expect(participants(["A <a@x>", "B <b@x>", "A <a@x>"])).toBe("A, B (3)");
});

test("extracts lowercase email addresses", () => {
  expect(emailAddress("Ada <Ada@X.com>")).toBe("ada@x.com");
  expect(emailAddress(" bob@x.com ")).toBe("bob@x.com");
});
