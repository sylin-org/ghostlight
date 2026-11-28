# Ghostlight for a solo developer

Ghostlight gives your local MCP client a visible workspace inside the Chromium profile where you
are already signed in. It runs as you, on your machine, and that is the whole arrangement: no
account, no extra service to stand up, no activation.

## Start

1. Install Ghostlight with `npx -y ghostlight install`, or with the one-line installer for your
   system when you have no Node.js (both are in the [README](../../README.md) and
   [`installation.md`](installation.md)). It connects the MCP clients it finds and opens the
   Ghostlight window on its setup steps.
2. Add Ghostlight in Browser from the step the window shows. Add opens the Chrome Web Store
   listing in the browser you pick; if that browser already holds the extension, the row reads
   Open.
3. Ask your agent: "Open sylin.org/ghostlight/demo/desk and ring the bell." The window shows
   Ready.

If the install named an agent to restart, restart it first. There is no other restart step.

Ghostlight creates one blue group named for that client. If the group already exists in another
normal browser window, new work goes there. If none exists, Ghostlight opens a dedicated window
instead of changing your active personal window. When a session ends, the tabs Ghostlight keeps
open leave the group, and the next session puts a tab it reuses back in.

## Stay in control

- Use the extension popup or `Alt+Shift+P` to pause and resume browser work.
- Click **Hand this tab to Ghostlight** in the extension popup when you want to lend an already-open
  personal tab to an agent or script (which can wait for it with `browser_tabs`
  `{"action":"await_shared"}` or `ghostlight tabs wait`). Agents never adopt your personal tabs on
  their own.
- Use the panic/end-session control when work must stop completely.
- Keep **Preserve Ghostlight tabs** enabled when you want browser evidence to survive a malicious
  or mistaken close request.
- Open the tray workbench to watch the current action and scroll back through what already
  happened, answer Step-Up approval cards, check health, and see anything that was blocked.
- Explicitly instruct the agent when you want credential entry. Fill and typing acknowledge that
  instruction per request with `user_authorized_credentials: true`; prior authorization is enough.
  Without it, the call returns guidance and leaves the session usable. Password, one-time-code, and
  payment fields also prompt for Step-Up approval in the Ghostlight window or extension popup.
  In-page messages and animations are passive; they never add buttons or intercept input.

No policy is required for HTTP(S) browsing, including a development server on localhost. Local
and remote destinations use the same policy rules. For progressive trust, click **Use Co-Pilot
Guardrails** on the Policy page in the workbench: reading stays open everywhere, and clicks, form
edits, and scripts prompt for Step-Up approval until you choose **Always allow on `<host>`**. You
can also author a schema-5 (or schema-4) policy file as documented in
[`governance-configuration.md`](governance-configuration.md), or drive named CLI scopes with
`ghostlight --session <name> <verb>` ([`scripting.md`](scripting.md)).

## Pick tools by intent

Let the client use semantic reads and targets before screenshot coordinates. Target handles become
stale after a committed document change; view handles also become stale after viewport or zoom
changes. This refusal is useful evidence, not a reason to reach around Ghostlight with a lower-level
mechanism.

File upload accepts only explicitly supplied absolute paths, at most five files, after governance
and file-target preflight. A credential-like name on a file control does not prevent an explicit
upload or recording save. Script execution requires `execute` authority. Neither file content nor
script source enters audit or desktop history.

## When something needs attention

Open **Status** for service, browser, authority, and notification state, and **Integrations**
to see exactly which clients Ghostlight is registered with. If transport dropped during a call that
had effects, look at the page before you act again. The relays reconnect on their own, but work
whose outcome is unknown is never replayed for you.
