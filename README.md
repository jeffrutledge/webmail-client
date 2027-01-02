# webmail-client

**Gmail, driven from the keyboard.** A small, self-hosted Gmail client with vim-style navigation, a modal compose editor that writes Markdown, and fzf-style fuzzy finding. It behaves like the stock Gmail web UI where that makes sense, and like vim everywhere else.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/demo/screenshot-dark.png">
  <img alt="The inbox: conversations on the left, the selected one expanded to show its three messages, and the selected message on the right" src="docs/demo/screenshot-light.png">
</picture>

It runs on your own machine. A small Node backend holds your Google login and talks to the Gmail API; the browser only ever talks to that backend on `localhost`. There is no hosted service: each install is used by one person, with their own Google OAuth client.

## A quick tour

### Move around without the mouse

The list on the left holds your conversations; the selected one opens up to show its messages. `j` / `k` move between conversations, `J` / `K` step through messages (continuing into the next conversation), and `h` / `l` move between the list and the message. `g` then a letter goes to a mailbox: `gi` inbox, `gs` sent, `gd` drafts, `gp` spam, `ga` all mail.

![Moving through conversations and messages with j, k, J, K, h and l, then jumping to Sent and back to the Inbox](docs/demo/navigate.gif)

### Find things fast

`\fl` opens a fuzzy finder over your labels. `/` searches with Gmail's own search syntax (`from:`, `has:attachment`, `older_than:`…).

![Opening the Work/Hiring label with the fuzzy finder, then searching for "ramen"](docs/demo/find.gif)

### Write in Markdown, edit like vim

