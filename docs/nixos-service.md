# Plan: running as a NixOS / home-manager service

Status: **not started**. The app already reads everything it needs from
environment variables, so this is almost entirely Nix work.

## What the app already supports

| Need                      | How                                                                     |
| ------------------------- | ----------------------------------------------------------------------- |
| Secrets from agenix       | `GOOGLE_CLIENT_ID_FILE`, `GOOGLE_CLIENT_SECRET_FILE`                    |
| Writable state (token)    | `DATA_DIR`. `state.json` is written atomically with mode 0600           |
| Port / origin             | `PORT`, `APP_ORIGIN` (set to `http://localhost:<port>` in production)   |
| Trusted senders in a repo | `TRUSTED_SENDERS_FILE` (expands `~`, written in place, re-read live)    |
| Theme in a repo           | `THEME_FILE` (expands `~`, read-only, re-read on each page load)        |
| Static frontend           | served from `web/dist`, found relative to the server's own install path |

The refresh token is created at runtime by the one-time browser login, so it
cannot be an agenix secret. It lives in `DATA_DIR`.

## Decision: user service (recommended) vs system service

The trusted-sender list should live in `nixos-config-private` and be written by
the app, like the neovim spell file (`custom.nixosConfigPath`). That needs a
process that can write into the user's git checkout, which points to a
**home-manager `systemd.user.services` unit**:

- Runs as the user, so it can write
  `~/nixos/nixos-config-private/webmail/trusted-senders.txt` directly.
- State in `~/.local/state/webmail-client` (`DATA_DIR`), mode 0700/0600.
- Trade-off: any process running as the user can read the refresh token. That
  is the same exposure as the browser profile already logged in to Gmail.

The alternative, a system service with `DynamicUser=true` and
`StateDirectory=webmail-client`, isolates the token from the user account but
can't write into a home-directory checkout (`ProtectHome`, ownership, and git
rewriting files with the user's ownership). The trusted list would have to be
read-only from the repo, with new trusts lost or copied back by hand. Not
recommended unless token isolation matters more than the synced file.

## Work items

1. **Package** (`packages.${system}.default` in this flake)
   - `buildNpmPackage` over the workspace root, building `web` then `server`.
   - Keep the `server/dist` + `web/dist` layout (the server finds `web/dist`
     relative to itself), prune dev dependencies, and add a `webmail-client`
     wrapper running `node server/dist/index.js`.
   - `npmDepsHash` must be bumped whenever `package-lock.json` changes. Add a
     flake check, or a note in AGENTS.md post-change hooks, so a stale hash
     fails loudly.
2. **home-manager module** (`homeManagerModules.default`), options:
   - `enable`, `package`, `port` (default 8787)
   - `clientIdFile`, `clientSecretFile`: agenix paths
   - `trustedSendersFile`: string path (not a Nix path, so it isn't copied to
     the store), e.g. `"~/nixos/nixos-config-private/webmail/trusted-senders.txt"`
   - `themeFile`: optional string path to a CSS theme (see
     `docs/theme-example.css`); sets `THEME_FILE`
   - Unit: `ExecStart` the wrapper; `Environment` = `PORT`, `APP_ORIGIN`,
     `DATA_DIR=%S/webmail-client`, `TRUSTED_SENDERS_FILE`, `THEME_FILE`,
     `GOOGLE_CLIENT_*_FILE`; `StateDirectory=webmail-client`;
     `Restart=on-failure`; `WantedBy=default.target`.
   - Light hardening that still allows writing the repo file: `PrivateTmp`,
     `NoNewPrivileges`, `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`.
3. **agenix wiring** (in `nixos-config-private`)
   - Encrypt the client ID and secret, `owner = "jrutledge"`, mode 0400, and pass
     `config.age.secrets.<name>.path` to the module options.
4. **Google Cloud**: the `http://localhost:8787/auth/callback` redirect URI is
   already listed in `docs/setup.md`. Nothing new is needed unless the port changes.
5. **First run**: open `http://localhost:8787` and sign in once. The token is
   saved in `DATA_DIR` and refreshes itself from then on.
6. **Optional: VM test**: a `nixosTest` flake check that runs the service with
   `DEMO=1` and curls `/api/trusted-senders` after a demo login.

## Optional hardening

- **Encrypt the token at rest** with a key from agenix (AES-GCM, key via
  `*_FILE`). This keeps the refresh token out of backups (restic / Duplicati)
  of the home directory or `/var/lib`. Small code change in `server/src/store.ts`.
- **Remote access** (phone, other machines): currently loopback-only by design.
  It would need a TLS reverse proxy (or tailscale serve), the new host added to
  the backend's allowed-hosts list, and `Secure` cookies.
