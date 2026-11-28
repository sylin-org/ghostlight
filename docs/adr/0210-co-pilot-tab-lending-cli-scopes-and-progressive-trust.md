# ADR-0210: Co-pilot tab lending, named CLI scopes, progressive trust, and live verification skill

- **Status:** Accepted (by owner direction 2026-11-27; amends [ADR-0164](0164-govern-only-ghostlight-work.md), [ADR-0198](0198-agent-experience.md) Decision 28 amendment of 2026-10-18, and [ADR-0209](0209-the-3-0-lean-domain-architecture.md) Decisions 6 and 7)
- **Date:** 2026-11-27

## Context

Ghostlight is designed not as an unattended headless scraper, but as the visible, stateful agentic
capability beside the user in their real authenticated Chromium browser. Automated scripts and CLI
workflows that emit commands for control or capture under the user's command are welcome when they
operate inside a clear, user-chosen scope rather than acting as stateless scrapers.

With the 3.0 lean domain architecture (`ADR-0209`) verified and running live, four capabilities
turn that co-presence philosophy into everyday workflow leverage:

1. **Human-initiated tab lending and reactive wake.** Under `ADR-0164`, an agent can never claim
   or inspect a tab the person opened on their own. That boundary protects human privacy, yet in
   practice the person often navigates past SSO, MFA, or deep application state and wants to say
   "take over this tab". Today the agent must open a duplicate tab and re-navigate. Moreover, if
   an MCP agent or CLI helper can sleep on a zero-CPU blocking wait until the person clicks "Hand
   this tab to Ghostlight" in Chrome, a physical browser gesture can wake the agent directly onto
   the shared page.
2. **Named user scopes for stateful CLI automation and audit attribution.** `ADR-0209` introduced
   first-class CLI verbs (`ghostlight nav`, `snap`, `click`, `fill`, ...) bound to caller process
   lineage (`SessionMarker::Process`) or `GHOSTLIGHT_SESSION`. User-commanded scripts need an
   ergonomic `--session <name>` flag across verbs and `ghostlight call`, isolated tab groups per
   scope, explicit `ghostlight tabs close-all` cleanup, and first-class `session_scope`
   attribution in `audit.jsonl` and the Workbench.
3. **"Little Snitch" progressive trust policy flow.** Most users stay in `All Open` because
   writing a policy from scratch feels heavy, even though Schema 5 (`Verdict::Ask`) and
   `ApprovalBroker` already exist. Offering a 1-click **Co-Pilot Guardrails** starter preset in
   the Workbench alongside **Always allow** (`ApprovalChoice::AlwaysAllow`) on Step-Up `Ask`
   banners lets users adopt guardrails in one click and progressively teach Ghostlight which sites
   they trust for writes and script execution.
4. **Live UI verification and zero-copy PR replay skill.** Coding agents already have arrival
   digests, redacted `4xx`/`5xx` body previews (`browser_diagnose`), and extension-side memory
   GIF export (`browser_record` -> `browser_upload` page target, `ADR-0109`), yet lack a focused
   skill teaching them to verify `localhost` changes and attach visual proof to pull requests.

## Decisions

### Decision 1: Human-initiated tab lending and `await_shared` wake listener

1. **Human-only gesture at the extension boundary.** Lending an existing browser tab is initiated
   exclusively by a physical human click in the Ghostlight extension popup (**Hand this tab to
   Ghostlight**, choosing a session when multiple workspaces are open). No MCP tool, CLI flag, or
   page script can lend an unmanaged tab (`ADR-0164` remains intact for agent-initiated calls).
   Only `http:` and `https:` tabs that are not Ghostlight's own loopback workbench may be lent.
2. **Adoption and workspace binding.** On click, the extension places the tab under managed
   custody in the target workspace's `<ghost> ...` tab group and emits `Event::TabShared` over
   Protocol 4 (`tab_id`, `url`, `title`, `readiness`, optional `workspace`). `WorkspaceStore`
   binds the physical tab into the target workspace (or, when no workspace is open yet or none was
   named among several without a waiter, holds a bounded pending handoff in that browser for the
   next workspace or `await_shared` waiter to claim).
3. **Preferred shared tab default (amending `ADR-0198` Decision 28).** Lending a tab records that
   `TabHandle` as the workspace's `preferred_tab`. While `preferred_tab` remains confirmed in the
   workspace, a call that omits `tab` selects `preferred_tab` instead of failing with
   `AmbiguousTab` even if the session previously opened other tabs, until the agent explicitly
   focuses or opens another tab or closes the shared tab. Saying "inspect the tab I just handed
   you" works on the first call without handle plumbing.
4. **Zero-polling wake (`await_shared` / `--wait-shared`).** `browser_tabs` gains
   `action: "await_shared"` (and `ghostlight tabs wait` / `ghostlight tabs --wait-shared` on the
   CLI). If the workspace already has an unclaimed human-lent tab (since the last `await_shared`
   or lending gesture), it returns immediately; otherwise it blocks on a `Condvar` inside
   `WorkspaceStore` (respecting `timeout_ms` and cancellation, zero polling) until the user lends
   a tab in Chrome, then returns the `tab_` handle, URL, title, and a bounded arrival digest when
   read authority permits.

