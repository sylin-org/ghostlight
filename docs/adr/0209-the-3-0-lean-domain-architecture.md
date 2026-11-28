# ADR-0209: The 3.0 lean domain architecture

Date: 2026-11-27. Status: Accepted by owner direction (2026-11-27: "I FULLY agree with everything.
Let's set a mandate: you're fully authorized to break and rebuild to create a solution that would
be the dream of any competent architect, delivering delight to all target users, human or agentic."
and "All agreed. Feel free to plan to move the working pieces into spaces (namespaces, folders,
etc.) where they make more sense. Let's draw an ADR containing all this, and prep for execution.").

Builds on ADR-0028 (never phone home), ADR-0140 (Apache-2.0 OR MIT), ADR-0184 (Chromium-only
browser offering), ADR-0199 (one service, thin shells), ADR-0204 (meaningful tests), ADR-0205
(friendly usage, strict authority), ADR-0207 (document seam), and ADR-0208 (delight-first
simplification). Supersedes the multi-layer internal adapter and untyped result-projection seams of
ADR-0103, ADR-0177, ADR-0185 (model-asserted credential flag as sole gate), ADR-0197 Decisions 14
and 25 (where Relay 6 adds macOS), and ADR-0198 Decisions 21 and 24 (summary-only text blocks on
newer MCP revisions).

## Context

Across releases 0.8 through 2.0.3, Ghostlight proved its core product thesis: controlled,
identity-bound agent automation inside the user's real authenticated Chromium browser, backed by a
resilient local Rust daemon, zero-drop relay connectors, and human runtime controls.

At the same time, evolutionary layering left roughly 138,000 lines of production code across four
accidental-complexity hotspots:

1. **Pass-through translation layers (`language/` 24k + `browser/` 21k + `work/` 9.4k LoC)**: One
   tool parameter crosses hand-written JSON Schema builders, value normalizers, manual decoders,
   `work` executors, a hypothetical "browser-family-agnostic physical adapter" (`browser/adapter`),
   `protocol4` wire mirrors, untyped `json!({})` fact bags, `Outcome` prose switches, and untyped
   JSON key-sniffing in `intake/mcp/lean.rs`.
2. **Imperative host-installer sprawl (`install/` 20.5k LoC)**: Supporting 22 MCP clients grew into
   37 Rust files of bespoke config/path/icon code instead of one declarative catalog plus generic
   surgical config patchers.
3. **Untyped JavaScript & duplicate extension UIs (`extension/` 15.5k + page assets 3.5k LoC)**:
   Page assets use custom `/*@include ...*/` text concatenation over closure-shared globals, wire
   contracts are pinned by regex-scraping tests (`golden.rs`), and `extension/setup.js` +
   `extension/options.js` duplicate surfaces the local workbench already serves.
4. **High-impact UX & platform gaps surfaced in live evaluation**:
   - **MCP `TextContent` blindness**: Omitting facts from `content[0].text` on MCP `>= 2025-06-18`
     blinds MCP hosts (including Antigravity) that surface `TextContent` to the model and drop
     `structuredContent` when `outputSchema` is absent.
   - **Two-turn blind navigation & ARIA widget friction**: `browser_navigate` forces an extra
     round-trip just to see what loaded, and `browser_fill_form` forces 4 manual turns on
     `<button role="combobox">` widgets.
   - **JSON-only CLI**: `ghostlight call <tool> '<json>'` under-serves shell-native coding agents
     that already benefit from `caller.rs` process-lineage session continuity.
   - **Binary policy without OS step-up approval**: Relying on model-passed
     `user_authorized_credentials: true` leaves credential entry and sensitive mutations exposed to
     indirect prompt injection instead of an OS-enforced human approval gate.
   - **macOS absence**: Windows and Linux are supported while macOS laptops lack a peer/manifest
     layer.

## Decisions

### 1. Workspace, directory, and process topology (5 crates, 3 executables, 1 browser workspace)

Keep the three load-bearing executables (`ghostlight`, `ghostlight-service`, `ghostlight-desktop`)
and reorganize the repository around true process and language boundaries:

