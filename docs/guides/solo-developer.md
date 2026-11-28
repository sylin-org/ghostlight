# Ghostlight for a solo developer

Ghostlight gives your coding agent a visible tab group inside the Chromium browser where you are
already signed in. It runs as your OS user on your machine -- no account, no cloud relay, no daemon
setup.

## 1. Connect in two minutes

1. Run `npx -y ghostlight install` (or the PowerShell / POSIX one-liner in
   [`installation.md`](installation.md)). It configures the coding agents it detects and opens the
   Ghostlight setup window.
2. Click **Add** next to your browser in that window to install `Ghostlight in Browser` from the
   Chrome Web Store (or **Open** if it is already installed).
3. Restart your agent if the installer asked you to, then try:
   `"Open sylin.org/ghostlight/demo/desk and ring the bell."`

Ghostlight creates one sky-blue group named for that agent (`<ghost> Claude Code`, `<ghost>
Cursor`, and so on). If no Ghostlight group is open yet, it starts in a separate browser window
rather than hijacking the window you are reading in. When a session ends, preserved tabs leave the
group cleanly and rejoin when that same agent reuses them later.

## 2. Work side by side

- **Lend a tab you already have open.** Agents never touch your personal tabs on their own. When
  you are already looking at a page you want help with, click **Hand this tab to Ghostlight** in
  the extension toolbar popup (while your agent or script waits with `browser_tabs`
  `{"action":"await_shared"}` or `ghostlight tabs wait`).
- **Take the wheel anytime.** Press `Alt+Shift+P` (or click **Pause** in the toolbar popup or
  Ghostlight window) to pause agent actions while you handle MFA or inspect the page yourself. Use
  **End session** when you want work to stop outright.
- **Keep evidence on screen.** **Preserve controlled tabs** in extension settings stays on by
  default, blocking model-requested tab closes until you want them.
- **Turn on progressive guardrails in one click.** Local and remote HTTP(S) sites -- including
  `localhost` dev servers -- work out of the box with zero configuration. Want a checkpoint before
  mutations? Open the **Policy** tab in the Ghostlight window and click **Use Co-Pilot Guardrails**:
  reading stays open everywhere, and clicks, form edits, or scripts ask in the window or toolbar
  popup (**Allow once**, **Allow for session (15 min)**, **Always allow on `<host>`**, or
  **Deny**). See [`governance-configuration.md`](governance-configuration.md) for custom rules.
- **Handle logins safely.** Tell your agent explicitly when you want it to fill credentials; it
  acknowledges that instruction per call (`user_authorized_credentials: true`), and password,
  one-time-code, or payment fields still prompt you for Step-Up approval in the Ghostlight window
  or toolbar popup.

## 3. Habits that save turns

- **Let semantic handles do the work.** `browser_navigate` and navigating `browser_click` calls
  return a bounded arrival digest with fresh handles; `browser_inspect` and `browser_find` inspect
  deeper structure. Save screenshot coordinates (`browser_screenshot` + `view`) for canvases or
  unlabeled visual widgets.
- **Use named CLI scopes for scripts and UI checks.** Run `ghostlight --session <name> nav|snap|fill|shot ...`
  to verify a local feature or capture screenshots in an isolated `<ghost> Command line (<name>)`
  tab group without mixing into your interactive terminal session ([`scripting.md`](scripting.md)).
- **Upload and script deliberately.** `browser_upload` takes up to five explicit local file paths
  (at most 5 MB total), and `browser_execute` runs bounded page JavaScript under `execute`
  authority. Neither file bytes nor script source ever enter `audit.jsonl`.

## 4. When something looks stuck

Open **Status** in the Ghostlight window (or run `ghostlight doctor`) to check the service, browser
connection, policy state, and notifications, and open **Integrations** to inspect registered coding
clients. If a connection drops mid-click or mid-submit, Ghostlight marks the effect `unknown` and
refuses to replay it automatically -- glance at the tab first before asking the agent to continue.
