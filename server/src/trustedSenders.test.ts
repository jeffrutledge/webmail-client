import {
  mkdtemp,
  readFile,
  readlink,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { fileTrustedSenders } from "./trustedSenders.js";

const tempDir = () => mkdtemp(join(tmpdir(), "trusted-"));

test("file store reads, writes sorted lines, and creates the file", async () => {
  const file = join(await tempDir(), "trusted-senders.txt");
  const trusted = fileTrustedSenders(file);
  expect(await trusted.list()).toEqual([]);

  await Promise.all([
    trusted.set("zed@example.com", true),
    trusted.set("ada@example.com", true),
  ]);
  expect(await readFile(file, "utf8")).toBe(
    "ada@example.com\nzed@example.com\n",
  );

  await trusted.set("zed@example.com", false);
  expect(await trusted.list()).toEqual(["ada@example.com"]);
});

test("file store picks up external edits", async () => {
  const file = join(await tempDir(), "trusted-senders.txt");
  const trusted = fileTrustedSenders(file);
  await writeFile(
    file,
    "  Bob@Example.com \n\nada@example.com\nbob@example.com\n",
  );
  expect(await trusted.list()).toEqual(["ada@example.com", "bob@example.com"]);
});

test("file store writes through symlinks instead of replacing them", async () => {
  const dir = await tempDir();
  const real = join(dir, "real.txt");
  const link = join(dir, "link.txt");
  await writeFile(real, "");
  await symlink(real, link);
  await fileTrustedSenders(link).set("ada@example.com", true);
  expect(await readlink(link)).toBe(real);
  expect(await readFile(real, "utf8")).toBe("ada@example.com\n");
});