- `crates/relay` (`ghostlight-relay` `6.0.0`, `RELAY = 6`): Adds `#[cfg(target_os = "macos")]` OS
  primitives (`getpeereid`, `LOCAL_PEERPID`, `proc_pidinfo`, `proc_pidpath`, detached
  `posix_spawn`) alongside Windows and Linux. Frame layout and openings remain wire-compatible with
  Relay 4 and 5; `ghostlight-service` accepts Relay 4, 5, and 6 openings so deployed `2.0.x` edges
  upgrade seamlessly in place.
- `crates/edge` (`ghostlight` `6.0.0`): Unchanged zero-decision MCP stdio relay, Chrome native
  messaging relay, and command hand-off; links no network or UI crate.
- `crates/win-peer` (`ghostlight-win-peer`): Audited Windows FFI for ACLs, process tokens, and
  shell shortcuts.
- `crates/service` (`ghostlight-service` `3.0.0`, replacing `crates/orchestrator` and absorbing
  single-consumer `crates/bridge` into `audit/diagnostics.rs`): Headless domain authority and
  loopback workbench; links no UI toolkit and no async runtime (`tokio`/`reqwest`/`hyper`).
- `crates/desktop` (`ghostlight-desktop` `3.0.0`): Thin native WebView window, system tray, OS
  notices, and native Step-Up approval prompt.
- `browser/`: Top-level workspace holding `browser/protocol/` (generated `protocol.d.ts`),
  `browser/page-runtime/` (isolated-world TypeScript), and `browser/extension/` (Manifest V3
  TypeScript).

### 2. Five bounded contexts inside `crates/service`

Replace horizontal pass-through layers with five inward-pointing bounded contexts:

1. `authority/`: Pure, browser-free governance domain (`Policy`, `SignedBundle`, `Grant`, `Origin`,
   `Capability`, `Verdict::{Allow, Ask, Deny}`, `Replay`).
2. `session/`: Plural domain aggregates (`Workspace`, `TabLease`, `HandleTable`, `PeerLineage`,
   `Interlock::{Active, Paused, Stopped}`, `ApprovalBroker`).
3. `chromium/`: Direct Protocol 4 browser port, `FrameTree` (total document inventory with ancestor
   inheritance for child `about:blank`/`about:srcdoc`), settlement coordination, and `protocol.d.ts`
   generation. The intermediate "browser-agnostic physical adapter" mirror layer is retired.
4. `ops/`: Vertical operation slices (`navigate`, `read`, `inspect`, `find`, `fill_form`, `flow`,
   etc.), the single-source `SchemaInput` / lenient deserialization engine, and typed `Facts`
   outputs.
5. `host/`: Declarative `agents.toml` client registry, three surgical config patchers (`json`,
   `jsonc`, `toml`), native-host registration, icon cache, and release updates.

`intake/` (MCP JSON-RPC session engine), `cli/` (human and agent CLI), `workbench/` (HTTP+SSE
read-model projection), and `audit/` (content-free JSONL audit + bounded diagnostics) sit as thin
application/infrastructure adapters around those five contexts.

### 3. Vertical operation slices, single-source `SchemaInput`, and typed `Facts`

Keep all 23 advertised MCP tool names (`browser_tabs`, `browser_navigate`, `browser_history`,
`browser_window`, `browser_read`, `browser_inspect`, `browser_find`, `browser_screenshot`,
`browser_click`, `browser_scroll`, `browser_hover`, `browser_fill_form`, `browser_type_text`,
`browser_press_key`, `browser_drag`, `browser_wait`, `browser_dialog`, `browser_upload`,
`browser_execute`, `browser_flow`, `browser_record`, `browser_diagnose`, `policy_explain`).

Each operation implements one `Operation` trait in `crates/service/src/ops/<tool>.rs`:

- **Single-source input**: One Rust `Input` type derives portable JSON Schema (root `type: "object"`,
  no client-blocking regexes on normalized fields) and CSS-style lenient deserialization
  (`"true"` -> `true`, `"2s"` -> `2000`, `"ctrl"` -> `Control`, bare `"example.com"` ->
  `https://example.com`), recording `Reading` (`adjusted`, `ignored`) automatically.
