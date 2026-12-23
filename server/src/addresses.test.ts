import { expect, test } from "vitest";
import {
  formatAddress,
  parseAddress,
  parseAddressList,
  splitAddressList,
} from "./addresses.js";

test("splits on top-level commas only", () => {
  expect(
    splitAddressList(
      '"Lovelace, Ada" <ada@example.com>, bob@example.com; (a, comment) c@d.io',
    ),
  ).toEqual(['"Lovelace, Ada" <ada@example.com>', "bob@example.com", "c@d.io"]);
  expect(splitAddressList(' , ,"a \\" , b" <x@y.z>,')).toEqual([
    '"a \\" , b" <x@y.z>',
  ]);
});

test("parses mailboxes", () => {
  expect(parseAddress('"Lovelace, Ada" <ada@example.com>')).toEqual({
    name: "Lovelace, Ada",
    email: "ada@example.com",
  });
  expect(parseAddress("Grace Hopper <grace@example.com>")).toEqual({
    name: "Grace Hopper",
    email: "grace@example.com",
  });
  expect(parseAddress("alan@example.com")).toEqual({
    name: "",
    email: "alan@example.com",
  });
  expect(parseAddress("not an address")).toBeUndefined();
  expect(parseAddress("Ada <ada@example>")).toBeUndefined();
  expect(parseAddressList("team: a@b.co, c@d.co;")).toEqual([
    { name: "", email: "a@b.co" },
    { name: "", email: "c@d.co" },
  ]);
});

test("formats names, quoting when needed", () => {
  expect(formatAddress({ name: "", email: "a@b.co" })).toBe("a@b.co");
  expect(formatAddress({ name: "José O'Neil", email: "a@b.co" })).toBe(
    "José O'Neil <a@b.co>",
  );
  expect(formatAddress({ name: 'Lovelace, "Ada"', email: "a@b.co" })).toBe(
    '"Lovelace, \\"Ada\\"" <a@b.co>',
  );
});
