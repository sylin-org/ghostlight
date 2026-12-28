# arch-2 execution ledger

## RESUME HERE

Started 2026-12-28 at 1b8f249a under accepted ADR-0211. Read [BOOTSTRAP](BOOTSTRAP.md) and
[ADR-0211](../../adr/0211-generic-invokers-specific-implementors.md) before starting.

P1's broker contract passed. P2 and P3 can now use it. P12 transport and target
checks are active. P6 needs P3, P5 and P12 proof before changing the package.
No change to publication or support claims.

## Package dependencies

Ready means no predecessor for the first slice. Waiting means a listed contract is
outstanding. Use active, blocked, verifying, done or deferred as work proceeds. Record
partial dependencies and decision gates below. A row reaches done when its linked
checklist and relevant checks have evidence. Record evidence by finding even when
two findings share a package.

| Package | Work | Findings | Requires | State | Owner |
| --- | --- | --- | --- | --- | --- |
| [P1](P1.md) | Share one approval broker | GI-02 | - | Done | Approval |
| [P2](P2.md) | Require assent for the live credential subject | GI-01 | P1 | Active | Approval |
| [P3](P3.md) | Reserve permanent decisions once | GI-03 | P1 | Active | Approval |
| [P4](P4.md) | Preserve progress in close and key sequences | GI-07 GI-18 | - | Active | Integration |
| [P5](P5.md) | Own tab selection and wakeups in session | GI-05 GI-06 | - | Active | Integration |
| [P6](P6.md) | Confirm handoff and popup outcomes | GI-04 GI-17 | P3 P5 P12 | Waiting | - |
| [P7](P7.md) | Keep typed results through rendering | GI-08 GI-09 | - | Active | Integration |
| [P8](P8.md) | Pilot common tabs input constraints | GI-10 | - | Active | Transport |
| [P9](P9.md) | Reconcile registration resources by intent | GI-12 | - | Active | Host |
| [P10](P10.md) | Make roster data effective | GI-13 | P9 | Waiting | - |
| [P11](P11.md) | Protect detached update attempts | GI-14 | - | Active | Host |
| [P12](P12.md) | Prove target, writer and wire contracts | GI-11 GI-15 GI-16 | - | Active | Transport and integration |
| [P13](P13.md) | Bind control observation in assembly | GI-19 | - | Active | Integration |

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
| L9 | Ubuntu and Debian | F, separate no-display records | Unrun |
| L10 | Debian i686 | F, unsupported selector only | Unrun |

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

2026-12-28. P12 GI-16. Baseline worker, relay openings and simulated peer pairs
settled D7 before the P6 worker change. See [compatibility evidence](PAIRS.md).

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