- **Typed output & retirement of `lean.rs`**: Each operation returns a strongly typed `Facts`
  struct (`#[serde(skip_serializing_if = ...)]`) implementing `RenderModelText` and
  `AuditProject`. Untyped `json!({})` bags and post-hoc JSON key-sniffing in `lean.rs` are retired.

### 4. Universal dual MCP rendering (`TextContent` + `structuredContent`)

Across every negotiated MCP protocol revision (`2024-11-05` through `2025-11-25` and later):

- `content[0].text` always carries the outcome sentence, actionable `next_steps` when non-empty,
  **and** a compact, token-dense Markdown/handle rendering of the operation's facts (for example,
  `[target_k1] textbox "Email" = "" (required)`, bounded `browser_read` text, tab listings, and
  `policy_explain` capability lines).
- On MCP `>= 2025-06-18`, `structuredContent` additionally carries the lean typed JSON envelope.

No MCP host that ignores `structuredContent` ever hides handles, page text, or policy explanations
from the model, and text-first hosts read control listings in ~60% fewer tokens than raw JSON.

### 5. Action-observation fusion, ARIA widget choreography, and redacted API diagnostics

- **Arrival & consequence digest**: `browser_navigate` (and `browser_click` calls that commit a new
  URL or open a dialog/modal) include a bounded arrival digest (title, landmarks, and up to 15
  primary controls with fresh `target_` handles) under `read` authority when permitted, with
  `digest: false` opt-out. When `action` is allowed without `read`, navigation/click still succeeds
  and omits the digest cleanly.
- **Native ARIA `combobox` / `listbox` choreography**: `browser_fill_form` handles ARIA
  `role="combobox"` controls (such as `<button role="combobox">`) inside the form transaction under
  `write` authority: open the trigger, resolve the matching `role="option"` in the controlled or
  active popup listbox, click it, and verify selection/closure.
- **Redacted `4xx`/`5xx` API failure previews**: `browser_diagnose` records HTTP status and a
  bounded (`<= 1,000` chars) response body preview on `4xx`/`5xx` `fetch`/XHR responses under
  `read` authority, while strictly stripping `Authorization`, `Cookie`, `Set-Cookie`, request
  credentials, and bearer tokens.

### 6. OS-enforced Step-Up approval (`Verdict::Ask`)

Upgrade policy schema to **Schema 5** (reading Schema 4 manifests losslessly):

- Capabilities and grants support three outcomes: `allow`, `ask`, and `deny` (`deny > ask > allow`
  within a layer; higher layers remain strict ceilings: `managed > org > user`).
- Credential fields (`password`, `one-time-code`, payment/autofill credential inputs) default to
  `Verdict::Ask` even under all-open authority unless an explicit policy rule says `deny` or
  `allow_unattended_credentials`.
- When an operation evaluates to `Verdict::Ask`, `session::ApprovalBroker` holds execution up to the
  request deadline (or a 60 s interactive approval floor when called interactively) and surfaces an
  OS-side approval card in `ghostlight-desktop` and the extension popup naming the verified agent,
  host, action summary, and three choices: **Allow once**, **Allow for session (15 min)**, or
  **Deny**. Prompt injection in page text cannot forge an OS-side human click. When no human UI
  surface is reachable, `Ask` fails closed with a clear refusal.

### 7. First-class human & agent CLI verbs and CLI skill

Add ergonomic CLI subcommands in `crates/service/src/cli/verbs.rs` alongside backward-compatible
`ghostlight call <tool> [json]`:

- `ghostlight nav <url> [--new-tab] [--tab <id>]`
- `ghostlight snap [--scope controls|structure|all|document] [--root <target>]`
- `ghostlight read [<target>] [--offset <n>] [--max-chars <n>] [--article]`
- `ghostlight find <text> [--root <target>]`
- `ghostlight click <target-or-name> [--role <role>] [--exact]`
- `ghostlight fill <field=value>... [--submit <target-or-name>]`
- `ghostlight type <target-or-name> <text> [--clear]`
- `ghostlight key <stroke>... [--target <id>]`
- `ghostlight wait [<text-or-duration>] [--condition <kind>] [--target <id>]`
- `ghostlight tabs [list|focus|close] [<tab>]`
- `ghostlight shot [<output-path>] [--target <id>] [--full-page]`

