import { expect, test } from "vitest";
import { moveWindow, type WindowLayout } from "./windows.ts";

const plain: WindowLayout = { message: true, compose: false, lastRight: 1 };
const split: WindowLayout = { message: true, compose: true, lastRight: 2 };
const composeOnly: WindowLayout = {
  message: false,
  compose: true,
  lastRight: 1,
};

test("h and l move between the list and the message", () => {
  expect(moveWindow(0, "l", plain)).toBe(1);
  expect(moveWindow(1, "h", plain)).toBe(0);
  expect(moveWindow(0, "h", plain)).toBeUndefined();
  expect(moveWindow(1, "l", plain)).toBeUndefined();
});

test("j and k move between the message and the reply under it", () => {
  expect(moveWindow(1, "j", split)).toBe(2);
  expect(moveWindow(2, "k", split)).toBe(1);
  expect(moveWindow(2, "j", split)).toBeUndefined();
  expect(moveWindow(1, "j", plain)).toBeUndefined();
  expect(moveWindow(0, "j", split)).toBeUndefined();
});

test("l returns to the right-hand window focused last", () => {
  expect(moveWindow(0, "l", split)).toBe(2);
  expect(moveWindow(0, "l", { ...split, lastRight: 1 })).toBe(1);
  expect(moveWindow(2, "h", split)).toBe(0);
});

test("a reply without the message above it fills the right side", () => {
  expect(moveWindow(0, "l", composeOnly)).toBe(2);
  expect(moveWindow(2, "k", composeOnly)).toBeUndefined();
});

test("w and W cycle through the windows", () => {
  expect(moveWindow(0, "w", split)).toBe(1);
  expect(moveWindow(1, "w", split)).toBe(2);
  expect(moveWindow(2, "w", split)).toBe(0);
  expect(moveWindow(0, "W", split)).toBe(2);
  expect(moveWindow(1, "w", plain)).toBe(0);
});
