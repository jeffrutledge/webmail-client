import { randomUUID } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

/** Gmail's limit on the attachments of one message. */
export const MAX_ATTACHMENTS_SIZE = 25 * 1024 * 1024;
export const UPLOAD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

const missing = (err: unknown) =>
  (err as NodeJS.ErrnoException).code === "ENOENT";

/** Files attached in compose, kept on disk until a week after they were last used. */
export class Uploads {
  constructor(
    private dir: string,
    private ttlMs = TTL_MS,
  ) {}

  async put(bytes: Uint8Array): Promise<string> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    await writeFile(join(this.dir, id), bytes, { mode: 0o600 });
    return id;
  }

  async get(id: string): Promise<Uint8Array | undefined> {
    if (!UPLOAD_ID.test(id)) return undefined;
    const file = join(this.dir, id);
    try {
      const bytes = await readFile(file);
      const now = new Date();
      await utimes(file, now, now);
      return bytes;
    } catch (err) {
      if (missing(err)) return undefined;
      throw err;
    }
  }

  async prune(now = Date.now()): Promise<void> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (err) {
      if (missing(err)) return;
      throw err;
    }
    for (const name of names.filter((n) => UPLOAD_ID.test(n))) {
      const file = join(this.dir, name);
      const s = await stat(file).catch(() => undefined);
      if (s && now - s.mtimeMs > this.ttlMs) await rm(file, { force: true });
    }
  }
}
