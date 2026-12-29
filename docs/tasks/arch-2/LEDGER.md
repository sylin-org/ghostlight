# arch-2 execution ledger

## RESUME HERE

Started 2026-12-28 at 1b8f249a under accepted ADR-0211. Read [BOOTSTRAP](BOOTSTRAP.md) and
[ADR-0211](../../adr/0211-generic-invokers-specific-implementors.md) before starting.

The source changes for all 19 findings are in place. Acceptance is open. See
[the finding review](#finding-review) for the checks behind each row and
[the current fleet rollout](LINUX.md#fleet-rollout-of-e1d585b6-on-2026-12-28) for installed
service hashes. All eight Linux desktops now use development builds. Staging
directories are gone. Copy the current test helpers again before use.

[Bluefin handoff and approval](LINUX.md#bluefin-handoff-and-approval-retest-on-2026-12-28)
exercised the [local fixes](#local-acceptance-on-2026-12-28) on L3.
All eight installations now include the roster, handoff and End session fixes.
[L3 End session and final checks](LINUX.md#bluefin-end-session-regression-on-2026-12-28)
passed with the updated service. The Store extension is restored. No
further unlock is needed for this rollout. Use the development popup
from f78cafea for negotiated choices. Keep the published service
pairing and a release-channel upgrade separate.

Continue one desktop at a time. [L1](LINUX.md#cachyos-store-acceptance-on-2026-12-28),
[L3](LINUX.md#bluefin-store-acceptance-on-2026-12-28),
[L4](LINUX.md#void-xfce-store-acceptance-on-2026-12-28),
[L5](LINUX.md#omarchy-unlocked-retest-on-2026-12-28) and
[L7](LINUX.md#pop_os-cosmic-store-acceptance-on-2026-12-28) reproduced the
published popup's missing credential prompt. Each workbench accepted
the owner's one-time decision. Use the workbench on this pairing.
The Linux profile check found no active older Store worker to migrate.
Check the enabled Store version before live tests. The update handler is
in dev only. To test the idle reload, the outgoing worker must have the handler.
The published Chrome Web Store adapter on L2 passed installed recovery,
settlement, all 23 live tools and [toolbar handoff](LINUX.md#alpine-toolbar-handoff-on-2026-12-28)
through CLI and MCP. [Alpine follow-up](LINUX.md#alpine-store-follow-up-and-webkit-lifetime-on-2026-12-28)
passed multi-tab and automated desktop approvals. The Store popup missed
the prompt. [Bluefin development checks](LINUX.md#bluefin-development-extension-and-renderer-lifetime-on-2026-12-28)
passed negotiated popup decisions, explicit reload, recovery, live and
settlement. Restored the Store worker without restarting Chromium.
The shared WebKit profile and Wry 0.57.0 are installed on all eight.
L1 through L5, L7 and L8a released the renderer after close.
[L1](LINUX.md#cachyos-plasma-webkit-retest-on-2026-12-28) passed KWin,
recovery, live, settlement, explicit Quit and normal Plasma logout.
[L5](LINUX.md#omarchy-renderer-retest-on-2026-12-28) rendered Ready but
missed first focus once while unlocked. Three full repeats passed.
On e1d585b6 the first Open missed again. Hyprland reported a mapped
window but no Ghostlight activation. Both follow-up sequences passed.
The cause remains open. [L4](LINUX.md#void-x11-webkit-retest-on-2026-12-28) passed
native X11 focus, tray, WebKit lifetime and installed recovery.
[L7](LINUX.md#pop_os-cosmic-webkit-retest-on-2026-12-28) passed WebKit
lifetime, focus and recovery. The owner
accepted L6 as working after recurring freezes. Leave it out of further
testing. Its temporary helper directory was removed during the rollout.
[L8a](LINUX.md#guix-sway-store-acceptance-on-2026-12-28) passed Sway
focus and Store recovery with Chromium on XWayland. [WebKit retest](LINUX.md#guix-sway-webkit-retest-on-2026-12-28)
passed. Swaybar lacks working menu clicks. Investigate repeated
cross-origin navigation, settlement and native Wayland startup separately.
The popup missed the prompt. The desktop one-time decision was automated.
Continue A through E with signed-in desktops and normally launched browsers.
Status must show an actual browser connection before recovery. B and C
require a human lending a test tab and an attended credential decision.
Use a separate designated release installation for E.
Windows installation and physical Mac evidence remain separate.
Do not count process fixtures as installed journeys or release this build from here.

## Package dependencies

Ready means no predecessor for the first slice. Waiting means a listed contract is
outstanding. Use active, blocked, verifying, done or deferred as work proceeds. Record
partial dependencies and decision gates below. A row reaches done when its linked
checklist and relevant checks have evidence. Record evidence by finding even when
two findings share a package.

| Package | Work | Findings | Requires | State | Owner |
| --- | --- | --- | --- | --- | --- |
| [P1](P1.md) | Share one approval broker | GI-02 | - | Done | Approval |
| [P2](P2.md) | Require assent for the live credential subject | GI-01 | P1 | Verifying | Approval |
| [P3](P3.md) | Reserve permanent decisions once | GI-03 | P1 | Verifying | Approval |
| [P4](P4.md) | Preserve progress in close and key sequences | GI-07 GI-18 | - | Verifying | Integration |
| [P5](P5.md) | Own tab selection and wakeups in session | GI-05 GI-06 | - | Verifying | Integration |
| [P6](P6.md) | Confirm handoff and popup outcomes | GI-04 GI-17 | P3 P5 P12 | Verifying | Transport |
| [P7](P7.md) | Keep typed results through rendering | GI-08 GI-09 | - | Verifying | Integration |
| [P8](P8.md) | Pilot common tabs input constraints | GI-10 | - | Done | Transport |
| [P9](P9.md) | Reconcile registration resources by intent | GI-12 | - | Verifying | Host |
| [P10](P10.md) | Make roster data effective | GI-13 | P9 | Verifying | Host |
| [P11](P11.md) | Protect detached update attempts | GI-14 | - | Verifying | Host |
| [P12](P12.md) | Prove target, writer and wire contracts | GI-11 GI-15 GI-16 | - | Verifying | Transport and integration |
| [P13](P13.md) | Bind control observation in assembly | GI-19 | - | Done | Integration |

## Decision checkpoints

| Work | Accepted rule | Evidence needed before changing behavior | Disposition |
| --- | --- | --- | --- |
| P2 | D1 remaining budget, no new unattended exception | Deadline vectors, current grammar and ADR disposition | Accepted |
| P3 | D1 reserved edit survives invocation cancellation | Barrier cases and expected HTTP and event-handler results. P6 verifies popup delivery later. | Accepted |
| P4 | D3 kept tabs count separately on successful sweep | Mixed and all-kept fixtures | Accepted |
| P5 | D2 oldest compatible buffer, latest workspace notification | Overflow and concurrent claim table | Accepted |
| P6 | D2 reservation before placement, D7 peer compatibility | P12 mixed pairs and recorded ADR decision before packaged edits | [D7 recorded](PAIRS.md) |

## Linux run board

See [journeys A through F](LINUX.md#journeys-and-pass-conditions). Inventory is not
execution. Append a dated run for each revision and environment. Keep failures visible
when superseding a result. Track individual journeys within a row.

| ID | Planned coverage | Required evidence | State |
| --- | --- | --- | --- |
| L1 | CachyOS Plasma 6.8 | A B C D E | KWin and Codex passed. [Store 3.0.0 on Chromium 159](LINUX.md#cachyos-store-acceptance-on-2026-12-28) passed recovery, all tools, handoff and desktop assent. [WebKit retest](LINUX.md#cachyos-plasma-webkit-retest-on-2026-12-28) passed renderer cleanup, tray actions and normal logout. Popup missed the prompt. B and C partial. |
| L2 | Alpine Plasma 6.6 | A B C D E, musl | [KWin, tray and Applications passed](LINUX.md#alpine-plasma-retest-on-2026-12-28). Store 3.0.0 on Chromium 158. [Recovery and live tools passed](LINUX.md#alpine-store-version-check-on-2026-12-28). CLI and MCP handoff, isolation, partial keys, runtime controls and automated approval passed. Store popup missed the prompt. KWin process regression passed. |
| L3 | Bluefin GNOME 51 | A B C D E, host deployment | D repair, Codex, GNOME focus and [packaged update tests](LINUX.md#bluefin-update-check-on-2026-12-28) passed. [Store 3.0.0 on Chromium 159](LINUX.md#bluefin-store-acceptance-on-2026-12-28) passed recovery, all tools, handoff and workbench assent. Published popup missed the prompt. [Development popup, reload and renderer checks passed](LINUX.md#bluefin-development-extension-and-renderer-lifetime-on-2026-12-28). B and C partial. |
| L4 | Void Xfce 4.20 | A B C D E, X11 | [Xorg and Store 3.0.0 on Chromium 159](LINUX.md#void-xfce-store-acceptance-on-2026-12-28) passed focus, icon, tray, recovery, all tools, settlement, handoff and desktop assent. [WebKit retest](LINUX.md#void-x11-webkit-retest-on-2026-12-28) passed. Popup missed the prompt. B and C partial. |
| L5 | Omarchy Hyprland | A B C, recovery | [Unlocked retest with Store 3.0.0 on Chrome 159](LINUX.md#omarchy-unlocked-retest-on-2026-12-28) passed focus, launcher, recovery, all tools, handoff and desktop assent. Popup missed the prompt. [Rendering and WebKit lifetime passed](LINUX.md#omarchy-renderer-retest-on-2026-12-28). One new unlocked focus miss, three passes. B and C partial. |
| L6 | Debian labwc | A B C, recovery | Owner accepted as working. [Store 3.0.0 on Chromium 156](LINUX.md#debian-labwc-store-acceptance-on-2026-12-28) passed recovery, rapid reopen with visible content, all tools, settlement and toolbar handoffs. B and C partial. |
| L7 | Pop!_OS COSMIC | Prerequisites and available journeys | [COSMIC and Store 3.0.0 on Chromium 159](LINUX.md#pop_os-cosmic-store-acceptance-on-2026-12-28) passed focus, tray, recovery, all tools, settlement, handoffs and desktop assent. [WebKit and tray retest passed](LINUX.md#pop_os-cosmic-webkit-retest-on-2026-12-28). Popup missed the prompt. B and C partial. |
| L8a | Guix System Sway 1.11 | Loader and native registration, applicable journeys | [Store 3.0.0 on Guix Chromium 140](LINUX.md#guix-sway-store-acceptance-on-2026-12-28) passed recovery, handoffs, focus and automated desktop approval. [WebKit cleanup and exported tray actions passed](LINUX.md#guix-sway-webkit-retest-on-2026-12-28). Swaybar clicks, full live and settlement remain limited. |
| L8b | NixOS | Loader and native registration, applicable journeys | GNU loader stub refused. No desktop installed. |
| L9 | Ubuntu and Debian | F, separate no-display records | F passed on both host and integrated builds. |
| L10 | Debian i686 | F, unsupported selector only | Refused before transfer |

## Execution log

Append date, owner, package, GI, baseline and slice reference, criteria exercised,
commands and result, evidence location, cleanup, blockers and next action. Include the
[environment fields](LINUX.md#evidence-and-recovery) for lab runs. Keep raw logs out of Git.

2026-12-28. P1, GI-02. The executor and workbench now borrow the workspace store's
broker. The assembled workbench decision populated the executor grant. A held lease
delayed cleanup and an independent graph saw no grant. Release, reset, reap, sibling
isolation and late callback are covered by the broker and execution cases.
Windows targeted service tests (verdict_ask and approval_broker) passed 2/2.
P2 and P3 start from this contract. Integrated desktop B remains separate.

2026-12-28. Owner accepted ADR-0211. Approval and transport start P1 and P12 in parallel. Integration owns the lab inventory, checks and commits.

2026-12-28. P1 at 6c10d7ce passed fmt and workspace clippy. The isolated
Windows service suite passed 401 tests with two ignored and one recovery timing
failure under load. That recovery case passed on its own without a code change.

2026-12-28. P9 GI-12, P10 GI-13, P11 GI-14 on 6c10d7ce. Inspection and repair
now share registration decisions. The roster supplies validated roots, tiles and
fallbacks. CLI and workbench use private attempts and startup reclaims only proven
abandonment. Windows host, doctor, setup, deployment and image selection passed
56 cases with one ignored. Writer, guide and icon checks required no fixture changes.
Full native registration, real login, detached Windows and physical Mac evidence remain open.

GNU host slice f886d2a6 (source tree) on L9, Debian 13 glibc 2.41 and Ubuntu
24.04.5 glibc 2.39 over SSH without a display. The first Debian transfer omitted
Cargo.toml, so the fixture could not construct a control opening. With the manifest,
both passed startup-recovery, fixed-installation-journey and process-journey. Four
clients converged on one service. The detached child preserved a waiting attempt,
reclaimed completed staging and retained an MCP session across replacement.
Temporary homes used simulated browser peers. No installed browser evidence.
The transferred GNU archive SHA-256 was
60b956e1858b5a4c9145d0c345e3338cf3ef3f5ef3077ff95dfa312939f588c6.

2026-12-28. P12 GI-16. Baseline worker, relay openings and simulated peer pairs
settled D7 before the P6 worker change. See [compatibility evidence](PAIRS.md).

2026-12-28. P8 GI-10 on 49b71758. All five tab actions now have one closed
vocabulary, default and tab/digest applicability. This replaces string lists in
schema, decoding, inheritance, capabilities, normalization and CLI dispatch.
Transport aliases, branch prose and leniency stay local. The targeted 23-test
set passed, including CLI, catalog, values, authority and arrival cases. Compact
catalog size remains 32,992 of 33,000 characters. Exhaustive dispatch and schema
matches require new arms. Independent mutation and installed parity are outstanding.
The pilot stops at tabs.

2026-12-28. P12 GI-15 on 600675ed. Reviewed the [carrier and target matrix](../../1.0/ACCEPTANCE.md#target-matrix)
against the release workflow, both installers, npm, MCPB and native update.
Launcher tests passed 40/40. The shell selector refused i686 on Debian 12 and
unidentified libc on Guix. The remaining lab selectors reached a deliberately
missing local bundle and refused installation. On NixOS the generic GNU service
hit the distribution's loader stub before preview. No unsupported image installed.
The opt-in Linux startup check now includes the real desktop image and observes
the ten-minute idle limit without resetting it through status. On the GNU host
slice both L9 runs blocked the Ask with no effect and had no shell. Debian exited
after 600,540 ms and Ubuntu after 600,697 ms following client disconnect.

2026-12-28. P13 GI-19 on 97be232c. The service installs the single observer.
Authority owns the state and intent with the same snake_case wire words. Removed
the port-taking setter and migrated production and fixture assemblies. Windows
service tests passed the authority transition table, queued dispatch veto,
workbench with and without a browser and Hold/End before and after dispatch.
The same observer feeds the existing attach/reconnect path. Physical toolbar
validation still depends on a connected installed browser.

2026-12-28. P12 GI-11. Twice the edge wake test observed the new stream
before its reader recorded the held hello. Wait for receipt before comparing
bytes. The separate one-second wake bound is unchanged. The Windows workspace
then passed 477 tests, two ignored, including all 20 edge tests. Workspace
formatting, clippy with warnings denied and connector guards passed.

2026-12-28. On 38cc0921, integrated the approval, tab, result and Protocol 4
changes together. They share the guarded dispatch signature, session transitions,
worker fixtures and generated bundle. The P1 ownership proof preceded P2 and P3.
P3 handler, P5 session and P12 peer checks preceded P6 worker integration.

2026-12-28. Integration, P12, GI-15, baseline d63b261a. L5 repeated the
focus symptom in both Ghostlight and a GTK control. The compositor confirmed
a lock. Added and exercised the preflight and tested the focus verdict with
fixtures. See [L5](LINUX.md#hyprland-focus-investigation-on-2026-12-28).
Staged the matching unpacked worker on L1. Awaiting a browser connection.

2026-12-28. Integration, P4 and P7 on 690a29b2. The old capture fixture
could not place a denial or cancellation at the reply boundary. The first
probe counted document inventory as an operation. Restrict the hook to
scripted calls through the guarded fake. The expanded tabs regressions
passed, including denied preflight, late arrival, lost workspace after a
receipt, target invalidation, stopped keys and renewed admission. Windows
service tests passed 403 with two ignored, GNU release 402 with two ignored.
Workspace fmt, clippy with warnings denied and the Rust budget guard passed.
P5 and P8 also ran against the installed L6 edge and service. See the
[CLI and MCP checks](LINUX.md#installed-tabs-checks-on-2026-12-28).

2026-12-28. Host follow-up, P9 and P10 on 85965491. Expanded the roster
fixture to compare all 23 rows across Windows, Linux and Mac contexts with
and without overrides. Checked both OS-specific path fields independently,
the directory and file fallbacks, alternate embedded tile, invalid dialect,
obsolete monogram field and invalid path combinations. Existing Windows
and Linux writer and native goldens passed unchanged in the Windows and
GNU service runs (403 and 402 passed, two ignored each). See [installed
registration evidence](LINUX.md#installed-registration-checks-on-2026-12-28)
for L1 consumer discovery and L6 removal and restoration. No client was
removed. L5 was left stopped and the locked opt-in run returned 2.

2026-12-28. P13 and P12, GI-19 and GI-11, baseline 7eaf9228. The previous
transition table covered only ordered inputs. Released Hold and End from
the same barrier through the service observer. A single End or Hold then
End are the only valid deliveries. Both a later browser and a replacement
generation now have assertions on the ended state in the opening frame.
The assembled race and Protocol 4 attach tests passed 20 repeated pairs on
Windows. The service suite passed 403 tests on Windows and 402 in the GNU
release build, two ignored on each. The final writer and no-op cases remain green. Workspace formatting, clippy
and the test budget passed. The physical toolbar remains part of B.

2026-12-28. Integration, P9 and P12, baseline f82bfd11 plus the desktop
focus change here. The owner expanded scope to deploy development builds
and clean obsolete installations on all desktop-enabled Linux systems.
See [fleet results](LINUX.md#fleet-deployment-on-2026-12-28) and
[window results](LINUX.md#window-retest-on-2026-12-28). All eight passed
installed catalog and empty MCP list checks. L3 also passed owned repair
and consumer discovery. No active browser connection on any system.
Extended the lifecycle test for focus loss and close within the launch
interval. Workspace fmt, clippy, test budget and Windows and GNU desktop
tests passed. The L6 fix still needs an unlocked L5 comparison.

2026-12-28. Integration, P9 and P12, baseline 83004966. L2 lacks a user
journal. Added an opt-in KWin session log path with tagged replies and
condition-based observations. [Alpine results](LINUX.md#alpine-plasma-retest-on-2026-12-28)
cover two window runs, tray, Applications, service recovery and Codex
registration. Browser recovery, attended B and C and logout remain open.

2026-12-28. L2 follow-up. The owner selected the published Chrome Web Store
adapter. Removed the verified unpacked staging copy on L2. See the
[Store version check](LINUX.md#alpine-store-version-check-on-2026-12-28)
for the 2.0.1 to 3.0.0 update. The signed-in browser passed four recovery
phases, 40 settlement calls and 23-tool coverage in the live journey.
The browser interlock kept the final demo tab. No negotiated popup claim.

2026-12-28. P5, P8 and P12, L2. Correction to a3825d3a. The downloaded
Store update was pending. Manage extension showed 2.0.1 until toggling
Ghostlight off and on. Verified 3.0.0 enabled and repeated the three
installed suites successfully. [CLI and MCP toolbar checks](LINUX.md#alpine-toolbar-handoff-on-2026-12-28)
passed on that version through agent-operated accessibility controls.
No confirmation protocol is claimed for the published worker.

2026-12-28. P12 and integration, baseline 26683321. Follow-up to the L2
pending update. Added the [idle Store reload](../../adr/0211-generic-invokers-specific-implementors.md#d7-amendment-of-2026-12-28-apply-a-downloaded-store-update-when-idle).
The regression failed first with no timer on notification. Browser build,
strict TypeScript, 543 extension tests, connector and freeze guards passed.
Only worker.js and the ZIP hash changed in the golden. Verified the
[packaged worker on Bluefin](LINUX.md#bluefin-update-check-on-2026-12-28).
No version bump, Store submission, publication or release-channel change.

2026-12-28. [L3 installed run](LINUX.md#bluefin-store-acceptance-on-2026-12-28)
with 1ff19287 tests, 83004966 GNU images and the published Store worker.
All four recovery stages, settlement, 23 live tools, CLI and MCP lends,
two-workspace selection, key interruption and all-kept close passed.
[Workbench approval](LINUX.md#bluefin-approval-comparison) passed with the
owner. The published popup missed the pending approval as in P12. No
automatic Store upgrade or candidate confirmation was exercised.

2026-12-28. [L1 installed run](LINUX.md#cachyos-store-acceptance-on-2026-12-28)
on 9b24242a plus a test preflight correction for an explicit all-open
user rule. No policy change. Recovery, settlement, all tools, two live
workspaces, partial keys, kept tabs, control and attended approval checked.
The same Chromium process ran throughout. No Store version transition.

2026-12-28. [L5 installed run](LINUX.md#omarchy-unlocked-retest-on-2026-12-28)
on 34c6d7ac with 83004966 GNU images. Unlocked Hyprland passed two
cold, reopen and eight-Open sequences and the Apps tile. Fresh Store
install in the running Google Chrome process. Recovery, live tools,
CLI and MCP handoff, workspace selection, partial keys, kept tabs,
runtime control and attended approval passed. No Store migration.
The short tile exposed a mouse entry during drag. The settlement journey
now counts entries on the named control during hover and stops frame
churn when the animation ends. Both sizes missed the hover timing
threshold once and passed all 44 calls on repeat.

2026-12-28. [L6 installed run](LINUX.md#debian-labwc-store-acceptance-on-2026-12-28)
on ed430f4c with 83004966 GNU images. Installed Store 3.0.0 in Chromium.
All four recovery phases passed. Connection lost during the live run.

2026-12-28. L6 resumed after reboot with b3a35415 tests. Removed verified
staging. The workbench rendered and responded after eight Opens. All 23
tools, settlement, CLI and MCP lends and two-workspace isolation passed.
Lost contact during key navigation. The owner reported freezes and
accepted the existing evidence. No L6 pass recorded for partial keys,
kept-tab sweep, runtime controls or attended approval. Cleanup pending.

2026-12-28. [L4 installed run](LINUX.md#void-xfce-store-acceptance-on-2026-12-28)
on ad5bb310 with 83004966 GNU images. Restored DNS, installed WebKitGTK
4.1 and Chromium and added the Store extension. Verified X11 window
ownership, activation, minimize, tray and Quit. Recovery, live tools,
settlement, CLI and MCP lends, sibling isolation, partial keys, kept tabs,
runtime controls and attended approval passed. Check retained WebKit
processes and the recovery client label in the published popup.

2026-12-28. [L7 installed run](LINUX.md#pop_os-cosmic-store-acceptance-on-2026-12-28)
on 6d103dbc with 83004966 GNU images. Verified native Chromium and Store
3.0.0, COSMIC activation, minimize, concurrent Opens, tray and Quit.
Recovery, live tools, settlement, handoffs, workspace isolation, partial
keys, kept tabs, runtime controls and attended approval passed. No live
Store migration. The native browser needs separate package updates.
During the system update, refreshed the idle shell for WebKitGTK 2.52.6
and verified the workbench. One icon remained visible. Check stale tray
registrations and retest after a fresh login to the updated COSMIC session.

2026-12-28. [L8a installed run](LINUX.md#guix-sway-store-acceptance-on-2026-12-28)
on 388618e0 with the Guix-adjusted 83004966 images. Confirmed Sway
activation, eight Opens, exported tray actions, Store origin, recovery,
CLI and MCP lends, isolation, partial keys, kept tabs and runtime controls.
All 23 tools succeeded across separate runs. The cross-origin case failed
twice. Chromium used XWayland. The owner started the session. Desktop
control exercised Allow once with inert inputs and no submission.

2026-12-28. Integration and P12, baseline 3d4f1fb1. [Alpine](LINUX.md#alpine-store-follow-up-and-webkit-lifetime-on-2026-12-28)
passed buffered MCP lend, CLI lend, two-workspace flow, partial keys,
kept tabs, runtime controls and automated approval. The old KWin shell
retained 20 network children. Moved WebContext ownership to the shell
profile. The same check now leaves one. Verified on GNU under Xvfb and
musl under Plasma. Installed the changed shell on L2 and L3. Windows
fmt, workspace Clippy, desktop tests, GNU desktop Clippy and tests,
Rust test budget, extension freeze and 543 extension tests passed.

2026-12-28. Integration and P6/P12, baseline c44c20c0. Bluefin passed
development popup lending, cancellation, expiry, Deny, Allow once,
explicit reload, runtime controls, recovery, all tools and settlement.
Restored the Store worker. Both kept the same browser. Automated input.
An isolated GTK control reproduced renderer retention with the strong
view capture in Wry 0.55.1. Pinned 0.57.0 to avoid installing the unused
handler. One live renderer while shown and none after close on L2 and L3.
Extended the installed KWin check. Windows workspace fmt, Clippy and
tests, GNU release desktop tests and Clippy, musl build and all 11
connector guards passed. See [the run](LINUX.md#bluefin-development-extension-and-renderer-lifetime-on-2026-12-28).

2026-12-28. P8 GI-10 and P13 GI-19 review on 4b8fc093. In a disposable
GNU installation with the fleet service and edge and no browser, compared
50 tab input cases through a real 2025-11-25 MCP stream, raw CLI and
one-step flows. Matched status, reason, effect and adjustments, treating
an invalid flow child as not started. Compared shortcuts where applicable.
The advertised five actions, empty default, both catalog examples, digest
default and explicit false, required handles and lengths 4, 5, 160 and 161
matched the decoder. List ignored unknown fields. Other actions rejected
them. Inapplicable tab inputs were dropped. Only wait accepted false for
digest. The default true remained lenient. CLI rejected inapplicable flags.
Timeout inputs 99, 100, 30000 and 30001 normalized to the advertised
range. Unfulfilled direct waits expired. A child wait inherited its flow's
deadline, including a 200 ms parent with 30000 ms child, per
[ADR-0202 D10](../../adr/0202-what-a-request-carries.md). No browser
effects. See also [installed comparisons](LINUX.md#installed-tabs-checks-on-2026-12-28),
the catalog authority dispatch fixtures and the omitted-arm experiment.
P13 assembly, concurrent publication, reconnect and final writer fixtures
plus the installed L3 controls meet its checklist. The live dispatch race
remains a P12 integration check.

2026-12-28. L5, 4b8fc093. [Installed WebKit retest](LINUX.md#omarchy-renderer-retest-on-2026-12-28)
passed renderer cleanup and three bursts. Recorded the initial focus
failure separately. The GTK comparison found no repeatable difference.

2026-12-28. L4, b6ca3d09. [Void X11 retest](LINUX.md#void-x11-webkit-retest-on-2026-12-28)
verified the installed GNU shell, foreground activation, minimize and
reopen, eight concurrent Opens, tray, renderer cleanup, four recovery
phases and explicit Quit. Normal logout returned to the greeter.
The SSH service exited at the idle timeout without respawn.

2026-12-28. L7, b6ca3d09. [Pop!_OS WebKit retest](LINUX.md#pop_os-cosmic-webkit-retest-on-2026-12-28)
passed activation, minimize, burst, renderer cleanup, four recovery
phases and exported tray Open and Quit. No stale tray entries observed.

2026-12-28. L8a, 9746ee31. [Guix Sway retest](LINUX.md#guix-sway-webkit-retest-on-2026-12-28)
passed focus, WebKit lifetime, installed recovery and exported tray
actions. Swaybar compatibility remains limited. Two managed cross-origin
navigations fetched a child without executing it. An ordinary tab and
the managed same-origin control passed. Neither settlement run passed.

2026-12-28. L1, 90981a2c. [Plasma WebKit retest](LINUX.md#cachyos-plasma-webkit-retest-on-2026-12-28)
passed all seven KWin checks, four recovery phases, live and settlement.
Repeated the development install with Chromium connected. Verified
explicit Quit, cold launch and normal logout without respawn.

2026-12-28. P10, GI-13 on 7fb3510a. The roster accepted a misspelled
optional icon field. Closed the manifest, harness, app location and
inline program field sets. Mutations now fail with a field name and
location, including a lookup field on the wrong variant. The 23 shipped
rows pass the Windows roster test. No catalog or writer output change.
Native client discovery and reload remain separate checks.

2026-12-28. P5 and P6, GI-04 and GI-06 on 4a2ce3e2. A duplicate
placement receipt returned Accepted after workspace release. A waiter
also remained parked when release removed its workspace. Reproduced
both with the session fixture. Repeat offers, receipts and status now
check the same live ownership under the workspace lock. A newer buffer
entry supersedes the older receipt. A direct binding consumes any
buffered copy of that physical tab. Release wakes parked waits.
Covered two parked workspaces, ambiguous and named lending, duplicate
buffering and latest notification without losing earlier bindings.
Installed placement and cancellation races still need a browser.

### Local acceptance on 2026-12-28

2026-12-28. Local acceptance on dfdbffb0. Extended existing cases
without adding Rust test slots. The Windows and GNU tests use fixtures.
They do not change the workstation installation or launch a second
service under a test home.

- P2 and P3. Direct and flow input each issue one authorized edit.
  Checked the 15-minute credential grant boundary, subject, host,
  workspace and capability isolation. Expired a reserved call before
  completion. Tested deny and release before reservation, duplicate
  submission after success and a sibling decision while the writer was
  blocked. The policy was reopened and compared with the live verdict.
- P4 through P6. The middle tab stayed bound while the last close
  either succeeded or lost its receipt. Verified counts, effect,
  replay advice and exact bindings. An open between reservation and
  placement kept its handle. A stale focus receipt could not displace
  the later lend. The release and duplicate handoff regression from
  dfdbffb0 passed 25 consecutive runs.
- P7. Exercised a script answer at and beyond 4,096 characters using
  multibyte text. Older revisions retained full JSON text. Both newer
  revisions bounded the digest. All four retained the full structured
  value. The audit excluded the sentinel.
- P9 and P10. All 23 clients exercised check, install twice and
  uninstall twice or manual refusal, preserving another server. Used
  Windows, Linux and non-Linux Unix fixture flags with and without
  directory and file overrides. A malformed client stayed visible
  through independent native host repair. Writer and tile fixtures
  remained unchanged. A 24th test row reused an existing writer and
  tile. Each top-level value field rejected a wrong type by name. Path
  and tile mutations exercised changed resolutions and invalid variants.
  No evidence of physical Mac behavior.
- P11. Reversed update claim order for identical and distinct release
  tags. Simulated first and second spawn failures, a delayed producer
  and a live child lease. Cleanup preserved the other attempt.
- P12. In a disposable archive, spacing alone passed strict TypeScript.
  Removing always_allow failed the choice and frame checks. Renaming
  the heartbeat sequence failed the frame checks. Disabling the popup
  context handler failed the worker decision test after a passing control.
  Removed the archive. No packaged or public version change.

Windows workspace formatting, Clippy and 478 tests passed. GNU release
service Clippy and 402 tests passed after including the examples directory
in the build archive. Each suite ignores two process helpers that the
parent tests launch. Browser build, strict TypeScript, 543 extension,
276 page runtime, 232 combined workbench and guard tests, workbench
surface and 28 npm launcher tests passed. No test slot added.

The fresh GNU service from dfdbffb0 has SHA-256
`d1393389f97fb23a98b0e2a4e9090f06517a7af4ac4098c509e469cd86e412f4`.
The changes in this acceptance slice are tests and documentation only.
Check the edge and desktop against the previously recorded fleet and
WebKit hashes. No new deployment, browser restart or live migration
was attempted during these checks.

### Bluefin live acceptance on 2026-12-28

P5 and P6, GI-04 through GI-06. Cancelling the selected MCP waiter
redirected the open popup's picker to another workspace before the
gesture. Retain the recipient across refreshes. When it disappears,
disable sharing until a new choice, including a sole remaining session.
A fresh popup can still make an unaddressed offer. Verified live on L3.
Strict TypeScript, the browser build, 544 extension tests and 13 connector
and freeze checks passed. Only the two popup scripts and ZIP hash changed
in the [package record](PAIRS.md). No submission or protocol change.

P1 through P3, P12 and P13. On f78cafea the installed runtime End
left an actionable approval across Start. Retire pending decisions
and temporary grants on End, even when the workspace survives. Check
runtime before enqueue and preserve the interruption reason. Pause keeps
the temporary grant. Already reserved permanent edits remain independent.
[Bluefin retest](LINUX.md#bluefin-end-session-regression-on-2026-12-28)
passed on the replacement service. Windows workspace formatting and
Clippy, GNU service Clippy, 403 Windows and 402 GNU service tests passed.
Each suite ignores two helper processes run by their parent tests.
The new service passed installed recovery with both workers. The keyed
development extension passed live tools and settlement. Store restored.

### Fleet rollout on 2026-12-28

Installed e1d585b6 on the seven other desktop targets. L3 already
matched. [Current hashes and verification](LINUX.md#fleet-rollout-of-e1d585b6-on-2026-12-28)
include the L6 desktop replacement and cleanup. All eight answered
through the standard MCP edge. Seven showed a connected browser.
The L6 browser stayed closed. L1 passed KWin and recovery. L5 passed
recovery and two focus sequences after one recorded first-open miss.
No Store, release-channel or compositor changes.

## Finding review

These rows describe the evidence of this run. Each package retains its full
acceptance checklist. An unchecked combined criterion still lacks some proof.

| Finding | Change and passing evidence | Remaining check or limit |
| --- | --- | --- |
| GI-01, P2 | Live subject classification before typing and grouped fill. Acknowledgement stays separate from assent. Credential tests cover redaction, a forged permanent choice, one combined Ask and changed subjects without partial edits. | L3 passed mixed MCP, CLI and flow fills, acknowledgement, scope isolation and real 15-minute expiry on both surfaces. |
| GI-02, P1 | One store-owned broker, effective release and independent service graphs passed assembly and isolation checks. | L3 observed the same pending requests on desktop and in the development popup. End retired them across workspaces. |
| GI-03, P3 | The broker reserves before the writer. Workbench HTTP and browser decisions share the result. Concurrent submission, abandonment, busy storage, cancellation and policy recheck cases passed. Saved and stopped have distinct outcomes. | L3 verified failed saves on both surfaces, one saved action rule, service restart and unchanged write Ask. Forced reservation timing remains fixture evidence. |
| GI-04, P6 | Reproduced the retired-recipient failure. Added reservation, placement, confirmation and status lookup tied to a connection. Worker tests cover stale selection, rejected placement, lost replies and group restoration. | L3 dropped a selected recipient before placement and required a new choice. Exact retirement during physical placement remains a fixture case. |
| GI-05, P5 | Session transitions now carry the selected or closed handle into flow. The focus, preference and ambiguity tests run against the same session store. | L3 verified named handoff, focused flow selection, ambiguous omission outside flow, sibling isolation and a lend while opening a different tab. |
| GI-06, P5 | Replaced periodic cancellation polling with a wake on cancellation. Session cases exercise expiry, cancellation before and during wait, overflow, latest notification, closed tab and browser gap. | L6 isolated simultaneous MCP and named CLI waits through cancellation and expiry. L2 claimed a real CLI offer and a separate MCP offer with a bounded digest. L3 routed one live offer to the selected CLI waiter. The other expired empty. Browser replacement during a claim remains a fixture case. |
| GI-07, P4 | Close freezes the selection and preflights it. Three-tab prefixes cover cancellation, wrong and lost receipts, and kept tabs. The result retains confirmed closes and suppresses unsafe retry advice. | Release at each receipt, Hold, preflight refusal and late lend passed. L3 kept three real tabs. A mixed physical sweep needs an installation that permits closing test tabs. |
| GI-08, P7 | Typed projections replace shape readers in MCP. Four revision fixtures, flow references, handle and field recovery, images and result goldens passed. Six real Linux edge journeys read the script sentinel from text with a simulated browser. Audit contained the operation without the value. | L3 verified a live object in text and structured output. Check installed client display. |
| GI-09, P7 | Private page-change cause. Tests vary or omit public reason and count two dispatches for read, inspect, find and capture versus one for a key. Expired admission sent none. Hold, cancellation and a newly denied destination after the first call each stopped a second dispatch. | No open GI-09 fixture case. |
| GI-10, P8 | Five variants, unchanged compact catalog, CLI and dispatch fixtures. Adding an unhandled Probe in a scratch copy failed both catalog and decode with E0004. Restoring it passed cargo check. | Installed L6 CLI aliases, raw calls, MCP and empty-workspace flows checked. L2 shared tabs passed wait, list and focus. L3 passed two-tab flow selection. |
| GI-11, P12 | Guarded dispatch is explicit. Delayed writer tests cover Hold, cancellation, deadlines, replacement, unsupported requests and lost receipts. The selector loop no longer dispatches past its deadline. | L3 Pause and End each stopped a live 18-key run after two confirmed strokes. Delayed writer timing is fixture evidence. |
| GI-12, P9 | Shared inspection and repair inventory, including owned LaunchAgent removal. Three real GNU installs, second install, byte checks and doctor passed. | L6 removal and restoration and L3 doctor repair passed twice. Client removal, repair, Mac and Windows native checks remain open. |
| GI-13, P10 | Typed roots, fallback and tile validation feed resolution. Roster, writer, guide and image checks passed without fixture churn. | L1, L2 and L3 Codex discovery and path and tile mutations passed. All 23 client fixture lifecycles passed. Further app discovery and native reload checks remain open. |
| GI-14, P11 | Attempt-specific staging with conservative cleanup. Failed and overlapping stages exercised. Fixed-installation journeys on GNU and musl retained the waiting child and verified replacement with an active MCP client. | Windows detached child and a controlled installed release upgrade with a connected browser. |
| GI-15, P12 | [Target matrix](../../1.0/ACCEPTANCE.md#target-matrix), launcher tests and native Windows, GNU and musl builds. Unknown libc and i686 refused. | Release-runner evidence remains distinct. No Mac distribution claim. |
| GI-16, P12 | Generated approval choices, strict TypeScript frame checks and serialized Rust, worker and relay-opening tests passed. [Mixed peer results](PAIRS.md) cover the published worker and candidate archive. | L1 through L7 and L8a passed installed recovery with the published 3.0.0 worker and dev service. L3 passed negotiated explicit reload. Reverse pairing and actual update remain open. |
| GI-17, P6 | A blocked line no longer starves a healthy one. Tests cover publication retry, generation replacement, stale prompts, failed save and lost replies. A send alone cannot report success. | L1 through L5, L7 and L8a published popups missed the visible workbench prompt. L3 negotiated popup displayed and confirmed single decisions before and after reconnect. L3 showed failed saves and one effect at most with competing gestures. Concurrent handler entry is fixture evidence. |
| GI-18, P4 | Key sequences settle each stroke and recheck the binding. Prefix tests cover a middle navigation, interlock and an uncertain last receipt. Counts and repeat safety survive failure. | Target document replacement, denied landing and cancellation after two strokes passed. L3 stopped at a real second-stroke navigation. MCP cancellation after two live keys left six unsent and zero uncertain. |
| GI-19, P13 | Service assembly owns the observer. The concurrent Hold and End test, no-op intents, late attach, reconnect and writer veto passed with existing wire names. | L2, L4, L5, L7 and L8a verified desktop Pause and Resume and popup End and Start against a live browser. L3 development popup passed all four controls after reload. L3 also verified the live GI-11 interruption and retirement of pending decisions on End. |

Windows fmt, clippy, workspace tests, JS syntax, page-runtime, workbench, launcher,
budget, connector and freeze checks passed. The extension suite passed 541 cases
after the browser build and TypeScript check. GNU release service tests passed
401 cases with two ignored. A final scratch build with an added TabAction::Probe
reproduced two non-exhaustive matches. Restoring the five variants passed.
See [Linux results](LINUX.md#integrated-run-of-2026-12-28)
for image identities and gaps. No version, release or store change.
The archived source tree in the Linux run differs from the final code only
in test modules, process fixtures and documentation. The active model catalog
and result goldens did not change. Reviewed the new Protocol 4 frames, vocabulary,
bundle digest, five changed packaged scripts and ZIP hash. The 11 owned Linux transfer
directories were removed after collecting test reports. The three development
installations remain in place.

## Integration and close

- [ ] Reconcile every linked GI checklist with implementation and evidence. List any
  deferrals separately, including P13 if skipped. Remove displaced paths.
- [x] Record integrated revision, target hashes, cross-OS checks and golden review.
- [ ] Verify P2 with P3 and P6 on both approval surfaces. Verify P4 with P5 and P6
  through scoped waits, flow selection and partial close. Verify P7 and P8 parity.
- [ ] Exercise the P12 pair matrix with P6 candidate bytes, reload and update in place.
  Confirm release-block behavior and legacy relay openings.
- [ ] Verify P9, P10 and P11 on installed Windows and Linux. Record Mac evidence or its
  absence separately. Complete the required Linux comparison and log all coverage gaps.
- [ ] Review active contracts, support wording, residual risk and recovery. Update
  STATUS and this resume block. No release action implied.
