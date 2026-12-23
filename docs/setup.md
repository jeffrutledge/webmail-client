# Setup

## Google Cloud OAuth client

The app talks to Gmail through your own OAuth client. One-time setup:

1. Create a project at <https://console.cloud.google.com/>.
2. **APIs & Services → Library**: enable the **Gmail API** and the **People API**. The People API is optional: it provides address completions from your Google Contacts. Without it, completions come only from your recent mail.
3. **Google Auth Platform → Branding**: set the app name, user support email and developer contact email, plus an **app home page**, a **privacy policy link** and an **authorized domain**.
   - The console refuses to publish until all of these are filled in ("you must complete your configuration on the Branding page"), even with no scopes listed under Data access.
   - Nobody reviews them for an unverified personal app, but they must be real public pages on a domain you control, such as your own domain or `<user>.github.io`. Add that domain under authorized domains.
   - [`privacy.md`](privacy.md) and [`terms.md`](terms.md) in this folder are written for this: a single-user client that runs on your own machine and keeps mail and tokens there. To host them, enable GitHub Pages on your fork (**Settings → Pages → Deploy from a branch → `main`, `/docs`**). The URLs are then `https://<user>.github.io/webmail-client/` (home page) and `.../privacy.html`, with `<user>.github.io` as the authorized domain.
4. **Google Auth Platform → Audience**: user type **External**, then **Publish app** so the status is **In production**.
   - Do not leave it in Testing: for External apps in Testing, refresh tokens expire after 7 days and you would have to log in weekly.
   - You do not need Google's verification for personal use. You will see a "Google hasn't verified this app" screen when you log in; click **Advanced → Go to (app name)**.
   - **Internal** is not an option for a personal gmail.com account: it requires the Cloud project to belong to a Google Workspace organization and only admits that organization's users. If your mailbox is a Workspace account, pick Internal instead; it needs no publishing, has no 7-day token expiry and shows no unverified-app screen.
5. **Google Auth Platform → Data access**: leave it empty. Do **not** add `gmail.modify` or the contacts scopes.
   - It is a restricted scope. Listing it here ties publishing to Google's verification process, which you don't need.
   - The app still gets access: at login the backend requests `gmail.modify`, plus read-only `contacts.readonly` and `contacts.other.readonly` for address completions. The Gmail scope is required; the contacts scopes can be unticked on the consent screen. If you signed in before the contacts scopes were added, visit `/auth/login` again to grant them.
   - The scopes are requested in the login URL, and unverified apps may request scopes they don't list. You will still see the unverified-app screen, and the consent screen will still list Gmail access.
   - If you already added it, remove it and then publish.
6. **Google Auth Platform → Clients → Create client**: type **Web application**, with these authorized redirect URIs:
   - `http://localhost:5173/auth/callback` (dev, through the Vite proxy)
   - `http://localhost:8787/auth/callback` (production build served by the backend)
7. Copy the client ID and secret into `.env` at the repo root (gitignored):

   ```sh
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   ```

   Then `chmod 600 .env`.

## Running

Node.js comes from the flake's dev shell. With direnv, `.envrc` loads it when you enter the repo; otherwise run `nix develop` first. npm packages are not managed by Nix: `npm ci` installs the versions pinned in `package-lock.json` into `node_modules/` in the repo.

```sh
npm ci
npm run dev      # backend on :8787, Vite on :5173 — open http://localhost:5173
```

Without Google credentials, `npm run dev:demo` serves fixture data instead of Gmail ("Sign in" logs you straight in).

Production build:

```sh
npm run build
APP_ORIGIN=http://localhost:8787 npm start   # open http://localhost:8787
```

To run it as a home-manager service instead, see [`nixos-service.md`](nixos-service.md).

## Environment variables

| Variable                    | Default                 | Purpose                                                                                                                                                                                         |
| --------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GOOGLE_CLIENT_ID`          | —                       | OAuth client ID (required)                                                                                                                                                                      |
| `GOOGLE_CLIENT_SECRET`      | —                       | OAuth client secret (required)                                                                                                                                                                  |
| `GOOGLE_CLIENT_SECRET_FILE` | —                       | Path to a file holding the secret, used instead of `GOOGLE_CLIENT_SECRET` (for agenix or systemd `LoadCredential`). `GOOGLE_CLIENT_ID_FILE` works the same way.                                 |
| `PORT`                      | `8787`                  | Backend port (binds to 127.0.0.1)                                                                                                                                                               |
| `APP_ORIGIN`                | `http://localhost:5173` | Origin the browser uses; the OAuth redirect URI is built from it                                                                                                                                |
| `DATA_DIR`                  | `./data`                | Where the refresh token and sessions are stored (mode 0600)                                                                                                                                     |
| `TRUSTED_SENDERS_FILE`      | —                       | Keep the "always show images" sender list in this text file (one address per line) instead of the state file, e.g. inside a git-tracked config repo. `~` is expanded. Re-read on every request. |
| `THEME_FILE`                | —                       | CSS file that overrides the app's colors. Start from [`theme-example.css`](theme-example.css), which lists every variable. `~` is expanded. Re-read on every page load.                         |

## Colors

Every color is a CSS variable. To change them, copy [`theme-example.css`](theme-example.css), keep the variables you want to change, and set `THEME_FILE` to the copy's path. Reload the page after editing it. Email bodies are recolored with the theme too (the `--content-*` variables); `\t` toggles between that and each message's own colors. Put light-mode values in the plain `:root` block and dark-mode ones in the `@media (prefers-color-scheme: dark)` block.
