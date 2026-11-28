# rebuild-3.0 -- bootstrap

Ground rules for executing [ADR-0209](../../adr/0209-the-3-0-lean-domain-architecture.md) on `dev`.

## Safety net & branch rules

- Pre-rebuild working baseline (`2.0.3` + `delight-2.1`, live-verified on Windows) is pinned at
  local tag `archive/2.0-pre-3.0` (`649bf990`).
- Work exclusively on `dev` (only `main` and `dev` exist). Never touch `/private/`, `saps/`, or
  `local/`. Never push or publish externally without explicit owner instruction.
- Preserve the complete `docs/`, ADR corpus, `docs/trust/`, licenses, icons, and the TCG Guardian
  About card identity. Never delete historical records.

## Orchestration & quota discipline

- **`Pro` owns architecture, security seams, and phase gates**:
  - `crates/relay` v6 (`macos.rs`), `authority/`, `session/` (`ApprovalBroker`), `chromium/` port +
    `protocol.d.ts` generator, `ops/mod.rs` (`Operation` trait, `SchemaInput`, lenient serde, dual
    renderer), and final phase-gate reviews + live `dev-loop.ps1` deployment.
- **`Flash` (`run_workflow` with `model="flash"`) executes parallel vertical slices**:
  - Strictly disjoint file ownership per worker (never two workers editing the same file).
  - Workers do **not** run workspace-wide `cargo test` concurrently; one sequential integrator step
    per wave runs `tsc`, `esbuild`, `cargo fmt --check`, `cargo clippy -D warnings`, and tests in an
    isolated `CARGO_TARGET_DIR` (`.target-rebuild-3.0`).
  - Workflow Python scripts must use raw strings (`r"""..."""` + concatenation) rather than
    f-strings when prompts contain JSON braces.

## Target layout

- **Rust workspace (`Cargo.toml`)**:
  - `crates/relay` (`ghostlight-relay` `6.0.0`, `RELAY = 6`; accepts/speaks wire frames compatible
    with Relay 4 & 5; adds `os/macos.rs`)
  - `crates/edge` (`ghostlight` `6.0.0`)
  - `crates/win-peer` (`ghostlight-win-peer` `3.0.0`)
  - `crates/service` (`ghostlight-service` `3.0.0`: `authority`, `session`, `chromium`, `ops`,
    `host`, `intake`, `cli`, `workbench`, `audit`)
  - `crates/desktop` (`ghostlight-desktop` `3.0.0`)
- **Browser TypeScript workspace (`browser/`)**:
  - `browser/protocol/protocol.d.ts` (generated from `crates/service/src/chromium`)
  - `browser/page-runtime/src/*.ts` -> deterministic LF single-file world bundle
  - `browser/extension/src/*.ts` -> `browser/extension/dist/` (Manifest V3 worker, offscreen GIF,
    ~120-line popup)
- **Skills**:
  - `skills/ghostlight/SKILL.md` (MCP)
  - `skills/ghostlight-cli/SKILL.md` (CLI verbs)

## Guard & test discipline

- Pure ASCII across all code and docs (`pwsh -NoProfile -File scripts/check-repository-integrity.ps1`).
- Keep total workspace Rust `#[test]` count `<= 400` (enforced ceiling `500` in
  `tests/guards/test-budget.test.mjs`). As each new bounded context lands, retire the weaker mirror
  tests it supersedes in the same phase so the budget never overflows.
- Every invariant in [INVARIANTS.md](INVARIANTS.md) must have a passing test or executable journey
  before retiring `crates/orchestrator` and root `extension/` at Phase 4 cutover.
- Keep `docs/public-status.json` and `server.json` at `2.0.3` (published truth); update
  `Cargo.toml`, `packaging/npm/package.json`, and `packaging/mcpb/manifest.json` together to
  `3.0.0` at cutover so `scripts/check-public-surfaces.ps1` stays green.
