# Ghostlight 3.0.0

Ghostlight 3.0.0 brings human-initiated tab lending, progressive Step-Up approvals, first-class
CLI verbs with named session scopes, and faster action-observation loops to your signed-in
Chromium browser, backed by a consolidated 5-crate Rust service and a unified strict TypeScript
browser workspace.

Update with the same command you installed with:
`irm https://sylin.org/ghostlight/get.ps1 | iex` on Windows,
`curl -fsSL https://sylin.org/ghostlight/get.sh | sh` on Linux, or `npx -y ghostlight install`.
Update **Ghostlight in Browser** to `3.0.0` in the Chrome Web Store to use **Hand this tab to
Ghostlight** and inline Step-Up approval cards directly from the extension popup.

### Added

- **Hand this tab to Ghostlight and wake listener (ADR-0210).** Click **Hand this tab to
  Ghostlight** in the extension popup to lend your active `http(s)` tab to an agent or CLI session
  without copying URLs or re-authenticating. When multiple sessions are active, pick the target
  session directly in the popup. Agents and scripts can wait with zero polling via `browser_tabs`
  `{"action":"await_shared"}` (`ghostlight tabs wait`), waking immediately with the lent `tab_`
  handle and an arrival digest.
- **First-class CLI verbs and named session scopes (ADR-0209, ADR-0210).** Drive the governed
  browser directly from shells and local scripts with `ghostlight nav`, `snap`, `read`, `find`,
  `click`, `fill`, `type`, `key`, `wait`, `tabs`, and `shot`. Pass `--session <name>`
  (`1..64` ASCII `[A-Za-z0-9._-]`) on any verb or `ghostlight call` to isolate tabs inside a
  dedicated `<ghost> Command line (<name>)` tab group and record `"session_scope": "<name>"` in
  `audit.jsonl`. Tear down a scope cleanly with `ghostlight --session <name> tabs close-all`
  (`browser_tabs` `{"action":"close_all"}`).
- **Policy Schema 5, Step-Up approvals, and Co-Pilot Guardrails (ADR-0209, ADR-0210).** Policy
  grants now accept an optional `"ask"` capability list alongside `"allowed"` (`"schema": 5`,
  backward compatible with Schema 4), with specificity-aware evaluation so exact-host `allow`
  rules override wildcard `ask` guardrails. When an agent hits an `ask` rule -- or touches a
  password, one-time-code, or payment field -- Ghostlight pauses the call and prompts in both
  `ghostlight-desktop` and the extension popup with **Allow once**, **Allow for session (15 min)**,
  **Always allow on `<host>`** (persisting an exact-host local rule when permitted), or **Deny**.
  Workbench Policy includes a one-click **Use Co-Pilot Guardrails** starter preset.
- **Action-Observation Fusion, native ARIA combobox fills, and error body previews (ADR-0209).**
  `browser_navigate`, navigating or dialog-opening `browser_click`, and `await_shared` return a
  bounded arrival `digest` (title, landmarks, and up to 15 primary controls with fresh handles;
  pass `digest: false` to skip), saving a follow-up inspection round-trip. `browser_fill_form`
  drives custom ARIA `role="combobox"` and `role="listbox"` popups natively in one transaction,
  and `browser_diagnose` includes bounded (up to 1,000 characters), credential-redacted response
  body previews on `4xx` and `5xx` `fetch` and `XHR` failures.
- **Document ergonomics and bundled Agent Skills (ADR-0208, ADR-0209, ADR-0210).** `browser_read`
  adds `offset` and `total_chars` paging, `browser_inspect` and `browser_find` add subtree `root`,
  `browser_fill_form` accepts semantic `submit_selector`, `browser_flow` adds `"$prev"` shorthand
  and automatic `flow_tab` propagation, and `skills/` ships `ghostlight`, `ghostlight-cli`, and
  `ghostlight-verify`.

### Changed

- **Consolidated 5-crate service and Relay 6 (ADR-0209).** Unified the product authority into
  `crates/service` with 23 typed vertical `ops/` slices and universal dual `TextContent` + lean
  `structuredContent` MCP rendering, moved the page runtime and MV3 extension into a strict
  TypeScript `browser/` workspace, and advanced `crates/relay` and `crates/edge` to Relay 6
  (adding macOS source support while continuing to accept Relay 4 and 5 openings).

### Fixed

- Opening Ghostlight several times in quick succession while its window is already open no longer
  reports that too many sessions are open; each launch is told the window is already open.
- Tightened audit attribution so `provenance.session_scope` is recorded exclusively for explicit
  CLI `--session <name>` scopes.
