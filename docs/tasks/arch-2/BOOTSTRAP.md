# arch-2 implementation bootstrap

Closed 2026-12-28. See the [disposition and follow-ups](LEDGER.md#integration-and-close).
The original execution instructions below are historical.

This batch turns the
[assessment](../../research/generic-invokers-specific-implementors.md) into 13 packages
under [ADR-0211](../../adr/0211-generic-invokers-specific-implementors.md).
The [ledger](LEDGER.md) owns dependencies, claims, progress and evidence. Package files
hold the acceptance criteria. Preparation alone starts no implementation or deployment.

## Start a slice

1. Read [AGENTS.md](../../../AGENTS.md), [MEMORY](../../MEMORY.md), the opening of
   [STATUS](../../STATUS.md), the ADR, the selected package and its findings in assessment
   section 3. Review sections 4, 6, 8 and 9 for parity, ownership, tests and migration.
   Read [INTENT](../../1.0/INTENT.md), [LANGUAGE](../../1.0/LANGUAGE.md),
   [ARCHITECTURE](../../1.0/ARCHITECTURE.md), [ACCEPTANCE](../../1.0/ACCEPTANCE.md)
   and applicable [ADRs](../../adr/README.md). Read [DEV-LOOP](../../DEV-LOOP.md)
   before any build, run or deployment.
2. Confirm the canonical checkout and `dev` with `git rev-parse --show-toplevel`,
   `git status --short --branch` and `git rev-parse HEAD`. Compare with the assessment
   baseline `1b8f249a`. Locate symbols and fixtures again. Service paths in package
   files are relative to `crates/service/src/` unless qualified. Keep unrelated edits
   intact. No extra worktree, branch or access to private or machine-local notes.
3. Select a ready row. Claim it in the ledger with owner, scope and baseline before
   overlapping work. Record a failing invariant or missing proof first, then make the
   smallest green change, remove the displaced path and run the package checks.
   A race that cannot be reproduced needs an explanation and a deterministic invariant
   test. Keep unverified hypotheses labeled.
4. In the same signed-off conventional commit as each implementation slice, update
   the ledger with checks, evidence, remaining cases and next action. Stage only owned
   paths. Update relevant contracts and reviewed fixtures with the change. Keep STATUS
   for batch start, scope changes and closure. No push, merge, publication, version
   bump or store submission follows from this plan.

## Dependencies and decisions

Hard predecessors are in the ledger. Start P1 for approval correctness and P12 for
compatibility and lab discovery. P4, P5 and P11 are independent correctness work.
P7 and P8 can proceed separately. P9 precedes P10 so the roster feeds one inventory.
P13 is optional. Never infer that package numbers prescribe execution order.

- P1 unblocks P2 and P3. P3 proves both handler results. P6 proves actual popup delivery.
  P5 proves local transitions. P12 proves feasible peer behavior with fixtures. Neither
  needs the final P6 worker. P6 requires all three. Integrate P2 before final credential
  UI acceptance. P12's inventory and selection checks precede target claims. The final
  integrated desktop run belongs to batch close, outside P12's prerequisites.
- Coordinate edits to `ops/mod.rs` (P1, P4, P5, P7), session (P1, P3, P5),
  tabs (P4, P5, P8), service assembly (P1, P13), Chromium and worker (P6, P12,
  P13), and deployment (P9, P11). Serialize changes to the same symbol, generated file
  or installed environment. A dependency-free row grants no concurrent write ownership.
- ADR-0211 was accepted on 2026-12-28. D1 covers deadline and credential grammar
  (P2), and independent policy edits after reservation (P3). D2 covers queue policy
  (P5) and confirmation order (P6). D3 fixes the kept-tab example (P4). P12 must
  record the mixed-pair decision under D7 before P6 changes packaged behavior. Existing
  compatible fixes, tests and discovery can proceed independently when execution starts.
- A package can use a verified prerequisite slice when only unrelated native evidence
  remains on its predecessor. Record the exact supplied contract and outstanding proof.
  Never waive a missing dependency by marking an unfinished package done.

| Producer | Evidence needed by the next package |
| --- | --- |
| P1 for P2 and P3 | Assembled broker identity, scoped release and sibling isolation pass before changing prompt classification or reservation. |
| P3 for P6 | Both ingress handlers expose the same typed decision result, including save failure and cancellation. |
| P5 for P6 | Session tests establish the exact recipient, browser life, wait consumption and preference transitions. |
| P12 for P6 | Baseline and simulated pairs, explicit writer outcomes and the recorded compatibility decision precede packaged changes. |
| P9 for P10 | The resource inventory can trace one resolved client path through preview, write, reinspection and removal on each fixture OS. |

## Checks selected by changed surface

Apply the current AGENTS checks. Keep [ADR-0204](../../adr/0204-meaningful-tests.md)'s
500 Rust test ceiling. Extend tables or replace weaker cases. Use deterministic barriers,
controlled clocks and condition waits. Assert state, side effects and reported result.
Preserve the four MCP revisions, relay openings, Protocol 4 tolerance, storage and
policy compatibility, audit redaction and the ordinary all-open path.

| Surface | Verification |
| --- | --- |
| Rust | `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, touched crate tests, workspace tests for relay, win-peer or manifests. Check OS-gated callers on Windows and Linux. Run `node --test tests/guards/test-budget.test.mjs`. |
| Edge, relay, manifests or goldens | `node --test tests/guards/connectors.test.mjs`. Review regenerated catalog, result, writer, tile and roster fixtures where affected. Use the update switches in AGENTS only for intentional changes. |
| Browser | `node scripts/build-browser.mjs`, `npx --prefix browser tsc -p browser/tsconfig.json --noEmit`, `npm --prefix browser/extension test`. For page assets add `node --test "browser/page-runtime/tests/*.test.js"` and service tests. Check unexercised JS with `node --check`. |
| Packaged worker | Follow [ADR-0200](../../adr/0200-the-install-journey.md) D16 and later amendments. Review actual ZIP contents and regenerate the package hash record for intentional changes. Run `node --test tests/guards/extension-freeze.test.mjs`. Staged store changes require the owner's release decision. |
| Processes and native behavior | Use fresh `GHOSTLIGHT_BIN_DIR` for isolated process journeys on test machines or CI only. Run applicable process, fixed-installation, live and settlement journeys. Installed journeys use the real home's bin and normally running browser. Follow [Linux acceptance](LINUX.md), Windows desktop checks and applicable physical Mac checks. |
| Text | `pwsh -NoProfile -File scripts/check-repository-integrity.ps1` including new files, then `git diff --check`. Keep ASCII and valid links. |

## Handoff and closure

Record pass, failure, blocked or unrun separately. Include a sanitized evidence reference
for each completed criterion. Recheck dependent slices after changes to shared behavior.
If a check fails, preserve evidence, stop the affected slice and leave an actionable
resume point. Revert only the responsible code when needed. Never erase policy, replay
effects, seize a tab, blindly prune staging or downgrade an installation to recover.

Close with one integrated revision, all mandatory criteria and applicable native proof,
paired compatibility results and [Linux rows](LINUX.md) accounted for. Review the 19
finding outcomes individually. List missing proof, any explicitly deferred work and
unsupported targets. A deferral is never a pass. Reconcile active docs and STATUS.
Release decisions remain separate.
