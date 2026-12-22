import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { KeySequencer, parseSequence } from "./keymap.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("parses vim notation", () => {
  expect(parseSequence("gg")).toEqual(["g", "g"]);
  expect(parseSequence("<leader>fl")).toEqual(["\\", "f", "l"]);
  expect(parseSequence("<C-d>")).toEqual(["C-d"]);
  expect(parseSequence("<Enter>")).toEqual(["Enter"]);
});

test("fires single keys immediately and sequences on completion", () => {
  const j = vi.fn();
  const gg = vi.fn();
  const fl = vi.fn();
  const seq = new KeySequencer({ j, gg, "<leader>fl": fl });

  expect(seq.feed("j")).toBe(true);
  expect(j).toHaveBeenCalledTimes(1);

  seq.feed("g");
  expect(gg).not.toHaveBeenCalled();
  expect(seq.pending).toBe("g");
  seq.feed("g");
  expect(gg).toHaveBeenCalledTimes(1);

  seq.feed("\\");
  seq.feed("f");
  seq.feed("l");
  expect(fl).toHaveBeenCalledTimes(1);
});

test("a dead prefix falls through to the new key", () => {
  const j = vi.fn();
  const gg = vi.fn();
  const seq = new KeySequencer({ j, gg });
  seq.feed("g");
  expect(seq.feed("j")).toBe(true);
  expect(j).toHaveBeenCalledTimes(1);
  expect(gg).not.toHaveBeenCalled();
});

test("unbound keys are not consumed", () => {
  const seq = new KeySequencer({ j: () => {} });
  expect(seq.feed("x")).toBe(false);
});

test("ambiguous binding fires after timeout", () => {
  const g = vi.fn();
  const gg = vi.fn();
  const seq = new KeySequencer({ g, gg }, 500);
  seq.feed("g");
  expect(g).not.toHaveBeenCalled();
  vi.advanceTimersByTime(500);
  expect(g).toHaveBeenCalledTimes(1);
  expect(gg).not.toHaveBeenCalled();
});

test("pending prefix is dropped after timeout", () => {
  const gg = vi.fn();
  const seq = new KeySequencer({ gg }, 500);
  seq.feed("g");
  vi.advanceTimersByTime(500);
  seq.feed("g");
  expect(gg).not.toHaveBeenCalled();
});