Every verb runs through the same `McpClient` + `caller::marker()` process-lineage session binding
(ADR-0106), governance, Step-Up approval, and audit log. Ship `skills/ghostlight-cli/SKILL.md` for
shell-native coding agents that want zero idle MCP schema overhead.

### 8. Strict TypeScript, generated `protocol.d.ts`, and `esbuild` bundling

- Add `typescript` and `esbuild` as repository `devDependencies` (zero runtime npm dependencies in
  published packages).
- `crates/service/src/chromium` exports `browser/protocol/protocol.d.ts` directly from the Rust
  Protocol 4 wire types; a guard test enforces zero drift.
- `browser/page-runtime/src/*.ts` compiles with `tsc --noEmit --strict` and bundles via `esbuild`
  into one deterministic LF-normalized world script hashed by `crates/service`.
- `browser/extension/src/*.ts` compiles with `tsc --noEmit --strict` and bundles into
  `browser/extension/dist/`.

### 9. Ultra-thin extension surface

Retire `extension/setup.js` and `extension/options.js`. The extension ships only:
1. The policy-free MV3 service worker (`worker.ts`: CDP sessions, frame lifecycle, tab groups,
   input dispatch, screenshot crop, diagnostics).
2. The offscreen GIF capture/encode document (`offscreen.ts`).
3. One compact `popup.ts` (~120 lines): connection/activity dot, Pause/Resume and End Session
   controls, inline Step-Up `Ask` approval card, and **"Open Ghostlight"** (which opens the
   service's loopback workbench).

### 10. Declarative `agents.toml` host installer

Replace bespoke per-client Rust installer modules with one embedded `crates/service/src/host/agents.toml`
catalog declaring each client's id, display name, OS config paths, Windows Store package family (if
applicable), format (`json`, `jsonc`, `toml`), server table path, and icon lookup hint, executed by
three surgical format patchers that preserve user comments and formatting.

### 11. macOS parity

Support `aarch64-apple-darwin` and `x86_64-apple-darwin` across `crates/relay` (`os/macos.rs`),
`crates/edge`, `crates/service` (`host` native-messaging paths under
`~/Library/Application Support/.../NativeMessagingHosts/`, `~/Library/LaunchAgents/`), and
`crates/desktop` (`tao` + `wry` WKWebView + macOS status-bar tray).

### 12. Archive tag, phased cutover, and test discipline

- Preserve the green 2.0.3 + `delight-2.1` commit (`649bf990`) at tag `archive/2.0-pre-3.0`.
- Execute the rebuild on `dev` under `docs/tasks/rebuild-3.0/` (`BOOTSTRAP.md`, `INVARIANTS.md`,
  `LEDGER.md`), delegating file-disjoint vertical slices to `Flash` workers and gating spine design,
  security boundaries, and cutover verification at `Pro` checkpoints.
- Keep `docs/public-status.json` at `2.0.3` until public release; stamp workspace source version
  `3.0.0` at cutover alongside `packaging/npm/package.json` and `packaging/mcpb/manifest.json`.
- Maintain `<= 400` high-signal Rust tests (under the 500 ceiling of ADR-0204), replacing mirror
  boilerplate tests with vertical-slice contract and physical-invariant tests.

## Consequences

- **~70% smaller codebase (~138k -> ~40k production lines)** with zero pass-through mirror layers:
  adding or evolving a browser capability touches one vertical slice in `ops/` and, when physical
  DOM behavior changes, one TypeScript module in `browser/page-runtime/`.
- **Every audience gains a step-change**:
  - **Agents (MCP & CLI)**: Full facts in `TextContent` on every MCP host, 1-turn `navigate` +
    digest, native ARIA `combobox` form fills, redacted `4xx`/`5xx` API context, and ergonomic CLI
    verbs at zero idle token cost.
  - **Humans & Enterprise Security**: Unforgeable OS-enforced Step-Up `Ask` approvals for sensitive
    actions and credentials, smaller extension attack surface, and macOS support alongside Windows
    and Linux.
  - **Contributors & Multi-Model Orchestration**: Strict TypeScript + single-source Rust `Operation`
    slices let parallel workers ship features safely behind compiler-checked boundaries.