### Decision 2: Named CLI scopes (`--session <name>`) and durable scope attribution

1. **Universal `--session <name>` CLI flag.** All 11 top-level browser verbs and `ghostlight call`
   accept `--session <name>` (and `--session=<name>`, taking precedence over `GHOSTLIGHT_SESSION`).
   `<name>` is validated as a bounded ASCII scope slug (`1..=64` characters in
   `[A-Za-z0-9._-]`) before connecting.
2. **Scoped workspace, tab group, and teardown.** A named CLI scope opens a dedicated workspace
   keyed by `SessionMarker::Declared { key }`. Its opener names the scope (`Command line (<name>)`
   when no catalog agent app owns the peer, or `<Agent> (<name>)` when one does), giving each
   named CLI workflow its own Chrome tab group (`<ghost> Command line (<name>)`) and Workbench
   session line. `browser_tabs` gains `action: "close_all"` (`ghostlight tabs close-all`) to
   close every controlled tab in the caller's own session cleanly when a scoped script finishes.
3. **Content-free audit attribution.** `Attribution` in `provenance.rs` gains
   `#[serde(default, skip_serializing_if = "Option::is_none")] pub session_scope: Option<String>`,
   populated only from validated `[A-Za-z0-9._-]` declared scopes (never from free-form claims or
   file paths). Ordinary sessions omit the field so existing audit schemas and goldens stay
   unchanged; scoped CLI sessions record `"session_scope": "<name>"` on every `AuditRecord`.

### Decision 3: Progressive trust (`AlwaysAllow` and Co-Pilot Guardrails preset)

1. **`ApprovalChoice::AlwaysAllow` (`always_allow`).** Step-Up `Ask` prompts in both the Workbench
   `#approval-banner` and the Extension Popup offer **Always allow on `<host>`** alongside
   **Allow once**, **Allow 15m**, and **Deny** whenever:
   - the request is not credential entry (`!is_credential` -- credentials never auto-persist),
   - `host` is a valid `HostPattern` (`HostPattern::parse(&host).is_some()`),
   - Ghostlight owns a writable user policy path (`UserLayerSource::Workbench`), and
   - no managed organization layer denies or forces `Ask` for those capabilities on `host`.
   Choosing `AlwaysAllow` atomically updates the user's Schema 5 policy via `GovernanceFacade`
   (adding or updating an exact-host grant ahead of broader wildcards so `req.capabilities` move
   into `allowed` and out of `ask` for `req.host`), refreshes live authority immediately, and
   resolves the pending `ApprovalBroker` gate so the held invocation proceeds without retry.
2. **Live Protocol 4 popup parity.** Protocol 4 adds `Outbound::PopupContext` (pushing current
   pending step-up approval metadata and active session summaries to connected extensions whenever
   approvals or sessions change) and `Event::ApprovalDecided` / `Event::TabShared`, unifying the
   extension popup and the desktop Workbench on the single `ApprovalBroker` and `WorkspaceStore`.
3. **1-click "Co-Pilot Guardrails" starter preset.** The Workbench Policy surface offers a 1-click
   **Apply Co-Pilot Guardrails** preset (authored in Rust as canonical Schema 5 JSON and applied
   through `PUT /api/policy/user` with `If-Match`):
   - `local-dev`: `hosts.allow: ["localhost", "127.0.0.1", "*.localhost"]`,
     `allowed: ["read", "action", "write", "execute"]`.
   - `web-co-pilot`: `hosts.allow: ["*"]`, `allowed: ["read", "action"]`,
     `ask: ["write", "execute"]`.

### Decision 4: Live UI verification and PR replay skill (`ghostlight-verify`)

Add `skills/ghostlight-verify/SKILL.md` (and mirror it into
`packaging/plugin/ghostlight/skills/ghostlight-verify/SKILL.md`, cross-referenced from
`skills/ghostlight/SKILL.md` and `skills/ghostlight-cli/SKILL.md`) guiding coding agents through:
1. Opening/reloading `localhost` dev servers and verifying semantic structure via arrival digests.
2. Checking `browser_diagnose` (`source: "both"`, `detail: "problems"`) for console exceptions and
   redacted `4xx`/`5xx` response previews.
3. Recording short visual proof with `browser_record` (`start` -> interaction -> `save` with
   `target` pointing at a GitHub/Linear/Jira file input) so the GIF attaches inside the browser
   with zero base64 bytes crossing MCP.

### Decision 5: macOS Apple Silicon CI vs. physical hardware roadmap boundary

Automated macOS build, unit, guard, and headless Relay 6 checks target GitHub Actions `macos-15`
Apple Silicon runners (real Apple hardware compliant with the macOS SLA). Interactive validation
of `NSStatusItem` menu-bar rendering, `WKWebView` workbench behavior, Arc/Brave/Dia browser
profiles, and Developer ID signing/notarization is tracked as a physical Apple Silicon hardware
follow-up (refurbished or used M-series Mac) rather than third-party macOS emulation.
