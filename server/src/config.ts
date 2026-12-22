import { existsSync } from "node:fs";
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
}

export function loadConfig(): Config {
  const envFile = resolve(repoRoot, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const demo = process.env.DEMO === "1";
  const required = (name: string): string => {
    const value = process.env[name];
    if (demo) return value ?? "";
    if (!value) {
      throw new Error(`${name} is not set. See docs/setup.md.`);
    }
    return value;
  };

  return {
    clientId: required("GOOGLE_CLIENT_ID"),
    clientSecret: required("GOOGLE_CLIENT_SECRET"),
    port: Number(process.env.PORT ?? 8787),
    appOrigin: (process.env.APP_ORIGIN ?? "http://localhost:5173").replace(
      /\/$/,
      "",
    ),
    dataDir: resolve(
      process.env.DATA_DIR ?? resolve(repoRoot, demo ? "data/demo" : "data"),
    ),
    webDist: resolve(repoRoot, "web/dist"),
    demo,
  };
}
