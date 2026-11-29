# Ghostlight in Browser: Privacy Policy

Last updated: 2026-11-28

Canonical public URL: https://sylin.org/ghostlight/privacy/

This policy covers the `Ghostlight in Browser` Manifest V3 extension published by Sylin. It
explains what the extension can access, why it needs that access, and where data does and does not
go.

Credential-class input and passive page feedback work as described below when the Ghostlight
application and the extension are both installed and current. Without the acknowledgement described
below, credential-class fill and typing requests are refused.

## What the extension is

Ghostlight has a native application installed on the same machine and a thin browser extension.
The native orchestrator owns browser jobs, policy, runtime controls, completion truth, and
payload-free audit. The extension owns physical Chromium operations, page-local DOM access, local
observation, and content-free visual feedback.

The extension receives typed instructions through Chrome native messaging. It does not make policy
decisions, expose model-facing tools, maintain an allow-list, send telemetry, or operate without
the separately installed native application.

## Data used for requested browser work

For controlled Ghostlight tabs, the extension may handle:

- **Page content and structure.** Text, DOM structure, accessibility-relevant controls, open shadow
  DOM, element state, and bounds support requested reading, discovery, and interaction.
- **Browser state.** Current tab URL, title, loading state, window, opener, and tab-group facts keep
  controlled work visible and correctly associated with its local Ghostlight session.
- **Screenshots.** Ghostlight captures the current viewport, page, or target only when requested.
- **Recordings.** During an explicitly requested recording, compressed frames remain in bounded
  volatile extension memory. The extension uses a bundled encoder in a local offscreen document to
  create the animated GIF; individual frames never cross native messaging. Recording stops after
  at most two minutes. Finished or interrupted bytes remain for at most five additional minutes
  unless explicitly discarded; extension worker loss erases the volatile state. Saving to a page
  target or through Chrome's download mechanism remains inside the browser. Only a save requested
  by the MCP client returns the finished GIF through the local native-messaging chain. A browser
  download creates a file only after that destination is explicitly requested.
- **Console and network diagnostics.** When explicitly enabled for a controlled tab, Ghostlight may
  retain bounded, volatile console entries, sanitized network metadata, and on `4xx` or `5xx` fetch
  or XHR error responses a bounded (up to 1,000 characters) response body preview with credentials
  and bearer tokens stripped. It does not retain headers, cookies, authorization values, post data,
  query strings, fragments, or `2xx`/`3xx` response bodies, and it does not use diagnostics to build
  browsing history.
- **Synthetic input and navigation.** Pointer, keyboard, scroll, drag, zoom, navigation, dialog,
  and tab-management actions perform the browser work requested by the connected MCP client.
- **Form values.** Values supplied by the connected MCP client may be placed into form fields.
  Ghostlight processes the supplied text to perform the requested edit. Credential-class fields
  accept input when the client acknowledges the user's explicit instruction for that request,
  subject to configured policy and human controls. Without that acknowledgement they accept nothing.
- **User-requested page JavaScript.** When the MCP client explicitly requests `browser_execute`,
  bounded script text is evaluated through the Chrome Debugger API in the attached page. Its
  bounded serializable result may return through the local chain. The text is not installed,
  retained, or executed in the extension's own origin.
- **Host-supplied files.** The native application may supply bounded file bytes for an explicitly
  named page file input.

The extension does not browse the filesystem. File paths are validated and bytes are read by the
native application only for the requested upload.

Fill and typing default to refusing credential-class input with guidance to the
client. They accept the per-request `user_authorized_credentials` acknowledgement when the user
explicitly instructed credential entry; an existing instruction is sufficient. The acknowledgement
is supplied by the client, not independently verified by Ghostlight, and cannot override configured
policy or human Pause/Stop. Without it, the current request returns guidance without pausing the session.
Ghostlight does not add submitted form values to audit, diagnostic logs, or visual feedback.

## Where data goes

Browser results travel through Chrome native messaging to the local Ghostlight application and
then to the MCP client the user chose. Browser-local recording saves to a page target or Chrome
download do not use that path; a client-requested recording save sends only the finished GIF, never
its individual frames. This local process channel does not send data to Sylin. The MCP client's own
handling of tool results is governed by that client's configuration and privacy terms.

Ghostlight's local audit and desktop history are payload-free. They contain opaque ids, tool,
capability, decision, reason, terminal status, effect class, bounded operational measurements, and
the name of the app that started the agent's connection, which the application reads from the
programs running on this computer.
They may contain a normalized governed host and, when the configured privacy setting permits it, a
bounded accessible name for the control Ghostlight acted on. They never contain URL paths, query
strings, fragments, page text, selectors, form values, file paths, scripts, screenshots, recording
frames or GIFs, dialog text, console text, or network payloads.

## What Sylin does not do

- No developer-operated runtime service receives browser data.
- No analytics, telemetry, advertising, profiling, creditworthiness, or lending use.
- No sale or developer transfer of browser data.
- Extension page code is supplied by the Ghostlight application on this computer, not by a remote
  server, and changes only when you update that application.
- The Ghostlight application never checks for updates on its own. When you click Check for updates
  in its window, or run `ghostlight update`, it asks GitHub's release record directly and sends
  nothing that identifies you or your computer; it downloads and installs a newer release only
  when you then choose Install.
- The extension's setup page is bundled with it, loads nothing from the network, and opens its
  documentation link only when you click it.
- While setup is incomplete, the Ghostlight application on this computer reads each installed
  Chromium browser's profile list (the `Local State` file) and checks whether the Ghostlight
  extension's folder is in each profile, so its window can tell you whether to add the extension
  or open the browser. The read is local. Profile names appear only in the Ghostlight window on
  this computer and are never stored, logged or sent.
- To show each installed agent's own icon in its window, the Ghostlight application on this
  computer reads the agents' app files: a program's icon resource and a Store package's manifest
  and logo on Windows, a desktop entry and the icon it names on Linux. It keeps a copy of each icon in
  `state/icons` in its home folder and sends nothing.
- The Ghostlight application shows its window's pages, the activity and history included, at an
  address on 127.0.0.1 that only this computer can reach. While its "Others can watch" setting is
  on, which is the default, other accounts and programs on this computer can open that address,
  see what agents are doing and on which hosts, the client names and the policy rules, and pause
  agents. Nothing is sent off the computer. Turn it off in the Ghostlight window's Settings >
  Sharing.
- No Chrome sync storage; adapter identity and user settings remain local to the browser profile.
- No browsing-history database or background collection unrelated to a requested operation.

The use of information received from Google APIs will adhere to the Chrome Web Store User Data
Policy, including the Limited Use requirements.

## User control

The user controls whether the native application and extension are installed, which MCP harness is
registered, whether an active personal tab is explicitly lent to a session (**Hand this tab to
Ghostlight**), whether Step-Up approval prompts are allowed or denied, whether a session is active
or paused, whether controlled tabs may be closed by the model, and whether Ghostlight remains
running. The extension popup and the Ghostlight window expose controls without reading page content.
Page receipts are passive messages and animations: they contain no buttons or focusable controls and
never intercept pointer or keyboard input. Repeated policy refusals and credential-input guidance do
not automatically pause a session.

Removing the extension or stopping the native application ends its browser access. Closing only
the Ghostlight window closes that local surface and does not imply the service stopped.

## Policy changes

If the extension's data access, use, or destination changes, this policy will be updated before the
changed version is submitted.

## Contact

Questions or concerns can be raised at https://github.com/sylin-org/ghostlight or by email at
hello@sylin.org.
