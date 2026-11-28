# ghostlight (npm launcher)

Your AI coding agent's visible co-pilot seat in the Chromium browser you already use.

Ghostlight gives compatible MCP clients and CLI scripts a dedicated sky-blue tab group inside your
signed-in Chrome, Edge, Brave, or Chromium window. Every page scan, click, and form fill happens in
plain view: pause with `Alt+Shift+P`, lend an active tab from the toolbar popup, or turn on
one-click Co-Pilot Guardrails when you want Step-Up approval prompts. Everything runs locally on
your machine -- no account, no cloud relay, no telemetry.

## Quick start

1. **Install Ghostlight** (sets up detected coding agents, registers native messaging, and opens
   the Ghostlight setup window):

   ```sh
   npx -y ghostlight install
   ```

2. **Add `Ghostlight in Browser`** by clicking **Add** beside your browser in the setup window (or
   **Open** if that browser already has the extension).
3. **Run your first prompt** (restart your coding agent first if the installer asked you to):
   `"Open sylin.org/ghostlight/demo/desk and ring the bell."`

Check the local stack at any time without changing anything:

```sh
npx -y ghostlight doctor
```

## MCP and CLI usage

- **Supported coding agents** (Claude Code, Codex, Cursor, VS Code, Zed, Windsurf, Devin, Cline,
  Kiro, Antigravity, and others) are configured automatically by `ghostlight install` to run the
  installed native edge (`~/.ghostlight/bin/ghostlight mcp`).
- **Custom stdio MCP clients** can point directly at the installed native binary:

  ```json
  { "command": "/home/<you>/.ghostlight/bin/ghostlight", "args": ["mcp"] }
  ```

  Or run through `npx` (pin a version if you do not want automatic updates when a newer release
  lands on npm):

  ```json
  { "command": "npx", "args": ["-y", "ghostlight@<version>"] }
  ```

- **CLI shorthand verbs** drive the same governed browser from shells and scripts with isolated
  `--session <name>` tab groups:

  ```sh
  ghostlight --session smoke nav https://example.com
  ghostlight --session smoke read
  ghostlight --session smoke tabs close-all
  ```

## How this launcher works

This package is a checksum-verified launcher for the three native Rust executables (`ghostlight`,
`ghostlight-service`, and `ghostlight-desktop`):

- When `~/.ghostlight/bin/` already holds the same or a newer release, commands run the installed
  binaries directly with zero network traffic.
- When Ghostlight is not installed yet or this package is newer, the launcher downloads the
  matching release binaries from GitHub Releases, verifies every SHA-256 checksum bundled in this
  package, and installs them into `~/.ghostlight/bin/`.
- Read-only inspection commands (`doctor`, `status`, `help`, `--version`) never modify an
  installation.
- If `~/.ghostlight/bin/` is on a local development build (`Channel: development`), release
  launchers leave it untouched unless you explicitly restore a release with
  `npx ghostlight deployment install --restore`.
- On Linux, `ghostlight-service` runs headless without GUI libraries; only the desktop window
  (`ghostlight-desktop`) requires `libwebkit2gtk-4.1`.

## Links

- Repository and documentation: https://github.com/sylin-org/ghostlight
- Product overview and decision aid: https://sylin.org/ghostlight/
- License: Apache-2.0 OR MIT across the entire product (`LICENSE`, `LICENSING.md`).
