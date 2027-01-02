# Agents

This is a primarily agent-owned repo.

- **Commit eagerly.** Commit after every coherent, working change (once the post change hooks pass) without asking. Prefer many small commits over one large one. Do not push without asking.
- Never commit secrets (OAuth client secrets, refresh/access tokens, `.env` files).

## Project

A custom web client for Gmail that behaves like the stock Gmail web UI, with vim-style navigation and a few extra features.

### Planned features

1. **Two-panel layout**: thread list | selected message. The selected thread expands in the list to show its messages. `j`/`k` move between threads, `J`/`K` move through messages (crossing into the next/previous thread), `h`/`l` switch panels (`j`/`k` scroll when the message is focused).
2. **Compose with vim modal editing.** The body is written in Markdown and converted to properly styled HTML when sent.
3. **Label fuzzy finder**: `<leader>fl` (leader is `\`) opens an fzf-style fuzzy search to pick a label.
4. **Gmail-compatible keybindings** where possible, e.g. `r` = reply, `a` = reply all, `f` = forward, `e` = archive.

### Stack decisions

- **Layout**: npm workspaces — `web/` (frontend) and `server/` (backend).
- **Frontend**: TypeScript + Vite + React.
- **Backend**: TypeScript on Node with Hono. It holds the OAuth refresh token (never sent to the browser), proxies the Gmail API, and serves `web/dist` in production. Binds to localhost only; single user.
- **Compose editor**: CodeMirror 6 with `@replit/codemirror-vim`.
- **Fuzzy finder**: the `fzf` npm package (fzf-for-js) — real fzf is a CLI and can't run in the browser.
- **Drafts**: use the Gmail Drafts API (`users.drafts`) so drafts live in Gmail and show up in the stock client too. Autosave while composing.
- **Sending**: `POST /api/send` saves the message as a draft and queues it in `server/src/outbox.ts`, which sends the draft 15s later. The queue is kept in the backend state file so it survives restarts, and a stopped or failed send is still a draft in Gmail. The web app shows queued sends in a banner; stopping one reopens it in compose.
- **Attachments**: compose uploads files to `POST /api/uploads`, which keeps them in `<dataDir>/uploads` (pruned a week after last use); messages refer to them by id and the backend builds them into the MIME on every draft save. Opening a draft copies its own attachments (not those its quote brings) into uploads.
- **Gmail access**: Gmail API via a user-created OAuth client (web application type) in Google Cloud Console, scope `gmail.modify`. The account is a personal gmail.com account, so the OAuth consent screen must be in **Production** (unverified is fine); in Testing mode refresh tokens expire after 7 days. See `docs/setup.md`. Plan for running as a service (home-manager user unit, agenix, trusted senders in nixos-config-private): `docs/nixos-service.md`.
- **Security**: the browser authenticates to the backend with an httpOnly `SameSite=Strict` session cookie issued after OAuth; the backend rejects requests whose `Host` isn't localhost (DNS rebinding). Email HTML is rendered in a sandboxed iframe with scripts disabled. Remote content (images, CSS, fonts) is blocked by default: `web/src/emailHtml.ts` strips it before rendering and injects a CSP as a second layer. Users allow it per message (`\i`) or per sender (`\I`, stored in the backend state file, or in `TRUSTED_SENDERS_FILE` if set). Inline `cid:` images are served by the backend only if the bytes sniff as a raster image.

## Memory

Make edits to this AGENTS.md file when:

- the user corrected a mistake: write down the corrected pattern to avoid making it again.
- something took a lot of time to work through: write down hints for next time

### Hints

- **Verifying UI changes**: agents can't complete Google OAuth, so run `npm run dev:demo` (fixture data, port 5173) and drive it with `playwright-core` using a nix Chromium: `executablePath` from `nix build nixpkgs#chromium --no-link --print-out-paths` + `/bin/chromium`. Playwright's downloaded browsers don't run on NixOS. Keep such scripts in the scratchpad, not the repo. Visiting `/auth/login` logs straight in. Demo thread 1 has inline and remote (`*.invalid`) images for testing blocking.
- **Demo when the user's dev server is running**: `npm run dev:demo` fails if ports 5173/8787 are taken (Vite's port and proxy target are fixed). Instead `npm run build -w web`, then in `server/` run `DEMO=1 PORT=8797 APP_ORIGIN=http://localhost:8797 npx tsx src/index.ts` as a background task and drive `http://localhost:8797`. Stop it by its task id: a `pkill -f` pattern also matches the shell running it.
- **README GIFs** (`docs/demo/`): recorded from a fresh demo server (restart it first: scenes change its in-memory state). Playwright's `recordVideo` needs its own ffmpeg build, which doesn't run on NixOS. Instead, capture frames with CDP `Page.startScreencast` and write an ffmpeg concat list with per-frame durations from the frame timestamps. Then convert with `nix build nixpkgs#ffmpeg-headless` (fps 12, width 960, `palettegen`/`paletteuse`). A fixed-position overlay in the page shows each key pressed. Re-record when the UI changes.
- **Browser-reserved keys**: pages never see `Ctrl-w`/`Ctrl-t`/`Ctrl-n` in Firefox (`reserved="true"` in its `browser-sets`; the "Override keyboard shortcuts" permission doesn't change that) or in ordinary Chromium tabs. Chromium app windows (`--app=URL`) reserve no keys. Playwright's synthetic key presses bypass this, so a passing test doesn't prove a shortcut works.
- **Sandboxed message iframe**: scripts and timers never run inside it, so a Playwright `evaluate` in the frame that awaits a `setTimeout` hangs forever. Wait from the parent page instead.

## Style

- **Comments**: Use sparingly, only when the implementation would be very hard to read otherwise.

## Post change hooks

1. Add newly created untracked files with `git add -N NEWLY_CREATED_FILE`
2. Test `nix flake check` passes. Ignore warnings about dirty Git tree
3. Format with `nix fmt`
4. `npm run typecheck` and `npm test` pass (these need `node_modules`, so they are not part of `nix flake check`)
5. If `package-lock.json` changed, update `npmDepsHash` in `nix/package.nix`: set it to `lib.fakeHash`, run `nix build .#default.npmDeps`, and copy the reported hash. The `npm-deps` flake check fails while it is stale.
