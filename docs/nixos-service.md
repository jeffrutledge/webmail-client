# Running as a home-manager service

The flake provides `packages.x86_64-linux.default` and a home-manager module,
`homeManagerModules.default`, which runs the app as a systemd **user** service.
It runs as you so it can write files in your own git checkouts, such as
`TRUSTED_SENDERS_FILE`. The cost is that any process running as you can read
the refresh token, the same exposure as a browser profile signed in to Gmail.

## Usage

```nix
# flake inputs
webmail-client = {
  url = "github:jeffrutledge/webmail-client";
  inputs.nixpkgs.follows = "nixpkgs";
};

# home-manager configuration
imports = [ inputs.webmail-client.homeManagerModules.default ];
services.webmail-client = {
  enable = true;
  port = 8788;
  clientIdFile = "/run/agenix/webmail-client-id";
  clientSecretFile = "/run/agenix/webmail-client-secret";
  # trustedSendersFile = "~/path/to/trusted-senders.txt";
  # themeFile = "~/path/to/theme.css";
};
```

| Option               | Sets                        | Notes                                                                                          |
| -------------------- | --------------------------- | ---------------------------------------------------------------------------------------------- |
| `port`               | `PORT`, `APP_ORIGIN`        | Default 8787. Add `http://localhost:<port>/auth/callback` to the OAuth client's redirect URIs. |
| `clientIdFile`       | `GOOGLE_CLIENT_ID_FILE`     | e.g. an agenix secret path, readable by your user                                              |
| `clientSecretFile`   | `GOOGLE_CLIENT_SECRET_FILE` | as above                                                                                       |
| `trustedSendersFile` | `TRUSTED_SENDERS_FILE`      | string, not a Nix path, so it stays writable                                                   |
| `themeFile`          | `THEME_FILE`                | see [`theme-example.css`](theme-example.css)                                                   |
| `desktopEntry`       |                             | Default `true`. A "Webmail" launcher entry and `webmail-client-open` (see below)               |
| `browser`            |                             | Default `[ "xdg-open" ]`. What `webmail-client-open` opens the app with (see below)            |

State (the refresh token and sessions) is kept in `~/.local/state/webmail-client`
(`DATA_DIR`, mode 0700). After the first switch, open `http://localhost:<port>`
and sign in once; the token refreshes itself from then on. Logs:
`journalctl --user -u webmail-client`.

If both the service and `npm run dev` use port 8787 they clash, so give the
service another port.

Open the app from your application launcher (e.g. rofi's drun): the "Webmail"
entry runs `webmail-client-open`, which starts the service if it isn't running,
waits for it, and opens `http://localhost:<port>` with `browser`: by default
`xdg-open`, your default browser. To get a window of its own instead of a tab
in the browser's last window, set `browser = [ "firefox" "--new-window" ];`.
`browser = [ "chromium" "--app=" ];` opens an app window (the URL is joined to
an argument ending in `=`). That is the only way to use `Ctrl-w` to move between
the list, the message and a reply: browsers keep `Ctrl-w` for closing the tab,
except in Chromium app windows.
`webmail-client-open` also works from a terminal.

## Optional hardening

- **Encrypt the token at rest** with a key from agenix (AES-GCM, key via
  `*_FILE`). This keeps the refresh token out of backups of the home directory.
  Small code change in `server/src/store.ts`.
- **Remote access** (phone, other machines): currently loopback-only by design.
  It would need a TLS reverse proxy (or tailscale serve), the new host added to
  the backend's allowed-hosts list, and `Secure` cookies.
