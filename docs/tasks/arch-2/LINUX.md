# Linux desktop acceptance

The [arch-2 closeout](LEDGER.md#integration-and-close) preserves these runs as
evidence. See [outstanding evidence](#outstanding-evidence) for the follow-up work.

Use this with the [ledger](LEDGER.md) and [Linux test instructions](../../../tests/linux/README.md).
P12 owns inventory and artifact selection. Each package owns the behavior it changes.
Run the combined matrix again on the integrated candidate before claiming desktop coverage.
A missing display does not block unrelated source work.

## Candidate environments

Read-only inventory on 2026-12-28 identified these targets. Versions are planning anchors.
Refresh before use. The session column describes inventory only. No Ghostlight checks
ran in this survey. IDs designate test environments, never hosts or credentials.

| ID | Distribution and desktop target | Observed session | What this comparison tests |
| --- | --- | --- | --- |
| L1 | CachyOS, Plasma 6.8.4, WebKitGTK 2.54.5 | User, Wayland | KWin focus and window counts on rolling GNU |
| L2 | Alpine 3.24.4, Plasma 6.6.6, WebKitGTK 2.48.7 | Greeter only | Older Plasma and musl, different loader and journal availability |
| L3 | Bluefin 45, GNOME Shell 51.2, WebKitGTK 2.54.3 | Greeter only | Immutable host, native app entry and access without a tray |
| L4 | Void, Xfce session 4.20.4 | X11 greeter only | Actual X11 focus, icon and window state outside KWin |
| L5 | Omarchy 4.6.2, Hyprland 0.57.2 | User, Wayland | Tiling, activation and popup coexistence |
| L6 | Debian 13, labwc 0.8.3 | User, Wayland | Lightweight compositor, launcher and missing desktop services |
| L7 | Pop!_OS 24.04, COSMIC session installed | No user display confirmed | Alternate Wayland shell and application activation |
| L8 | Guix System and NixOS 26.11, separate observations | No user display confirmed | Nonstandard loaders, dependency detection and native-host paths |
| L9 | Ubuntu 24.04.5 and Debian 13 without a display | No user display required | Service-only startup, concurrent clients, no phantom shell |
| L10 | Debian 12 i686 | Architecture exclusion | Reject unsupported artifact selection before transfer or install |

L1 through L4 are the minimum desktop comparison for this batch. Include both Plasma
versions, a non-KDE Wayland session and real X11. Run L5 and L6 on the integrated candidate
for tiling and lightweight coverage. Attempt L7 and each L8 environment where prerequisites
permit. Record missing prerequisites and remaining gaps separately. L9 and L10 prove
different claims. Keep the Ubuntu 22.04, 24.04 and Alpine release-runner lanes separate.
A distro label or an XWayland window in Wayland cannot stand in for an X11 session.

## Before any deployment

1. Read [MEMORY](../../MEMORY.md), [DEV-LOOP](../../DEV-LOOP.md) and the current lab
   instructions. Resolve the current verified SSH alias locally and check the effective
   account, identity, pinned host file and strict verification with `ssh -G`. Use the
   alias. Keep host mappings, paths containing usernames and raw reports out of Git.
2. Confirm OS, architecture, actual libc and dynamic loader, desktop package version,
   active local user session class, compositor and display protocol. Check D-Bus, WebKitGTK
   4.1, indicator/tray support, available window evidence, system browser version,
   extension version and registration. Distinguish greeter, SSH, inactive and signed-in
   graphical sessions. Do not run the desktop as root or count a login screen as coverage.
3. Coordinate exclusive use of the installation for disruptive checks. Capture baseline
   channel, exact running image identities, hashes, service and shell state, doctor,
   system browser connection, registrations and recovery plan. Protect unrelated work.
   Use the normally launched system browser and its existing profile. No separate
   authority, home or browser for installed evidence. Never change personal browser data.
4. Build matching x86_64 GNU and musl sets from one revision. Check target, checksums
   and loader before use. Transfer only the matching set. Use the host's existing
   deployment path, including when a container built the images. Preview first. Use the
   development loop for development, and a designated release-channel installation
   for update tests. Keep the two channels' protections. Confirm the installed images,
   answering service and reconnected peers match the intended candidate before scoring.
   On L10 test selection without executing an incompatible binary.

## Journeys and pass conditions

| Journey | Packages | Required observations |
| --- | --- | --- |
| A. Desktop | P1, P2, P3, P6, P12, P13 | With display available, one authority and one shell. No unsolicited window. Open from Applications, CLI and tray where present. Minimize, reopen, close, reopen and issue eight concurrent Opens. One responsive focused workbench. Close leaves service available. Tray absence leaves Applications and CLI usable. Service loss with the window closed recovers without a surprise window. Verify explicit quit and a normal session end without respawn. |
| B. Approval and control | P1, P2, P3, P6, P13 | Use inert form inputs. Check workbench and popup against the same prompt, single decision, cancellation, workspace end, error display and reconnect. Verify Hold and End at final dispatch. Use a controlled test policy for persistence. No real secrets, unsolicited grants or duplicate edits. |
| C. Human handoff and actions | P4, P5, P6, P7, P8, P12 | Human lends a batch-owned tab. Check Chrome group, exact workspace, CLI and MCP wait, flow selection and ordinary localhost. Check stale selection, focus, two workspaces, cancellation, controlled navigation, partial close and key outcomes, text-only script result and reconnect. No replay or abandoned managed state. |
| D. Installation | P9, P10, P12 | Preview, install twice, doctor, discover native registration and client config from the actual consumer. Connect without a browser restart. Check repair and owned removal only on a designated test installation. Preserve unrelated entries and restore intended working state. |
| E. Update and recovery | P11, P12 and final integration | Verify detached installer consumption, exact replacement images, status, doctor, existing client and browser reconnection and first successful task. Recover a crashed edge and service with no in-flight effect replay. Distinguish a failed swap from Ready. |
| F. No display and unsupported targets | P9, P11, P12 | L9 starts one service under concurrent MCP clients, no desktop, and observes normal idle shutdown. A required Ask without a listener refuses. L10 refuses without mutation. Record unavailable loaders or dependencies distinctly from unsupported architecture. |

Run A through E on L1 through L4 across the batch, grouping by candidate to avoid repeated
disruption. Repeat A through C and recovery on L5 and L6. On L7 and L8 start with target
selection and D prerequisites, then run applicable journeys if available. Include F
separately. On the final revision rerun A through C and recovery on the required desktops,
plus D and detached E wherever installation or update bytes changed since their evidence.
Use Windows native journeys too. A Linux pass cannot close Windows or physical Mac work.

## Evidence and recovery

- On KWin use `python3 tests/linux/installed/desktop-check.py` with `qdbus6` and either
  the user journal or the KWin session log. On other systems observe actual windows and focus with
  compositor facilities, X11 window state or an attended desktop check. Record the method
  and any hidden-window limitation. A PID, HTTP response or script exit alone proves
  neither visibility nor focus. Use condition-based waits for new checks.
- Follow the [installed journey prerequisites](../../../tests/linux/README.md) for
  `node tests/linux/installed-journey.mjs --bin-dir ~/.ghostlight/bin --browser <actual-browser-executable> --exercise-installed-stack`.
  It deliberately stops exact processes. Match path and start time. Use
  `tests/linux/startup-recovery.mjs` only as a supplemental test-machine or CI process
  check. `tests/linux/release-install.mjs` stays CI-only.
- Capture the first failure before changing the environment. Stop that row on uncertain
  custody, mismatched bytes or possible user impact. Repair through the existing host
  path, verify status, browser and client connections, and record the final channel and
  hashes. Remove only owned test artifacts. Never compensate by replay, downgrade,
  deleting a human choice or closing a person's tab.
- Log each run against its ledger ID with date, revision, target and artifact hashes,
  OS, libc, shell and version, display protocol, WebKitGTK, tray availability, browser
  and extension versions, journey, observation method, expected and actual outcome,
  cleanup and evidence reference. Store raw logs in ignored storage. Redact shared
  summaries. Compare the same observation across desktops. Different libc, toolkit
  and shell versions co-vary, so isolate a failure before attributing its cause.

## Integrated run of 2026-12-28

All targets below are x86_64 except L10. The integrated development build used
source tree `7e25dedea73f03a5ccb8090940798c2c4c76579b` on the accepted ADR-0211
branch. Subsequent edits to this run's source were tests and documentation only.
The GNU build ran in a local Debian bookworm container. The Alpine 3.24.2 build
used `scripts/build-musl-images.sh` and passed the static edge/service and dynamic
shell loader checks. Neither build was a publication or an official release run.

### Artifact identity

SHA-256 values, checked before deployment. Compare each image independently.

| Image | GNU | musl |
| --- | --- | --- |
| Edge | 4c73efb369cdd26320b1a1bc423933a2ffa7db7ee2e86a985b0ae94048f010f9 | f3940a1ab313a2bf2baf2d86483f96948138d5b9f6ad141dc02f835a9bbc470c |
| Service | d555a336c1038a7b9fb2487e9ddfac67e6b0adef7c082ecab50cc6b115667642 | fa2fdab0e2dda88274e7984362f2edff5cb0393b325628c8cd15efd06fa936fc |
| Desktop | 75cb36dd6f667a0a2030a0607087b68b032394028747406584033f902058097f | 064629a6393608c260a7709b367c900de5b0280f54ac99e3118e11fba6b0d713 |
| Transfer archive | 2761ab309c9530e829b30c897cf496cb7c63eee630d3a59dd7d1f1a93a5ee408 | 1545241457e882fe3211c71ad58fe713a2ac5809af2cbaa264309180a9bc26f1 |

L1, L5 and L6 first exercised GNU tree `feb3d077` before the last text projections.
Its service SHA-256 was 6531eba848659ab194b79f08e87d54b423a73c046ed097f5c8ba7ee988f98e93.
The shell and edge matched the final images. L1 began on the 2.0.1 development
channel. L5 and L6 had no installed images. All three ended on 3.0.0 development.
Each received a plan before application. Repeated installation, byte comparison
of all three files, running service and desktop image comparisons, status and
doctor succeeded. Doctor listed four registered browser families. No installed
extension connected. Extension version and installed browser recovery remain unverified.
The [package fixture](PAIRS.md) is separate evidence.

### Desktop observations

- **L1, CachyOS**. Plasma 6.8.4 Wayland, glibc 2.44, WebKitGTK 2.54.5,
  Chromium 159.0.8154.112 installed but closed. The Applications entry launched.
  Both KWin runs passed all five phases in `installed/desktop-check.py`. One
  active window, recovery from minimize, close and reopen on the same service,
  eight concurrent Opens and service recovery without an unsolicited window.
  The exported tray menu opened one active window. Quit stopped both images.
- **L5, Omarchy 4.6.2**. Hyprland 0.57.2 Wayland, glibc 2.44, WebKitGTK
  2.54.3, Chrome and Chromium 159.0.8154.112 installed. Chrome was running.
  The foreign-toplevel protocol and Hyprland reported one mapped workbench
  after the Applications entry, CLI Open and eight concurrent Opens. Closing
  kept the service. Loss of the exact service with the view closed recovered
  to the tray without a new window. Tray Open and Quit worked.
  **Focus failed** on both builds. The active-window query still reported a
  different application after the window settled. A separate gtk-launch
  invocation also reproduced it. These requests came through SSH into the real
  user session. Compare an attended launcher gesture before attributing this
  to activation policy or changing focus behavior. No compositor rule was changed.
- **L6, Debian 13**. labwc 0.8.3 Wayland, glibc 2.41, WebKitGTK 2.54.5,
  no tray watcher or native browser. Installed missing WebKitGTK, indicator
  and desktop inspection dependencies. The Applications entry and CLI worked.
  wlrctl confirmed focus, minimize and restore. The first checks incorrectly
  required a tray after close and sampled a disposable GTK view during a rebuild.
  Rechecking the settled toplevel after eight Opens found one focused window.
  Closing removed the shell and left the service available. After loss of that
  service, the next catalog request started one service with no window. This
  was on-demand recovery. The final status showed no browser or MCP connection.

On L5 and L6 the observation used the compositor's foreign-toplevel interface
filtered to the Ghostlight app ID. Only that toplevel received Close. Count
the settled views after the documented Linux reconstruction. An early
`shown` status can precede mapping. Neither this method nor the KWin script
counts arbitrary hidden surfaces. Quit was checked through the real exported
tray menu on L1 and L5. No desktop login session was ended for these checks.

### Process and prerequisite observations

The following six environments passed `tests/linux/startup-recovery.mjs`,
`tests/fixed-installation-journey.mjs` and `tests/process-journey.mjs` with
matching images. The updated process journey ran again on each. A real
stdio client received the script result from text alone. The operation
appeared in audit and its value stayed out of retained audit and diagnostics.
These checks used test homes and a simulated Protocol 4 browser. The detached
installer and MCP restart were real processes.

| Environment | Runtime | Limit or additional result |
| --- | --- | --- |
| L2 Alpine 3.24.4 | musl 1.2.6, Plasma 6.6.6, WebKitGTK 2.48.7 | Development preview passed. Greeter only, no native browser. Kept release 2.0.1. |
| L3 Bluefin 45 | glibc 2.44, GNOME Shell 51.2, WebKitGTK 2.54.3 | Host preview passed. Chromium 159.0.8154.112 installed, greeter only. Kept release 2.0.1. |
| L4 Void | glibc 2.41, Xfce session 4.20.4 | Preview passed. X11 greeter only. Missing WebKitGTK and JavaScriptCore 4.1. |
| L7 Pop!_OS 24.04 | glibc 2.39, COSMIC session 0.1.0, WebKitGTK 2.48.5 | Preview passed. No signed-in graphical user or connected browser. |
| L9 Ubuntu 24.04.5 | glibc 2.39, SSH without display | Four clients, one service, unattended Ask blocked, no desktop, natural idle exit after 600,759 ms. |
| L9 Debian 13 | glibc 2.41, SSH without display | Same observations, idle exit after 600,549 ms. Three abandoned processes from the incomplete first fixture transfer were identified by their deleted test images and stopped. |

For L9 the additional command was `node tests/linux/startup-recovery.mjs --observe-idle`.
On L8a Guix lacked ldd and an identifiable conventional loader. The installer
refused selection. On L8b NixOS 26.11 with glibc 2.44 the generic executable
hit the distribution loader stub. No deployment was attempted past the failed
preview. L10 Debian 12 i686 rejected selection before a binary transfer.

### Hyprland focus investigation on 2026-12-28

On L5 with the same installed images, a cold CLI Open and a reopen both
mapped a single workbench. The previous application kept focus. A separate
GTK 3 window also failed to take focus. The login manager reported an active
unlocked session, but `hyprctl -j locked` returned true. The focused monitor
reported DPMS off and LOCK. Hyprland [refuses ordinary keyboard focus during
a session lock](https://github.com/hyprwm/Hyprland/blob/11cbc6c577b84ffb1edf4df3fc5b6128c3ae6947/src/desktop/state/FocusState.cpp#L102-L119).
The earlier runs did not sample that state, so their cause is unconfirmed.

The [Hyprland check](../../../tests/linux/README.md#hyprland-focus) now
blocks before Open in that state. It rechecks during observation and compares
the active address to the replacement window, its PID to the installed shell
and status to the actual window. The locked preflight blocked on L5. Local
fixtures covered missing lock evidence, sleep, relock, stale and duplicate
windows, focus failure and a successful sequence. No compositor settings or
application focus policy changed. After verifying zero connections,
Quit via the exported menu stopped both test images. The opted-in check
returned exit 2 and left the service stopped. An unlocked run and a
launcher gesture are still required.

### Installed tabs checks on 2026-12-28

L6 used the integrated GNU images above on Debian labwc with no browser.
The shell stayed closed. A real stdio MCP client (2025-11-25) and a separate
named CLI scope used the installed edge. Both started and finished with empty
tab lists. No browser was launched. These are partial C checks.

- MCP `tools/list` matched all 23 entries of the catalog golden after changing
  only the platform-specific upload example to the Linux path. Compact JSON
  measured 32,986 characters. The CLI catalog command lists names only.
- Compared MCP, `ghostlight call browser_tabs` and one-step `browser_flow`
  results. Focus on a missing handle failed, closing it was idempotent,
  closing the empty set succeeded and an unfulfilled wait reached its deadline.
  Supplying digest on list failed. A list with an unknown field succeeded with
  ignored input reported. No call had a browser effect.
- The CLI default, list, focus, close, close-all, close_all, wait with
  --no-digest and --wait-shared agreed with those outcomes. The shortcut
  rejected --no-digest on list. MCP and CLI accepted 100 and 30000 ms.
  At 99 and 30001 ms MCP reported adjustment to those bounds.
- With one MCP and one CLI connection visible together, cancelled the MCP
  wait by request ID. It returned cancelled. A new list on the same stream
  completed before the scoped CLI wait reached its own deadline. Both clients
  exited. A real lend, digest and successful claim still require a browser.

### Installed registration checks on 2026-12-28

Rechecked all three installed GNU hashes on L1 and L6. Both match the
integrated images above. No release channel changed.

- L1, Plasma 6.8.4. Codex CLI 0.153.4 read its own registration through
  `codex mcp get ghostlight --json`. The enabled stdio transport named the
  installed edge with the sole argument `mcp`. Doctor agreed about the client
  and all four native hosts. Its Ready message indicated Chromium could
  start on demand. Status reported zero connected browsers. This proves
  client discovery only. The unpacked candidate awaits manual loading.
- L6, Debian 13 labwc. With the installation idle, verified ownership of the
  command link and all four native manifests. Previewed removal and ran
  `ghostlight uninstall --no-clients --all-browsers` twice. Doctor reported
  four missing registrations each time. The command link and Applications
  entry were absent. Previewed restoration and ran
  `ghostlight install --no-clients --all-browsers --no-open` twice.
  The original command target and hashes of six files including all four
  manifests and the Applications entry matched after each install. Doctor
  again reported four current registrations. Client states stayed unchanged
  and the service remained stopped until the separate CLI checks.

### Fleet deployment on 2026-12-28

The owner extended the development deployment to all desktop-enabled Linux
systems in the lab. This supersedes keeping L2 and L3 on their old release
channel. L1 through L7 and L8a now have development 3.0.0. L8b had no
desktop session packages or active display manager. Server-only systems
and the 32-bit target stayed outside this deployment.

Built f82bfd11 with the desktop lifecycle change in this commit. Both
builds used the same app.rs and window.rs as the tested checkout. SHA-256
of the installed files, in edge, service and desktop order, follows.

| Target | Edge | Service | Desktop |
| --- | --- | --- | --- |
| GNU, L1 and L3 through L7 | 4c73efb369cdd26320b1a1bc423933a2ffa7db7ee2e86a985b0ae94048f010f9 | d555a336c1038a7b9fb2487e9ddfac67e6b0adef7c082ecab50cc6b115667642 | 45c5fc951225024f8bed9b80f8794f05c7475ae9266e4bb0001eb127a6ed2bbf |
| musl, L2 | f3940a1ab313a2bf2baf2d86483f96948138d5b9f6ad141dc02f835a9bbc470c | fa2fdab0e2dda88274e7984362f2edff5cb0393b325628c8cd15efd06fa936fc | 1f38b14f57b88a733ae72a556a5869cf230524ce3ff933b6e3ffd3c14094998c |
| Guix, L8a only | 83854e326c6aa43c555bbacd58aa0d6e44d370f62143d47b010530582d7bcd87 | 3ff6ecaa5cdeb57e60ead20f9a296df164e91ee3e024d4d43483fa62403549b8 | 31b8952a40af1970768eb44a14f9718cb7651cbdcc1b645ebae6826d71dd38bb |

L8a lacks the usual GNU interpreter. For this Sway installation only,
patched the interpreter and runpath of the three GNU executables locally
to use its existing Guix store. Two GC roots retain the WebKitGTK and
indicator closures. The loader resolved all three files. They run directly
through the same adapters. A future replacement needs matching loader and
library paths. The generic selector still lacks Guix support.

- Checked the target, hashes, deployment preview and idle connections.
  Applied `ghostlight-service deployment install --development`. Verified
  the three installed hashes, channel, command link, Applications entry,
  four current native hosts per system and running service bytes on all
  eight. L1 and L5 had matching tray processes. L6 reported no tray.
  The other five reported no user display.
- Retired obsolete launchers and wrappers on L1 and L2, including an
  extracted browser shadowing the package command. Removed old build
  targets, release artifacts and staging payloads on L1 through L3 and the
  eight transfer directories. Preserved sources, reports, user settings
  and browser profiles. Added native Chromium on L6 and ungoogled-chromium
  via the user profile on L8a. Verified the same 44 unpacked extension files
  on each system. The package has not changed since d63b261a.
- All eight installed CLI catalogs listed 23 tools. A fresh stdio MCP
  connection to each installed edge initialized, matched the complete Linux
  catalog (32,986 compact characters), listed zero tabs and zero connected
  browsers successfully and exited cleanly. A current manifest or a detected
  browser does not prove a live connection.
- L3, D. Previewed removal of the owned Chromium registration with clients
  excluded. Removal also took out the command and Applications entry.
  Doctor saw Chromium missing and the other three registrations current.
  Preview showed no client changes. Ran `doctor --fix` twice. Both reports
  returned to four current registrations. The final hashes of all four
  manifests, command target and Applications entry matched the originals.
  Client states stayed equal and Codex read the intended edge.

### Window retest on 2026-12-28

L6 exposed a separate failure. Twice, minimizing immediately after an
Applications launch left the workbench minimized through a CLI Open and
16 seconds of observation. A second Open restored it. The shell mistook
the first Open for an answer to its own launch. An Applications launch
can have no such answer. Losing focus on the current window now expires
that expectation. Closing, renderer loss and destruction clear it too.

The first L6 launch after deployment produced no observed window within
16 seconds. The cause is open. Subsequent runs restored the window on
the first Open. A short sample during eight Opens caught an intermediate
replacement. With two seconds of stable observation after the burst, three
consecutive runs passed. Each issued Open within 1.3 seconds of launch,
restored focus, settled on one active window after eight Opens and closed
to zero windows with the same service. L1 passed the five KWin phases
again, including minimize, concurrent Opens and recovery without a window.

Five more L6 Applications launches from a stopped service focused, restored
and closed. The initial timeout did not recur. WebKit logged internal load
errors in the first series with early close. In two follow-ups (early and
late reopen), required both keyboard focus and an established loopback
connection on the workbench port for five seconds before closing. Both
passed with no WebKit errors and no connection after close. This does
not establish visual correctness or explain the earlier warnings.

L5 still returned locked with the monitor asleep. The installed check
blocked before Open. Do not attribute the original Hyprland result to the
L6 defect. Compare an unlocked run with a local Applications launch.

### Alpine Plasma retest on 2026-12-28

L2, Alpine 3.24.4 x86_64 musl, Plasma and KWin 6.6.6 Wayland, WebKitGTK
2.48.7 and native Chromium 158.0.8127.107. All installed hashes match the
[fleet development build](#fleet-deployment-on-2026-12-28) at 83004966.
The service initially reported no display. CLI Open from the signed-in
desktop session brought up the workbench without reinstalling or manually
restarting the service.

- A. Alpine has no user journal. Used the [KWin session log option](../../../tests/linux/README.md#running)
  to read fresh tagged compositor replies. Two runs passed all five phases.
  In the final run, eight Opens settled on the same active, unminimized
  installed window across ten samples. Service loss with the window closed
  recovered to one tray shell and one service without opening a window.
- Tray Open focused the workbench. After close, tray Quit stopped both
  processes and neither respawned during three seconds of observation.
  Launching the installed Applications entry via GIO focused the workbench.
  Close returned to the tray. Both running images matched the installed
  files. No desktop logout was performed.
- D. Plasma found the standard command and packaged browser. All four native
  registrations were current. Install preview proposed no client changes.
  Codex read the enabled stdio edge with its sole mcp argument. Verified 43
  packaged files and the unpacked development manifest with its key. The
  Chromium registration allows that origin. Doctor still reported no live
  connection. This run did not exercise the browser.

### Alpine Store version check on 2026-12-28

The default Chromium installation contained the published extension ID with
version 2.0.1 and the Chrome Web Store update URL. Chromium was stopped.
The [compatibility table](../../../compatibility.json) pairs that adapter
with the 2.0 service block. The [Store listing](https://chromewebstore.google.com/detail/ghostlight-in-browser/lejccfmoeogmhemakeknjjdhkfkgncdl)
offers 3.0.0. The owner selected this channel. Removed the 44 verified L2
unpacked staging files. On normal browser launch, Chromium downloaded
3.0.0 alongside 2.0.1. The native edge used the Store origin. Of 43 files
compared outside the manifest, 39 matched the v3.0.0 golden byte for byte,
including every packaged script. The four icon PNGs differed on disk.
Decoded pixels matched at 128 px. The 16, 32 and 48 px icons differed by
at most one level per RGBA channel.

Correction on 2026-12-28. The downloaded version and Store origin did not
identify the active worker. The initial cc005b94 run on Chromium
158.0.8127.107 used the unchanged 83004966 musl images. The missing
handoff button led to inspecting Manage extension. It still showed 2.0.1.
These results do not extend the supported 2.0 adapter range.

- All four Linux recovery phases passed. Removed and restored the owned
  native registrations with the browser running. A crashed connector
  recovered. A service crash retained the initialized MCP stream and
  reconnected the same browser. A local POST interrupted before receipt
  was observed exactly once. No replay, no browser restart.
- The settlement journey passed 40 calls with bounded waiting enabled
  and disabled during animation and background frame navigation.
- The live journey made 88 calls. All 23 catalog tools succeeded at least
  once across 15 checks. These included real keyboard and drag effects,
  byte-exact attachments, prompt handling, a local-only framed form,
  screenshot regions and script progress. The browser interlock blocked
  the final close and the test preserved that tab as designed.
- A separate named CLI scope waited five times for 30 seconds each. No
  handoff arrived. The local test server stopped.

### Alpine toolbar handoff on 2026-12-28

The owner authorized desktop control. Used the signed-in session's
accessibility controls on the existing browser. The popup showed Ready
and Pause but no handoff on the focused HTTP test tab. Toggling only
Ghostlight off and on applied the pending Store update. Manage extension
then showed 3.0.0 enabled. No unpacked copy or browser restart was needed.

- With one named CLI waiter, the popup offered Hand this tab to Ghostlight
  without a session picker. Pressed it once. The wait returned the exact
  loopback page. Chromium showed the Command line (Alpine) group. Read
  and explicit focus succeeded. A sibling scope listed no tabs. This page
  had no controls and no arrival digest.
- Repeated all four recovery phases, the 40-call settlement test and the
  live journey using the a3825d3a test tree with the v3.0.0 adapter source
  for the live fingerprint. The service and shell remained the 83004966
  build. All passed again, including 88 live calls, 15 checks and all
  23 tools. The interlock again preserved the final demo tab.
- With an initialized MCP waiter and a fresh 19-button loopback page,
  pressed the same popup action. The claim returned that page with 15
  distinct button target handles and truncation set. The session listed
  just that handle. Read without a tab argument reached button 19. A
  second wait expired without receiving the offer again. The browser
  remained connected and Ready after the client exited.

These were agent-operated toolbar gestures, not a user usability study.
Check the enabled version in Manage extension before scoring future runs.
The [published 3.0.0 worker](PAIRS.md) and dev worker have the same version
string but differ in five packaged scripts. This is evidence for the
published adapter with a development service. It cannot prove the new
popup reservation or decision confirmation.

### Bluefin update check on 2026-12-28

L3, Bluefin 45 GNOME Wayland, Chromium 159.0.8154.112, installed development
images from 83004966. The signed-in desktop exposed one active workbench
through AT-SPI. Minimize and CLI Open restored focus. Eight concurrent Opens
settled on one focused window. Close returned to the tray with the same
service. The Applications entry via GIO also focused one workbench.

No previous Store extension was present in the default Chromium profile.
Tested the candidate ZIP (SHA-256
045780a0ade0ca53a66b8ab2c070f5f1b30dc965663c3d1b9561e143341ff934)
in a temporary directory on Bluefin. Verified the archive and all 44 files
against the golden. Node 22 ran the extracted worker with the scripted
Chrome APIs. All 64 worker tests passed, including both Store event cases.
No development extension was loaded into the user profile.

An idle native link permits one reload. The checks hold a command across
the popup query, keep the timer off during a share, block on custody,
approval, a partial command or an open popup, and let heartbeats and
incompatible-service retries continue. A live Store transition from a
worker containing this fix remains outstanding. The currently published
worker predates the listener.

### Bluefin Store acceptance on 2026-12-28

L3, same desktop and Chromium as above. Used the owner's running browser
and GNOME's desktop controls. Chromium initially connected through an
unpacked 2.0.0 worker. Removed that registration through Extensions, kept
the original source tree and removed the separate 44-file staging copy
after matching it against d63b261a. Installed Ghostlight in Browser from
the [Chrome Web Store](https://chromewebstore.google.com/detail/ghostlight-in-browser/lejccfmoeogmhemakeknjjdhkfkgncdl).
Manage extension showed On and 3.0.0. Verified the native origin and all
published scripts against v3.0.0. The manifest and four icon files differed.
No toggle, browser restart, extra profile or Google sign-in. This was a
fresh Store install. It cannot test adoption by an outgoing worker.

Ran the 1ff19287 test tree with v3.0.0 adapter sources for the live
fingerprint. The installed GNU hashes matched the [fleet build](#fleet-deployment-on-2026-12-28)
before and after. The browser process stayed the same throughout.

- All four installed recovery checks passed. Native registrations returned
  byte for byte. The browser replaced a crashed edge. The initialized MCP
  stream survived service loss and read a local page after reconnection.
  The interrupted POST reached the fixture exactly once.
- Settlement passed 40 calls. The live journey passed 15 checks in 88 calls
  with at least one success for each of the 23 tools. The preserve setting
  kept the final demo tab.
- Operated the toolbar on two loopback fixtures. The CLI scope received
  the exact first page, read it and focused it. Its sibling saw zero tabs.
  For the second page the picker defaulted to the sibling. Selected the
  waiting MCP client explicitly. Chromium showed its group. The claim
  included 15 distinct button handles and truncation. An implicit read
  reached control 19. A second wait expired without another claim.
- Opened B alongside the lent A. Focused A, then focused B inside a flow
  and ran a script without a tab argument. Only B acquired the marker.
  An implicit read outside the flow returned `ambiguous_tab`. The second
  live MCP workspace had its own tab, also unchanged. A probe incorrectly
  expected the script value to be absent from structured facts. Rechecked
  against the [contract](../../1.0/LANGUAGE.md) with a fresh object value.
  The text alone contained the answer and structured facts preserved it.
- A three-key sequence navigated on Enter, the second stroke. The new
  document saw no third key. The partial result reported two completed,
  one remaining, zero uncertain and unsafe to repeat. A sweep kept both
  controlled tabs, closed none, reported no effect and retained both
  handles. The mixed close case remains open.
- Pausing in the workbench blocked a CLI read with `runtime_hold`. Resume
  restored the read. End session in the popup blocked it with `session_ended`.
  Started a new session. These checks do not force a race at final dispatch.

#### Bluefin approval comparison

Used two inert local inputs, one ordinary and one password, with submission
disabled. The workbench displayed a single credential prompt with Allow once,
Allow 15m and Deny. The Store popup showed Ready while that same prompt
remained visible in the workbench. This reproduces the [legacy field mismatch](PAIRS.md).
No popup approval or negotiated confirmation pass.

Missing acknowledgement, workbench denial, MCP cancellation during a
visible prompt and a three-second expiry left both fields empty with zero
input events. The owner selected Allow once in a separate run. One fill
was applied without submission. The initial probe expected one input event
per field. Rechecked the recorded counts against the per-character key
sequence and audit without repeating the fill. The two fields received
17 and 15 events, matching both requested and observed lengths. Neither
the script markers nor the form values appeared in the active audit or
11 diagnostic logs. No persistent permission was granted.

Removed temporary Node, fixture, screen capture and test files. Restored
the initial accessibility settings. Doctor showed Ready with four current
registrations, one connected browser and the desktop in the tray. Preserved
the browser's test tabs. Scoped grant, mixed close, dispatch races and
candidate popup behavior still need separate evidence.

### CachyOS Store acceptance on 2026-12-28

L1, Plasma 6.8.4 Wayland, WebKitGTK 2.54.6 and Chromium 159.0.8154.112.
The GNU images matched the [fleet build](#fleet-deployment-on-2026-12-28)
before and after. Tested the owner's running Chromium. Manage extension
showed the Store ID enabled at 3.0.0 before testing. The native origin and
published script hashes matched v3.0.0. Only the manifest and four icon
files differed. Removed the separate 44-file d63b261a staging copy after
checking all its bytes and confirming it was unused.

No browser restart, reinstall or toggle. The root PID and start time
stayed unchanged. The [Store](https://chromewebstore.google.com/detail/ghostlight-in-browser/lejccfmoeogmhemakeknjjdhkfkgncdl)
already offered the enabled version. A read-only check of standard Linux
profiles found only one older package, L2's residual 2.0.1 in the profile
that selects 3.0.0. No active older Store worker was available. Leave the
in-place migration and the development worker's idle reload unscored.

- Ran 9b24242a tests with the live preflight correction in this slice.
  Recovery passed all four phases, including exactly one interrupted POST.
  Settlement passed 40 calls. The live journey originally stopped at
  policy preflight. Saving a browser startup setting had left one explicit
  all-open user rule. The test now checks effective capability states and
  permits that user rule without accepting Ask, denied hosts, other
  settings or managed layers. Two positive and nine negative probes passed.
  The user policy hash stayed unchanged. The rerun with v3.0.0 adapter
  sources passed 15 checks and 88 calls with all 23 tools represented.
- Used the Chromium toolbar to lend separate loopback pages to a named
  CLI scope and a named MCP waiter. Confirmed the groups, read and focus,
  sibling isolation, 15 distinct targets with truncation, implicit read
  through control 19 and no second claim. Only B changed in a focus-B
  flow with lent A and a separate live workspace. Outside the flow a
  read without a handle returned ambiguity. Script values reached both
  text and structured output.
- The second of three strokes navigated once. The stale target stopped
  the sequence with partial effect, two confirmed, one remaining, zero
  uncertain and no safe replay. The landing received no key. A two-tab
  sweep kept both tabs bound and reported no effect.
- A system upgrade replaced WebKitGTK 2.54.5 while the shell still mapped
  the deleted library. New WebKit web and network processes crashed and
  the window went blank. Stopped only that shell and used the installed
  Open command. The replacement mapped 2.54.6, rendered the workbench
  and kept the same service and browser. This was assisted recovery.
- Like [Bluefin](#bluefin-approval-comparison), the Store popup showed
  Ready during a visible workbench prompt. Missing acknowledgement,
  cancellation, expiry and desktop denial caused zero edits. The owner's
  Allow once applied one mixed fill with exact dummy values and 17 and 15
  input events, without submission. Neither input nor script markers
  appeared in the audit or 11 diagnostic logs. Pause and End session
  blocked reads. Resume restored the read. A new session returned to Ready.

Used Plasma screen capture and a temporary virtual input device. Installed
the distribution's Python evdev bindings. Loaded the running kernel's
input module from its verified signed package after the kernel update
removed the old modules from disk. No startup helper or reboot. Removed
temporary fixtures, captures and staging files. Preserved the browser's
test tabs. One browser remained connected, four registrations current and
the desktop in the tray.

### Omarchy unlocked retest on 2026-12-28

L5, Omarchy 4.6.2, Hyprland 0.57.2 on Wayland, WebKitGTK 2.54.3.
The three installed GNU images matched the [fleet build](#fleet-deployment-on-2026-12-28).
Tests started at 34c6d7ac. The compositor reported unlocked with an
awake focused output.

The [installed focus check](../../../tests/linux/README.md#hyprland-focus)
passed from the tray. Cold Open, reopen and eight overlapping Opens each
settled on one visible replacement with stable keyboard focus. The first
burst left the workbench on Starting even though the compositor check
passed. Closing the window returned it to the tray. Used Omarchy's Apps
menu, searched for Ghostlight and clicked its tile. The one focused window
rendered setup and accepted input. No focus policy or window rules changed.

After the browser checks, the tray shell still had 15 WebKit network
processes and eight web processes with no window open. Restarted just the
desktop shell. Cold Open, reopen and the burst passed again, this time
with Ready visible. After close, ten network processes and three web
processes remained. Restarted the desktop shell again and verified Ready
on a single Open. Investigate process lifetime and Starting separately
from focus. These observations do not establish a cause.

The owner chose the already running Google Chrome 159.0.8154.112.
Chromium was installed separately and stayed unused. The workbench Add
button opened the Store. Installed Ghostlight in Browser and checked On,
3.0.0 and the Store ID in Manage extension. The scripts matched v3.0.0.
Only the manifest and four icon files differed. The native host connected
without a toggle, sign-in or browser restart. Removed the unused 44-file
staging copy after matching d63b261a. This was a fresh installation.

- All four recovery phases passed including re-registration, native edge
  replacement, MCP continuity after service loss and one interrupted POST
  with no replay. The live journey with published adapter sources passed
  all 15 checks in 88 calls. All 23 tools succeeded at least once.
- Toolbar gestures lent separate loopback pages to CLI and MCP. The CLI
  scope read and focused its page. Its sibling listed none. Selected the
  named MCP waiter in the popup. The group matched. The claim returned
  15 distinct controls and truncation. An implicit read reached control 19
  and the next wait expired. In two live workspaces only B changed after
  a flow focused B. An implicit read outside the flow reported ambiguity.
  The script value appeared in both text and structured output.
- A real navigation on the second of three strokes invalidated the target.
  The landing received no key. Two completed, one remaining, none uncertain,
  partial effect and unsafe to repeat. A sweep kept both handles and
  reported no effect.
- The [published popup](#bluefin-approval-comparison) showed Ready while
  the workbench offered Allow once, Allow for 15 minutes and Deny.
  Missing acknowledgement, cancellation while visible, expiry and Deny
  left both fields untouched. The owner selected Allow once. Both dummy
  values matched, with 17 and 15 input events and no submission. No
  persistent grant. Desktop Pause blocked a read with `runtime_hold`.
  Resume restored it. End session in the popup blocked a read with
  `session_ended`. Start new session restored Ready.

The original settlement journey passed all 40 calls at 1896 by 887.
At 941 by 365 the second round counted three mouse entries in total,
expecting two. Separate diagnostic runs timed out during navigation and
an ordinary dummy fill. A shorter trace found one entry on the requested
button during hover and another during drag in both modes.

The journey now checks the exact sequence of button names immediately
around hover. It stops navigating the child frame when the animation
ends so retained fixtures can go idle. Both hover checks passed at each
size. The first reruns saved 348 ms on the short tile and 332 ms on the
large one against the required 450 ms for hover. Repeats passed all 44
calls at each size with unchanged limits. Timing remains variable.

Neither script nor dummy input markers appeared in the audit. No separate
diagnostic logs were available. Removed the temporary Wayland input
helper, captures and staging files. Preserved the test tabs and restored
the original workspace. The same Chrome process stayed up throughout.
Final status showed Ready, the desktop in the tray, one browser, no CLI
or MCP clients and four current native registrations.

### Debian labwc Store acceptance on 2026-12-28

L6, Debian 13.8, labwc 0.8.3 on Wayland, 800 by 480. The three GNU
images matched the [fleet build](#fleet-deployment-on-2026-12-28).
Tests at ed430f4c. Opened the distribution Chromium 156.0.8078.159 in
the active desktop session. Installed Ghostlight in Browser through the
Chrome Web Store. The default profile had Store 3.0.0. All published
scripts matched v3.0.0. Only the manifest and four icons differed.
No browser restart, toggle or Store sign-in. Doctor reported Ready with
four current registrations. One browser connected with no tray.

All four installed recovery phases passed. Reinstalled registrations
with Chromium open, recovered the native edge, retained the initialized
MCP stream through service loss and observed no replay of the interrupted
effect.

Remote access failed during the full live journey. New SSH connections
timed out over IPv6 and IPv4. The local name then stopped resolving.
The next connection found a new boot. The previous temporary report
was gone. The last completed audit record was a control inspection
on the local editor. The cause of the interruption remains unknown.

Resumed with b3a35415 tests. The installed hashes still matched. A normal
Chromium launch reconnected the Store extension with no manual toggle.
Removed the unused unpacked copy after verifying all 44 files against
d63b261a including the keyed development manifest.

- Open rendered Ready. Minimize and Open restored focus. After eight
  overlapping Opens, six consecutive samples showed one focused
  workbench. Clicking Status showed a running service and a connected
  Chromium. Closing the window left one browser connected and no tray.
- The full installed journey passed all 15 checks in 88 calls with
  successful coverage of all 23 tools. Settlement passed all 44 calls
  with and without bounded waiting while the child frame kept navigating.
- Used the Chromium toolbar to lend separate local pages. The CLI
  received the URL, title, readiness and tab handle. It read and focused
  its tab while a sibling listed none. Selected the named MCP waiter
  among three recipients. Chromium showed its group. The claim returned
  15 distinct control handles and reported truncation. An implicit read
  reached control 19 and a second wait expired.
- Two MCP workspaces stayed isolated. Focusing B inside a flow changed
  only B. Outside the flow an implicit read reported ambiguity. A script
  value appeared in both text and structured output.

The connection dropped again during the keyboard navigation check. The
owner reported that the machine freezes and accepted L6 as working on
the evidence above. Testing stopped at the owner's direction. No cause
was established. The interrupted key sequence and kept-tab sweep have
no confirmed result. Runtime controls and attended credential approval
were not exercised on L6. These checks remain outside the measured passes.

The reboot cleared the first temporary test directory. The second run
used a dedicated directory in the user's home so evidence could survive
a reboot. The temporary Node binary, input tool, fixtures and reports
there still need cleanup when the machine is stable. Test tabs were
preserved. Final service health could not be checked.

### Void Xfce Store acceptance on 2026-12-28

L4, Void x86_64 glibc 2.41, Xfce session 4.20.4, Xfwm4 4.20.0.
The local seat reported X11 with a native Xorg server at 1920 by 1080.
The three development images matched the [fleet build](#fleet-deployment-on-2026-12-28).
Used ad5bb310 tests. NetworkManager had DNS servers but the system
resolver file was empty. The owner authenticated locally. Regenerated
the file with resolvconf. XBPS installed WebKitGTK 2.50.4 including
JavaScriptCore 4.1, Chromium 159.0.8154.58 and inspection tools.
Fifteen installs, no package upgrades or removals.

- Launched the installed Applications entry with gtk-launch. X11 showed
  one visible, focused window owned by the installed desktop process,
  with the expected WM_CLASS and a 32 by 32 icon. Minimize set Hidden.
  CLI Open restored focus. Close left the same service and the tray.
  Selected Open Ghostlight from the Xfce panel. Eight concurrent Opens
  settled on one active, viewable window with the setup screen rendered.
  X11 checks matched the client list, active window, PID and map state.
- Closed to the tray with no connected browser. Eleven WebKit network
  processes remained under the shell. Tray Quit stopped the shell,
  service and children and removed the tray item. A cold CLI Open
  restored the workbench.
- The workbench Add button launched Chromium despite a different default
  browser. Installed the Store listing in the normal profile. Verified
  3.0.0, the Store origin on the native edge and the published scripts.
  Only the manifest and four icons differed from v3.0.0. Removed the
  unused unpacked copy after verifying all 44 files against d63b261a.
  This was a fresh install without sign-in, a toggle or browser restart.
- All four installed recovery phases passed. Registration repair, native
  edge replacement and service loss recovered with Chromium open. The
  initialized MCP stream survived. The interrupted POST ran once. The
  workbench stayed in the tray.
- All 15 live checks passed in 88 calls with at least one success for
  each of the 23 tools. Settlement passed all 44 calls at the existing
  timing thresholds.
- Lent two local pages through the toolbar. The CLI read and focused
  its page while a sibling listed none. The named MCP recipient matched
  the Chromium group. Its digest had 15 distinct control handles and
  reported truncation. An implicit read reached control 19. A second
  wait expired. Two MCP workspaces stayed isolated. A flow focused B
  and changed only B. An implicit read outside it reported ambiguity.
  Script values appeared in both text and structured output.
- Stroke two of three navigated once. The target went stale. Two strokes
  completed, one remained and none were uncertain. The result reported
  a partial effect and unsafe retry. No key reached the landing page.
  Close all kept both handles and reported no effect.
- As on [Bluefin](#bluefin-approval-comparison), the Store popup showed
  Ready beside the visible workbench prompt. Missing acknowledgement,
  cancellation, expiry and explicit Deny left both fields untouched.
  The owner selected Allow once in the workbench. Both dummy values
  matched with 17 and 15 input events and no submission. No script or
  dummy input markers appeared in the audit. No separate diagnostic
  logs were available.
- Desktop Pause blocked a named read with `runtime_hold`. Resume restored
  the read. Popup End session blocked it with `session_ended`. Start a
  new session restored Ready. The popup still named the earlier recovery
  client as browsing after that test had exited. Check that label against
  the service's session lifetime before attributing a cause.

After the final close, six WebKit network processes remained under the
second shell. Stopped only that idle shell. Its children exited. The
service restored one tray shell without opening a window. The original
Chromium process stayed connected. Doctor showed Ready and four current
registrations. No CLI or MCP clients remained. Removed temporary tools,
captures and reports. Preserved the test tabs. Normal desktop logout,
the final dispatch race and a live Store upgrade remain unverified.

### Pop!_OS COSMIC Store acceptance on 2026-12-28

L7, Pop!_OS 24.04 LTS, x86_64 glibc 2.39, COSMIC 0.1 on Wayland
at 1920 by 1080. WebKitGTK 2.48.5 was present at launch. The three
installed development images matched the [fleet build](#fleet-deployment-on-2026-12-28).
Tests at 6d103dbc.

The distribution's chromium-browser package leads to Snap, which cannot
start the [native messaging relay](../../guides/installation.md). Installed
the Linux Mint 22.3 native Chromium 159.0.8154.112 package for the same
Ubuntu 24.04 base. Verified the signed Release file, package index and
DEB hash. APT installed only Chromium. No Mint source or key was added
to system APT. Future Chromium updates need a separately verified package.
GIO kept Firefox as the default while xdg-settings later reported
Chromium. Restored the original Firefox selection with xdg-mime for
HTTP, HTTPS and HTML and verified that both tools agreed.

- Observed the compositor's COSMIC toplevel protocol and the rendered
  desktop. The Applications entry focused one installed workbench. The
  title menu minimized it. CLI Open restored focus. Close returned to
  the tray. Panel Open and eight concurrent Opens each settled on one
  active, unminimized window with the setup page visible.
- Eleven WebKit network processes remained after closing to the tray.
  Tray Quit stopped the shell and service and removed the panel item.
  A cold CLI Open restored focus. The workbench Add button launched
  Chromium on the Store listing. Installed the published 3.0.0 extension
  in the default profile without sign-in, a toggle or browser restart.
  Verified the Store origin and published scripts. Only the manifest and
  four icons differed from v3.0.0. Removed the unused unpacked staging
  copy after matching all 44 files against d63b261a.
- All four installed recovery phases passed. Registration repair, native
  edge loss and service loss recovered with the same Chromium process.
  The initialized MCP stream survived and the interrupted POST ran once.
- All 15 live checks passed in 88 calls. Each of the 23 tools succeeded
  at least once. Settlement passed all 44 calls in the two modes.
- Lent separate loopback tabs from the toolbar. The CLI read and focused
  its tab while its sibling listed none. Selected the named MCP session
  among three recipients. The group matched. The truncated digest had
  15 distinct control handles. An implicit read reached control 19 and
  a second wait expired. A flow focused and marked B alone across two
  workspaces. An implicit read outside the flow reported ambiguity.
  The script sentinel appeared in text and structured output.
- Navigation on stroke two invalidated the target. Two completed, one
  remained, none uncertain. The landing received no key. The result
  reported partial effect and unsafe retry. Close all kept both handles
  and reported no effect.
- As on [Void](#void-xfce-store-acceptance-on-2026-12-28), the popup
  showed Ready during the visible credential prompt. It also named the
  earlier recovery client as browsing after that test had exited.
  Missing acknowledgement, cancellation, expiry and desktop Deny left
  both fields untouched. The owner selected Allow once. The dummy values
  matched exactly with 17 and 15 input events and no submission. No
  script or input markers appeared in the audit. No separate diagnostic
  logs were available.
- Desktop Pause blocked the CLI read with `runtime_hold`. Resume restored
  it. Popup End session blocked it with `session_ended`. Start a new
  session restored Ready.

COSMIC Store was independently updating the system. Six WebKit network
processes remained after the second shell closed to the tray. When
WebKitGTK and JavaScriptCore 2.52.6 replaced 2.48.5 on disk, the idle
shell still mapped the deleted library. Stopped just that shell. The
service restored a tray shell using the new library. Open focused one
window. Clicking Status showed all four checks passing. The original
Chromium process remained connected. The updated COSMIC session 1.12
and compositor on disk were not launched. Results apply to the running
session only.

After close, the panel showed one Ghostlight icon. The notification
watcher listed one live registration and 430 copies of the old path.
D-Bus confirmed the old owner was gone. Investigate that stale list
separately from window count. Doctor reported Ready with four current
registrations. One shell, one service, one browser and no connected
CLI or MCP clients remained. Stopped the temporary pointer and removed
test helpers, downloads and captures. Preserved the test tabs. No
desktop logout, live Store migration or final dispatch race was tested.

### Guix Sway Store acceptance on 2026-12-28

L8a ran the Guix-adjusted 83004966 GNU images with 388618e0 tests. The
greeter showed only a cursor. The owner signed in on a local console and
started Sway 1.11 with a session bus. Sway inherited an incompatible
i3 tiling drag directive. Validated a separate Sway config for next login.
Left i3 unchanged. The greeter itself remains unverified.

- Ghostlight used native Wayland. The Applications entry opened a focused
  setup window. CLI Open restored visibility and focus from the scratchpad.
  Close returned to the tray. Eight simultaneous Opens produced one
  responsive window. Ten WebKit network processes remained after close.
- Swaybar displayed two placeholder icons. Neither opened a menu.
  The watcher listed one Ghostlight registration. Invoking Open and Quit
  on the exported D-Bus menu worked. With no clients, Quit removed the
  service, shell, tray registration and WebKit children.
- The user profile already had Guix ungoogled-chromium 140.0.7339.207-1.
  The listing disabled Add. Installed the signed 3.0.0 package from the
  Store update endpoint through Chromium's confirmation dialog. Restored
  the extension MIME setting to Default. The installed scripts matched
  v3.0.0. Only the manifest and four icons differed. Removed the unused
  d63b261a staging directory after verifying all 44 files.
- Native Wayland Chromium opened once and then crashed on startup, even
  with the MIME setting restored. The per-user Applications entry now
  launches the Guix profile binary through XWayland. It reopened the
  same profile and connected the Store origin.
- All four installed recovery phases passed with the same browser
  process. The initialized MCP stream survived service loss. The POST
  ran once. Chromium later displayed an error page on the recovery tab.
- Two unmodified live runs passed six checks and stopped at the same
  cross-origin child. The parent was readable and the child was blank.
  An independent loopback page displayed a child across the same origins.
  In a diagnostic run the child request reached the fixture but an
  explicit wait still failed. A separate run of the remaining checks
  passed keyboard and drag, attachment bytes, dialogs, diagnostics,
  zoom, scrolling, recording, history and the framed demo form with
  captures. These runs do not constitute a full live pass.
- Settlement stopped twice at screenshot with `tab_not_showing`.
  With a visible fixture the first mode passed its effects checks,
  then the second mode timed out during fill. A final run with the
  other windows on a separate workspace timed out on the first fill.
  Both timeouts reported unknown effect. No settlement pass.
- Lent separate loopback tabs to the CLI and to Guix handoff among
  three recipients. Verified the group, CLI read and focus, empty
  sibling listing, 15 distinct handles in the truncated MCP digest,
  implicit read through control 19 and expiry of a second wait. A flow
  marked B alone across two workspaces. An implicit read outside it
  reported ambiguity. The script result appeared in both output forms.
  Across the live runs and this flow all 23 tools succeeded at least once.
- Navigation on stroke two left two completed, one remaining and none
  uncertain. The stale target had partial effect and unsafe retry. The
  landing received zero keys. Close all kept both tabs with no effect.
- Desktop Pause blocked the CLI read with `runtime_hold`. Resume restored
  it. The published popup showed Ready during the desktop prompt. It
  earlier named the disconnected recovery client as browsing. Missing
  acknowledgement, cancellation, expiry and desktop Deny left both
  fields untouched. Desktop automation selected Allow once for the
  loopback fixture. Both dummy values matched with 17 and 15 input
  events and no submission. This did not test human assent.
- Popup End session blocked the CLI read with `session_ended`. Start
  a new session restored Ready. No input or script marker appeared in
  the audit. No separate diagnostics were available.

Doctor reported Ready with four current registrations. Verified the
original three installed hashes and unchanged browser process since
the XWayland launcher check. One service, one tray shell, seven WebKit
network processes and one browser connection remained. No command-line
or MCP clients remained connected. Removed the test helpers and temporary
downloads. Preserved the test tabs. Session exit, Store migration and
the final dispatch race remain open.

### Alpine Store follow-up and WebKit lifetime on 2026-12-28

L2 ran the 3d4f1fb1 checks on the installed 83004966 musl images and
published 3.0.0 worker. Chromium was already connected. All physical
outputs were disconnected. The popup stayed blank until the owner
connected a display. The original waiter expired. A toolbar gesture
with no current waiter buffered the loopback tab. A fresh MCP waiter
claimed it once. The digest contained 15 distinct handles. A read
reached control 19 and the second wait expired.

- Verified two isolated workspaces. A flow marked only B. A later read
  without a handle reported ambiguity. The script result appeared in
  both text and structured output. A new CLI lend passed read, explicit
  focus and sibling isolation.
- Navigation on stroke two left two completed, one remaining and none
  uncertain. The stale target reported partial effect and unsafe retry.
  The landing received no keys. Close all kept both tabs with no effect.
- Pause blocked the read with `runtime_hold`. Resume restored it. Popup
  End session returned `session_ended` on read. Start a new session
  restored Ready. The published popup still named an exited recovery
  client and showed Ready during the visible desktop approval.
- Missing acknowledgement, cancellation, expiry and Deny left the test
  fields untouched. Accessibility automation selected Allow once on the
  desktop. Exact values, 17 and 15 input events, no submission. No test
  markers in the audit or diagnostics. These were automated gestures.

The shell created a WebKit context for each replacement window. Under
one shell, four consecutive Opens left six, seven, eight and nine
network children. After several minutes all nine were still live. The
KWin check then found 20 after minimize, close and eight parallel Opens.
This reproduces in Ghostlight without changing Chromium or the compositor.
A tray-only shell now creates its profile context on the first window
and keeps it across replacements. Each new webview gets its own page
rules and bearer. WebKitGTK receives one download veto per context.

The Debian GNU component comparison used disposable Xvfb sessions and
the same 12 window replacements. The old shell retained 13 network
processes. The new one retained one. Both settled on one live renderer.

Previewed and applied the standard development install on Alpine and
Bluefin. The service and edge matched the fleet hashes above. Only the
shell bytes changed. Both existing browsers reconnected. Doctor showed
Ready and four current registrations on each.

| Desktop | New installed shell SHA-256 |
| --- | --- |
| L2 musl | c9699881af81f3d57aadfd586030660d726aae41c8ceae20c92cc318e0543e61 |
| L3 GNU | aaa37972729d1e6a4cef16a9b1f23520f486570fc1584358e70503b4f41f2c01 |

The installed KWin `--window-only` check passed on L2. One active window
after minimize, close and eight simultaneous Opens. One network process
under the same shell. A second automated Allow once after deployment
passed with the same counts. Close left that one network process and
no renderer. The original Chromium process remained connected. Removed
the test helpers. The window check skipped service loss with a connected
browser. See the separate [installed recovery](#alpine-toolbar-handoff-on-2026-12-28).

### Bluefin development extension and renderer lifetime on 2026-12-28

L3 GNOME 51, Wayland, Chromium 159. Disabled the Store copy temporarily.
Loaded the keyed development ZIP from 3d4f1fb1 unpacked. Its SHA-256 was
`b1780f8058b896b34d188093ffb7761b73bf43c30edde994c40e2a77d2036c39`.
The extension source did not change at c44c20c0. Checked all 44 files,
the development origin of the native relay and exactly one browser.
The same Chromium process ran throughout. Desktop automation operated
the popup, including the decisions below.

- A toolbar lend showed Tab shared and the tab group appeared. The
  truncated digest had 15 distinct control handles. An implicit read
  reached control 19. A second wait expired.
  Two workspaces stayed isolated. Flow selection and ambiguous selection
  outside a flow behaved as expected. A script result reached both text
  and structured facts.
- Both surfaces showed the same loopback credential request. Missing
  acknowledgement, cancellation, expiry and popup Deny left both fields
  untouched. Deny and Allow once each displayed Decision recorded.
  The one-time fill produced the expected values with 17 and 15 input
  events and no submission. The popup dropped the exited test client.
- Lent a tab to a named CLI workspace. Reloaded the unpacked extension
  through Chromium. The native relay changed, the browser did not.
  The same tab remained readable, grouped and shared. Popup Pause blocked
  the read with `runtime_hold`. Resume restored it. End returned
  `session_ended`. Starting a new session restored Ready.
- Passed all four installed recovery phases, 88 live calls across all 23
  tools and 44 settlement records. The second key navigated. Partial
  effect, unsafe retry, no key on the landing document. Close all kept
  both controlled tabs.

At c44c20c0 the network count stayed at one but six WebKit renderers
survived close. In a standalone GTK 3 control on this same host, four
views released all renderers. Capturing the view in its message handler
retained four. Disconnecting that handler released all four. Changing
the cache model or requesting close did not help. This matches
[Wry issue 1871](https://github.com/tauri-apps/wry/issues/1871).
The pinned 0.55.1 installed the handler unconditionally. Ghostlight
uses no IPC handler. Wry 0.57.0 skips it in this case and retains the
existing WebKitGTK binding and workspace Rust baseline. No compositor,
Chromium or WebKitGTK workaround was needed.

Rebuilt the desktop with Wry 0.57.0. Previewed and applied development
installs. The service and edge still match the fleet hashes. Both
browsers reconnected. Doctor reported Ready and four current registrations.

| Desktop | Installed shell SHA-256 |
| --- | --- |
| L2 musl | 1302634741d53f485c47d4bbdcb3027208fc3bf36ebb2a90fdfcb1262ecc3823 |
| L3 GNU | 8dc210bffc3e14b2eab3e94e7903477c44c9330d358b82cc7d94b1fcd0b95e87 |

L2 passed all seven KWin window-only phases with the extended renderer
check. KWin reported focus with the monitor switched away. L3 passed
four separate Opens and eight concurrent Opens. After a transient
Reconnecting the window showed Ready. One network process and one
renderer while shown. Both desktops returned to one network process and
zero renderers after close under the same shell.

On L3 the reconnected development popup and workbench again showed
the same prompt. Automated popup Allow once repeated the exact result.
No dummy markers in the 12 audit and diagnostic files. Removed the
unpacked copy and re-enabled the Store copy. Verified its native origin,
one connected browser under the original PID and start time, and a
second successful key interruption and kept-tab check. Removed both
staging directories and verified the 44 unpacked files before cleanup.
This was an explicit reload. Automatic Store migration, a published
service with a new worker and detached release update remain unverified.

### Omarchy renderer retest on 2026-12-28

Installed the [same GNU shell as L3](#bluefin-development-extension-and-renderer-lifetime-on-2026-12-28)
from 4b8fc093 via development preview and install. Verified all hashes.
The existing Chrome 159 process reconnected to the Store worker. Doctor
reported Ready and four current registrations. Hyprland reported unlocked
with one focused awake display.

- First Open mapped a visible workbench showing Ready but keyboard
  focus stayed on Chrome. The focus test failed. No event trace was
  available for this attempt. The earlier lock explanation does not
  explain this case.
- Traced the active window on three further runs. Open, reopen and
  eight simultaneous Opens all passed each time. Runs included an
  existing window, tray start and fresh desktop process. Hyprland
  transferred focus to Ghostlight and it stayed there. Each final
  window rendered Ready. The earlier Starting symptom did not recur.
- WebKit briefly had multiple renderer children during the burst.
  Each run settled at one network child and one renderer. Closing
  the window left one network child and no renderer.
- Alternated five plain GTK 3 windows with five installed workbench
  windows, each starting from Chrome with a stationary pointer. All
  ten windows had focus in ten consecutive samples each. No compositor
  settings changed. The first miss remains unexplained. Capture focus
  events from before the next installation if it recurs.

Left one service, the tray shell and one browser. Removed staging.

### Void X11 WebKit retest on 2026-12-28

L4 had rebooted. Xfce 4.20.4 with Xfwm4 on native Xorg, one active
1920 by 1080 monitor, glibc 2.41 and WebKitGTK 2.50.4. Launched
Chromium 159 from its Applications entry. The Store 3.0.0 worker
connected to the existing development installation.

Verified the GNU shell from 4b8fc093 against the [Bluefin hash](#bluefin-development-extension-and-renderer-lifetime-on-2026-12-28).
The edge and service matched the fleet hashes. Previewed and applied
`deployment install --development`. Verified all three installed and
running images. No registration rewrites or unsolicited window. Doctor
reported Ready and four current registrations. Chromium reconnected
without a manual toggle. The browser PID and start time stayed unchanged
through deployment, recovery, Quit and subsequent Open.

- Applications launched the installed workbench. Checked the X11 client
  list, active window, process owner, map state, WM_CLASS and 32 by 32
  icon. Minimize set Hidden. CLI Open restored focus. Close kept the
  service and tray. Reopen and eight simultaneous Opens left a single
  focused window for eight samples. The workbench rendered Ready and
  responded to Status. Service, browser, rules and history all passed.
- Selected Open Ghostlight on the Xfce panel and verified focus and
  rendered content again. Four more open and close cycles on the same
  shell each left one network process and one renderer while shown,
  then one network process and zero renderers in the tray. The previous
  build had retained eleven network processes.
- The installed recovery journey from b6ca3d09 passed registration
  restoration, native relay loss, service loss under an initialized MCP
  stream and no replay of an interrupted POST. Recovery kept the shell
  in the tray. Panel Quit removed the item, stopped the service, shell
  and WebKit children, and held the quit latch. CLI Open cleared the
  latch and restored a focused, responsive window with one browser.
- Normal Xfce logout returned to LightDM. Chromium, the native relay,
  the shell and its WebKit children exited. The service started from
  SSH belonged to a different session. The same process reported no
  display and zero streams. With no further status requests it exited
  at the ten-minute idle timeout. No replacement was seen, including
  after a new Xfce session started during observation. This tests the
  idle path separately from SIGTERM or SIGHUP delivery to a service
  in the desktop session.

Removed the temporary Node executable, test scripts, images and reports.

### Pop!_OS COSMIC WebKit retest on 2026-12-28

L7, Pop!_OS 24.04, COSMIC on Wayland with WebKitGTK 2.52.6 and
Chromium 159. Previewed and applied the standard development install.
The [GNU shell hash](#bluefin-development-extension-and-renderer-lifetime-on-2026-12-28)
and fleet service and edge matched on disk and in use. Store 3.0.0
reconnected without a toggle. No registration changes or surprise window.

- Queried COSMIC toplevel state for the Ghostlight app ID and checked
  rendered screenshots. Applications, minimize, CLI Open, close and
  reopen passed. Eight simultaneous Opens settled on one focused window
  showing Ready. A second renderer was briefly visible in the process
  list during replacement. Four more cycles each reached one renderer
  while shown and zero after close. One network child throughout.
- Invoked Open through the exported tray menu. Starting advanced to
  Ready. The installed recovery journey at b6ca3d09 passed all four
  phases with the window closed. No replay of the interrupted POST.
- After reconnect the menu IDs had changed. The old Quit ID was
  rejected. Reading the current menu and invoking Quit by its current
  ID stopped the service, desktop and WebKit children. The watcher
  listed one item before Quit, zero after, then one under the new
  owner after CLI Open. The earlier stale list did not recur. No
  panel or compositor settings changed. This run exercised exported
  menu actions, not panel clicks.
- The browser PID and start time matched after every reconnect. Doctor showed Ready with four registrations.
  Close left the shell in the tray with one network child and no
  renderer. Preserved the browser session. Removed staging, captures
  and temporary tools.

### Guix Sway WebKit retest on 2026-12-28

L8a ran Sway 1.11 on one awake 1920 by 1080 display. The browser was
the existing Guix Chromium 140 on XWayland with Store 3.0.0. Seven
WebKit network children remained under the old tray shell.

Verified the 4b8fc093 GNU shell against the [Bluefin hash](#bluefin-development-extension-and-renderer-lifetime-on-2026-12-28).
Reused the interpreter and RUNPATH of the hash-verified installed Guix
shell. The required libraries matched. The Guix loader resolved glibc
2.41 and WebKitGTK 2.50.3. Previewed and applied the development install
with the unchanged [Guix edge and service](#fleet-deployment-on-2026-12-28).
No registration changes. The installed desktop SHA-256 is
`8f019074e2e37cd1bcfdbd7624858bcd6bbfd5a756a47748844562418ef59578`.
This host still needs the Guix loader adjustment on replacement.

- Applications opened one focused native Wayland window. Moved it to
  the scratchpad. CLI Open brought back a visible, focused replacement.
  Close kept the service and shell. The first burst check sampled the
  old window before replacement. Waiting for the container ID to change
  resolved the observation race. Three more eight-Open bursts each
  settled on one replacement with eight consecutive focused samples.
  The workbench rendered Ready. Four separate open and close cycles
  retained one network process, one renderer when shown and none in
  the tray.
- The installed journey at 9746ee31 passed registration restoration,
  relay loss, service loss with a surviving MCP stream and the interrupted
  POST without replay. No unexpected desktop window appeared.
- Swaybar still showed two placeholders. Both Ghostlight and NetworkManager
  exported a Menu but neither exposed Activate or ContextMenu. The
  [Swaybar 1.11 click handler](https://github.com/swaywm/sway/blob/1.11/swaybar/tray/item.c#L314-L355)
  calls those methods. Its [icon lookup](https://github.com/swaywm/sway/blob/1.11/swaybar/tray/icon.c#L371-L390)
  builds filenames from a theme name. Ghostlight supplied an existing
  absolute PNG path. Treat this as a panel compatibility limit. Direct
  invocation of the exported Open and Quit actions worked. Quit removed
  only Ghostlight's item and stopped the service, shell and WebKit.
  CLI Open restored a single registration, browser and focused workbench.
  No panel changes.

Two installed browser checks remain open. Both ran on visible workspaces.

1. The live journey stopped after six checks. The read at call 27
   returned the parent alone. The rendered cross-origin frame was blank.
   A separate loopback fixture recorded the parent and frame requests,
   the child's script callback and the parent's load callback. On an
   ordinary tab all four stages completed on each page. In a fresh
   managed tab the first cross-origin frame loaded. On subsequent
   page-driven navigations, two cross-origin children were requested
   but neither callback arrived within 7.6 seconds. The intervening
   same-origin child passed. Reads matched the visible content. An
   explicit second navigation also failed with ten seconds to observe
   the callbacks. This narrows the failure to the managed browser path
   on this pairing. It does not establish the cause or implicate Sway.
2. The unmodified settlement journey completed 38 successful calls in
   61.8 seconds of recorded command time. The finite 60-second animation
   had ended before the second mode's final check. A fresh smaller
   window passed the first mode, then the second fill hit its deadline
   with unknown effect on call 28. No retry of that operation. No timing
   threshold changes or settlement pass.

Verified all installed hashes, the original browser PID and start time,
the Store origin, Ready and four current registrations. Left the workbench
in the tray with one network child and no renderer. Preserved test tabs
on workspace 7 and returned to workspace 1. Removed temporary scripts,
reports, staging and the local build container. No browser restart or
desktop logout. Native Wayland Chromium startup remains untested here.

### CachyOS Plasma WebKit retest on 2026-12-28

L1, Plasma 6.8.4 on Wayland, WebKitGTK 2.54.6 and Chromium 159.0.8154.112.
Launched system Chromium from its desktop entry with the existing Store
3.0.0 profile. Previewed and applied the standard development install.
The [GNU shell](#bluefin-development-extension-and-renderer-lifetime-on-2026-12-28)
matched the Wry 0.57.0 build. The service and edge retained their fleet
hashes. A second preview and install replaced only the service, as
expected for development. Neither install rewrote registrations.
Doctor reported Ready and four current registrations. The same Chromium
PID and start time held through both installs, recovery and explicit
Quit and Open. No extension toggle or Store upgrade.

- All seven KWin window checks from 90981a2c passed. Open restored
  focus after minimize. Close kept the service. Eight concurrent Opens
  left one active workbench, one WebKit network child and one renderer.
  Close released the renderer. Applications and the exported tray Open
  both showed Ready after recovery. Each close kept the same shell
  and network process with no renderer.
- All four installed recovery phases passed. Registration restoration
  and native relay loss recovered. The initialized MCP stream survived
  service loss with the workbench closed. The interrupted POST reached
  the fixture exactly once and returned an unavailable outcome.
- The live journey passed 15 checks and 88 calls across all 23 tools.
  Repeated with the 44 installed Store files for the adapter fingerprint.
  The scripts matched the published hashes. The manifest and four icons
  differed as in the [first run](#cachyos-store-acceptance-on-2026-12-28).
  Settlement passed with 44 records. Test tabs used the existing keep
  setting.
- The exported tray Quit removed the item, stopped the shell, WebKit
  and service, and set the quit latch. CLI Open cleared it and restored
  Ready. A cold gtk-launch probe timed out on an inherited output pipe.
  KWin and a capture confirmed the focused Ready window. Repeated the
  cold launch through Plasma's kstart using the installed desktop entry.
  The shell and service ran in the same Plasma application unit.
- Normal Plasma logout returned to the greeter. Chromium, the relay,
  the shell, WebKit and the service exited without a quit latch. No
  respawn observed. Verified installed hashes and removed staging,
  test helpers, captures and reports.

### Bluefin handoff and approval retest on 2026-12-28

L3, GNOME Wayland, the original Chromium process throughout. The standard
development installer replaced only the service. Its SHA-256 was
d1393389f97fb23a98b0e2a4e9090f06517a7af4ac4098c509e469cd86e412f4
(dfdbffb0, unchanged production code in bfd6bc6f). Doctor saw four ready
registrations. Both the Store and development workers recovered from
reinstallation, native host loss and service loss. The interrupted POST
ran once per journey. The development worker passed all 23 tools and
settlement. All gestures below used desktop input on inert loopback pages.

- Two simultaneous CLI waits. Only the selected workspace received the
  ordinary localhost tab. The other expired empty. Cancelling a selected
  MCP waiter while the popup was open exposed a problem before placement.
  The picker silently substituted the first CLI workspace and left Hand
  enabled. No tab was handed to that fallback. The fixed popup displayed
  Session unavailable and required a new choice. Clicking the disabled
  button changed none of the four CLI tab lists. After reselection the
  chosen workspace received one tab and consumed its buffered offer once.
- Focus followed by an implicit script inside flow used the focused tab.
  Outside flow the same omission returned ambiguous_tab. While a second
  flow waited for a new page's HTTP response, the popup lent another tab
  to that workspace. The flow read the new page under its own handle.
  A subsequent wait claimed the distinct lent handle.
- An MCP cancellation triggered by the second trusted keydown stopped
  eight requested strokes at two. Both the page and result counted two.
  Six remained, none uncertain, partial effect, unsafe to repeat. The
  audit recorded cancelled and partial. A three-tab sweep kept all three
  original bindings under the browser's preserve-tabs setting.
- The popup and workbench agreed on two simultaneous credential prompts.
  The popup denied one, then showed the other. The workbench allowed
  that one once. Only the intended pair of fields changed. A repeated
  request after Allow once asked again. Cancelling an MCP fill removed
  the prompt, returned capability_denied and left both fields untouched.
  Reloading the page during a CLI fill and then granting once produced
  stale_target and zero edits.
- With no prior user policy, staged a temporary schema 5 rule limited to
  loopback. Made its directory read-only. An ordinary click timed out
  without dispatch. Always allow separately failed in popup and workbench.
  Both displayed an error, file bytes were unchanged and the page counted
  zero clicks. The temporary policy was removed.
- A mixed CLI credential fill required acknowledgement and a separate
  decision. A 15-minute grant worked in the same workspace through flow
  at 14 minutes 41 seconds. It never covered a sibling or replaced
  acknowledgement. At 15 minutes 3 seconds both surfaces prompted again.
  Denial left the input counters at 75 and 70, five authorized fills.
  Neither surface offered permanent credential permission.
- Two separate 18-key sequences triggered a popup gesture after the
  second trusted keydown. Pause returned runtime_hold and End returned
  session_ended. Both reported two completed, 16 remaining, zero uncertain,
  partial effect and unsafe to repeat. Each page still showed two after
  Resume or Start. No claim about the exact instant inside the writer.
- Explicitly reloaded the unpacked extension in Chromium. The native
  process changed and the same browser reconnected. A writable temporary
  rule allowed saving the ordinary click. The popup confirmed the save.
  Disk changed only the exact loopback grant's action from Ask to Allow
  and kept write at Ask. One click arrived. Restarted the service through
  the development installer. The bytes matched, a new workspace clicked
  once without prompting, and credential entry still asked. Removed the
  test policy and its directory, restoring the original absence.

### Bluefin End session regression on 2026-12-28

End session stopped a pending fill but left an actionable prompt even
after Start. A stale decision could still be recorded. The fields stayed
empty. The service now clears pending prompts and temporary grants in
the existing runtime observer. Admission checks runtime under the broker
lock before queueing or consuming a grant.

- Installed only the new GNU service with the development installer.
  SHA-256 1f0dff813fad8eb00c421a8fc6240e481c7f3259a0e271b4952b670fb33cd034.
  The desktop and edge hashes stayed unchanged. Checked all three files
  and running images. The same Chromium process reconnected.
- Granted 15 minutes in one CLI workspace. Pause and Resume kept the
  grant and its flow filled both fields once more. With a sibling prompt
  visible, End removed it immediately. The caller returned session_ended
  with no effect. After Start the sibling counters were zero. The original
  scope needed new consent. Deny kept both prior counts unchanged.
- With both surfaces visible, sent consecutive pointer events for one
  request. Popup Deny then desktop Allow once left zero edits. Two Allow
  once gestures produced a single fill. The installed checks count visible
  effects. The service tests establish concurrent handler ordering.
- Repeated recovery on this service with the corrected development popup
  and then with the restored Store worker. Both passed all four phases.
  Each interrupted POST arrived once. Development passed 15 live checks,
  88 calls covering all 23 tools and 44 settlement records. No dummy
  input or script sentinel occurred in audit or diagnostics.
- Removed the temporary unpacked extension and transfer directory.
  Stopped the fixture server. The initial Store 3.0.0 worker performed
  one final ordinary click, with one observed effect. Doctor reported
  Ready, four current registrations, one connected browser and no active
  MCP or CLI call. No browser restart, Store submission or release change.

The published popup still lacks negotiated decisions. Recheck with the
workbench on that pairing. Session retirement during physical placement,
a mixed physical close with tab preservation disabled, a real Store
upgrade and the reverse service pairing remain separate evidence.

### Fleet rollout of e1d585b6 on 2026-12-28

L3 already ran the corrected service. Installed e1d585b6 on the other
seven desktop systems. The GNU service rebuilt locally from the commit
matched the running L3 image byte for byte. Built the static musl service
for Alpine. Applied the installed interpreter and runpath from L8a to
the GNU service locally. The Guix service uses the same development
installer, native host and CLI as the other systems.

| Desktop | Installed service SHA-256 | Browser check |
| --- | --- | --- |
| L1, L3 through L7 | 1f0dff813fad8eb00c421a8fc6240e481c7f3259a0e271b4952b670fb33cd034 | L3 already verified. L5 and L7 reconnected. Launched L1 and L4. L6 left closed. |
| L2 | 6736588e7f23cdce2da539c1a43b134cc485144c7df4b5edb004729a9aa4f4be | Store reconnected in the original Chromium process. |
| L8a | 77bb86ff89283b209642a9219bf36ac12b128b9234d7cf06de55445650c93de3 | Store reconnected in the original Chromium process. |

- Checked the actual runtime, prior images, channel and connections
  before each change. Previewed and applied
  `ghostlight-service deployment install --development`. All seven
  kept their installed edge. L6 also received the verified L3 WebKit
  desktop image. The other six already had the corrected desktop.
  Verified all installed image hashes, service process bytes and four
  current browser registrations per host. The four open browsers
  kept their PID, start time, executable and Store origin. No extension
  change. The development popup fix still requires the candidate extension.
- Fresh MCP sessions through the installed edges returned identical
  23-tool catalogs and successful empty workspace lists. L1 through L5,
  L7 and L8a each reported one connected browser. L6 had no browser
  running. The owner accepted the earlier L6 results after recurring
  freezes. Limited L6 to installation and health verification. Recovered
  the prior live and settlement pass counts and removed the remaining
  temporary test directory. L8b still had no active display manager or
  desktop session packages. Server and i686 targets stayed out of scope.
- L5 had an awake display, an unlocked compositor and Chrome on the
  active workspace. The first Open after install mapped a visible
  workbench but missed focus. The Hyprland event trace showed no
  Ghostlight activation before Chrome was active about 0.4 seconds later.
  A full repeat passed Open, reopen and eight concurrent Opens. All
  four recovery phases passed, including exactly one interrupted POST.
  The full focus sequence passed again from the tray after recovery.
  Close released the renderer. The trace confirms a first-open miss
  without establishing which component caused it. No compositor rule
  or forced focus workaround was added.
- L1 was at the greeter during deployment. After Plasma sign-in,
  launched Chromium from its desktop entry. The original service
  accepted Open from the graphical session. All seven KWin window
  checks and four installed recovery phases passed. The interrupted
  POST arrived once. L4 reconnected after launching system Chromium
  in the existing Xfce session. No new X11 focus pass is claimed.
- Removed all seven transfer directories after verification. This is
  development installation evidence. It does not establish a Store
  upgrade or a release-channel replacement.

### Outstanding evidence

At closure on 2026-12-28, [desktop compatibility](../desktop-compatibility/LEDGER.md)
took A through C and installed recovery. DC1 tracks intermittent first focus on L5.
DC2 separates L8a managed frames and settlement from Wayland startup and tray support.
DC3 through DC6 track attended checks, mixed closes, session exit and final coverage.
Keep automated decisions separate from attended assent. The owner accepted L6 after
recurring freezes and excluded further runs. Interrupted checks remain unverified.

[Release readiness](../release-readiness/LEDGER.md) owns D, detached replacement in
E and target evidence including F. It also tracks real client display, installed
peer pairings and Store migration. A development deployment cannot prove an installed
release upgrade.
