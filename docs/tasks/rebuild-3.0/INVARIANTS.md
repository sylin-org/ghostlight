# rebuild-3.0 -- platform and product invariants

Every item below is a hard-won physical, security, UX, or lifecycle invariant harvested from the
`0.8` -> `2.0.3` + `delight-2.1` corpus. None may regress during the 3.0 rebuild. Phase 4 cutover
requires every row to be proven by a contract test or executable journey.

## A. Process, Relay, and OS Security

1. **Never phone home (ADR-0028)**: `ghostlight` links zero network crates; `ghostlight-service`
   makes network requests only when a person invokes `ghostlight update` / About update check or
   configures a `managed://` policy URL.
2. **Headless-clean service (ADR-0199 D1/D21)**: `ghostlight-service` links zero GUI toolkits and
   zero async HTTP runtimes (`tokio`, `reqwest`, `hyper`, `socket2`).
3. **Network-free desktop shell (ADR-0199 D21)**: `ghostlight-desktop` links no network crate
   except `wry`'s `http` type crate and restricts WebView navigation to the single loopback
   workbench origin.
4. **Relay 4/5/6 backward-compatible upgrades**: `ghostlight-service` 3.0 accepts Relay 4, 5, and 6
   openings so already-running 2.0 MCP/browser edges reconnect across an in-place binary swap
   without dropping tabs or client sessions.
5. **Unforgeable OS peer identity**: Windows named pipes verify owner SID + peer PID + creation
   time (`win-peer` / `relay::os`); Linux verifies `SO_PEERCRED` UID + PID + `/proc` start time;
   macOS verifies `getpeereid` UID + `LOCAL_PEERPID` + `proc_pidinfo` start time + `proc_pidpath`.
   Client-claimed names never enter durable security or audit records (`provenance-journey.mjs`).
6. **Private file ACLs**: Audit logs, diagnostics, and state files are created with owner-only
   permissions (`0600`/`0700` on Unix; current-user SID DACL with bounded ACE/SID validation on
   Windows).
7. **Zero inherited handles & clean OS sign-out**: Detached service spawns inherit no stdio/pipe
   handles; every process listens for Windows end-session / Unix `SIGTERM`/`SIGHUP` and exits
   cleanly; `edge-parent-lifecycle.mjs` leaves zero orphans when parent dies with open stdin.
8. **Elevated-token refusal**: Release builds refuse to serve from an elevated Windows token; debug
   builds allow it only when `GHOSTLIGHT_TEST_ALLOW_ELEVATED=1` (`elevation-journey.mjs`).
9. **Process-lineage CLI continuity (ADR-0106)**: `caller.rs` climbs past Ghostlight hops and
   consecutive same-named shell stubs (`pwsh`, `cmd`, `bash`, MSYS) with PID-reuse start-time
   guards, or reads `GHOSTLIGHT_SESSION`, binding repeated CLI commands to one workspace.

## B. Authority, Step-Up Approval, and Audit

10. **Strict layered authority**: `managed > org > user` ceilings intersect capabilities (`read`,
    `action`, `write`, `execute`); `hosts.deny` overrides `hosts.allow` within a layer; wildcard
    `*.example.com` excludes bare `example.com`.
11. **Workbench loopback self-protection (ADR-0199)**: Ghostlight's own loopback control page is
    permanently refused for automation while other `localhost` / `127.0.0.1` ports follow ordinary
    policy.
12. **Ed25519 signed org bundles**: Managed bootstrap/refresh verifies Ed25519 signatures and
    enforces monotonic `sequence` numbers against rollback from stale cache.
13. **OS-enforced Step-Up `Verdict::Ask` (ADR-0209 D6)**: `ask` rules and credential fields pause in
    `ApprovalBroker` for an OS/desktop/popup human decision (*Allow once / Allow 15m / Deny*) and
    fail closed when unattended or denied.
14. **Human Pause & End Session interlock (ADR-0126)**: Pause holds/refuses browser effects
    reversibly; Stop/End Session is terminal, stops session queues (including `QuitReason::Replace`),
    and never replays uncertain in-flight work (`local-resilience-journey.mjs`).
15. **Content-free audit & truthful policy replay**: Audit records store observed host (never URL
    path/query), counts, dimensions, and `rebound` boolean -- never page text or field values.
    Policy preview/replay checks capability grants plus `browser.screenshots.enabled` and tab-close
    rules.

## C. Browser, CDP, and Document Seam

16. **Total `FrameTree` & ancestor inheritance (ADR-0207, ADR-0208)**: Every frame is accounted for;
    the gate admits only permitted documents; child `about:blank` and `about:srcdoc` inherit their
    nearest web-addressed ancestor's authority; `facts.coverage` reaches the model if and only if
    something was withheld.
17. **Bounded child-session setup & cancellable tab queues**: Hung OOP iframes time out cleanly
    without wedging `sessions` or leaking CDP sessions; per-caller cancellation/deadlines abort
    queued tab work cleanly.
