import { mkdtemp, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Uploads } from "./uploads.js";

test("keeps uploads until a while after their last use", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "uploads-")), "uploads");
  const uploads = new Uploads(dir, 1000);
  expect(await uploads.get("0b6f6a8e-0c52-4f0e-9d3c-6d9d6a0e7f11")).toBe(
    undefined,
  );
  await uploads.prune();

  const id = await uploads.put(new Uint8Array([1, 2]));
  expect(await uploads.get(id)).toEqual(Buffer.from([1, 2]));
  expect(await uploads.get("../state.json")).toBe(undefined);

  await uploads.prune(Date.now() + 500);
  expect(await uploads.get(id)).toBeDefined();
  const old = new Date(Date.now() - 5000);
  await utimes(join(dir, id), old, old);
  await uploads.prune();
  expect(await uploads.get(id)).toBe(undefined);
});
