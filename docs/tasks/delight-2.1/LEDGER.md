# delight-2.1 -- ledger

Governed by [BOOTSTRAP.md](BOOTSTRAP.md) and
[ADR-0208](../../adr/0208-delight-first-simplification.md).

## RESUME HERE

- **State**: Wave 1 integrated and verified on `dev` (`463 / 500` Rust tests, 534 extension tests,
  275 page-asset tests, 16 guard tests, 211 workbench tests, integrity and public-surface checks
  green). Wave 2 next.
- **Wave 1 (Defects, Model & Human UX Delight, Extension Reliability, 1.x Retirement)**:
  - [x] **W1-A (`core-gov-docs`)**: Store container `Manual` recovery (`recovery.rs`), `win-peer`
        SID bounds (`private_file.rs`), `bridge` `Weak<Sink>` (`diagnostics.rs`), `replay_record()`
        screenshot/tab-close checks (`governance/mod.rs`, `inspection.rs`), `accept_bootstrap`
        sequence guard (`managed/mod.rs`), `QuitReason::Replace` queue stop (`service/quit.rs`),
        `timeout_ms: 0` & `READY_TIMEOUT_MS` fixes + `about:blank`/`srcdoc` child authority + honest
        absence waits (`work/{forms,documents}.rs`, `protocol4/{tree.rs, translate/tabs.rs}`).
  - [x] **W1-B (`page-assets`)**: `prefers-reduced-motion` strobe fix (`presentation-css.js`),
        `behavior: "instant"` on `scrollIntoView`, `<button role="combobox">` widget routing,
        subtree `root` support in `inspect`/`find`, `offset`/`total_chars` in `read_text`,
        slotted Shadow DOM `closestAcrossBoundaries`, `[contenteditable]` selector coverage, and
        subpixel scroll guard (`assets/content.js`, `sensor.js`).
  - [x] **W1-C (`model-language`)**: Schema & decoder delight (`catalog.rs`, `values.rs`,
        `decode.rs`, `operation.rs`, `tool.rs`), `browser_flow` 30s timeout + `$prev` + `flow_tab`
        + `LocalInterlock` `TabKept` cause (`work/flow.rs`, `language/{history,composition}.rs`),
        `F1`-`F12` + `Insert` + chorded strokes, `submit_selector`, `browser_wait` matched target &
        numeric text fix, `FilesUnreadable` per-problem copy & `left_out_step` fix (`outcome.rs`),
        `lean.rs` noise stripping, `SKILL.md` 2.0.3 refresh.
  - [x] **W1-D (`human-ux-install`)**: Retired 1.x `install/migration.rs` &
        `install/version_directories.rs` + legacy Firefox/dev shims; Windows async `pick_file`
        (`desktop/src/native.rs`) + bounded `shell.rs` ask; Policy editor `hosts.deny` preservation,
        monotonic rule IDs, stable `opened` keys, focus retention, remove confirm
        (`ui/lib/policy-view.js`, `ui/app.js`); `Ctrl+K` agent/session/deep-history/About fixes
        (`workbench/search.rs`, `ui/app.js`, `ui/lib/view.js`); lazy diagnostics in `Live::refresh`
        (`workbench/live.rs`); CLI `--json` & `--help` fixes (`cli/{diagnostics,parse,mod}.rs`);
        TTY `npx ghostlight` guard & `RESTORE_ROUTE` (`packaging/npm`, `packaging/mcpb`,
        `scripts/get.ps1`); About card contrast & screen-reader semantics + focus outlines
        (`ui/{index.html,styles.css,kit/kit.css}`).
  - [x] **W1-E (`extension`)**: Cancellable/bounded `sessions.js` `state.pending` & child setup,
        `tabs.js` URL pre-commit & `beforeunload` dialog awareness, event-driven `options.js` &
        `setup.js` (removing 1.5s `setInterval` worker keep-alive).
- **Wave 2 (Internal Modularity & Single-Owner Consolidation)**:
  - [ ] **W2-F (`language-modularity`)**: Split `language/outcome.rs` (`outcome`, `refusal`,
        `observed`) and unify `Refusal` metadata so one variant owns summary, next steps, audit, and
        flow cause.
  - [ ] **W2-G (`assets-and-workbench-split`)**: Split `assets/content.js` into focused included
        modules via `world.js` `/*@include*/`, and split `workbench/mod.rs` (`policy`, `browsers`,
        `controls`) and `protocol4/wire.rs`.
