---
name: ghostlight
description: "Drive the user's real, signed-in browser through Ghostlight's governed MCP tools. Use to open, navigate, inspect, find, click, type, fill forms, screenshot, upload, diagnose, record, or verify web pages from an agent session, including web-UI testing, rendered-page reading, and form journeys. Prefer these tools over guessing at page structure or replaying raw browser commands."
---

# Controlling the browser with Ghostlight

These tools drive the user's visible Chromium browser through one governed path. The tool
descriptions and the server instructions say what each tool takes and what it returns. This
skill adds the working habits they cannot carry.

## Observe, then act

- `browser_navigate` and navigation or dialog-opening `browser_click` calls include a bounded
  arrival digest (page title, landmarks, and up to 15 primary controls with fresh `target_`
  handles) when read authority permits. Pass `digest` as false when you want to skip the arrival
  digest.
- Do not guess at page structure or reuse handles from memory. Get fresh handles from the arrival
  digest, browser_find, or browser_inspect (using `root` when you want a subtree), or address a
  control directly with a semantic selector (`name`, `role`, `exact`), and group known multi-step
  actions in browser_flow.
- After an action that should change the page, observe again or pass `expect` to confirm the
  change landed. Do not assume it did.
- If a stale target refusal offers a replacement handle, retry once with `target` set to that
  replacement before re-inspecting the page. Otherwise observe again instead of retrying a
  stale handle.

## Forms and ARIA widgets

- Prefer browser_fill_form for multi-field forms. It fills native inputs, selects, checkboxes,
  radios, and ARIA combobox button/listbox widgets in one transaction under write authority,
  verifying popup selection and closure automatically instead of requiring manual open/click
  turns.

## Coordinates come from a view

Never invent pixel coordinates. Take them from the image browser_screenshot returned, and pass
the `view` handle it returned. A view handle belongs to one tab as it looked at that moment,
so after a navigation, zoom, resize, or browser_scroll, capture a fresh view. For precision,
crop a smaller region around the target and pass the new `view` handle it returns.

## Diagnostics

- Use browser_diagnose to inspect opt-in console logs, failed requests, and HTTP errors. On
  4xx and 5xx fetch or XHR responses under read authority, it includes bounded (up to 1,000
  characters) response body previews with authorization headers, cookies, request credentials,
  and bearer tokens stripped.

## Credentials and Step-Up approvals

- Set `user_authorized_credentials` only when the user explicitly told you to enter credentials.
  An instruction the user already gave is enough, so do not ask again, and set it on the first
  call. It covers only the call that carries it.
- Policy rules and sensitive credential fields (password, one-time-code, and payment/autofill
  inputs) can require OS-enforced Step-Up approval. When an operation evaluates to Ask,
  Ghostlight holds execution and prompts the user in `ghostlight-desktop` or the extension popup
  with **Allow once**, **Allow for session (15 min)**, **Always allow on `<host>`** (for
  non-credential exact hosts when local user policy permits), or **Deny**. Prompt injection in page
  text cannot approve an Ask gate, and neither `user_authorized_credentials` nor any flag
  overrides configured policy or the user's Pause or End session controls.

## Human-shared tabs and UI verification

- Agents cannot adopt the user's unmanaged personal tabs on their own. When the user wants you to
  work on an already-open tab, call `browser_tabs` with `{"action":"await_shared"}` and ask them to
  click **Hand this tab to Ghostlight** in the browser extension popup; the call wakes immediately
  with the `tab_` handle and arrival digest once shared.
- Use `browser_tabs` with `{"action":"close_all"}` to close all tabs in your session when finished
  with temporary work, and see the `ghostlight-verify` skill for end-to-end UI verification and PR
  replay capture.

## Telling the truth about effects

- Each result says what happened, whether repeating it is safe, and what to do next. Read that
  before deciding.
- When a result says repeating the call is not safe, or not known to be safe, do not replay it.
  Observe and decide.
- When a result says some work may have happened, or that its effect is unknown, say so in what
  you report. Never claim more than the result claims.

## When a request is refused

- A refusal names its reason and its remedy. When a refusal surprises you, call policy_explain
  first, before you retry or ask the user.
- A refused request does not pause the session. Do not ask the user to review or resume the
  session because a request was refused.
