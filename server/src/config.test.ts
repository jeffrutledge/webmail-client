import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { readConfig } from "./config.js";

test("reads secrets from *_FILE paths", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "cfg-")), "secret");
  await writeFile(file, "s3cret\n");
  const config = readConfig({
    GOOGLE_CLIENT_ID: "id",
    GOOGLE_CLIENT_SECRET_FILE: file,
  });
  expect(config.clientSecret).toBe("s3cret");
});

test("rejects both NAME and NAME_FILE", async () => {
  expect(() =>
    readConfig({
      GOOGLE_CLIENT_ID: "id",
      GOOGLE_CLIENT_SECRET: "a",
      GOOGLE_CLIENT_SECRET_FILE: "/nonexistent",
    }),
  ).toThrow(/only one/);
});

test("requires credentials outside demo mode", () => {
  expect(() => readConfig({})).toThrow(/GOOGLE_CLIENT_ID/);
  expect(readConfig({ DEMO: "1" }).demo).toBe(true);
});
