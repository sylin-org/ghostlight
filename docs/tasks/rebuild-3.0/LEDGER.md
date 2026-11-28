# rebuild-3.0 -- ledger

Governed by [BOOTSTRAP.md](BOOTSTRAP.md), [INVARIANTS.md](INVARIANTS.md), and
[ADR-0209](../../adr/0209-the-3-0-lean-domain-architecture.md).

## RESUME HERE

- **State**: `rebuild-3.0` + Deep Structural Pass (`deep-3.0`, `ADR-0209`) complete, deployed, and
  live-proven on `dev` at `3.0.0` (2026-11-27). Recovery tags: `archive/2.0-pre-3.0` (`649bf990`)
  and `archive/3.0-functional-baseline` (`89c177ab`).
  - **Wave A**: Converted 100% of `browser/page-runtime/src/*.ts` (`5,413` LoC) and
    `browser/extension/src/**/*.ts` (`12,376` LoC) to `strict: true` TypeScript; deleted all root
    JS files in `browser/page-runtime/` and retired custom `/*@include*/` preprocessing.
  - **Wave B**: Physically reorganized `crates/service/src/` into `authority/`, `session/`,
    `chromium/` (flattened), `ops/`, `host/`, and `audit/diagnostics/`; removed fake `pub use`
    aliases in `lib.rs`; deleted the 656-line hardcoded `ROSTER` table in `host/harness/roster.rs`
    so `host/harness/agents.toml` is the 100% single source of truth.
  - **Wave C**: Consolidated `work/` into `ops/`, extracted all 23 vertical `ops/<tool>.rs` slices
    with strongly typed `#[derive(Serialize)]` `Facts` structs, and retired all tool-specific JSON
    key-sniffing in `intake/mcp/lean.rs`.
  - **Wave D**: Reconciled `AGENTS.md`, `docs/1.0/ARCHITECTURE.md`, `docs/1.0/ACCEPTANCE.md`, and
    `docs/STATUS.md`; passed all static, unit, guard, public-surface, integrity, and process
    journeys; deployed in place to `~/.ghostlight/bin` via `scripts/dev-loop.ps1` and verified
    `tests/live-journey.mjs` (`15/15` suites across all 23 tools) against live Chrome.

---

## Phases & Work Packages

### Phase 0 -- Safety Net, Invariant Matrix & ADR-0209 (`Pro`)
- [x] **P0-1**: Create local tag `archive/2.0-pre-3.0` at green commit `649bf990`.
- [x] **P0-2**: Author and index [ADR-0209](../../adr/0209-the-3-0-lean-domain-architecture.md).
- [x] **P0-3**: Author [BOOTSTRAP.md](BOOTSTRAP.md), [INVARIANTS.md](INVARIANTS.md), and this ledger;
      update `docs/tasks/README.md` and `docs/STATUS.md`.

### Phase 1 -- Relay 6 (macOS) & Clean `crates/service` Domain Spine (`Pro` kernel + `Flash` tests)
- [x] **P1-A (`relay-v6-macos`, `Pro`)**: Bump `crates/relay` and `crates/edge` to `6.0.0`
      (`RELAY = 6`); add `crates/relay/src/os/macos.rs` (`getpeereid`, `LOCAL_PEERPID`,
      `proc_pidinfo`, `proc_pidpath`, detached `posix_spawn`); update `connectors.test.mjs` goldens
      if needed while keeping wire compatibility with Relay 4 and 5 openings.
- [x] **P1-B (`service-spine-authority-session`, `Pro` + `Flash`)**: Scaffold `crates/service`
      (`ghostlight-service` library core alongside existing `orchestrator` prior to cutover, keeping
      test budget under ceiling):
      - `authority/`: Schema 5 (`Allow | Ask | Deny`, lossless Schema 4 reader), Ed25519 signed org
        bundles, `Origin` matcher, `Replay`.
      - `session/`: `Workspace`, `TabLease`, `HandleTable`, `PeerLineage`, `Interlock`, and
        `ApprovalBroker` (blocking `Ask` requests on interactive human decision with bounded
        timeout).
      - `audit/`: Content-free JSONL audit + bounded `diagnostics.rs` (absorbing `crates/bridge`).
- [x] **P1-C (`chromium-port-and-ops-kernel`, `Pro`)**:
      - `chromium/`: Direct Protocol 4 wire types, total `FrameTree` (with `about:blank`/`srcdoc`
        inheritance), settlement budgets, and deterministic `browser/protocol/protocol.d.ts`
        exporter + guard test.
      - `ops/mod.rs`: `Operation` trait, single-source `SchemaInput` + CSS-style lenient serde
        helpers (`Reading`), typed `Facts` + `DualRender` (`TextContent` Markdown/handle digest +
        `structuredContent` lean JSON).

### Phase 2 -- Unified `browser/` Strict TypeScript Workspace (`Flash` parallel lanes, `Pro` gate)
- [x] **P2-A (`browser-toolchain`, `Pro`)**: Add root `browser/package.json` + `tsconfig.json`
      (`typescript`, `esbuild` devDependencies only) + `scripts/build-browser.mjs` producing
      deterministic LF world bundle and MV3 `browser/extension/dist/`.
