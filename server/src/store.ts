import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Credentials } from "google-auth-library";
import type { QueuedSend } from "./outbox.js";

export interface State {
  tokens?: Credentials;
  sessionHashes: string[];
  trustedImageSenders?: string[];
  outbox?: QueuedSend[];
}

export const hashSession = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export class Store {
  private file: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly dir: string) {
    this.file = join(dir, "state.json");
  }

  async read(): Promise<State> {
    try {
      return JSON.parse(await readFile(this.file, "utf8")) as State;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return { sessionHashes: [] };
      }
      throw err;
    }
  }

  update(fn: (state: State) => State): Promise<State> {
    const next = this.queue.then(async () => {
      const state = fn(await this.read());
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
      await rename(tmp, this.file);
      return state;
    });
    this.queue = next.catch(() => {});
    return next;
  }
}
