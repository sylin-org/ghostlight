---
name: ghostlight-verify
description: "Verify live web UI changes, diagnose client-side regressions, and capture reproducible visual proof (screenshots and animated GIF replays) in the user's real browser using Ghostlight. Use after frontend edits, during bug reproduction, or before opening a pull request."
---

# Live UI verification and PR proof with Ghostlight

Use Ghostlight to verify web UI changes in the user's real Chromium browser instead of stopping at
typecheck or static unit tests. Run the loop over MCP (`browser_*` tools) or from the shell with
isolated named CLI scopes (`ghostlight <verb> --session <name>`).

## 1. Isolate your verification scope

- **CLI verification**: Pass `--session <name>` (for example `--session ui-verify`) on every
  command so your tabs live in their own `<ghost> Command line (ui-verify)` group and your audit
  entries carry `"session_scope": "ui-verify"`.
- **Human-shared tab**: When the user already has the page open (behind SSO, a preview tunnel, or
  a complex app state), ask them to click **Hand this tab to Ghostlight** in the extension popup
  while you wait with `browser_tabs` `{"action":"await_shared"}` or `ghostlight tabs wait`.

## 2. Enable diagnostics before exercising the UI

Start opt-in console and network capture before triggering the interaction under test so client
exceptions and failed API calls are recorded:

- MCP: call `browser_diagnose` `{}` once on the target tab (starts capture if not yet active), or
  navigate first (`browser_navigate` `{"url":"http://localhost:3000"}`).
- CLI: `ghostlight call browser_diagnose '{}' --session ui-verify`

## 3. Exercise the real user journey

- Read the arrival digest returned by `browser_navigate` (`ghostlight nav`) to act on fresh
  `target_` handles without an extra round-trip.
- Fill inputs, native selects, checkboxes, radios, and ARIA comboboxes in one governed call with
  `browser_fill_form` (`ghostlight fill`).
- Assert expected outcomes with `expect` on `browser_click` / `browser_fill_form` or explicit
  `browser_wait` (`ghostlight wait`).
- Inspect structural hierarchy or before/after DOM diffs with `browser_inspect`
  `{"scope":"document"}` (`ghostlight snap --scope document`).

## 4. Check console and network health

Read `browser_diagnose` (`{"problems_only":true}`) after the journey completes:

- Confirm zero unexpected uncaught exceptions, console errors, or failed `fetch` / `XHR` requests.
- On 4xx and 5xx responses under read authority, inspect the bounded sanitized body preview
  (up to 1,000 characters with auth headers, cookies, and bearer tokens stripped) to pinpoint
  contract mismatches immediately.

## 5. Capture zero-copy PR proof

Capture visual evidence before closing your verification scope:

- **Animated GIF replay** (for multi-step flows, transitions, or bug fixes):
  1. `browser_record` `{"action":"start"}`
  2. Perform the user-visible flow (`browser_click`, `browser_fill_form`, `browser_scroll`)
  3. `browser_record` `{"action":"stop"}`
  4. `browser_record` `{"action":"save"}` (or `ghostlight call browser_record '{"action":"save"}' --output verify-replay.gif --session ui-verify`, or pass `"target":"target_..."` to attach directly into a GitHub PR file input without touching disk).
- **Screenshots** (for layout, responsive viewports, and visual states):
  - `browser_screenshot` `{}` or `{"full_page":true}` (`ghostlight shot verify-desktop.jpg --session ui-verify`).

## 6. Clean up temporary verification tabs

When verification finishes and the user no longer needs the test tabs open, close the session's
tabs cleanly:

- MCP: `browser_tabs` `{"action":"close_all"}`
- CLI: `ghostlight tabs close-all --session ui-verify`
  (Respects the user's browser-local preserve-tabs setting if enabled.)
