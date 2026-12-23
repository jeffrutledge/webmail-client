import { expect, test } from "vitest";
import { labelName, pickableLabels } from "./labels.ts";
import type { Label } from "./types.ts";

const sys = (id: string): Label => ({ id, name: id, type: "system" });
const user = (id: string, name: string): Label => ({ id, name, type: "user" });

test("names system labels like Gmail", () => {
  expect(labelName(sys("INBOX"))).toBe("Inbox");
  expect(labelName(sys("CATEGORY_PERSONAL"))).toBe("Primary");
  expect(labelName(sys("SOMETHING_NEW"))).toBe("Something_new");
  expect(labelName(user("Label_1", "Work/Hiring"))).toBe("Work/Hiring");
});

test("orders system labels first and hides internal ones", () => {
  expect(
    pickableLabels([
      user("Label_2", "travel"),
      sys("TRASH"),
      sys("CHAT"),
      user("Label_1", "Receipts"),
      sys("INBOX"),
      sys("RED_STAR"),
      sys("SENT"),
    ]).map((l) => l.id),
  ).toEqual(["INBOX", "SENT", "TRASH", "Label_1", "Label_2"]);
});
