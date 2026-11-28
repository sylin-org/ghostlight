---
name: ghostlight-cli
description: "Drive the user's real, signed-in Chromium browser from the shell using Ghostlight's first-class CLI verbs at zero idle MCP schema token cost. Use when operating in a shell-native agent session to navigate, inspect, read, find, click, fill forms, type, send keys, wait, manage tabs, or screenshot."
---

# Controlling the browser with the Ghostlight CLI

Use the `ghostlight` CLI verbs to drive the user's visible Chromium browser directly from shell
commands with zero MCP schema overhead. Every verb routes through the local Ghostlight service,
policy governance, Step-Up approvals, and audit log, and prints the compact text digest by default.

## First-class browser verbs

- `ghostlight nav <url> [--new-tab] [--tab <id>] [--no-digest] [--json]`
  Navigate a tab to an HTTP(S) URL (bare domains default to `https://`). Returns an arrival
  digest with the page title, landmarks, and primary controls unless `--no-digest` is set.
- `ghostlight snap [--scope controls|structure|all|document] [--root <target>] [--max-items <n>] [--tab <id>] [--json]`
  Inspect controls or page structure and mint fresh `target_` handles.
- `ghostlight read [<target>] [--offset <n>] [--max-chars <n>] [--article] [--tab <id>] [--json]`
  Read visible page text (or one target element). Use `--article` for article extraction.
- `ghostlight find <text> [--root <target>] [--scope any|control|text] [--tab <id>] [--json]`
  Find controls or text and mint fresh `target_` handles.
- `ghostlight click <target-or-name> [--role <role>] [--exact] [--no-digest] [--tab <id>] [--json]`
  Click a `target_` handle or an accessible name. Includes an arrival digest when the click
  navigates or opens a dialog unless `--no-digest` is passed.
- `ghostlight fill <field=value>... [--submit <target-or-name>] [--credentials] [--tab <id>] [--json]`
  Fill inputs, selects, checkboxes (`true`/`false`), radios, and ARIA comboboxes in one call.
  Prefix `<field>` or `--submit` with `target_` to address by handle, otherwise by accessible
  name. Pass `--credentials` only when the user explicitly instructed credential entry.
- `ghostlight type <target-or-name> <text> [--clear] [--tab <id>] [--json]`
  Send real keyboard input to a `target_` handle or accessible name.
- `ghostlight key <stroke>... [--target <id>] [--repeat <n>] [--tab <id>] [--json]`
  Send one key or chord (for example `Enter`, `ctrl+a`) or a sequence of strokes.
- `ghostlight wait [<text-or-duration>] [--condition <kind>] [--target <id>] [--timeout <ms>] [--tab <id>] [--json]`
  Wait for `load_ready`, `url_contains`, `text_present`, `text_absent`, `target_present`,
  `target_absent`, `visual_settle`, `selector_present`, or `duration` (inferred when omitted).
- `ghostlight tabs [list|focus|close|close-all|wait] [<tab>] [--timeout <ms>] [--no-digest] [--session <name>] [--json]`
  List session tabs (default), focus or close a `tab_` handle, close every tab in this session
  (`close-all`), or wait for the user to click **Hand this tab to Ghostlight** in the extension
  popup (`wait` or `--wait-shared`).
- `ghostlight shot [<output-path>] [--target <id>] [--full-page] [--tab <id>] [--session <name>] [--json]`
  Capture a screenshot. Defaults to `ghostlight-shot.jpg` when `<output-path>` and `--json`
  are both omitted.

Pass `--help` or `-h` to any verb for its usage without starting the service. Pass `--json` to
receive the structured result envelope on stdout, and pass `--session <name>` on any verb or
`ghostlight call` invocation to bind an isolated named user scope.

## Full catalog fallback

For tools without a dedicated top-level verb (`browser_flow`, `browser_diagnose`,
`browser_record`, `browser_dialog`, `browser_upload`, `browser_execute`, `browser_history`,
`browser_window`, `browser_scroll`, `browser_hover`, `browser_drag`, `policy_explain`):

- `ghostlight call <tool> '<json>' [--json] [--output <file>]`
- `ghostlight call --stdin [--json] [--output <file>]` to run `<tool> <json>` lines over one
  process.
- `ghostlight call --catalog [--json]` to list available tools.

## Session persistence and named scopes

- **Automatic session continuity**: Ghostlight binds commands to your caller process lineage
  (your terminal or agent process). Sequential `ghostlight` commands share the same session and
  tabs automatically, and the first command demand-starts the local service if needed.
- **Named user scopes (`--session <name>`)**: Pass `--session <name>` (`[A-Za-z0-9._-]`, up to 64
  chars) on any verb or `ghostlight call`, or set `GHOSTLIGHT_SESSION=<name>`, to run an isolated
  workflow in its own `<ghost> Command line (<name>)` tab group with `"session_scope": "<name>"`
  recorded in `audit.jsonl`. Run `ghostlight tabs close-all --session <name>` when done.
- **Live UI verification**: See the `ghostlight-verify` skill for frontend verification, console
  and network diagnostics, and animated GIF PR proof capture.

## Exit codes

- `0`: Succeeded.
- `1`: Usage, JSON, or local transport error (the command did not reach a terminal outcome).
- `2`: Blocked by policy authority or a denied Step-Up approval.
- `4`: Failed (for example, missing target, unmet wait condition, or disconnected browser).
- `5`: Cancelled.
- `6`: Unknown effect -- the action may have taken effect. Observe before retrying; never retry
  blindly on exit code `6`.

## Step-Up approvals

Capabilities, hosts, or credential fields governed by an `ask` rule (including password,
one-time-code, and payment fields unless policy says otherwise) pause execution and display an
OS-side Step-Up approval prompt in `ghostlight-desktop` or the browser extension popup. The user
can choose **Allow once**, **Allow for session (15 min)**, **Always allow on `<host>`** (for
non-credential exact hosts when local user policy permits), or **Deny**. If the user denies or no
human UI is reachable, the command exits with code `2`.
