# Release readiness ledger

## RESUME HERE

Opened 2026-12-28. Planned, no runs claimed. Read the [bootstrap](BOOTSTRAP.md).
Start RR1 by identifying the exact artifacts available for each target. The
[arch-2 rollout](../arch-2/LINUX.md#fleet-rollout-of-e1d585b6-on-2026-12-28)
used e1d585b6. Use the [reviewed popup packages](../arch-2/PAIRS.md) including
the f78cafea fix when comparing with published 3.0.0. Record any later revisions.

| Task | Scope | Requires | State |
| --- | --- | --- | --- |
| [RR1](#rr1) | Candidate and carrier matrix | Local artifact inventory | Ready |
| [RR2](#rr2) | Native install and discovery | RR1 per target, isolated test install | Waiting |
| [RR3](#rr3) | Actual text-only consumer | RR1 and installed client | Waiting |
| [RR4](#rr4) | Installed mixed peers | RR1 and isolated peer pairs | Waiting |
| [RR5](#rr5) | Detached replacement | RR2 and RR4 on target, controlled release install | Waiting |
| [RR6](#rr6) | Store migration | RR4 and real eligible Store transition | External dependency |
| [RR7](#rr7) | Evidence review | RR1 to RR5 dispositions, RR6 status | Waiting |

### RR1

For [P12](../arch-2/P12.md#acceptance) GI-15 distinguish build, bundle, carrier
and installed proof. Collect Windows x64 MSVC, Ubuntu 22.04 build and 22.04/24.04
checks, and Alpine musl runner evidence. Check matching edge, service and desktop
assets, install scripts, npm, manual packages and Windows-only MCPB. Verify missing
asset and unsupported OS, architecture or libc refusal before mutation. Retain F
for headless L9 and unsupported L10. Keep L8b's loader refusal separate. No Mac
distribution claim. Record missing runner access explicitly.

### RR2

Finish [P9](../arch-2/P9.md#acceptance) and [P10](../arch-2/P10.md#acceptance)
(GI-12, GI-13). Run D on Windows and L1 to L4, plus applicable L7 and L8a checks.
Compare preview with install twice, doctor, controlled drift, repair, removal twice
and restoration. Reconcile fixture ownership, skips, redirected views, private
copies and partial failures with native results. Verify actual launcher, login,
host and client discovery, reload and connection without restarting the browser.
Review each changed dialect against writer and native goldens, tiles and guide.
Foreign resources must survive. Track physical Mac login, doctor and owned removal
separately until hardware is available.

### RR3

Finish [P7](../arch-2/P7.md#acceptance) GI-08. Display an inert script result
in an installed client that consumes text alone. Compare visible text, structured
facts, CLI, large-result omissions and goldens across the migrated families and
four revision fixtures. Check audit and diagnostics exclude the unique sentinel.
Record actual display separately from raw protocol captures.

### RR4

Finish [P6](../arch-2/P6.md#acceptance) and [P12](../arch-2/P12.md#acceptance)
(GI-04, GI-16, GI-17). Prioritize published service with candidate worker.
Reconcile all four [pairs](../arch-2/PAIRS.md) using identified bytes. Confirm
relay openings 4, 5 and 6 and the 3.0 release block. On Protocol 4 only an exact
`popup_protocol: 1` echo enables confirmation. Check missing or unknown responses,
reconnect, replacement, stale results, explicit reload and fallback. Preserve
ordinary work and workbench decisions without false popup success or replay.
Record which cases used installed peers and which used scripted ports.

### RR5

Finish [P11](../arch-2/P11.md#acceptance) GI-14. Run the
[fixed installation journey](../../../tests/fixed-installation-journey.mjs)
and real detached handoff on Windows, GNU and musl. Cover E on L1 to L4.
Overlap CLI and window attempts for same and different versions with delayed
children. Check invalid downloads, spawn failure, interrupted swap, failed
readiness, next-start recovery and conservative cleanup. Preserve live attempts,
foreign files, development protection and downgrade refusal. Verify exact running
images, one authority, status, doctor, connected browser and existing client
recovery and first successful task. A failed swap must never report success.

### RR6

[Bluefin](../arch-2/LINUX.md#bluefin-update-check-on-2026-12-28) did not prove
a Store upgrade. Record outgoing and incoming Store versions and browser process.
Distinguish migration from 3.0.0, which lacks the handler, from a later upgrade
whose outgoing worker has it. On a genuine available update verify active work
is protected, idle reload, reconnect, handoff and a fresh decision without browser
restart, manual toggling or replay. Record any required intervention. An explicit
unpacked reload cannot close this row. Keep unavailable transitions pending across
release decisions. Do not submit a build to create the prerequisite.

### RR7

Review evidence by candidate and target with [DC6](../desktop-compatibility/LEDGER.md#dc6).
List passes, defects, fixture-only coverage, missing hardware, external dependencies
and recovery options. Reconcile support wording before recommending a disposition
to the owner. Carry any pending Store observation forward explicitly. No publication.

## Run log and deviations

No new observations. Prior evidence remains in the [arch-2 ledger](../arch-2/LEDGER.md#finding-review).
