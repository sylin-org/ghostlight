# Installing and using Ghostlight for an AI client

Ghostlight gives an AI agent a visible tab group inside the user's signed-in Chromium browser. Never
install a browser extension silently, overwrite foreign client configs, or replay an uncertain
browser action behind the user's back. Policy denials, Step-Up approval prompts, and the extension's
**Preserve controlled tabs** setting are intentional user boundaries -- explain them plainly instead
of trying to route around them.

The [release status](README.md#release-status) lists each channel. Use the Linux installer for
3.0.1 and i686 support. npm currently delivers 3.0.0.

## 1. Complete the user-visible installation

1. Ask the user to run `npx -y ghostlight install`, or the one-line installer for their system:

   ```powershell
   irm https://sylin.org/ghostlight/get.ps1 | iex
   ```

   ```sh
   curl -fsSL https://sylin.org/ghostlight/get.sh | sh
   ```

   Ghostlight changes only owned MCP client entries, creates a backup before client-config
   replacement, and preserves unrelated JSONC or TOML.
2. Tell the user what happens next. The install prints a short summary with one Next line and
   opens the Ghostlight window on its setup steps: This computer, Your browser, Your agent. The
   browser step lists the user's browsers; the user presses Add to open the Chrome Web Store
   listing for `Ghostlight in Browser` in that browser, or Open if the extension is already in a
   closed browser. Do not add the extension for the user. When the extension connects, the window
   moves to the agent step.
3. If the install says an agent needs a restart, ask the user to restart it. There is no other
   restart step. Then give the user this prompt to try: "Open sylin.org/ghostlight/demo/desk and
   ring the bell." The first request that reaches a browser and succeeds finishes setup.

If the user does not see the window (`--no-open`, a remote or automated install), they can open
Ghostlight from the Start menu or Applications, or run `ghostlight open`, to see the setup steps.
Use `ghostlight doctor` only if the connection needs recovery. It is not a required second
installation command. After an npm install, `npx -y ghostlight doctor` runs the same check. If the
install said its directory is not on the PATH, run the full path it named.

Ghostlight sets up every agent in its catalog. The
[installation guide](docs/guides/installation.md#agents-ghostlight-sets-up) lists each one with its
hosts and where its configuration lives. Agent setup supports Windows and Linux; macOS is not
supported yet. Another compatible local stdio MCP client can point
directly at the installed `ghostlight` executable with the argument `mcp` (the entry is
`ghostlight mcp`), with no role flag or model dialect. An entry that names
`ghostlight-mcp-connector` was written for an earlier build and no longer works: `ghostlight
doctor` names it and Fix rewrites it.

Do not launch `ghostlight mcp` as a standalone background service. Its stdio lifetime belongs to
the MCP client; it negotiates with the persistent service.

## 2. Test the whole chain

Use only the catalog returned by the client. For the first proof:

1. Call `browser_navigate` with `{"url":"https://example.com"}`.
2. Call `browser_read` with the returned `tab`.
3. Report the heading and the opaque tab handle.
4. Do not click, type, submit, upload, or run a script during this proof.

Success proves the MCP client, MCP relay, service, browser relay, native messaging,
extension, and visible browser path. On failure, ask the user to open **Status** and
**Integrations** in the workbench. Follow the named condition instead of inventing a second stack.

## 3. Choose the narrowest tool

- Use `browser_tabs` with `list`, `focus`, `close`, `close_all`, or `await_shared` (which parks
  until the user clicks **Hand this tab to Ghostlight** in the extension popup) for controlled tab
  state.
- Use `browser_navigate` for a URL and `browser_history` for back, forward, or reload.
  `browser_navigate`, navigating `browser_click`, and `await_shared` return a bounded arrival
  `digest` with fresh handles when `read` authority permits (`digest: false` opts out).
- Use `browser_window` for zoom and physical window size.
- Read with `browser_read` (with `offset` paging on long documents); inspect structure with
  `browser_inspect`; obtain a semantic target with `browser_find` (both accept `root` for a
  subtree).
- Prefer a semantic target for click, hover, scroll, fill, type, drag, and upload. `browser_fill_form`
  fills native HTML controls and ARIA combobox/listbox widgets in one transaction. Use screenshot
  coordinates only with the current `view` returned by `browser_screenshot`.
- Use `browser_flow` for a short, fully specified batch or when later steps need earlier results.
- Use `browser_execute` only when explicit execute authority and page JavaScript are genuinely
  required.
- Use `browser_wait` for an explicit observable condition and `browser_dialog` for the
  currently visible browser dialog.
- Use `browser_record` for a bounded memory-only recording and `browser_diagnose` for opt-in,
  problem-focused console or network evidence (including redacted `4xx`/`5xx` body previews).
- For shell scripts or CLI-driven workflows, prefer the 11 first-class CLI verbs (`ghostlight nav`,
  `snap`, `read`, `find`, `click`, `fill`, `type`, `key`, `wait`, `tabs`, `shot`) with
  `--session <name>` (`docs/guides/scripting.md`).

The complete schemas, defaults, capabilities, and terminal result envelope are in
[`docs/1.0/LANGUAGE.md`](docs/1.0/LANGUAGE.md).

## 4. Recover without guessing

- **No tools:** reconnect the existing MCP server through the client. A cached catalog does not
  prove its MCP relay is alive.
- **Browser unavailable:** ask the user to open Status, enable the matching extension, and keep
  Ghostlight running in the tray.
- **Ambiguous tab:** call `browser_tabs` with `{"action":"list"}`, then pass the exact `tab`.
- **Stale target or view:** inspect, find, or capture again. Handles are tied to current document
  and viewport state.
- **Transport loss during an effectful call:** inspect current browser state before deciding
  whether any new action is safe. Never infer failure from a lost response.
- **Blocked:** report the fixed reason and safe next steps. Do not reach for a lower-level tool to
  evade the same authority boundary.
- **Explicit human Pause/Stop:** respect the runtime hold in the Ghostlight window.
- **Credential guidance and Step-Up approvals:** the session remains available. When the user
  explicitly authorized entry, set `user_authorized_credentials: true` on the fill or typing
  request; earlier explicit authorization is sufficient. Credential fields and Schema 5 `ask` rules
  prompt the user in `ghostlight-desktop` or the extension popup (**Allow once**, **Allow for
  session (15 min)**, **Always allow on `<host>`**, or **Deny**). Never attempt to bypass Step-Up
  approval.
- **Unknown or partial effect:** do not replay the call automatically.

Ghostlight uses local stdio MCP at the client edge and typed local IPC behind it. It exposes no
remote MCP endpoint. The npm launcher is a supported install and generic-stdio entry point; the
service and the edge remain native Rust processes.
