import { readFile, realpath, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Store } from "./store.js";

export interface TrustedSenders {
  list(): Promise<string[]>;
  set(address: string, trusted: boolean): Promise<void>;
}

const apply = (
  current: Iterable<string>,
  address: string,
  trusted: boolean,
) => {
  const set = new Set(current);
  if (trusted) set.add(address);
  else set.delete(address);
  return [...set].sort();
};

export function stateTrustedSenders(store: Store): TrustedSenders {
  return {
    list: async () => (await store.read()).trustedImageSenders ?? [],
    set: async (address, trusted) => {
      await store.update((s) => ({
        ...s,
        trustedImageSenders: apply(
          s.trustedImageSenders ?? [],
          address,
          trusted,
        ),
      }));
    },
  };
}

/**
 * One address per line, sorted, so the file diffs cleanly in git. Re-read on
 * every call so external edits (e.g. a git pull) apply without a restart.
 */
export function fileTrustedSenders(path: string): TrustedSenders {
  let queue: Promise<unknown> = Promise.resolve();

  const read = async (): Promise<string[]> => {
    try {
      return (await readFile(path, "utf8"))
        .split("\n")
        .map((l) => l.trim().toLowerCase())
        .filter(Boolean);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  };

  const target = async () => {
    try {
      return await realpath(path);
    } catch {
      return path;
    }
  };

  return {
    list: async () => [...new Set(await read())].sort(),
    set: (address, trusted) => {
      const next = queue.then(async () => {
        const lines = apply(await read(), address, trusted);
        const file = await target();
        const tmp = join(dirname(file), `.${basename(file)}.tmp`);
        await writeFile(tmp, lines.map((l) => `${l}\n`).join(""));
        await rename(tmp, file);
      });
      queue = next.catch(() => {});
      return next;
    },
  };
}