- [x] **P2-B (`page-runtime-ts`, `Flash` parallel)**: Port and upgrade isolated-world runtime in
      `browser/page-runtime/src/`:
      - `semantics.ts` & `settle.ts` (Shadow DOM, `<slot>`, fast-path sensor, instant scroll)
      - `identity.ts` (locators, `rebound`, repeat disambiguation)
      - `forms.ts` & `widgets.ts` (atomic preflight, controlled inputs, `contenteditable`, native
        ARIA `role="combobox"` / `role="listbox"` choreography)
      - `overlay.ts` (passive feedback, `prefers-reduced-motion`, screenshot hide)
- [x] **P2-C (`extension-ts`, `Flash` parallel)**: Build lean MV3 extension in
      `browser/extension/src/` (~3.5k LoC vs 15.5k):
      - `worker.ts`, `cdp.ts` (bounded child setup, cancellable tab queues, `loaderId` guards,
        redacted `4xx`/`5xx` body capture for `diagnose`), `tabs.ts` (ungroup kept tabs, pre-commit
        URL guard), `offscreen.ts` (GIF encoder), and `popup.ts` (~120-line status, Pause/Stop,
        inline Step-Up `Ask` approval card, and "Open Ghostlight" button; no `setup.js`/`options.js`).

### Phase 3 -- Vertical `ops/` Slices, Dual MCP Intake & First-Class CLI Verbs (`Flash` max fan-out)
- [x] **P3-A (`ops-navigation-and-observation`, `Flash`)**: `tabs.rs`, `navigate.rs` (+ inline
      arrival digest), `history.rs`, `window.rs`, `read.rs` (+ `offset`/`total_chars`),
      `inspect.rs` (+ subtree `root`), `find.rs` (+ subtree `root`), `screenshot.rs`, `wait.rs`
      (+ matched `target` & honest absence waits).
- [x] **P3-B (`ops-actions-forms-and-flow`, `Flash`)**: `click.rs` (+ navigation/dialog consequence
      digest), `hover.rs`, `scroll.rs`, `drag.rs`, `fill_form.rs` (+ `submit_selector` & ARIA
      `combobox`), `type_text.rs`, `press_key.rs` (+ `F1`--`F12`, `Insert`, chorded `strokes`),
      `dialog.rs`, `upload.rs`, `execute.rs`, `flow.rs` (+ 30 s budget, `"$prev"`, `flow_tab`),
      `record.rs`, `diagnose.rs` (+ redacted `4xx`/`5xx` body preview), `policy_explain.rs`.
- [x] **P3-C (`mcp-intake-and-cli-verbs`, `Flash`)**:
      - `intake/`: MCP session engine (Relay 4/5/6 resume tokens, standby seating, universal dual
        `TextContent` + `structuredContent` output).
      - `cli/`: Ergonomic verbs (`nav`, `snap`, `read`, `find`, `click`, `fill`, `type`, `key`,
        `wait`, `tabs`, `shot`) + `call`/`status`/`doctor`/`diagnostics`/`install`/`update`/`open`
        over `caller.rs` lineage; author `skills/ghostlight-cli/SKILL.md` and refresh
        `skills/ghostlight/SKILL.md`.

### Phase 4 -- Declarative `agents.toml`, Step-Up Workbench UI, Cutover & Live Proof (`Flash` + `Pro`)
- [x] **P4-A (`declarative-host-installer`, `Flash`)**: `crates/service/src/host/harness/agents.toml` +
      surgical `json`/`jsonc`/`toml` patchers + Windows/Linux/macOS native-host & `LaunchAgents`
      registrations + icon cache + release update/restore.
- [x] **P4-B (`workbench-and-desktop-step-up`, `Flash`)**: Bind `workbench/` + `crates/desktop`
      (including macOS tray/WKWebView cfg) to `crates/service`; add `Allow / Ask / Deny` in Policy
      editor and live Step-Up `Ask` approval prompt in `ghostlight-desktop` + workbench UI while
      preserving the Guardian About card and visual tokens.
- [x] **P4-C (`atomic-cutover-and-live-gate`, `Pro`)**:
      - Swapped workspace `Cargo.toml` to `crates/service` (retiring `crates/orchestrator`,
        `crates/bridge`, and root `extension/`), stamped source/npm/mcpb/extension version `3.0.0`,
        updated plugin manifests to `ghostlight@3`, and regenerated catalog/protocol/extension
        goldens.
      - Verified `cargo fmt`, `cargo clippy -D warnings` (0 warnings), `cargo test --workspace`
        (`479 <= 500` tests), `tsc -p browser/tsconfig.json --noEmit`, page-runtime/extension/npm/workbench
        JS suites, 16/16 guard checks, `check-public-surfaces.ps1`, `check-repository-integrity.ps1`,
        and all 6 repo-local `.tmp/journeys` process/CLI/surface/resilience/provenance/lifecycle
        journeys. Ready for in-place `scripts/dev-loop.ps1` + `tests/live-journey.mjs` upon owner
        go-ahead for `~/.ghostlight/bin`.
