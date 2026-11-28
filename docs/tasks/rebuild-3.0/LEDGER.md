# rebuild-3.0 -- ledger

Governed by [BOOTSTRAP.md](BOOTSTRAP.md), [INVARIANTS.md](INVARIANTS.md), and
[ADR-0209](../../adr/0209-the-3-0-lean-domain-architecture.md).

## RESUME HERE

- **State**: Phases 0, 1, 2, and 3 complete on `dev` (2026-11-27). Baseline `649bf990` is tagged at
  `archive/2.0-pre-3.0`; 5-crate Rust layout (`crates/service`), Relay 6 (`os/macos.rs`), Policy
  Schema 5 (`Verdict::Ask` + `ApprovalBroker`), unified `browser/` strict TypeScript workspace,
  arrival digests, and 11 first-class CLI verbs + `skills/ghostlight-cli/SKILL.md` are green.
  Next: Phase 4 (`agents.toml` host layer + Step-Up workbench/policy UI) and Phase 5 (`3.0.0`
  cutover + live Chrome proof).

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
- [x] **P4-A (`declarative-host-installer`, `Flash`)**: `crates/service/src/install/harness/agents.toml` +
      surgical `json`/`jsonc`/`toml` patchers + Windows/Linux/macOS native-host & `LaunchAgents`
      registrations + icon cache + release update/restore.
- [x] **P4-B (`workbench-and-desktop-step-up`, `Flash`)**: Bind `workbench/` + `crates/desktop`
      (including macOS tray/WKWebView cfg) to `crates/service`; add `Allow / Ask / Deny` in Policy
      editor and live Step-Up `Ask` approval prompt in `ghostlight-desktop` + workbench UI while
      preserving the Guardian About card and visual tokens.
- [ ] **P4-C (`atomic-cutover-and-live-gate`, `Pro`)**:
      - Swap workspace `Cargo.toml` to `crates/service` (retiring `crates/orchestrator`,
        `crates/bridge`, and root `extension/`), stamp source/npm/mcpb version `3.0.0`, and
        regenerate catalog/agent/extension goldens.
      - Verify every row of [INVARIANTS.md](INVARIANTS.md): `cargo fmt`, `cargo clippy -D warnings`,
        `cargo test --workspace` (`<= 400` tests), `tsc --strict`, guard suites, process/CLI/surface
        journeys, `dev-loop.ps1` in-place deploy from 2.0.3, `live-journey.mjs` (all 23 tools), and
        live CLI verb + Step-Up `Ask` acceptance.
