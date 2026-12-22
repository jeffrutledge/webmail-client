import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Store } from "./store.js";

test("store round-trips state with private permissions", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "store-")), "data");
  const store = new Store(dir);
  expect(await store.read()).toEqual({ sessionHashes: [] });

  await Promise.all([
    store.update((s) => ({ ...s, sessionHashes: [...s.sessionHashes, "a"] })),
    store.update((s) => ({ ...s, sessionHashes: [...s.sessionHashes, "b"] })),
  ]);

  expect((await store.read()).sessionHashes).toEqual(["a", "b"]);
  expect((await stat(join(dir, "state.json"))).mode & 0o777).toBe(0o600);
});
