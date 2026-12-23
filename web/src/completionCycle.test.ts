import { expect, test } from "vitest";
import { cycle } from "./completionCycle.ts";

test("cycles from no selection and wraps", () => {
  expect(cycle(null, 1, 3)).toBe(0);
  expect(cycle(null, -1, 3)).toBe(2);
  expect(cycle(2, 1, 3)).toBe(0);
  expect(cycle(0, -1, 3)).toBe(2);
  expect(cycle(null, 1, 0)).toBe(null);
});
