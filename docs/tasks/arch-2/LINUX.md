# Linux desktop acceptance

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

- On KWin use `python3 tests/linux/installed/desktop-check.py` when `qdbus6` and the
  user journal are available. On other systems observe actual windows and focus with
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

### Outstanding evidence

A greeter cannot establish desktop acceptance. Resume the second Plasma, GNOME
and X11 comparison after user login. Recheck L5 focus and finish B and C with
attended lending and inert credentials. D still needs live browser discovery,
repair and the remaining desktop and client removal checks. E still needs installed release replacement
and browser reconnection. No personal profile, live browser settings or release
channel was changed for these tests.
