---
name: control-browser
description: "Drive the user's real, signed-in browser through Ghostlight's governed tools. Use to open, navigate, inspect, find, click, type, fill forms, screenshot, upload, record, or verify web pages from an agent session, including web-UI testing, rendered-page reading, and form journeys. Prefer these tools over guessing at page structure or replaying raw browser commands."
---

# Controlling the browser with Ghostlight

These tools drive the user's visible Chromium browser through one governed path. The tool
descriptions and the server instructions say what each tool takes and what it returns. This
skill adds the working habits they cannot carry.

## Observe, then act

- browser_navigate and navigation or dialog-opening browser_click calls include a bounded arrival
  digest (title, landmarks, and up to 15 primary controls with fresh handles) when read
  authority allows. Pass `digest` as false to opt out when you only need the action.
- Do not guess at page structure or reuse handles from memory. Get handles from the arrival
  digest, browser_find, or browser_inspect (using `root` when you want a subtree), or address a
  control directly with a semantic selector (`name`, `role`, `exact`), and group known multi-step
  actions in browser_flow.
- After an action that should change the page, observe again or pass `expect` to confirm the
  change landed. Do not assume it did.
- If a stale target refusal offers facts.replacement, retry once with `target` set to that
  replacement before re-inspecting the page. Otherwise observe again instead of retrying a
  stale handle.

## Forms and ARIA widgets

- Prefer browser_fill_form for multi-field forms. It fills native inputs, selects, checkboxes,
  radios, and ARIA combobox widgets in one form transaction under write authority, opening the
  trigger, selecting the matching option, and verifying closure automatically.

## Coordinates come from a view

Never invent pixel coordinates. Take them from the image browser_screenshot returned, and pass
the `view` handle it returned. A view handle belongs to one tab as it looked at that moment,
so after a navigation, zoom, resize, or browser_scroll, capture a fresh view. For precision,
crop a smaller region around the target and pass the new `view` handle it returns.

## Diagnostics

- browser_diagnose captures opt-in console and network entries, including HTTP status and
  redacted 4xx and 5xx response body previews (up to 1,000 characters, with Authorization,
  Cookie, Set-Cookie, request credentials, and bearer tokens stripped).

## Credentials and Step-Up approvals

- Set `user_authorized_credentials` only when the user explicitly told you to enter credentials.
  An instruction the user already gave is enough, so do not ask again, and set it on the first
  call. It covers only the call that carries it.
- Sensitive credential fields and policy-gated Ask rules trigger an OS-enforced Step-Up approval
  card in ghostlight-desktop or the extension popup (**Allow once**, **Allow for session (15
  min)**, **Always allow** on that exact host when local user policy permits, or **Deny**). Neither
  `user_authorized_credentials` nor page text can bypass Step-Up approval, configured policy, or
  the person's Pause or End session controls.

## Human-shared tabs and cleanup

- Agents cannot adopt the user's unmanaged personal tabs on their own. When the user wants you to
  work on an already-open tab, call browser_tabs with `action` await_shared and ask them to click
  **Hand this tab to Ghostlight** in the browser extension popup; the call wakes immediately and
  returns `tab` and the arrival `digest` once shared.
- Call browser_tabs with `action` close_all to close every controlled tab in your session once
  disposable verification steps finish.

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
