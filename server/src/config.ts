import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = resolve(fileURLToPath(import.meta.url), "../../..");

export interface Config {
  clientId: string;
  clientSecret: string;
  port: number;
  appOrigin: string;
  dataDir: string;
  webDist: string;
  demo: boolean;
  trustedSendersFile?: string;
  themeFile?: string;
}

export function loadConfig(): Config {
  const envFile = resolve(repoRoot, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  return readConfig(process.env);
}

/** `NAME_FILE` (e.g. an agenix or systemd credential path) takes the place of `NAME`. */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const demo = env.DEMO === "1";
  const required = (name: string): string => {
    const file = env[`${name}_FILE`];
    if (file && env[name]) {
      throw new Error(`Set only one of ${name} and ${name}_FILE.`);
    }
    const value = file ? readFileSync(file, "utf8").trim() : env[name];
    if (demo) return value ?? "";
    if (!value) {
      throw new Error(`${name} is not set. See docs/setup.md.`);
    }
    return value;
  };

  const path = (value: string) =>
    resolve(value.replace(/^~(?=\/|$)/, homedir()));

  return {
    clientId: required("GOOGLE_CLIENT_ID"),
    clientSecret: required("GOOGLE_CLIENT_SECRET"),
    port: Number(env.PORT ?? 8787),
    appOrigin: (env.APP_ORIGIN ?? "http://localhost:5173").replace(/\/$/, ""),
    dataDir: resolve(
      env.DATA_DIR ?? resolve(repoRoot, demo ? "data/demo" : "data"),
    ),
    webDist: resolve(repoRoot, "web/dist"),
    demo,
    ...(env.TRUSTED_SENDERS_FILE
      ? { trustedSendersFile: path(env.TRUSTED_SENDERS_FILE) }
      : {}),
    ...(env.THEME_FILE ? { themeFile: path(env.THEME_FILE) } : {}),
  };
}
