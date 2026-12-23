import { randomBytes } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import type { Config } from "./config.js";
import type { Store } from "./store.js";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
export const CONTACTS_SCOPE =
  "https://www.googleapis.com/auth/contacts.readonly";
export const OTHER_CONTACTS_SCOPE =
  "https://www.googleapis.com/auth/contacts.other.readonly";
export const LOGIN_SCOPES = [GMAIL_SCOPE, CONTACTS_SCOPE, OTHER_CONTACTS_SCOPE];

export const randomToken = () => randomBytes(32).toString("base64url");

export async function createOAuthClient(config: Config, store: Store) {
  const client = new OAuth2Client({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: `${config.appOrigin}/auth/callback`,
  });
  const { tokens } = await store.read();
  if (tokens) client.setCredentials(tokens);
  client.on("tokens", (fresh) => {
    void store.update((s) => ({ ...s, tokens: { ...s.tokens, ...fresh } }));
  });
  return client;
}
