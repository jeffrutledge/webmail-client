import { expect, test, vi } from "vitest";
import type { Label } from "./api-types.js";
import { parseLabelNames, setThreadLabels } from "./threadLabels.js";

const labels: Label[] = [
  { id: "INBOX", name: "INBOX", type: "system" },
  { id: "STARRED", name: "STARRED", type: "system" },
  { id: "L1", name: "Work", type: "user" },
  { id: "L2", name: "Work/Hiring", type: "user" },
  { id: "L3", name: "Travel", type: "user" },
];

function fakeGmail(current: string[]) {
  return {
    labels: vi.fn(async () => labels),
    threadLabelIds: vi.fn(async () => current),
    modifyThreadLabels: vi.fn(async () => {}),
    createLabel: vi.fn(async (name: string) => ({
      id: `new-${name}`,
      name,
      type: "user" as const,
    })),
  };
}

test("validates and dedupes label names", () => {
  expect(parseLabelNames({ names: [" Work ", "", "work", "Travel"] })).toEqual([
    "work",
    "Travel",
  ]);
  expect(parseLabelNames({ names: [1] })).toBe("invalid label list");
  expect(parseLabelNames({})).toBe("invalid label list");
  expect(parseLabelNames({ names: ["a\nb"] })).toBe("Invalid label: a\nb");
});

test("adds, removes and creates user labels, leaving system labels alone", async () => {
  const gmail = fakeGmail(["INBOX", "STARRED", "L1", "L3"]);
  const result = await setThreadLabels(gmail, "t1", [
    "work/hiring",
    "travel",
    "Receipts",
  ]);
  expect(gmail.createLabel).toHaveBeenCalledWith("Receipts");
  expect(gmail.modifyThreadLabels).toHaveBeenCalledWith(
    "t1",
    ["L2", "new-Receipts"],
    ["L1"],
  );
  expect(result).toEqual({
    labelIds: ["INBOX", "STARRED", "L3", "L2", "new-Receipts"],
    created: [{ id: "new-Receipts", name: "Receipts", type: "user" }],
  });
});

test("skips the update when nothing changed", async () => {
  const gmail = fakeGmail(["INBOX", "L1"]);
  await setThreadLabels(gmail, "t1", ["Work"]);
  expect(gmail.modifyThreadLabels).not.toHaveBeenCalled();
});

test("refuses system label names", async () => {
  const gmail = fakeGmail(["INBOX"]);
  expect(await setThreadLabels(gmail, "t1", ["inbox"])).toEqual({
    error: "System labels can't be edited here: inbox",
  });
  expect(gmail.modifyThreadLabels).not.toHaveBeenCalled();
});
