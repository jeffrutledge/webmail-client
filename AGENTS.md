# Agents

This is a primarily agent-owned repo.

- **Commit eagerly.** Commit after every coherent, working change (once the post change hooks pass) without asking. Prefer many small commits over one large one. Do not push without asking.
- Never commit secrets (OAuth client secrets, refresh/access tokens, `.env` files).

## Project

A custom web client for Gmail that behaves like the stock Gmail web UI, with vim-style navigation and a few extra features.

### Planned features

1. **Three-panel layout**: thread list | messages in the selected thread | selected message. Navigate with `hjkl` (`h`/`l` move between panels, `j`/`k` move within a panel).
2. **Compose with vim modal editing.** The body is written in Markdown and converted to properly styled HTML when sent.
3. **Label fuzzy finder**: `<leader>fl` (leader is `\`) opens an fzf-style fuzzy search to pick a label.
4. **Gmail-compatible keybindings** where possible, e.g. `r` = reply all.

### Stack decisions

- **Frontend**: TypeScript + Vite.
- **Compose editor**: CodeMirror 6 with `@replit/codemirror-vim`.
- **Fuzzy finder**: the `fzf` npm package (fzf-for-js) — real fzf is a CLI and can't run in the browser.
- **Drafts**: use the Gmail Drafts API (`users.drafts`) so drafts live in Gmail and show up in the stock client too. Autosave while composing.
- **Gmail access**: Gmail API with a user-created OAuth client in Google Cloud Console. Backend vs. browser-only token handling is still undecided.

## Memory

Make edits to this AGENTS.md file when:
- the user corrected a mistake: write down the corrected pattern to avoid making it again.
- something took a lot of time to work through: write down hints for next time

## Style

- **Comments**: Use sparingly, only when the implementation would be very hard to read otherwise.

## Post change hooks

1. Add newly created untracked files with `git add -N NEWLY_CREATED_FILE`
2. Test `nix flake check` passes. Ignore warnings about dirty Git tree
3. Format with `nix fmt`
