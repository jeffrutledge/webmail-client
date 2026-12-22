import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { relative } from "node:path";
import { createApp } from "./app.js";
import { createOAuthClient } from "./auth.js";
import { loadConfig } from "./config.js";
import { DemoGmail, demoOAuth } from "./demo.js";
import { Gmail } from "./gmail.js";
import { Store } from "./store.js";
import { fileTrustedSenders, stateTrustedSenders } from "./trustedSenders.js";

const config = loadConfig();
const store = new Store(config.dataDir);
const trusted = config.trustedSendersFile
  ? fileTrustedSenders(config.trustedSendersFile)
  : stateTrustedSenders(store);
const app = config.demo
  ? createApp({
      config,
      store,
      trusted,
      oauth: demoOAuth(config.appOrigin),
      gmail: new DemoGmail(),
    })
  : await (async () => {
      const oauth = await createOAuthClient(config, store);
      return createApp({
        config,
        store,
        trusted,
        oauth,
        gmail: new Gmail(oauth),
      });
    })();

const root = relative(process.cwd(), config.webDist);
app.use("/*", serveStatic({ root }));
app.get("/*", serveStatic({ root, path: "index.html" }));

serve(
  { fetch: app.fetch, port: config.port, hostname: "127.0.0.1" },
  (info) => {
    const mode = config.demo ? " (demo data)" : "";
    console.log(`server listening on http://127.0.0.1:${info.port}${mode}`);
    if (config.trustedSendersFile) {
      console.log(`trusted image senders: ${config.trustedSendersFile}`);
    }
  },
);