18. **Navigation `loaderId` & pre-commit race safety**: `chrome.tabs.update({ url })` waits for URL
    change or navigation commit before accepting `status === "complete"`; world calls verify
    `loaderId` so mid-navigation context replacement never runs against the wrong document.
19. **Dialog awareness**: Open JS `alert`/`confirm`/`prompt`/`beforeunload` dialogs fail fast with
    `dialog_open` instead of hanging CDP evaluation, and `browser_dialog` reads/answers them.
20. **Kept tabs leave Ghostlight's group (ADR-0201)**: When a session ends with `preserve-tabs`,
    kept tabs ungroup so Chromium deletes idle tab groups instead of piling up saved groups; domain
    reuse adopts only Ghostlight-released tabs, never the user's personal tabs.
21. **Silent single-browser migration (ADR-0196)**: If a session's browser disconnects and exactly
    one browser is connected, the session moves to it silently ("it just works").
22. **Windows Store / `private_view` recovery**: When running inside a Store AppContainer or
    `private_view`, browser recovery chooses `Manual` instead of falsely reporting
    `native_host_unavailable`.
23. **Viewport-cropped DPR-accurate screenshots (ADR-0010, ADR-0194, ADR-0207)**: Screenshots hide
    Ghostlight's presentation overlay during capture, scale coordinates accurately across DPR, full
    page, target, and chained region views, and check binary screenshot permission.

## D. Page Runtime, Forms, and Agent Delight

24. **Isolated-world hygiene & deterministic LF asset hash**: The world runtime leaves only frozen
    `__ghostlightRuntime` in the `ghostlight` isolated world, never touches `window` in the main
    world except in explicit `browser_execute`, and hashes identically on CRLF and LF checkouts.
25. **Composed Shadow DOM & slotted traversal**: `read`, `inspect`, `find`, and hit-testing traverse
    open Shadow DOM and assigned `<slot>` boundaries (`closestAcrossBoundaries`), supporting subtree
    `root` across all scopes and `offset`/`total_chars` paging on `read`.
26. **Handle rebinding across SPA re-renders (ADR-0198 D17/D28)**: `target_` handles follow their
    control across framework re-renders when identity is proven (`rebound: true`) and offer
    actionable replacement/candidate handles when stale.
27. **Atomic pre-effect `browser_fill_form` + ARIA `combobox` choreography (ADR-0182, ADR-0209 D5)**:
    Multi-field fills validate every field before mutating the first, support `submit_target` and
    `submit_selector`, retain edits across controlled React inputs and `contenteditable` editors,
    and choreograph ARIA `role="combobox"` -> `role="option"` selection.
28. **Instant programmatic scroll & `prefers-reduced-motion` respect**: Every `scrollIntoView` /
    `scrollTo` uses `behavior: "instant"` so smooth CSS scrolling never races pointer clicks;
    `prefers-reduced-motion: reduce` disables infinite CSS animations without flashing.
29. **Fast-path bounded settlement (ADR-0171, ADR-0195)**: Already-quiet complete documents pay zero
    settle wait; finite animations and churning auxiliary iframes never hang commands past budget
    (`settlement-live-journey.mjs`).
30. **Universal dual MCP rendering + arrival digest (ADR-0209 D4/D5)**: Every MCP revision receives
    both prose + compact Markdown/handle facts in `content[0].text` (and `structuredContent` on
    `>= 2025-06-18`); `navigate` and page-transitioning `click`s include a bounded arrival digest.
31. **`browser_flow` continuity**: Defaults to 30 s budget, tracks newly opened tabs across steps,
    supports `"$prev"` and named step `flow_ref` pointers, preserves `status`/`effect`/`repeat_safe`
    on every step row, and maps `LocalInterlock` to `TabKept`.
32. **Full keyboard & honest waits**: `F1`--`F12`, `Insert`, named navigation keys, and chorded
    `strokes` (`"Control+a"`) dispatch trusted key events; `browser_wait` returns matched `target`
    handles on `selector_present` and succeeds honestly on `text_absent`/`target_absent`.

## E. Human Surfaces, CLI, and Identity

33. **Ergonomic CLI verbs + exit-code contract**: Both `ghostlight <verb> ...` shorthands and
    `ghostlight call <tool> [json]` return stable script exit codes (`0` succeeded, `1` usage, `2`
    blocked, `4` failed, `5` cancelled, `6` unknown), honor `--json` and `--help` cleanly on stdout,
    and run `open` on interactive TTY `npx ghostlight` with no args.
34. **Declarative non-destructive client config patching**: `agents.toml` patchers edit only
    Ghostlight's server entry in `json`, `jsonc`, and `toml` configs (including Windows Store
    `LocalCache` copies), preserving user comments and sibling keys.
35. **Workbench & Guardian Card identity**: Preserves the dark lantern visual language, live SSE
    updates without disk-scan storms, non-blocking worker-thread file dialogs, lossless Policy
    editor (`Allow` / `Ask` / `Deny`, `hosts.deny`, focus retention), `Ctrl+K` search, WCAG AA
    contrast, and the complete TCG Guardian About card.
