# delight-2.1 -- ledger

Governed by [BOOTSTRAP.md](BOOTSTRAP.md) and
[ADR-0208](../../adr/0208-delight-first-simplification.md).

## RESUME HERE

- **State**: Closed and deployed live on `dev` (2026-11-27). Wave 1 and Wave 2 are landed,
  deployed in place via `scripts/dev-loop.ps1`, and verified live (`463 / 500` Rust tests, 534
  extension tests, 275 page-asset tests, 16 guard tests, 211 workbench tests, 7 isolated process
  and surface journeys, `tests/live-journey.mjs` across all 23 tools on live Chrome, and all 8
  `delight-2.1` live browser checks green). Live deployment caught and fixed `lean.rs` stripping
  `status`/`effect`/`repeat_safe` from completed `browser_flow` step rows and updated stale
  `recording_` handle references in `tests/live-journey.mjs` and `tests/installed-journey.mjs`.
  Packaged `extension/` files changed (`extension/lib/sessions.js`,
  `extension/lib/primitives.js`, `extension/lib/tabs.js`, `extension/options.js`,
  `extension/setup.js`); `tests/golden/extension-2.0.0.files.sha256` is regenerated for the next
  Chrome Web Store submission. `crates/relay` and `crates/edge` stay untouched at relay protocol 5.
- **Wave 1 (Defects, Model & Human UX Delight, Extension Reliability, 1.x Retirement)**:
  - [x] **W1-A (`core-gov-docs`)** (`b210f829`, `d41ffdea`): Store container and `private_view`
        `Manual` recovery (`recovery.rs`), `win-peer` SID bounds (`private_file.rs`), `bridge`
        `Weak<Sink>` (`diagnostics.rs`), `replay_record()` screenshot/tab-close checks
        (`governance/mod.rs`, `inspection.rs`), `accept_bootstrap` sequence guard (`managed/mod.rs`),
        `QuitReason::Replace` queue stop (`service/quit.rs`), `timeout_ms: 0` & `READY_TIMEOUT_MS`
        fixes + `about:blank`/`srcdoc` child authority inheritance + honest absence waits
        (`work/{forms,documents}.rs`, `protocol4/{tree.rs, translate/tabs.rs}`).
  - [x] **W1-B (`page-assets`)** (`d41ffdea`): `prefers-reduced-motion` strobe fix
        (`presentation-css.js`), `behavior: "instant"` on `scrollIntoView`, `<button role="combobox">`
        widget routing, subtree `root` support in `inspect`/`find`, `offset`/`total_chars` in
        `read_text`, slotted Shadow DOM `closestAcrossBoundaries`, `[contenteditable]` selector
        coverage, and subpixel scroll guard (`assets/`).
  - [x] **W1-C (`model-language`)** (`d41ffdea`): Schema & decoder alignment (`catalog.rs`,
        `values.rs`, `decode.rs`, `operation.rs`, `tool.rs`), `browser_flow` 30s timeout + `$prev` +
        `flow_tab` + `LocalInterlock` `TabKept` cause (`work/flow.rs`,
        `language/{history,composition}.rs`), `F1`-`F12` + `Insert` + chorded strokes,
        `submit_selector`, `browser_wait` matched target & numeric text fix, `FilesUnreadable`
        per-problem copy & `left_out_step` fix (`outcome.rs`), `lean.rs` envelope diet, `SKILL.md`
        refresh.
  - [x] **W1-D (`human-ux-install`)** (`6bf28ede`, `3bf91b34`): Retired 1.x `install/migration.rs` &
        `install/version_directories.rs` + legacy Firefox/dev shims; Windows worker-thread `pick_file`
        (`desktop/src/native.rs`) + bounded `shell.rs` ask + `<button>` stop action + zoom hotkeys;
        Policy editor `hosts.deny` preservation, monotonic rule IDs, stable `opened` keys, focus
        retention, remove confirm (`ui/lib/policy-view.js`, `ui/app.js`); `Ctrl+K`
        agent/session/deep-history/About fixes (`workbench/search.rs`, `ui/app.js`, `ui/lib/view.js`);
        cached diagnostics in `Live::refresh` (`workbench/live.rs`); CLI `--json` & `--help` fixes
        (`cli/{diagnostics,parse,mod}.rs`); TTY `npx ghostlight` guard & `RESTORE_ROUTE`
        (`packaging/npm`, `packaging/mcpb`, `scripts/get.ps1`); About card contrast & screen-reader
        semantics + focus outlines (`ui/{index.html,styles.css,kit/kit.css}`).
  - [x] **W1-E (`extension`)** (`f961b431`): Cancellable/bounded `sessions.js` `state.pending` &
        child setup (`primitives.js`), `tabs.js` URL pre-commit & `beforeunload` dialog awareness,
        event-driven `options.js` & `setup.js` (removing 1.5s `setInterval` worker keep-alive).
- **Wave 2 (Internal Modularity & Single-Owner Consolidation)**:
  - [x] **W2-F (`language-modularity`)** (`a095c85b`): Split `language/outcome.rs` (4,064 to 1,442
        lines) into `outcome/{observed,workspace_reason,refusal,tests}.rs`.
  - [x] **W2-G (`assets-and-workbench-split`)** (`226248ed`, `52d2b416`): Split `assets/content.js`
        (2,974 to 609 lines) into `content-{semantics,identity,forms}.js` + table-driven `HANDLERS`
        dispatch pinned in `golden.rs` and `content.test.js`; split `workbench/mod.rs` into
        `workbench/{policy,controls}.rs` and `protocol4/wire.rs` into
        `wire/{frames,primitives,mirrors}.rs`; moved recording helpers into `work/recording.rs`,
        deduplicated `ApplicationExecutor::describe_targets` in `work/mod.rs`, and removed the
        duplicate `StaleTab` authorization call in `work/navigation.rs`.
