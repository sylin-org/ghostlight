# arch-2 execution ledger

## RESUME HERE

Started 2026-12-28 at 1b8f249a under accepted ADR-0211. Read [BOOTSTRAP](BOOTSTRAP.md) and
[ADR-0211](../../adr/0211-generic-invokers-specific-implementors.md) before starting.

P1 supplied the shared broker. P3, P5 and P12 supplied the handler, session and
mixed-peer contracts for P6. Check the integrated worker and service together next.
The host changes have GNU process proof. Installed, musl and physical desktop checks
remain open. No change to publication.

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
| [P6](P6.md) | Confirm handoff and popup outcomes | GI-04 GI-17 | P3 P5 P12 | Active | Transport |
| [P7](P7.md) | Keep typed results through rendering | GI-08 GI-09 | - | Active | Integration |
| [P8](P8.md) | Pilot common tabs input constraints | GI-10 | - | Verifying | Transport |
| [P9](P9.md) | Reconcile registration resources by intent | GI-12 | - | Verifying | Host |
| [P10](P10.md) | Make roster data effective | GI-13 | P9 | Verifying | Host |
| [P11](P11.md) | Protect detached update attempts | GI-14 | - | Verifying | Host |
| [P12](P12.md) | Prove target, writer and wire contracts | GI-11 GI-15 GI-16 | - | Verifying | Transport and integration |
| [P13](P13.md) | Bind control observation in assembly | GI-19 | - | Verifying | Integration |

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
| L1 | CachyOS Plasma 6.8 | A B C D E | Unrun |
| L2 | Alpine Plasma 6.6 | A B C D E, musl | Unrun |
| L3 | Bluefin GNOME 51 | A B C D E, host deployment | Unrun |
| L4 | Void Xfce 4.20 | A B C D E, X11 | Unrun |
| L5 | Omarchy Hyprland | A B C, recovery | Unrun |
| L6 | Debian labwc | A B C, recovery | Unrun |
| L7 | Pop!_OS COSMIC | Prerequisites and available journeys | Unrun |
| L8a | Guix System | Loader and native registration, applicable journeys | Unrun |
| L8b | NixOS | Loader and native registration, applicable journeys | Unrun |
| L9 | Ubuntu and Debian | F, separate no-display records | F passed on each (GNU host slice). |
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

## Integration and close

- [ ] Reconcile every linked GI checklist with implementation and evidence. List any
  deferrals separately, including P13 if skipped. Remove displaced paths.
- [ ] Record integrated revision, target hashes, cross-OS checks and golden review.
- [ ] Verify P2 with P3 and P6 on both approval surfaces. Verify P4 with P5 and P6
  through scoped waits, flow selection and partial close. Verify P7 and P8 parity.
- [ ] Exercise the P12 pair matrix with P6 candidate bytes, reload and update in place.
  Confirm release-block behavior and legacy relay openings.
- [ ] Verify P9, P10 and P11 on installed Windows and Linux. Record Mac evidence or its
  absence separately. Complete the required Linux comparison and log all coverage gaps.
- [ ] Review active contracts, support wording, residual risk and recovery. Update
  STATUS and this resume block. No release action implied.
