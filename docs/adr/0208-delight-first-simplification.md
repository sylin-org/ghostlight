# ADR-0208: Delight-first simplification across schemas, documents, and installation

Date: 2026-11-27. Status: Accepted by owner direction (2026-11-27: "1 - Include. 2 - keep. 3 - I
want you to understand that this is an ideal moment to truly evaluate if there's any value in some
of the bureaucracy in place. everything is up for grabs. break-and-rebuild is welcome. User (human
or otherwise) delight is the objective. 4 - retire. 5 - up to you - same concerns as 3.").

Amends ADR-0158 Decision 4 (absence waits over partial pages), ADR-0197 (retires the 1.x break
migration now that 2.0 is established), ADR-0198 (subtree control discovery, form submission
selectors, function keys, and flow defaults), ADR-0200 Decision 16 (authorizes packaged extension
updates for the next release), ADR-0205 Decision 7 (removes client-side schema blocks that reject
accepted inputs before Ghostlight sees them), and resolves the deferred document questions of
ADR-0207. Keeps Relay 5 (`crates/relay` and `crates/edge`) unchanged.

## Context

After shipping 2.0.0 through 2.0.3, a holistic audit of the live tree surfaced two classes of
friction:

1. **Concrete defects across the four parts**: uncancelled per-tab lifecycle promises and child
   iframe setup hangs in the extension (`sessions.js`, `tabs.js`), 1.5 s polling loops in
   `options.js` and `setup.js`, false `native_host_unavailable` failures when `ghostlight-service`
   runs inside a Windows Store container (`recovery.rs`), a `prefers-reduced-motion` infinite
   flashing bug in `presentation-css.js`, missing `behavior: "instant"` on `scrollIntoView` calls
   in `content.js`, Policy editor data loss (`hosts.deny` dropped on edit, duplicate grant ids,
   focus loss), policy `replay()` skipping screenshot and tab-close settings, synchronous Win32 file
   dialogs freezing the `tao` event loop (`desktop/src/native.rs`), `Ctrl+K` search dead-ends, CLI
   `--json` / `--help` bugs, and hot-path disk scans in `workbench/live.rs`.
2. **Self-inflicted bureaucracy**: places where Ghostlight's own schemas, document gates, output
   envelopes, or legacy migration scaffolding get in the way of a person or an agent without adding
   real safety:
   - `catalog.json` rejects inputs client-side (`^https?://` on `url`, strict `button` and
     `modifiers` enums, required `expect.condition`) that `language/values.rs` explicitly accepts,
     and `"default": "controls"` on `browser_inspect.scope` causes default-filling clients to erase
     `root`.
   - Child `about:blank` and `about:srcdoc` frames (standard in rich-text editors, sandboxes, and
     UI frameworks) are marked unaddressable even though HTML binds them to their embedding
     document's origin, causing false `unbounded_work` and `subject_unreachable` refusals and
     polluting coverage counts.
   - `text_absent` and `target_absent` waits fail closed whenever an unrelated third-party iframe
     was not read (`doubt_absence`), turning normal spinner/modal waits into timeouts instead of
     succeeding over the readable page with an honest coverage note.
   - `browser_flow` defaults to an 8 s timeout (shorter than a single form fill), discards step
     `Reading` notes, and maps `LocalInterlock` (`Preserve Ghostlight tabs`) to a non-existent
     human attention prompt.
   - Nearly 3,000 lines of pre-2.0 (`1.x`) installation migration and directory retirement remain
     on every install and doctor path long after the three reachable 1.x installations moved on.

## Decisions

### 1. Packaged extension fixes are in scope; Relay 5 stays frozen

- Packaged `extension/` files are updated to bound and cancel tab/child-session lifecycle waits on
  request cancellation, fix pre-commit URL readiness and `beforeunload` dialog races in `tabs.js`,
  and replace 1.5 s `setInterval` polling in `options.js` and `setup.js` with event-driven updates.
  `tests/golden/extension-2.0.0.files.sha256` is regenerated for the next Chrome Web Store
  submission at the owner's release gate.
- `crates/relay` and `crates/edge` remain frozen at `RELAY = 5`.

### 2. Schemas welcome what the decoder understands

- `catalog.json` never blocks a call shape that `language/values.rs` normalizes cleanly:
  - `browser_navigate.url` drops `format: "uri"` and `pattern: "^https?://"` so schemeless
    addresses (`localhost:3000`, `example.com`) pass validating clients and gain their scheme in
    `values.rs`.
  - `browser_inspect.scope` drops `"default": "controls"` from JSON Schema (keeping the default in
    prose and decoder) so default-filling clients never overwrite an inferred scope.
  - `button` and `modifiers` accept ecosystem aliases (`left`, `right`, `ctrl`, `cmd`, `opt`, any
    case) without client-side enum rejection, and nested `selector` / `fields[]` objects go through
    the same case and boolean normalization as top-level fields.
  - `expect` makes `condition` optional in schema to match `values.rs` inference, and observation
    tools do not fail strict clients on harmless extra arguments.
- High-friction workflow gaps are closed directly:
  - `browser_inspect` (`controls` and `all`) and `browser_find` accept `root` to scope handle
    discovery to a subtree (dialog, form, table row).
  - `browser_fill_form` accepts a semantic `submit_selector` (or `submit_target`), and `<button
    role="combobox">` / `role="listbox"` widgets route to widget guidance rather than plain button
    guidance.
  - `browser_press_key` supports `F1` through `F12`, `Insert`, and chorded `strokes`
    (`["ctrl+a", "Backspace"]`).
  - `browser_read` supports `offset` for long documents, reports `total_chars` when truncated, and
    gives actionable `next_steps` on truncation.
  - `browser_wait` returns the matched `target` handle on `selector_present` and only treats bare
    numbers or unit-suffixed strings (`"2s"`, `"500ms"`) as `duration`, never plain numeric text
    like `{"value": "2026"}`.
  - `browser_flow` defaults `timeout_ms` to `30000`, normalizes step inputs before tab inheritance
    while preserving step `Reading` facts, supports `"$prev"` in `flow_ref.step`, tracks `flow_tab`
    across `new_tab` / `focus` / `close`, and treats `LocalInterlock` as an operational kept-tab
    refusal rather than a human attention wait.
  - `intake/mcp/lean.rs` strips zero-valued counters, null optional slots, and duplicated step
    status fields from `browser_flow` and sibling tool envelopes.

### 3. Same-origin `about:blank` / `srcdoc` child frames and honest absence waits

- A child frame (`parent.is_some()`) at `about:blank` or `about:srcdoc` (including fragment
  variants) is addressable by the adapter when reachable and inherits the authority of its nearest
  web-addressed ancestor document in the tab's frame tree. A top-level `about:blank` tab remains
  `NoWebDocument`.
- Under a policy that admits every document (`permits_any_document`), point and focus actions skip
  extra pre-input document-routing round-trips while Ghostlight's own loopback workbench ceiling
  (`OwnOrigin` + `X-Frame-Options: DENY` + `frame-ancestors 'none'`) remains enforced everywhere.
- `text_absent` and `target_absent` waits succeed when the text or target is absent across all
  inspected documents; when `coverage.limited()` holds, the result succeeds with the standard
  coverage qualification (`facts.coverage` and qualified summary) rather than failing the wait as
  unsatisfied.

### 4. Retire pre-2.0 (`1.x`) installation migration

- `crates/orchestrator/src/install/migration.rs`, `install/version_directories.rs`, retired
  development relay markers, retired Firefox host cleanup, and 1.x MCP relay inspection shims are
  retired from `dev`. `deployment install`, `install`, `uninstall`, and `doctor` operate directly
  on the 2.0 home layout (`~/.ghostlight`).
- Internal god-modules (`language/outcome.rs`, `assets/content.js`, `workbench/mod.rs`,
  `cli/setup.rs`, `protocol4/wire.rs`, `browser/mod.rs`) are split along clean internal module
  seams within the existing six-crate workspace, unifying `Refusal` descriptors and tool parameter
  metadata so one fact has one owner.
