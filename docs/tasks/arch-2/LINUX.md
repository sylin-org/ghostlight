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