`c` composes, and `r` / `a` / `f` reply, reply all and forward, as in Gmail. Replies open in a split under the message, so you can still read it while you write; `Ctrl-w h` / `j` / `k` / `l` move between the list, the message and the reply, as between vim windows. Closing a reply keeps it in the conversation as a draft: `Enter` on a draft opens it again. The body is a real vim buffer (CodeMirror with vim bindings). You write Markdown and it is sent as properly styled HTML, with a plain-text alternative. Addresses complete from your Google contacts and the people you email. As in Neovim with [blink.cmp](https://github.com/Saghen/blink.cmp), suggestions start unselected and `Ctrl-j` / `Ctrl-k` pick one. Attach files with `\a` in normal mode, the Attach button, or by dropping them on the window. Drafts save to Gmail as you type, attachments included, so they also show up in the regular Gmail apps. Sent messages wait 15 seconds in a banner at the bottom: click it (or press `\u`) to stop the send and keep editing.

![Composing: completing Ada's address with Ctrl-j, writing a Markdown list, editing with dd, u and cw, then sending with Ctrl-Enter](docs/demo/compose.gif)

### Triage in bulk

`x` selects conversations, and the usual keys then act on all of them: `e` archives, `I` / `U` mark read or unread, and `L` edits labels. `u` (or Gmail's `z`) undoes any of them. Labels open as a small text buffer with one label per line, with completion. Delete a line to remove a label; add one to apply it.

![Selecting three conversations with x, adding the Travel label to all of them, then archiving them with e](docs/demo/triage.gif)

### Also

- **Remote images are blocked** until you allow them, for one message (`\i`) or always for a sender (`\I`). Messages render in a sandboxed frame with scripts disabled.
- **Attachments** download with a click. Inline images show in the message.
- **Themeable**: every color is a CSS variable. Messages are recolored to match your theme too (`\t` shows their own colors). Light and dark mode follow your system.
- **Press `?`** at any time for the full list of keys.

<details>
<summary>All keyboard shortcuts</summary>

| Keys                | Action                                                             |
| ------------------- | ------------------------------------------------------------------ |
| `j` / `k`           | Next / previous conversation (scrolls when the message is focused) |
| `J` / `K`           | Next / previous message                                            |
| `h` / `l`           | Focus the list / the message                                       |
| `Ctrl-w h/j/k/l`    | Move between the list, the message and the reply under it          |
| `Ctrl-w w` / `W`    | Next / previous window                                             |
| `gg` / `G`          | First / last conversation                                          |
| `Ctrl-d` / `Ctrl-u` | Half page down / up                                                |
| `gi` / `gs` / `gd`  | Go to inbox / sent / drafts                                        |
| `gp` / `ga`         | Go to spam / all mail                                              |
| `\fl`               | Go to a label (fuzzy finder)                                       |
| `/`                 | Search (Gmail search syntax)                                       |
| `c`                 | Compose                                                            |
| `r` / `a` / `f`     | Reply / reply all / forward, in the conversation                   |
| `Enter`             | Open the message; on a draft, edit it                              |
| `x`                 | Select / unselect a conversation (`Esc` clears)                    |
| `e`                 | Archive (the selection, if any)                                    |
| `R`                 | Refresh (also every minute and when the tab regains focus)         |
| `I` / `U`           | Mark read / unread (focusing a message marks it read)              |
| `L`                 | Edit labels                                                        |
| `u` / `z`           | Undo: archive, labels, read / unread, or stop a send               |
| `\u`                | Stop the latest send and edit it                                   |
| `\i` / `\I`         | Show images in this message / always from this sender              |
| `\t`                | Theme colors in messages on / off                                  |
| `?`                 | Help                                                               |

`Ctrl-w` only reaches the app in a Chromium app window (`chromium --app=http://localhost:8787`, or the launcher's `browser = [ "chromium" "--app=" ]`, see [running as a service](docs/nixos-service.md)). In an ordinary tab, in Chromium or Firefox, the browser closes the tab instead. In vim insert mode `Ctrl-w` deletes the word before the cursor. The body and subject are spell checked by the browser: misspellings are underlined, and right-click offers corrections.

In the compose and label editors you are in vim. `:w` saves, `:q` / `ZZ` close and `:q!` discards. `Ctrl-Enter` sends. In compose, `\a` (or `:attach`) attaches files; you can also drop them on the window.

</details>

## Installation

### 1. Create a Google OAuth client

The app reads your mail through your own OAuth client in Google Cloud. It's free and takes about ten minutes; [docs/setup.md](docs/setup.md) walks through it step by step. In short:

1. Create a Google Cloud project and enable the **Gmail API** (and, optionally, the **People API** for contact completion).
2. Fill in the OAuth **Branding** page, set the audience to **External** and **publish** the app. You don't need Google's verification for personal use. Publishing matters: in Testing mode, logins expire every 7 days.
3. Create a **Web application** client with the redirect URI `http://localhost:<port>/auth/callback`, and keep its client ID and secret.

### 2a. Run it with Nix (home-manager)

The flake provides a package and a home-manager module that runs the app as a systemd user service:

```nix
# flake.nix inputs
webmail-client = {
  url = "github:jeffrutledge/webmail-client";
  inputs.nixpkgs.follows = "nixpkgs";
};
```

```nix
# home-manager configuration
imports = [ inputs.webmail-client.homeManagerModules.default ];

services.webmail-client = {
  enable = true;
  port = 8788;
  clientIdFile = "/run/agenix/webmail-client-id"; # any file readable by you
  clientSecretFile = "/run/agenix/webmail-client-secret";
  # themeFile = "~/.config/webmail-client/theme.css";
  # trustedSendersFile = "~/notes/trusted-senders.txt";
};
```

Switch, pick **Webmail** in your application launcher (or run `webmail-client-open`, or open `http://localhost:8788`) and sign in once. See [docs/nixos-service.md](docs/nixos-service.md) for every option.

### 2b. Run it from source

You need Node.js 22. `nix develop` (or direnv) provides it.

```sh
git clone https://github.com/jeffrutledge/webmail-client
cd webmail-client
npm ci

cat > .env <<'EOF'
GOOGLE_CLIENT_ID=...apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=...
EOF
chmod 600 .env

npm run build
APP_ORIGIN=http://localhost:8787 npm start   # then open http://localhost:8787
```

The [environment variables](docs/setup.md#environment-variables) cover the port, where state is kept, theming and more.

### Just want to look around?

```sh
npm ci && npm run dev:demo
```

This serves made-up mail on <http://localhost:5173>, with no Google account needed. It's the same demo used for the recordings above.

## Customizing colors

Copy [docs/theme-example.css](docs/theme-example.css), keep the variables you want to change, and point `THEME_FILE` (or the module's `themeFile`) at it. Reload the page to see changes. There are separate light and dark blocks.

## Privacy and security

- Your mail goes only between Gmail and your machine. The OAuth refresh token stays in the backend's state directory and never reaches the browser.
- The backend listens on `127.0.0.1` only and rejects requests for other host names, which prevents DNS rebinding.
- The browser uses an httpOnly, `SameSite=Strict` session cookie.
- Email HTML is sanitized and rendered in a sandboxed iframe with a strict content security policy. Remote content is off until you allow it.
- Attachments are always served as downloads, never rendered in the app.

## Development

```sh
npm run dev         # backend on :8787, Vite on :5173 with hot reload
npm test            # server and web unit tests
npm run typecheck
nix flake check     # formatting, and that npmDepsHash matches the lock file
```

The repo is an npm workspace with a TypeScript backend (`server/`, Hono on Node) and a React frontend (`web/`, Vite, CodeMirror 6 with vim bindings, fzf-for-js).
