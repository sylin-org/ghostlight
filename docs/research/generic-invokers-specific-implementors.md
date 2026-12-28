# Generic invokers, specific implementors

Architectural assessment of Ghostlight 3.0.0 on `dev`, commit
`1b8f249a245380ac30197176b6a6bf2675981db1`. Local `main` pointed to the same commit.
The release candidate came from `3640c4da`. This review uses the later tree, including its
publication records. All changes below are proposals. No architectural decision is adopted here.

[1. Executive assessment](#1-executive-assessment) |
[2. Architecture and traces](#2-current-architecture) |
[3. Findings](#3-findings-register) |
[4. Parity](#4-behavioral-parity-matrices) |
[5. Duplication and change cost](#5-duplication-and-consolidation-opportunities) |
[6. Target](#6-proposed-target-architecture) |
[7. Alternatives](#7-architectural-decisions-and-alternatives) |
[8. Enforcement](#8-testing-and-enforcement-strategy) |
[9. Roadmap](#9-prioritized-migration-roadmap) |
[10. Preserve](#10-areas-that-should-remain-unchanged) |
[11. Limits](#11-open-questions-and-limitations)

## 1. Executive assessment

Keep the modular service and its three executable roles. Ghostlight already has the right place
to decide what an agent may do in a person's visible, authenticated browser. MCP and the CLI
converge before the browser acts. A flow runs the same operations under one authority snapshot.
The extension can see the live document, focus, debugger and tab group. Moving those mechanisms
out of Chromium would make the evidence behind a decision worse.

The main weakness is **who owns the end of an operation**. New features often reuse the first
half of a working path, then independently decide when work is complete. Three examples matter
immediately.

- A credential classification reaches form filling and typing but does not reach the production
  approval request as a credential. Workspace release and the live prompt also use different
  brokers. The accepted human approval contract needs a single owner from classification through
  expiry (GI-01 to GI-03).
- The extension can report a tab handed over when the selected workspace no longer exists. The
  service separately decides whether anyone received it. Focus, buffered handoffs and cancellation
  have different completion rules too (GI-04 to GI-06).
- Closing several tabs loses earlier confirmed effects on some later failures. A text-only MCP
  client can also lose the principal result of a successful script. The service already knows the
  truth in both cases. Key sequences also drop earlier receipt evidence (GI-07, GI-08, GI-18).

The second concentration of risk is installation. The installer selects binaries centrally but
several callers enumerate the system changes separately. A macOS LaunchAgent has install and
remove methods, yet removal is absent from the CLI journey. Two update callers also share a
staging directory without sharing ownership through installer handoff (GI-12 to GI-15).

**Start with ownership.** Make one broker responsible for a human decision, one workspace responsible
for accepting a handoff, and one effect calculation responsible for partial progress. Then
strengthen the existing typed operation and host boundaries. A framework for interchangeable
browser engines would leave all three defects in place. Incremental repairs are practical because
the authority, lease, effect vocabulary, test doubles and delivery seams already exist.

## 2. Current architecture

### Reading the evidence

Paths beginning with a service module are relative to [crates/service/src](../../crates/service/src).
`E/`, `R/`, `D/` and `W/` mean [edge](../../crates/edge/src), [relay](../../crates/relay/src),
[desktop](../../crates/desktop/src) and [win-peer](../../crates/win-peer/src) source.
`X/` means [extension TypeScript](../../browser/extension/src), `P/` means
[page runtime](../../browser/page-runtime/src), and `C/` means
[chromium/protocol4](../../crates/service/src/chromium/protocol4). Other paths start at the
repository root. Numbers after paths are one-based lines at the assessed commit.

The [agent guide](../../AGENTS.md), [memory](../MEMORY.md), [status](../STATUS.md),
[contribution guide](../../CONTRIBUTING.md), [development loop](../DEV-LOOP.md),
[intent](../1.0/INTENT.md), [language](../1.0/LANGUAGE.md), [architecture](../1.0/ARCHITECTURE.md)
and [acceptance](../1.0/ACCEPTANCE.md) set the context. [SPEC](../SPEC.md) is a historical
rationale. The [decision index](../adr/README.md) records amendments. In particular,
[ADR-0209](../adr/0209-the-3-0-lean-domain-architecture.md) and
[ADR-0210](../adr/0210-co-pilot-tab-lending-cli-scopes-and-progressive-trust.md) establish the
3.0 direction. Where they differ from source, both are identified. A proposal that changes an
accepted decision needs an amendment before implementation.

### Processes and dependencies

```text
MCP host --stdio--> ghostlight mcp -------------------+
CLI --> ghostlight --> service command --> McpClient -+-- local relay --> service
Chrome --> native host ghostlight <-------------------+                    |
   ^                                                                      |
   | native messaging                                      loopback HTTP + SSE
   v                                                                      |
MV3 worker <--> popup / offscreen document              desktop webview or browser
   |                                                   desktop also uses relay
   +--> Chrome APIs / CDP / injected isolated world / explicit main-world evaluation

Rust build dependencies (selected)
  edge ---------> relay <--------- desktop (+ tao, wry, tray)
                    |
                    |
                  service ----------> win-peer (Windows helpers as configured)
                    |
                    +-- language / ops / session / authority / chromium
                    +-- host / audit / workbench / intake / cli / service runtime
                    +-- embedded world.bundle.js <--- page-runtime TypeScript

  Rust wire declarations + generator --> protocol.d.ts --> both TS source trees
  extension TS --> packaged JS, assets and manifest --> browser store artifact
```

The lower diagram groups roles. Cargo manifests determine target-specific edges. The desktop
does not link the service. The edge knows framing, routes, correlation and recovery, with no tool
catalog. `R/route.rs:46`, `E/main.rs:87-149`, `intake/listener.rs:93-156` and
`service/connections.rs:98-211` separate routing, opening judgment and role execution.
Windows uses named pipes and process/token helpers. Linux and macOS share the Unix endpoint
and session modules. Peer credentials and process creation vary by OS (`R/endpoint.rs:35-41`,
`R/endpoint/linux.rs:17-98`, `R/os/mod.rs:42-64`, `R/os/macos.rs:125-158`,
`W/token.rs`, `W/private_file.rs`). No independent hardware backend was found. Display,
input, screen geometry, webview, tray, codecs and browser processes are the relevant native
dependencies.

```text
opened connection + observed peer + declared channel
  -> intake::mcp -> PreparedInvocation -> bounded queue / independent controls
  -> ApplicationExecutor -> workspace lease when required + published authority
  -> operation -> admission / document scope / browser selection
  -> BrowserPort -> protocol4::Link -> typed primitive -> extension handler
  <- correlated receipt + observed effect + document evidence
  -> workspace transition -> Terminal -> complete_terminal
       +--> presentation events / diagnostics / audit -> workbench history
       +--> InvocationResult -> MCP blocks -> client or CLI rendering
```

Composition happens in `service/mod.rs:323-455,532-573`. OS ownership precedes publication.
`service/lock.rs:25` and `service/lifetime.rs:56-74,147-180` distinguish a live authority from
a socket, an intentional quit from a restart, and admitted work from new arrivals.
`service/quit.rs:74-177` and `service/mod.rs:666-702` coordinate drain, session end and worker
lifetime. A shell can disappear independently. The system is thread-based, with locks, condition
variables, bounded admission and per-connection writers. Network I/O includes loopback UI,
configured managed policy and explicitly initiated release checks. No new background network
activity belongs in this design.

### Ownership inventory

Each row separates invocation and product decision, permission and feasibility, execution and
state, verification and failure, then disposal and communication. The table includes non-mutating paths too.

| Domain | Caller and decision | Permission and support | Performer and state | Validation and failure | Cleanup and outcome |
|---|---|---|---|---|---|
| Service lifetime | Edge, shell or CLI requests a start. Service judges reason and lock | Relay OS peer, opening revision, elevation and quit gates | Runtime owns listener, drain, worker threads, ready marker | Opening judgment and readiness deadline. Refuse or wait boundedly | Quit seals sessions, joins workers and releases lock. Goodbye and status explain the end |
| MCP and CLI | Host sends JSON-RPC. Verbs translate arguments. Service seats sessions | Revision, channel, tool visibility and queue permits | McpSession owns request IDs. Stream holds resume state. CLI owns its output file | Decode, duplicate ID, size, cancellation and exit status | Stream drains or releases. Edge returns lines. CLI writes text, JSON or capture |
| Identity and custody | Intake supplies peer observation and claim. Store selects owner | Process or declared scope, browser binding, tab ownership, current generation | WorkspaceStore holds plural sessions, handles, views, snapshots, images and recording references | Confirm pending tabs by life or URL evidence. Refuse stale or ambiguous selection | Lease drop wakes contenders. Release worker clears diagnostics and settles kept tabs. Audit retains bounded attribution |
| Governance | Executor requests a snapshot. Human edits or managed refresher republish inputs | Strict manifest, signed organization material, ceilings, RAWX, channel and runtime controls | GovernanceFacade and managed cache own effective inputs. Broker owns prompts in principle | Validate before publication. Refuse invalid authority, missing assent or stale policy edits | Refresh, expire and clear grants. Explanation, preview, policy history and refusal evidence |
| Operations and flows | Executor chooses one decoded arm. Parent selects child order | Capability map, admission, audit health, subject and document checks | Operation owns intent. Per-frame findings and lease track observations | Match physical receipt, subject, landing and expectation. Preserve unknown effects | One completion per started frame, separate preparation entry. Language supplies outcome and next steps |
| Chromium transport | Routing chooses profile. Link chooses primitive sequence | Protocol 4 hello, liveness, scope, writer-time admission | Port owns connection generations, waiters and heartbeat. Worker owns CDP attachments | Correlation, frame tree, typed receipt and effect class. Retire disconnected line | Forget pending correlation, cancel exact work, detach owned resources. Report physical facts |
| DOM and input | Translator requests observation, edit or bounded wait | Service admits documents. Runtime checks live identity, widget support and focus | Isolated world resolves DOM and retains local references. Worker sends browser input | Recheck subject and retained edit. Report stale, unsupported, timeout or partial change | Release exact operation state. Outcome stays in service |
| Capture, files and diagnostics | Screenshot, recording, upload and diagnose slices select destination | Binary capture permission, source read, destination write, size and browser support | Extension buffers frames, network entries and GIF work. Service owns handles and delivery intent | Verify view, tab, destination and limits. Omit unavailable or unadmitted material | Stop, discard, expire, clear on release. Rich content travels separately from history |
| Audit and visual feedback | Completion emits a closed event and retained facts | Governance controls metadata, availability requirement and names | Recorder owns private JSONL and gap state. Reactor owns per-invocation decoration | Storage error qualifies result independently of browser effect | Probe on recovery, record gap, finish decoration. Window and diagnostics receive bounded projections |
| Workbench and desktop | Human invokes HTTP acts, popup intents or tray commands | Control, Watch or Closed context, act availability and current state | Facade owns projections and streams. Shell owns native window, tray and timers | Check context, request, policy tag, stream and instance. Reconnect shell separately | Drop subscriptions, reset stale views, close window or quit intentionally. Popup synchronization is weaker |
| Client and native registration | CLI, setup page or deployment selects scope | Roster, dialect, package support, private view and file ownership | HarnessRegistry and NativeHostRegistry inspect and edit. Platform components own OS writes | Reinspect files or registration. Preserve foreign entries, explain manual setup | Remove only owned material, retain backups as specified. CLI and setup render evidence |
| Package and update | Shell scripts, npm, MCPB or explicit UI/CLI update select payload | Target, channel, version, compatibility and checksums | Carrier stages images. Deployment locks fixed home, swaps siblings and reconciles | Wait for fresh service before recording installation. Surface registration failures | Clean staging and old images within owner scope. Installer reports readiness separately from launch |
| Build and distribution | CI and release workflows compose published artifacts | Locked dependencies, target matrix, contract and custody gates | Cargo, esbuild, packaging scripts, plugin manifests, skills, site and registry metadata | Golden interactions, clean generated diff, checksums, installed journeys and release records | CI artifacts and release custody stay separate from installed state. External publication requires owner action |

### Constraints that shape the design

- Relay 6 accepts openings 4, 5 and 6. Desktop opening checks the build. MCP initializes
  2024-11-05, 2025-03-26, 2025-06-18 or 2025-11-25. Discovery has its own 2026-07-28 constant
  (`intake/opening.rs:201`, `intake/mcp.rs:49-69`). A matching relay, a Protocol 4 hello and
  a compatible release block are three different facts.
- Relay frames cap at 8 MiB, held input at 4 MiB and 30 s, reconnect backoff at 500 ms to
  30 s (`R/lib.rs:45-64`). The browser vocabulary separately caps direct frames at 786432
  bytes, chunks at 524288 bytes and transfers at 8 MiB (`X/lib/protocol.ts:112-127`).
  The port heartbeat uses 20 s intervals and a 45 s timeout (`chromium/mod.rs:47-50`).
- Admission budgets include 16 handshakes, 64 sessions, 32 work and 8 control slots per
  session, 16 MiB per session, 64 MiB service and a separate 8 MiB control budget
  (`service/admission.rs:13-26`). Permits last through completion. The ordinary timeout is
  8 s, range 100 ms to 30 s. Fill and recording default to 30 s (`language/bounds.rs:19-27`).
  A flow's 100000-byte step result budget limits display. Full envelopes remain available for
  references (`ops/flow.rs:17,127-136`). That budget alone does not bound heap usage.
- Do not persist page text, scripts, input values, screenshots, paths or response bodies in
  audit. Keep observed peer evidence separate from a client's name, enforce explicit human
  control, preserve all-open operation, and do not invent tab ownership from browsing activity.
  Schema 4 remains readable alongside 5. Strict policy and helpful call normalization serve
  different purposes (ADRs 0164, 0202, 0203, 0205 and 0210).
- Development happens on dev. Deployment uses fixed sibling images in the selected home.
  Ordinary page-runtime changes ride the service through the existing injector. Privileged
  worker changes require an extension build and coordinated store review. See
  `scripts/build-browser.mjs:30-103`, `C/assets.rs:15-56`, `.github/workflows/ci.yml:66-119`,
  `.github/workflows/release.yml:51-135,226-283` and
  [release custody](../testing/release-3.0.0-2026-11-28.md). Never infer installed behavior
  from stale build output or a packaged file hash alone.
- The plugin catalogs select the npm major and package skills. They add guidance and launch
  metadata, with no separate executor. See `scripts/check-repository-integrity.ps1:169`,
  `skills/ghostlight-cli/SKILL.md:12-56`, `skills/ghostlight-verify/SKILL.md:12-62` and
  `scripts/assemble-release-candidate.ps1:107-108,151-157`. The site, registry, store listing
  and installation guides are publication surfaces. They cannot establish runtime support.

### Representative end-to-end traces

These are source traces. Each agent trace inherits the intake, failure, completion and cleanup
steps below, including when the operation-specific description only names the differences.

**1. Start, call, cancel and reconnect.** An installed edge routes stdio or Chrome, a carrier
hands commands to its sibling. The service acquires the lifetime lock, assembles contexts,
publishes readiness and judges the opening. The MCP engine negotiates revision and catalog,
tracks IDs and maps calls onto a stream. A resume token can restore initialization and pending
tab hints. An unreadable token falls back conservatively. The queue accounts for work and
controls independently. The prepared invocation carries original receipt time, cancellation,
provenance and decoding. Invalid tool input finishes with guidance and no browser work. Protocol
errors are answered at intake. Capacity, queued cancellation and deadline expiry have distinct
terminal paths. The edge may resend a closed list of safe protocol methods after loss. It must
never replay an uncertain tool effect. The browser edge reinstalls the hello on a replacement
stream. A heartbeat, rather than one slow operation, determines connection loss.
See `E/forward.rs:87-97,403-471,590-653`, `E/port.rs:208-236,312-367,440-514`,
`service/mcp_stream.rs:51-130,294-327`, `service/admission.rs:138-252`,
`ops/mod.rs:205-248,376-503` and `chromium/mod.rs:1474`.

**2. CLI or MCP navigation and observation.** A verb maps flags to a catalog call.
`--session` is validated before connection, ahead of the environment and process fallback.
The marker groups command invocations. Observation of the peer stays separate. Both paths
reach the same lease, snapshot and executor. Routing selects an explicit or bound browser,
then attendance or a unique candidate. A missing browser may earn a bounded wait, on-demand
start, or the documented move to the only connected browser. Ambiguity remains actionable.
Opening can reclaim only confirmed eligible released tabs. Navigation governs destination and
commit, binds the tab, invalidates old targets and may hold a refused landing. A best-effort
digest requires read permission, skips when 250 ms or less remains and uses at most 1200 ms.
Inspect registers handles. On disconnect, revalidate remembered tabs before trusting results.
See `cli/verbs.rs:395-435,465-497`, `cli/caller.rs:35-52`, `cli/client.rs:184-267`,
`provenance.rs:61,239-278,343`, `session/mod.rs:989-1032,1259-1298`,
`ops/routing.rs:36-144,240-308`, `chromium/recovery.rs:152-185,346-414`,
`session/released.rs:144-196`, `ops/navigate.rs:79-167,232-345,508-563`,
`ops/inspect.rs:117-155,237-311` and `ops/pending.rs:34-129`.

**3. Read, click, fill and wait.** Decode and capability mapping precede execution. Resolve
a semantic selector, target or view. Check the selected page and request scope, inventory
active documents, inherit eligible blank child authority, and select allowed or required
documents. A whole read can carry limited coverage. A required denied subject fails. The
translator validates scope, binds points at input time and pairs each primitive with a
correlation. After writer contention it rechecks admission for effects. Chrome resolves
the actual node. Fill groups by document, checks fields, handles text or ARIA selection,
then verifies retention before optional submission. An explicit wait checks its predicate.
Settlement consumes a bounded preparation opportunity. An eligible observation may retry
once on page change. Lost effect evidence stays unknown. Cancellation requests exact cleanup,
with only bounded grace for a receipt.
See `ops/click.rs:32-100`, `ops/documents.rs:39-106,280-410,555-580`,
`C/tree.rs:123-167`, `C/mod.rs:57-110`, `C/link.rs:532-578,706-855`,
`X/lib/inventory.ts:246-306`, `X/lib/primitives.ts:617-754`, `C/translate/forms.rs:68-141,275-359`,
`P/forms.ts:663-679,823-905`, `P/widgets.ts:147` and `ops/wait.rs:50,253-326`.

**4. Flow, script, completion and audit.** Substitute prior result references, decode each
step, and inherit lease, deadline and snapshot. A failed substitution records preparation
without fabricating execution. Each started child has its own findings. Continue can reach
later work without turning earlier failure into success. For script execution, the translator
may try a proven expression wrapper and fall back only on pre-execution refusal. The worker
parses and executes in the main world. A thrown or lost result cannot justify replay. The
operation records value and truncation. Completion reacts to the event, writes bounded
diagnostics, projects audit metadata, qualifies storage failure and renders the result. On
storage recovery, record a gap without claiming historical backfill. Direct CLI calls can
print summary or JSON, verbs can use rendered text. See `ops/flow.rs:47-144`,
`ops/composition.rs:54-187`, `C/translate/script.rs:53-111`, `X/lib/evaluate.ts:137-194`,
`ops/execute.rs:12-72`, `ops/receipt.rs:17-167`, `audit/mod.rs:319-363,415-510`,
`presentation/mod.rs:134,280`, `intake/mcp.rs:907-938` and `cli/mod.rs:253-318`.

**5. Human approval and policy change.** The executor records permission evidence, asks on a
step-up verdict and reuses a frame approval for the matching scope. A session grant uses the
workspace, host, capability mask and credential bit. With no matching grant or listener the
broker denies. The live probe counts shell, control UI or connected browser. Workbench checks
the act and choice. Popup decisions travel as events to the same facade. Permanent approval
rechecks eligibility and writes user policy. Ordinary policy edits use preview and a tag
precondition. Managed refresh separately loads bootstrap, fetches conditionally when configured,
verifies the bundle and evaluates sequence/cache rules. The next publication feeds later calls.
Schema migration and offline simulation are explicit CLI actions. See
`ops/admission.rs:93-115,178-244`, `session/approvals.rs:234-364`, `service/mod.rs:438-445`,
`workbench/web/routes.rs:584-637,1048-1094,1271-1283`, `workbench/policy.rs:63-161`,
`authority/mod.rs:2206-2232,2405-2447`, `authority/managed/mod.rs:261-335,416-534`,
`authority/managed/bundle.rs:89`, `authority/inspection.rs:81-155` and `authority/migrate.rs:72-151`.

**6. Lend, consume, close and release.** The popup chooses a session. The worker queries the
active tab, arranges its group when appropriate, marks it managed, then sends an event. The
service checks browser and workspace compatibility. It can bind, buffer for later claim or
decline. A waiter consumes a shared handle and conditionally discloses content. Explicit close
checks tab-close authority. Bulk close prechecks the entire selected set. Session teardown
instead clears diagnostics and sends bounded release closes to the owning browser. Only a local
interlock on that path marks a kept tab reusable. A later open checks the reuse key, site and
live tab. See GI-04 to GI-07, `ops/admission.rs:253-286`, `service/release.rs:19-83` and
`session/released.rs:39-47,144-196`.

**7. Capture, record and diagnose.** A viewport capture uses the binary permission and a
photograph, with crop when possible. Large or out-of-view captures can require a render.
Region and target selection still have their own evidence requirements. Recording save resolves
the held recording, stops it if necessary, checks source read and destination write as applicable,
then exports. Browser download and page delivery keep the bytes there. Client delivery crosses
the relay. Limits include 5 MiB of frame storage per recording and 16 MiB globally. A successful
save, discard, expiry or interruption has different ownership consequences. Diagnostics use
CDP completion events for best-effort response previews, sanitize and bound them, then filter
entries again by read authority in the service. Missing bodies are not evidence of a healthy
request. See `ops/screenshot.rs:32-108`, `C/translate/capture.rs:49,128`,
`X/lib/capture.ts:476-547`, `ops/record.rs:341-440,561-655`, `C/translate/records.rs:84-202`,
`X/lib/recording.ts:126-136,366-411`, `X/worker.ts:175,388`, `X/lib/diagnostics.ts:762-781,815,888`,
`X/body-preview.ts:3-53` and `ops/diagnose.rs:31-109`.

**8. Watch, pause and quit.** The desktop machine reacts to link, timer and image events. A
webview opens the loopback UI. HTTP context and change checks precede the act. Watch can
hold agents but cannot perform arbitrary Control acts. Runtime state is live at dispatch.
Projection updates travel over SSE. Subscription drop removes the reader. The tray and popup
receive derived state. A lost shell can reconnect independently. Quit drains and records its
reason so an edge can distinguish it from replacement. See `D/machine.rs:208-319,422-483`,
`workbench/context.rs:182-224`, `workbench/web/routes.rs:374-449,584-637,1019`,
`workbench/web/events.rs:113-185,201-293`, `workbench/live.rs:909-934`,
`authority/mod.rs:2265`, `ops/admission.rs:63-80` and `service/quit.rs:74-116,189-199`.

**9. Register, update, recover and remove.** Roster rows resolve paths, override locations,
dialect and private copies. Inspect distinguishes owned, missing and foreign registrations.
Install requires the edge. Fix has separate replacement intent. JSONC edits use a syntax tree,
Codex uses TOML and environment forwarding. Manual setups stay manual. Removal considers other
owned copies and reinspects. Native host installation renders a manifest and platform-specific
registration. User-started updates recheck eligibility and verify all sibling checksums before
staging. Deployment replans under the install lock, refuses a release over development or a
downgrade, swaps files, reconciles, quiesces the predecessor and waits for another instance.
Only readiness earns a new install record. A later attempt must inspect actual images again.
A partial registration failure is reported separately. CLI removal enumerates owned changes.
See `host/harness/mod.rs:186-248,670-713`, `host/harness/acts.rs:6-139`,
`host/harness/json.rs:64-123`, `host/harness/codex.rs:143-227`, `host/files.rs:96-162`,
`host/native_host.rs:682-726,804-886,961,1147`, `host/deployment.rs:687-814`,
`host/record.rs:110-138`, `host/swap.rs:33-67` and `cli/setup.rs:357-451`.

## 3. Findings register

- Approvals and grants ([GI-01](#gi-01-credential-evidence-stops-before-approval), [GI-02](#gi-02-workspace-release-clears-a-different-broker), [GI-03](#gi-03-persistent-approval-has-no-exclusive-decision-interval))
- Tab lending and selection ([GI-04](#gi-04-lending-commits-locally-before-the-workspace-accepts), [GI-05](#gi-05-focus-and-flow-infer-different-default-tabs), [GI-06](#gi-06-buffered-handoff-and-waiter-use-a-separate-lifecycle))
- Effect accounting ([GI-07](#gi-07-bulk-close-forgets-its-confirmed-prefix), [GI-18](#gi-18-keyboard-sequences-retain-only-the-final-receipt))
- Result and operation contracts ([GI-08](#gi-08-typed-facts-become-an-untyped-rendering-convention), [GI-09](#gi-09-retry-depends-on-a-public-fact-spelling), [GI-10](#gi-10-operation-contracts-still-require-parallel-edits))
- Browser and control boundaries ([GI-11](#gi-11-the-browser-contract-guarantees-less-than-its-signatures-suggest), [GI-16](#gi-16-protocol-generation-still-mirrors-fields-by-hand), [GI-17](#gi-17-popup-publication-treats-an-attempted-send-as-current), [GI-19](#gi-19-authority-imports-a-browser-transport-for-one-notification))
- Installation and distribution ([GI-12](#gi-12-preview-doctor-and-removal-do-not-enumerate-the-same-resources), [GI-13](#gi-13-declarative-paths-can-advertise-unused-settings), [GI-14](#gi-14-update-staging-has-no-owner-through-detached-handoff), [GI-15](#gi-15-platform-support-is-described-at-different-levels))

Severity orders impact on human control, truthful results and recovery ahead of maintenance
effort. High means a decision, resource or consequential result can be wrong. Medium marks
bounded operational exposure or change risk. Low marks avoidable friction. No critical incident
was established. Reproduced means observed in the specified isolated harness. Source-confirmed
means the branch or structural fact is present. Inferred means a plausible interaction needs
execution evidence. Unverified behavior is called out separately. Each entry gives the affected
paths, cause, consequence, correction and a falsifiable check.

### GI-01. Credential evidence stops before approval

**High / source-confirmed / authorization contract.** Targeted typing, focused typing and grouped
fill independently check the caller's credential acknowledgement against a described control.
The production approval constructor in `ops/admission.rs:178-226` supplies
`is_credential: false`. The broker knows a credential dimension and disallows permanent
credential choices, but the operation paths do not supply that classification there.
See `ops/type_text.rs:53-83,139-180`, `ops/fill_form.rs:158-180`,
`session/approvals.rs:242-283,345-359` and `ops/tests/credentials.rs:71-83,192-253`.
ADR-0209 D6 supersedes acknowledgement as the sole credential gate. ADR-0210 D3 excludes
permanent credential grants.

**Impact and correction.** A general host decision cannot establish the promised sensitive
subject decision. Existing tests protect the earlier acknowledgement behavior. Classify from
the live subject once, preserve strict denials, and have authority resolve a separate typed
credential requirement before any edit. Keep masking and physical revalidation in place.
**Verify** with inert controls across all three paths, ordinary and mixed fields, absent UI,
cancellation and policy ceilings. Assert both the prompt class and zero edits before required
assent. No live credential operation was attempted.

### GI-02. Workspace release clears a different broker

**High / source-confirmed / state ownership.** `WorkspaceStore` contains its own default broker
and clears it on reap, release and reset (`session/mod.rs:958-970,1098-1104,1129-1175`).
`ApplicationExecutor::new` allocates another, and service assembly attaches that one to the
workbench (`ops/mod.rs:288-315`, `service/mod.rs:438-445`). The facade even starts with a
placeholder (`workbench/mod.rs:495,674-688`). Grants on the live broker are pruned on lookup
and inserted on resolution (`session/approvals.rs:252-263,351-360,401-412`).

**Impact and correction.** Cleanup misses the live cache. New workspaces use UUIDs
(`session/mod.rs:1013-1014`), so this does not establish cross-workspace reuse. Construct one broker
per service graph, inject the same handle, and end its pending decisions and grants when the
workspace actually ends. **Verify** through service assembly, including delayed release,
reaping, reset and an unrelated active workspace. Check the live broker, not a mock counter.

### GI-03. Persistent approval has no exclusive decision interval

**High / inferred / concurrency and recovery.** `decide_approval_checked` reads a pending
snapshot, locks policy writers, persists, publishes and only then calls the broker's decision
method (`workbench/mod.rs:699-722`). The waiter can expire or cancel and another choice can
win independently (`session/approvals.rs:293-364,369-385`). The policy lock serializes file
writers. It does not reserve a prompt. HTTP returns a boolean or error, while the browser event
discards the outcome (`workbench/web/routes.rs:1271-1283`, `service/browser_events.rs:130-137`).

**Impact and correction.** The rule may be saved even if the decision reports false. Define
which accepted human intent survives cancellation. Reserve once, recheck current eligibility,
persist outside the broker lock, then finalize explicitly. A failed write must never silently
become a grant. **Verify** with a barrier before the write and competing deny, timeout,
workspace end and storage failure. Compare file, live policy, prompt and operation separately.

### GI-04. Lending commits locally before the workspace accepts

**High / reproduced in the fake worker / cross-process ownership.** `X/worker.ts:218-224,748-778`
retains an unmatched requested workspace, uses a fallback group, calls `shareTab`, ignores the
send boolean and returns a tab ID. `X/lib/tabs.ts:866-881` has already called `controlled.manage`.
The service can refuse a stale or incompatible recipient and discards the return from
`share_tab_from_browser` (`service/browser_events.rs:138-142`, `session/mod.rs:761-781,1183-1249`).
The worker accepted the obsolete recipient in the probe in section 8. Service rejection is
source-confirmed separately.

**Impact and correction.** The popup and service can disagree on custody. Also, the scheme
checks in `X/worker.ts:302-324,754-755` and `session/mod.rs:1189-1192` alone do not identify
Ghostlight's own workbench, excluded by ADR-0210 D1. Require an exact service-owned eligibility
decision, distinguish buffered from accepted, and complete or unwind only the matching placement.
**Verify** stale selection, own workbench versus ordinary localhost, pinned browser mismatch,
closed tab, port loss and duplicate delivery. Confirm both final group and service owner.

### GI-05. Focus and flow infer different default tabs

**High / source-confirmed / selection state.** Sharing sets `preferred_tab`. An open clears it,
and omission reads it before ambiguity checks (`session/mod.rs:899-924,1995-2005,2063-2067`).
Successful explicit focus returns immediately without updating it (`ops/tabs.rs:194-235`),
contrary to ADR-0210 D1. A flow tracks focus locally, discovers opens by comparing handle sets
and handles single close independently (`ops/flow.rs:43-46,90-123,164-177`).

**Impact and correction.** After a user lends A and an agent focuses B, omitted work may still
select A. A flow's before/after difference is also weak evidence when a human lends a tab
concurrently. Return the exact confirmed selection transition with the operation. Apply workspace
preference rules centrally, retaining the flow's intentional local default. **Verify** lend A,
focus B, omit tab, failed focus, open, bulk close and a concurrent lend during an open.
Outside a flow, restore normal ambiguity when preference ends.

### GI-06. Buffered handoff and waiter use a separate lifecycle

**Medium / source-confirmed / freshness and cancellation.** Up to eight buffered entries store
browser and physical tab (`session/mod.rs:52-55,722,929-938,1231-1239`). Disconnect marks
workspace bindings pending (`1259-1272`). The buffer is outside that loop. The waiter claims
before testing cancellation or deadline, and uses 200 ms condition-variable slices
(`2010-2040`, `ops/tabs.rs:440-478`). The producer signals, but cancellation just sets a flag
(`ops/mod.rs:134-148`). This is periodic checking despite the zero-polling requirement.

**Impact and correction.** Stale buffered state and simultaneous cancel/share need explicit
ordering. The current code can consume a pending handoff before observing cancellation.
Bind pending offers to browser life, revalidate or expire on a gap, and wake waiting owners on
cancel and teardown. **Verify** with a controllable clock, no periodic wake requirement, a
cancelled waiter that leaves an offer claimable, and a replaced browser life. Actual idle CPU
cost and stale-tab effects were not measured.

### GI-07. Bulk close forgets its confirmed prefix

**High / source-confirmed / effect accounting.** `ops/tabs.rs:330-427` checks all bindings,
keeps the last decision, then records successes and local interlocks in vectors. Later
mismatches and errors return a single-tab failure without those vectors. In particular a
mismatched receipt maps through `ops/failure.rs:161-174,69-90` to no effect and repeat-safe,
even after an earlier tab was forgotten. A runtime stop can likewise return no effect
(`ops/failure.rs:236-248`). Findings still carry permission evidence. They cannot reconstruct
all completed closes. Compare `ops/composition.rs:84-149` and `ops/press_key.rs:42-60`.

**Impact and correction.** A rerun could include newly arrived tabs. Preserve preflight, freeze
the intended set, and reduce verified, kept, uncertain and unreached members on every exit.
Keep status distinct from effect. **Verify** a two-tab prefix followed by pause, wrong receipt,
disconnect and interlock. Check workspace, audit, text and structured outcome together. Never
recommend replaying the set after any known or uncertain effect.

### GI-08. Typed facts become an untyped rendering convention

**High / source-confirmed / result parity.** `ops/execute.rs:12-72` supplies the script value and
truncation. `ops/mod.rs:1688` erases the type. The sentence in `language/outcome.rs:881-883` and
`ops/result.rs:181-183` contains no returned value. Older revisions append lean JSON. Newer
ones call eleven shape-based helpers, none for the top-level script value
(`intake/mcp.rs:907-938`, `intake/mcp/text_view.rs:20-43`). Both currently receive a structured
field. `intake/mcp/lean.rs:68-105` mostly handles cross-cutting omissions. Its existence alone is harmless.

**Impact and correction.** A modern text-only host can see that a script ran without its
answer. Put an explicit, bounded text projection beside the typed result, retaining the full
envelope for flow references and a separate allowlisted audit projection. **Verify** scalar,
object, null, truncated and empty results through actual operation completion at all four
revisions. Assert useful text and absence from audit. Preserve summary-only CLI behavior where
chosen deliberately.

### GI-09. Retry depends on a public fact spelling

**Medium / source-confirmed / control flow.** `ops/mod.rs:520-530,1799-1807` allows a single
retry for read, inspect, find and screenshot by comparing `facts["reason"]` to a language
rendering. `ops/failure.rs:217-219` had the typed page-change cause before serialization.
A fact rename or omission could change execution.

**Correction and verification.** Carry a typed cause privately through the retry decision.
Keep the one-attempt ceiling, cancellation, deadline and renewed authority checks. Vary the
rendering without changing attempts. Extend the capture regression in `ops/tests/tabs.rs:1932`
to the other eligible observations and an effectful negative control.

### GI-10. Operation contracts still require parallel edits

**Medium / source-confirmed / source of truth.** The closed operation enum and capability map
are useful. The actual tabs action list is separately taught, validated, decoded and mapped
(`language/catalog.rs:273-315`, `language/decode.rs:337-393`,
`language/operation.rs:24-26,86-87,127-128`, `language/capability_map.rs:355-373`,
`cli/verbs.rs:795-856`). `language/values.rs:178-225,316-377` already derives some information
from advertised fields. ADR-0209's one derived input is incomplete. The catalog probe found
32992 compact JSON characters against the documented 33000 budget.

**Impact and correction.** A new option can be omitted from the portable envelope, accepted
branches or CLI. Share closed variants, defaults and constraints where they actually coincide.
Keep branch-specific refusals explicit. **Verify** every declared variant and boundary through
schema, decoder, requirements and dispatch, including inapplicable flags and flow calls.
Do not add schema machinery that costs clients more tokens.

### GI-11. The browser contract guarantees less than its signatures suggest

**Medium / source-confirmed / incomplete abstraction.** `chromium/mod.rs:194-374` groups 17
methods. Default guarded dispatch marks written before calling a simpler port, default UI
publication returns success, and a digest-support flag exists partly for fake fixture ordering
(`chromium/testing.rs:265-328`, `ops/navigate.rs:515`). The real writer rechecks after waiting
(`C/link.rs:532-565`). At the operation boundary 42 calls to `self.protocol_failure(` in 21
top-level ops files enforce response shape manually, even though `Link::send<P: Spec>` already
pairs wire primitives and outcomes (`C/link.rs:503`).

**Impact and correction.** A green simple fake cannot prove writer-time admission or that a
publication was delivered. Require explicit guarded behavior at real transports. Give fixtures
an explicit digest response and exercise receipt identity in a few shared command families.
**Verify** delayed writer, replacement generation, wrong tab, unsupported operation and lost
receipt against both scripted and relay-backed ports. No second production browser port was found.

### GI-12. Preview, doctor and removal do not enumerate the same resources

**Medium / source-confirmed / installation lifecycle.** `host/deployment.rs:687-780` snapshots
pending registrations for display but executes a fresh reconcile. `host/reconcile.rs:174-231`
lists browser and client candidates, suppressing inspection errors on the preview path.
Execution also invokes `reconcile_platform` (`383-426`). The native state filter repeats at
`308-338`. Updatable private client copies can be listed yet deliberately kept (`356-378`).
CLI setup, uninstall and doctor enumerate a different subset (`cli/setup.rs:357-451,780-786`,
`cli/doctor.rs:97-126`). In particular `MacOsLaunchAgent::install` is called, while the owned
uninstall in `host/macos_entry.rs:225-246` has no corresponding production call.
Its local round-trip test at line 389 cannot detect this.

**Impact and correction.** Preview is an incomplete estimate and a source-built Mac installation
can leave a login entry. Give the host one explicit inventory per intent, with applicability,
ownership, action, skip and verification states. Revalidate before writing. **Verify** the full
install, repeat, doctor and uninstall sequence with a fake filesystem per OS, including foreign
and private entries. Confirm actual LaunchAgent behavior on a Mac before claiming parity.

### GI-13. Declarative paths can advertise unused settings

**Medium / source-confirmed / configuration ownership.** `host/harness/agents.toml:21-26,51-56`
specifies environment, root, relative path and file. For directory overrides
`host/harness/roster.rs:549-590` reads but discards root and relative, dispatches by recognized
environment name and ignores the Codex file field. The actual fallback lives in
`host/harness/context.rs:195-214` and `host/harness/roster.rs:88-109`. The tile mapping at
`host/harness/roster.rs:506-528` also requires a compiled arm and panics for an unknown tile. Embedding a
resource is legitimate. Treating a required but unused parameter as editable is misleading.

**Correction and verification.** Use the declared fallback in a closed path rule or remove
the inert keys and name the special strategy honestly. Keep Windows stored-environment
resolution (`host/harness/context.rs:139-158`) and Codex forwarding. In a fixture, change each supported
field and require a changed resolution or an actionable parse error. Verify unknown tiles
before shipping and preserve existing roster output.

### GI-14. Update staging has no owner through detached handoff

**High / inferred / resource lifetime.** CLI and workbench independently call stage and start
(`cli/update.rs:20-68`, `workbench/controls.rs:280-333`). Both select the same version directory.
`host/update.rs:358-405,451-457` checks bytes, removes an existing directory, writes images and
prunes other directories before detached start. `host/deployment.rs:697-699` acquires the
install lock later, in the installer. It cannot protect the earlier read/write interval.

**Impact and correction.** Overlapping human requests could remove files still needed by another
installer. No such loss was observed here. Give one attempt custody of a private staging path
until consumed or explicitly abandoned. Centralize eligibility-to-start orchestration while
keeping ADR-0206's different evidence sources. **Verify** overlapping same- and different-version
attempts, failed checksum, failed spawn, slow consumption and next-start recovery. Confirm that
no active attempt loses an image.

### GI-15. Platform support is described at different levels

**Medium / source-confirmed / capability reporting.** ADR-0209 D11 describes macOS support,
ADR-0210 D5 separates CI from interactive proof, and the 1.0 intent and acceptance openings
name older Windows/Linux targets. Source includes macOS peer and native-host mechanisms.
`.github/workflows/ci.yml:50,75,125,164` has Windows and Ubuntu matrices. The release workflow,
`host/update.rs:324-338`, `scripts/get.sh:47-62` and `packaging/npm/bin/ghostlight.js:66-78`
ship Windows x64 and Linux x64 GNU/musl across their applicable routes. MCPB selects Windows
x64 (`packaging/mcpb/server/launch.js:33`). Harness roots choose Windows or XDG-style fallback
(`host/harness/context.rs:202-210`). No checked-in macOS CI lane was found.

**Impact and correction.** A source module, a release asset and a supported desktop journey
answer different questions. Maintain one reviewed target table with evidence columns and test
packaged selection against it. **Verify** positive and unsupported target selection, a native
build before claiming compilation, and separate physical desktop evidence. Never turn on a
release path just because a peer module exists.

### GI-16. Protocol generation still mirrors fields by hand

**Medium / source-confirmed / contract drift.** Constants and closed lists are generated in
`C/typescript.rs:78-154`, while many object fields are literal TS lines
(`283,494,898-1046`). `protocol_dts_matches_the_rust_wire` at 1096 compares generated output.
It cannot discover a Rust field omitted from that generator by itself. Compare
`C/wire/frames.rs:141-166`, `browser/protocol/protocol.d.ts:841-850`,
`X/lib/protocol.ts:71-129` and `X/worker.ts:736-745`. Approval choice is a string in the wire
type, independently narrowed in the worker. Rust and JS fixture checks genuinely protect wire
examples. Some additional guards still parse source spelling and indentation
(`C/golden.rs:617-628,668-689,913-952`).

**Correction and verification.** Use one closed internal approval choice with tolerant unknown
input at the wire edge. Generate its TS union from the same list. Check representative serialized
frames as TS fixtures and run the worker against them before retiring equivalent source scans.
Vary optional fields, unknown variants and defaulted readiness. A formatting-only edit should
not fail a behavior test.

### GI-17. Popup publication treats an attempted send as current

**Medium / source-confirmed / delivery semantics.** `workbench/live.rs:745-778,925-929` selects
the first pending approval and caches the context before ignoring the result of publication.
`chromium/mod.rs:1354-1381` caches for future attachments, sends to multiple lines under a
shared deadline and can return failure. `C/connection.rs:191-194` can restore on attach.
`X/worker.ts:736-745` removes a matching prompt after attempting to send. Unlike the HTTP
path, the event path has no explicit write-error response.

**Impact and correction.** An unchanged context need not be resent to a still-connected line
after a failed attempt. A prompt can remain stale until another change or reconnect. Distinguish
latest desired state, queued delivery and a human decision result. Coalesce snapshots by
connection generation with bounded retry. **Verify** two lines, one busy writer, an unchanged
pending prompt, policy save failure and reconnect. Never retry a decision as if it were a view.

### GI-18. Keyboard sequences retain only the final receipt

**High / source-confirmed / effect accounting.** This is GI-07's sibling with an additional
landing obligation. `C/translate/keyboard.rs:151-191` returns a tab and commits for each stroke.
`ops/press_key.rs:42-132` overwrites `last`, counts successes, returns early on failure and sends
only the final receipt through `finish_with_expectation`. `ops/mod.rs:655-694,987-1025` and
`ops/admission.rs:118-132` govern the supplied commits. Earlier receipts no longer reach that
final calculation. Each dispatch still has its own physical and document checks.

**Impact and correction.** A completed prefix may disappear from failure facts. Intermediate
commit evidence is absent from this final landing path. Apply the common progress rule, validate
each receipt against its intended subject, settle any landing before another stroke and evaluate
the requested final expectation once. **Verify** a sequence with a middle navigation, an
interlock after stroke one, cancellation and uncertain final delivery. Assert exact dispatch
count, retained prefix, generation and safe guidance. No live navigation incident is asserted.

### GI-19. Authority imports a browser transport for one notification

**Low / source-confirmed / dependency direction.** The authority imports the full port and
runtime intent and state from Chromium (`authority/mod.rs:30-31,2258-2262`,
`chromium/work.rs:531-547`). Yet `RuntimeControls::observe` already accepts a narrow callback
(`authority/mod.rs:1503,1546-1595`). `service/mod.rs:393` has both objects. A product-wide
human control decision consequently depends on a browser-shaped vocabulary and a transport
whose other methods have no relevance to the decision.

**Correction and verification.** Wire the callback at service assembly, place the closed intent
and state with the control decision, and keep wire conversion at Chromium. Preserve transition
ordering and the single observer. No new trait is necessary. Test concurrent Hold and End,
repeated no-op intents, late attach and unchanged final-dispatch behavior. No runtime defect is
claimed from the import alone.

## 4. Behavioral parity matrices

**S** shared implementation, **E** independent equivalent implementation, **I** intentional
difference, **D** accidental divergence from a stated rule or sibling guarantee, **P** partial,
**M** missing, **U** unsupported by that path, **?** unverified. Classifications describe
the indicated behavior only. For example, a shared policy check says nothing about the
availability of an OS-specific mechanism.

### Agent paths

| Guarantee | Direct MCP | CLI call / verbs | Flow child | Intended owner |
|---|---|---|---|---|
| Syntax and validation | S decode after JSON-RPC checks | I flags or raw JSON then S | I references then S | Language, syntax at entry |
| Catalog and support | S filtered catalog and revisions | I 11 shortcuts, raw call broader | I eligible steps only | Language and intake |
| Identity and authorization | S peer, channel and snapshot | I scope or lineage, S channel rules | S inherited snapshot, fresh checks | Provenance, authority |
| Credential subject | P acknowledgement | P same executor | P same executor | Authority and broker, GI-01 |
| State and selection | D explicit focus | D same focus, scoped grouping | P local focus and inferred opens | Workspace plus flow intent, GI-05 |
| Cancellation and resources | S queue, lease, deadline | S service, I process lifetime | S parent deadline, I step boundary | Admission and executor |
| Errors and repeat safety | S terminal, D batch exits | S terminal, I exit code | S child, S progress reduction | Operations, GI-07/18 |
| Recovery | I edge hold and resume | I reconnect via owner marker | U automatic whole-flow resume | Edge, session and flow |
| Verification and cleanup | S receipt, expectation, release | S same, I local image write | S child completion, parent lease | Executor and CLI |
| Communication | D newer text lacks script value | I summary, verb text or JSON | P rows may omit large envelopes | Language, GI-08 |

### Browser operations and human interfaces

| Guarantee | Observation | Edit / input | Capture / recording | Human popup / workbench | Owner |
|---|---|---|---|---|---|
| Support and acquisition | S active tree, locators | S plus live focus, point, widget | I pixels or held buffer | I native port or HTTP context | Chromium, UI adapters |
| Authority | S read and scope | S RAWX plus P sensitive subject | I binary screenshot, recording source and destination | I human act gates, S broker for decisions | Service authority |
| State | S generations and coverage | S receipt and landing, P key sequence | S workspace references, I extension bytes | D handoff ownership | Session, GI-04/18 |
| Retry and cancellation | I one page-change retry, S deadline | I no blind replay, S correlated cancel | I stop, freeze, discard | D periodic lend wait, P one-way delivery | Ops and transport |
| Error evidence | S limited or refused | S applied vs unknown, D prefix | I export failure, expiry, omitted body | I HTTP result, P popup send | Typed completion |
| Verification | S document receipt | I retained edit or postcondition | I view and destination semantics | M handoff acceptance receipt | Domain owner |
| Disposal | S release handles | S release exact resources | S expiry and release, I per-destination bytes | I unsubscribe or worker reconnect | Current resource holder |

### Environments, browser installations and delivery

| Guarantee | Windows x64 | Linux x64 GNU / musl | macOS source | Owner |
|---|---|---|---|---|
| Peer identity and IPC | I pipe, token and process | I Unix socket, peer credentials | S Unix endpoint, I peer functions, ? native run | Relay OS boundary |
| Start, quit, cleanup | S reasons, I Windows messages | S reasons, I Unix session | S Unix module, ? native lifecycle | Relay and service |
| Browser registration | I manifest plus registry, private views | I per-browser manifests, U sandboxed packages | I Application Support paths, ? installed browser | NativeHostRegistry |
| Browser work | S one Chromium translator | S same for native installs | ? physical use | Chromium port |
| UI support | I Windows webview and tray | I GTK and display availability | ? menu bar and webview | Desktop |
| Registration reversal | S owned cleanup, I Windows entries | S owned cleanup, I desktop and manual pages | M LaunchAgent in CLI removal | Host inventory |
| Package and update | S deployment, npm, I MCPB and WinGet | S deployment and npm, I libc choice | U current release target | Release and host |
| CI and verification | S workspace and browser lanes | S Ubuntu, I Alpine bundle journey | M workflow here, ? native evidence | CI and release |

Chrome, Edge, Brave and Chromium share operations, wire handling, policy and error classification.
Their executable names, config directories and registration locations vary by descriptor
(`host/native_host.rs:434-522`). Linux package inspection distinguishes native from Snap and
Flatpak (`host/browser_package.rs:31-37,85-161`). Physical parity across every brand/profile
combination is **?**. Firefox is **U** under ADR-0184. A displayless service can still serve
loopback. Starting or visually judging a browser on a displayless machine is a separate question.

### Client dialects and release paths

| Guarantee | JSON / JSONC family | Codex TOML | Goose / Continue | Intended owner |
|---|---|---|---|---|
| Resolve and detect | S roster, I OpenCode discovery | P specialized roots | S discovery, I instructions | Harness context |
| Ownership and private view | S plus dialect keys | S plus forwarding | U automatic edit | Registry and format |
| Mutation and persistence | I syntax-tree patch | I TOML edit | U supplied manual setup | Format edit and file replacement |
| Failure and repair | S refuse foreign, explicit fix | S same intent | I actionable manual refusal | Harness acts |
| Verification and removal | S inspect and other owned copies | S same, I environment keys | U automatic removal | Registry |

The 23 rows include 13 `mcp_servers` rows. The remaining ten are Codex, VS Code, Zed, ZCode,
OpenCode, Crush, Copilot CLI, Kilo Code, Goose and Continue. OpenCode chooses its format from
local evidence (`host/harness/json.rs:349-369`). Multiple Cline installations are distinct rows.

| Guarantee | npm | MCPB | get scripts | CLI update / window | Owner |
|---|---|---|---|---|---|
| Target | I Node platform and libc | I bundled Windows | I OS and Linux loader | I compiled target | Packaging matrix |
| Version order | E JS with shared vectors | E same algorithm | I release selection | S stable update check, S final deployment standing | Host record and contract vectors |
| Eligibility | I development and no-install verbs | I development or current set | I explicit bootstrap | I CLI lacks browser evidence, window checks all connected versions | Caller facts, host decision |
| Integrity | I package checksum binding | I bundled payload | I SHA256SUMS | S fetch and SHA256SUMS | Respective acquisition boundary |
| Start and install | S carrier when needed | S bundled service when needed | S downloaded service | S detached deployment, P staging ownership | Host deployment |
| Recovery and disposal | I launcher staging | I bundle lifetime | I shell cleanup | P overlapping custody risk, S readiness check downstream | Stager then installer |

Evidence includes `packaging/npm/bin/ghostlight.js:143-242,363-446`,
`packaging/mcpb/server/launch.js:54-125,166-221`, `scripts/get.ps1:174-237`, `scripts/get.sh:69-72,186-227`,
`host/update.rs:272-338,358-405`, `cli/update.rs:20-68` and `workbench/controls.rs:280-333`.
The staging race is inferred, as in GI-14.

## 5. Duplication and consolidation opportunities

### What to merge and what to keep separate

| Repetition | Diagnosis | Smallest useful change |
|---|---|---|
| Three credential checks and a general approval request | Missing connection between subject and verdict | One typed subject decision. Preserve physical recheck for changed fields |
| Broker construction, cleanup, persistence and two decision surfaces | Split lifecycle | Inject one owner. Remove placeholder creation and the boolean-only failure path |
| Focus, open, share, flow handle differences | Reconstructed state transitions | Return exact transitions. Keep flow-local targeting explicit |
| Close and key loops versus composition progress | Independently implemented partial success | Share pure effect reduction. Keep different sequencing and preflight |
| JSON fact extraction in intake and retry | Internal evidence erased too soon | Project at typed construction. Remove branch-specific key readers as coverage moves |
| 26 direct authorization calls across 14 ops files | Mixed. Most ask different questions | Reuse authorized-tab helpers for identical scope only. Keep destination, commit and document checks |
| 42 mismatch branches across 21 ops files | Common error rendering, scattered proof of matching | Start with tab-bound and sequence receipts. Do not create 42 wrappers |
| Handler arguments, protocol declarations, vocabularies and golden examples | Necessary wire boundary plus incidental manual mirrors | Generate closed names once, execute examples across both languages |
| Native registration candidate filters, preview and apply | Same decision repeated with different coverage | Derive actions from one inspection and revalidate at apply |
| Two JS version comparators, Rust install record and stable update parser | JS copies equivalent, Rust required independently. Stable updater has a narrower grammar | Keep vectors. Consider sharing JS at packaging time only if another change justifies it |
| Desktop link retry, Chrome link recovery and MCP resend | Different failure evidence and replay safety | Keep separate machines. Share only relay timing constants and test scenarios |
| Browser diagnostic filtering and audit exclusions | Distinct disclosure and persistence obligations | Keep both. Never serialize the rich envelope to derive audit |

Counts use direct text occurrences in `crates/service/src/ops/*.rs`, excluding subdirectories.
There were also 51 `into_facts(` calls in 25 files. These are review locations, not a count
of defects or runtime frequency. The command classifier in `chromium/mod.rs:130`,
`chromium/work.rs:1076` and `ops/documents.rs:39` answers related but different questions
about addressed tab, sole locator and admission scope. Do not collapse them into a boolean.

### Change exercises

**A. Add a client.** For another existing JSON dialect, home-relative config and a known tile,
one catalog edit can inherit lookup, edit, private-copy handling, reporting, uninstall and
authority. Fixture and generated guide updates remain. A new tile adds an asset and one Rust
match. A new environment-directory convention can touch at least three existing host files
(`host/harness/agents.toml`, `host/harness/roster.rs`, `host/harness/context.rs`) plus tests. A genuinely new syntax also needs
format resolution, inspection and editing. Reuse the registration cases and writer goldens.
A client-specific branch in the executor, edge or workbench would be a design failure.

**B. Change a universal behavior.** Changing the ordinary timeout value starts in
`language/bounds.rs:19`. Changing how cancellation wakes waiters reaches at least the queue,
workspace lease, shared-tab wait, approval wait and receipt wait. Those are five waiting sites,
not five interchangeable clocks. One cancellation notification should wake subscribed waiters.
Keep deadline selection, receipt grace and cleanup local. Existing timely success tests alone
cannot detect periodic wakes or a lost wake.

**C. Repair a cross-cutting defect.** Fixing bulk close alone leaves the key loop intact.
Fixing `browser_failure` alone cannot recover members it never receives. Share a reducer, feed it
verified members at both callers and inject failures at every boundary. By contrast, changing
one landing evaluator benefits callers that actually submit evidence to it. That qualification
matters for stroke sequences and optional observations.

**D. Remove an implementation.** Retiring a JSON client with a shared dialect starts in the
roster. Preserve detection of old owned entries long enough to offer safe removal, then remove
dedicated assets, aliases, docs and fixtures. Retiring a unique dialect also reaches the parser,
format enum and reader/writer. Retiring a browser brand touches its descriptor, package evidence,
registration cleanup, fixtures and support claims. It should leave all 23 tools intact. ADR-0184
illustrates why withdrawal and cleaning up owned installations have different lifetimes.

### What history establishes

| Commit | Evidence and interpretation |
|---|---|
| `89b2ed94`, `9f5fc7c8`, `9fe86bb0` | Read and fill once disagreed about an image input. Committed navigation and document admission later needed separate corrections. Preserve live observations and classify them where their meaning is known |
| `cfe6a419`, `c89a80f2`, `52d2b416` | Shared SID sourcing, one watcher permission decision and deduplicated target description are precedents for narrow consolidation |
| `929c4cb5`, `e4d0a839` | CLI install and uninstall step lists preceded the macOS addition. The present missing removal is consistent with separate lists, without proving developer intent |
| `90c1b552`, `342bd2b6`, `e4d0a839` | Broker, executor and UI integration arrived across several commits. The GI-02 ownership mismatch is visible in today's constructors |
| `252e9780`, `89c177ab` | Browser response previews needed a follow-up wiring worker completion and body retrieval. A sanitizer test cannot prove acquisition |
| `649bf990`, `52a517e3` | Flow status required a projection fix. The later slice extraction changed 85 files and established typed facts, while text projection still reads JSON |
| `52740b92`, `ae166247` | Co-pilot work touched 76 files including tests and documentation. Correcting scope attribution then involved caller, session marker, stream and tests. This is evidence of change reach, not 76 independent implementations |
| `460a0a46`, `b259fe2e` | Browser workspace checks and idle-race timing were corrected at the verification boundary. Build output and timing assumptions need their own evidence |

## 6. Proposed target architecture

### Keep generic invocation small

```text
MCP / CLI / flow --> decoded Operation + immutable request evidence
                          |
                     ApplicationExecutor
                     lease, deadline, runtime and audit checks
                          |
          +---------------+--------------------+
          |                                    |
  authority + session                  operation-specific intent
  decide and own state                 resolve live subject
          |                                    |
          +------ authorized request ----------+
                          |
             chromium::BrowserPort / Link
             exact connection, write gate, correlation
                          |
             existing extension + page runtime
                          |
             validated member / refusal / uncertainty
                          |
             ops transitions and one completion
               /                 |                 \
        model content       retained audit       live projection

Human surfaces --> facade --> broker / workspace --> decision outcome
Service assembly wires control and view publication to concrete transports.

Setup / doctor / uninstall --> host inspection --> actions for this intent
                                   |                      |
                               preview             recheck and apply
                                                          |
                                format / platform mechanisms --> inspect again
```

Dependencies point toward the decision or evidence owner. An invoker supplies intent and facts
it alone observes. Selection happens once at service assembly for OS mechanisms, in host
resolution for a client/file, and in routing for a browser. Select a live document as late as
its identity requires. A pure plan is useful for a registration and dangerous as a reusable
authorization for a changing page.

| Before | After | Responsibility removed |
|---|---|---|
| Executor creates a broker and store clears its own | Service graph shares one session-owned broker with executor and facade | Duplicate cache, placeholder broker and detached cleanup |
| Authority accepts a BrowserPort | Service binds existing ControlObserver to publication | Authority importing transport and deciding delivery |
| Worker manages first and signals later | Service reserves human-selected recipient, worker confirms placement, service commits | Treating local intent or queue success as custody |
| Key and close loops return ordinary failure | Each records verified members and uses one effect rule on every exit | Last-receipt-only progress and failure-only reconstruction |
| Text helpers inspect JSON keys | Operation supplies typed text facts to Language before serialization | Tool-specific extraction in MCP intake |
| Setup and deployment independently choose writes | Host computes actions, preview projects them, apply rechecks them | Platform step lists, repeated candidate filters |
| Update callers construct staging paths | One host operation acquires, verifies, starts and transfers custody | Shared mutable per-version work area |

### Representative internal contracts

Illustrative pseudocode only. Names below describe internal design choices, with no proposed
new public tool, result key or wire tag implied.

```rust
enum Subject { Ordinary, Credential }
enum Availability<T> { Ready(T), Unsupported, Unavailable(Cause) }
enum Attempt<T> { Unsent(Cause), Refused(Cause), Confirmed(T), Uncertain(Cause) }

// A decision applies to this frame, subject and authority snapshot.
let subject = describe_current_subject(request, lease)?;
let requirement = authority.requirement(request, subject.class());
let permit = session.decide(requirement, broker, deadline, cancellation)?;
let attempt = chromium.send_guarded(permit, subject, live_checks);
let terminal = operation.settle(attempt, lease);
executor.finish(terminal, completion)
```

The example shows an effectful request. Invalid input, policy explanation, a filtered read,
release cleanup and human acts have different paths. Use the existing Decision, BrowserError,
Effect and Status where they already encode the distinction. An internal permit cannot be
serialized, cached across documents or replace live writer admission. A read that performs no
write still needs subject and result checks. No network hop or second description is required
where current evidence already exists.

| Condition | Decision and state transition | Recovery and communication |
|---|---|---|
| Unsupported mechanism | Capability selection ends before acquisition | Name an available route only if it exists |
| Temporarily unavailable | Routing may wait or start within the existing evidence and deadline rule | Report absence or uncertainty accurately. Do not guess a profile |
| Denied or awaiting human assent | Authority denies, or broker waits without authorizing an effect | Cancellation, expiry and UI loss close the request. Record only bounded evidence |
| Degraded but usable | Keep a successful effect and qualify coverage, omitted digest or history independently | Explain only a difference that changes the next action |
| Confirmed prefix, later refusal | Preserve successful members and failed position. Partial effect if work remains | Return safe continuation, never replay the whole set |
| Possibly written, receipt lost | Preserve confirmed members separately from the unknown member | Unknown outranks a clean failure. Cleanup cannot prove the effect |
| Receipt mismatch | Reject the observation. For possible writes keep uncertainty unless independent evidence settles it | Invalidate affected references, prevent optimistic retry |

### Lifecycle and ownership rules

1. **Make the broker the decision owner.** Session constructs or receives one shared handle.
   Keep its internals private. A typed subject separates credential and ordinary grants. Prompt
   creation carries scope, deadline and eligibility from current authority. Atomically reserve
   a still-live prompt for one choice. During persistence hold no broker or workspace mutex.
   Recheck policy under the policy writer, publish after successful storage, then finalize
   the reservation. A lost race before reservation has no write side effect. Once persistence
   commits, report that fact independently of whether the waiting invocation can still run.
   A cancelled invocation never resumes. Use a monotonic deadline for eligibility and wall time
   only for display. Clear waiters and grants for the exact workspace on release. Keep the
   final dispatch check after any human delay.
2. **Make the workspace the custody owner.** A human offer identifies a current browser life
   and a requested recipient. Check exact own-workbench identity in the service, including
   the current endpoint, without excluding user localhost applications. Distinguish rejected,
   buffered, reserved and accepted outcomes. Recheck tab identity and group ownership at
   placement. A correlated result settles only that offer. A stale result cannot undo later
   placement. On loss, keep uncertain custody pending verification, never close a person's tab
   to compensate. Expire stale buffers and retain the existing bound. A wait subscribes before
   checking its predicate under the same synchronization discipline. Wake on offer, cancellation,
   release or deadline, recheck after spurious wakes, and drop the subscription on every exit.
3. **Keep events distinct from effects.** A focus receipt, new tab binding, share, close or
   disconnect supplies an exact transition. Session owns preference and handle invalidation.
   The flow consumes the returned binding directly. Human page changes can stale references
   without generating agent work or a new grant. A correlated receipt still has to prove
   its subject.
4. **Share progress arithmetic only.** Reuse the effect and status rules in composition. For
   keys, validate each stroke and govern each actual landing before continuing. For bulk
   close, authorize the selected set before the first close, then recheck runtime and identity
   per member. Keep the original operation's intent fixed. Retain in-memory handles only in
   the result, with safe counts for audit. Do not fabricate flow invocations for members.
5. **Preserve typed results until projection.** Start with a small function per affected
   result producing bounded model text and serializable facts together. Language owns phrases.
   Audit stays an independent positive selection of safe fields. Retain one lean envelope
   pass, image blocks and the full reference data. Classify retries from a private cause before
   any presentation. Do not clone full page results into a second general intermediate tree.
6. **Separate capability from convenience.** Keep Chromium as the production browser port.
   Make guarded execution explicit for transports. Move fixture suppression of optional work
   to test setup. Keep the existing observer for control and use replaceable latest-state
   delivery for projections. A notification sender must identify failure or unsupported
   delivery. Never infer human acceptance from successful transport. No policy is added to
   the popup or extension.
7. **Plan host changes by resource.** Use a closed list of existing platform resources and
   resolved client files. An action carries intent, identity, observed ownership, expected
   change and a verification predicate. A dry run reports unavailable inspection separately
   from no change. Applying recomputes only from current facts under the relevant lock. If the
   target or ownership changed, refuse or replan and report the difference. File adapters keep
   their syntax and native ownership knowledge. The host owns ordering, backups, partial results
   and reinspections. One invocation may fail without hiding changes already made elsewhere.

```rust
let evidence = inspect(selection, platform)?;
let plan = registrations.resolve(intent, evidence);
if preview { return describe(plan) }
for action in plan {
    let current = inspect_one(action.target)?;
    if !action.still_applies(current) { report.changed_or_skipped(action); continue }
    let result = apply_owned_change(action);
    report.record(result, inspect_one(action.target));
}
```

A real implementation must record a failed inspection per resource and continue only for
independent actions. The pseudocode's early exits apply to prerequisites. Preserve ordinary
deployment's fresh plan under lock. The stager owns a unique temporary directory until an
installer acknowledges custody or exits. A successful spawn alone does not prove consumption.
Use the existing installer process and a bounded handoff or an OS-held attempt lease. Remove
only demonstrably abandoned, owned staging, never unrelated directories. Permanent image
paths stay fixed. A failed sibling swap is a repairable partial set, not an atomic bundle
rollback guarantee.

## 7. Architectural decisions and alternatives

| Decision proposed | Evidence and alternatives considered | Cost introduced, complexity removed and residual risk |
|---|---|---|
| One broker with a reserved choice | GI-01 to GI-03. A global singleton frustrates tests and isolation. Holding its lock through policy I/O risks reentrancy and stalls unrelated work | One private transition and a scoped reservation replace split caches and check-then-act. A committed grant and a cancelled invocation still need separate reporting |
| Correlate human handoff | GI-04 to GI-06. A local session check alone improves stale selection but cannot prove remote acceptance. Blind ungroup on failure may disturb a newer owner | Adds correlation and a bounded pending state, removes guessed ownership. Treat it as a coordinated protocol change if current frames cannot express it |
| Share member evidence | GI-07/18. Forcing every loop into flow adds fake steps and changes audit. Fixing only the last failure loses earlier observations | A small reducer and exact member results replace hand-coded failure exits. Each tool still owns its stopping semantics |
| Keep closed operations and derive common input facts incrementally | GI-08 to GI-10. A new all-tool trait, macro system or JSON Schema engine would have to model intentional leniency and portable teaching rules | Narrow descriptors and typed projections remove key inspection. A few explicit exceptions and golden cases remain necessary |
| Narrow use of the port | GI-11/17/19. Separate interfaces per primitive multiply fakes. Leaving successful defaults makes a missing guarantee invisible | Required guarded method and existing callbacks clarify promises. Writer behavior still needs integration tests |
| Use a host inventory | GI-12/13. One trait per OS would duplicate the workflow. A fully programmable manifest becomes another language | Closed actions remove parallel lists and inert configuration. Native ownership checks and source-built platform validation remain |
| Give staging an owner | GI-14. Holding the install lock across a detached child that acquires the same lock can stall. Fixed delays cannot prove consumption | A small lifetime guard replaces speculative pruning. Crash cleanup must have positive abandonment evidence |
| Prove capability at its boundary | GI-15/16. Version equality would reject compatible updates. Generating every wire DTO immediately raises build risk | A reviewed target matrix and typed example corpus remove some mirrors. Golden bytes, native and live tests still prove different things |

Preserve relay 4/5 openings, Protocol 4 tolerance, existing MCP names, channel behavior, stored
audit compatibility, owned cleanup and never-phone-home. A new handoff acknowledgement needs
an ADR compatibility review before any packaged edit. A legacy peer cannot be credited with a
guarantee it cannot signal. Prefer an explicit unavailable handoff over optimistic success,
while leaving unrelated operations usable. Do not silently redefine existing supported pairs.

## 8. Testing and enforcement strategy

### Evidence gathered in this review

The following read-only checks ran on Windows with Node v26.12.1. The first invocation exited
zero against checked-in JavaScript and the page bundle. Both filtered launcher tests passed.
These checks did not rebuild the browser workspace or launch Ghostlight.

```powershell
node --test --test-reporter=dot "browser/extension/tests/*.test.js" "browser/page-runtime/tests/*.test.js" "tests/workbench-*.test.mjs" tests/guards/extension-freeze.test.mjs tests/guards/test-budget.test.mjs
node --test --test-name-pattern='versions order' packaging/npm/test/launcher.test.js packaging/mcpb/test/launcher.test.js
```

**GI-04 probe.** In memory, load the helper definitions in
`browser/extension/tests/worker.test.js:1-258` from that test directory. Use the existing fake
Chrome and worker with the default example tabs. The following is the probe body inside the
test harness. It used no browser, filesystem fixture writes or service.

```js
const w = await boot()
try {
  await w.accept()
  await w.deliver({kind: "popup_context", approval: null, sessions: [
    {workspace: "workspace_current", agent: "Demo", group_title: "Demo"}
  ]})
  const before = (await w.ask({kind: "ui_snapshot"})).value.active_tab
  const reply = await w.ask({kind: "share_tab", workspace: "workspace_retired"})
  const events = w.events().filter(e => e.event === "tab_shared")
  const after = (await w.ask({kind: "ui_snapshot"})).value.active_tab
  console.log(before.already_managed, reply, events, after.already_managed)
} finally { w.dispose() }
```

Observed `false`, then `{ok:true,value:{tab_id:12}}`, one event naming `workspace_retired`,
then `true`. The existing test at lines 1192-1235 checks context, choices and disconnect.
Despite its title it does not send a share request. The probe establishes the worker half of a
stale-selection race. It does not establish behavior of Chrome's real tab-group implementation.

**Inventory probes.** Parse `docs/1.0/catalog.json` and compact with `JSON.stringify`. Count
`[[harness]]` sections and their dialect fields. For the two launcher source spans
`143-215` and `54-126` respectively, normalize CRLF and the ESM export keyword. They compared
equal. Rust independently consumes `packaging/version-order.json` in `host/record.rs:375`.
The compact catalog measurement is a fixture measurement. Rust checks actual serialization in
`language/self_check/catalog.rs:1190-1224`. Git showed no changes under crates, browser or
packaging between `3640c4da` and the review revision.

### Contract suites to use during migration

| One reusable assertion | Implementations or fixtures | Where the common proof stops |
|---|---|---|
| Same decoded effect, authority and terminal shape for equivalent requests | Existing language examples and boundaries (`language/self_check/catalog.rs:406-546`), CLI parsing (`cli/verbs.rs:924`), catalog authority cases (`ops/tests/catalog_authority.rs:625`), flow | Real harness discovery, text-only display, PowerShell quoting and binary output need process journeys |
| Given the same subject and choice, permit at most one decision, write and effect | `session/approvals.rs:465`, `ops/tests/execution.rs:5162`, `ops/tests/credentials.rs:83`, `authority/tests.rs:1505`, both UI routes | Check assembled identities, UI surfaces and disk state in addition to broker unit results |
| Every accepted handoff has one owner, every failed attempt preserves prior ownership | `session/tests.rs:2099`, worker fake, tab-group fake, scripted relay | Native group placement, popup lifetime, extension reload and live browser restart |
| No send after final hold, no unsafe rerun, prefix retained on every exit | `ops/tests/control.rs`, `ops/tests/protocol4.rs:66-164`, `C/link/tests.rs`, `ops/tests/tabs.rs:1685,1932`, fake clock and writer | Real writer congestion, focus, OOPIF navigation and first read after cancel require live journeys |
| Every supported frame kind decodes in each direction | `C/golden.rs:918-951`, `C/typescript.rs:1096`, `browser/extension/tests/golden-protocol4.test.js`, generated fixtures | A type pass cannot prove active document identity, CDP event order or delivery |
| No rich content is retained, storage gaps remain visible | `audit/mod.rs:660,724,879,891`, `ops/tests/audit_health.rs`, synthetic unique sentinels in every audience | OS ACLs, real file repair and restart must run on target OS |
| Preview agrees with execution on stable evidence, foreign material survives and repeated apply converges | `host/reconcile.rs:678`, `host/native_host.rs:1940,2522`, `host/macos_entry.rs:389`, harness writer goldens and fake platform contexts | HKCU, redirected Store view, Unix launcher, actual LaunchAgent and client reload |
| Never downgrade, start only verified images, record only an answering replacement | Version vectors, `host/update.rs:612,703`, `host/deployment.rs:1472,1692,2121`, `tests/fixed-installation-journey.mjs` | Candidate binaries and native package removal, sign-out and reconnect |

Use deterministic tables of transitions and injected barriers, including every failure position.
For a sequence of length N, test each confirmed prefix with a decisive and an uncertain next
member. Check that acknowledged members never disappear and a second completion cannot occur.
For waiters, trigger cancel before subscription, during parking and alongside notification.
For installation, vary present, absent, private, malformed, foreign and changed-since-preview.
A fixture must observe both effects and the reported result. An assertion on a formatted string
alone cannot prove ownership.

Use private constructors and exhaustive matches for permits, checked receipts, plan actions and
reservation completion. Narrow modules with `pub(super)` or `pub(crate)` where consumers allow.
Avoid a source-grep ban on dependencies inside the service. Put the authority callback in
assembly and test its observable ordering. Keep Cargo dependency checks in
`tests/guards/connectors.test.mjs:135-210`, generated output comparison and strict TypeScript
in CI, and the 500-test Rust ceiling (`tests/guards/test-budget.test.mjs:36`, ADR-0204).
Expand existing behavioral cases or replace weaker ones. Use no fixed sleeps or new test
framework. Retire a textual guard only after the replacement actually catches its failure.

## 9. Prioritized migration roadmap

Each package is independently reviewable. Complexity estimates are relative. Small changes one
local behavior, medium crosses modules, large crosses lifetimes or a process boundary. Each
package closes only after its acceptance checks pass, obsolete paths are removed, and applicable
contracts, fixtures and status agree. Require the repository's normal checks for changed files.
A changed golden needs a reviewed reason. Never merge a temporary bypass or publish a new promise
ahead of native proof.

```text
P1 approval owner --> P2 credential decision
                  +-> P3 permanent decision --> P6 popup delivery
P4 member effects                         P5 local tab lifecycle --> P6 handoff
P7 typed results                          P8 shared input descriptions
P9 registration inventory --> P10 roster cleanup
P11 update custody         P12 capability evidence and wire checks --> P6 release gate
P13 small cleanup is optional
```

### Immediate correctness and foundations

**P1. Share approval ownership (GI-02, medium, no prerequisite).** Construct one broker with
session state in service assembly. Reuse the existing broker and workspace cleanup hooks.
Remove the executor's allocation and unbound facade fallback from production. The risk is stale
callbacks or lock inversion during release. Keep callbacks outside workspace locks. No wire
change. **Done when** an assembled grant is visible to the intended prompt, gone on every
release path, isolated from a sibling and still valid while a delayed release cannot proceed.

**P2. Enforce subject-sensitive assent (GI-01, large, after P1).** Let authority combine
classified subject, applicable policy and acknowledgement. Pass a private subject kind from
typed and focused input and grouped fill. Reuse description, broker and final writer checks.
Remove independent decisions about whether acknowledgement suffices. Avoid double prompts
and keep ordinary all-open edits on the fast path. This corrects behavior visible to agents.
Settle the deadline and policy grammar questions in section 11 before changing them.
**Done when** all three paths agree, denial precedes edits, a mixed fill cannot partially act
before consent, and credential prompts never offer permanent grants. Replace obsolete
acknowledgement-only expectations with the full journey.

**P3. Serialize permanent choices (GI-03, medium, after P1).** Give the broker a scoped
reservation and a typed completion. Reuse the policy writer, current eligibility and existing
atomic file replacement. Remove the read-persist-decide gap and propagate storage failure to
the caller. Guard against abandoned reservations and deadlock. Preserve schema and exact-host
ceilings. **Done when** concurrent decisions have one winner, pre-reservation expiry writes
nothing, persistence failure grants nothing, and cancellation after commit cannot resume
browser work. Exercise both HTTP and browser-event ingress.

**P4. Retain multi-effect progress (GI-07/18, large, independent).** Extract a pure effect
reduction from composition, introduce a small operation-local accumulator and migrate close
then key in separately verifiable slices. Keep the original preflight and expectations. Remove
last-only exit logic. Preserve existing status vocabulary and review changed result goldens.
The risks are duplicate action dispatch and false confidence in ambiguous receipts.
**Done when** injected failure at every member preserves confirmed progress, intermediate
landings are settled, uncertainty survives cleanup, audit remains content-free and a retry
cannot be suggested for the entire operation.

**P5. Settle workspace tab transitions (GI-05/06, medium, independent).** Move preferred-tab
changes, life-bound pending offers and waiter wakeup to the store. Return a private selection
transition to flow. Reuse existing tab confirmation and cancellation owners. Delete handle-set
differencing and the 200 ms handoff slice only after explicit wakes are proven. Avoid lost wakes
and accidental tab selection. Keep established ambiguity rules. **Done when** focus, close,
open, multiple workspaces, disconnect, cancellation and deadline interleavings pass the
section 8 checks with no periodic shared-wait polling.

**P6. Confirm human handoff and popup results (GI-04/17, large).** Start with P5 and reject
known stale choices before local changes. Use P3 for permanent-choice results. Agree on
compatibility with P12 before shipping. Let service resolve recipient and eligibility, extension
own placement, and service finalize acceptance. Reuse Protocol 4 only where it can express
the promise. Add correlated outcomes only after compatibility review. Replace optimistic
management and undifferentiated publication success. The risk is mixed service/extension
versions or undoing a user's group. **Done when** the reproduced case, failed posting, own
workbench, ordinary localhost, rejected placement, buffered offer, two browsers, repeated events,
lost acknowledgement and update-in-place all preserve the intended owner and truthful UI.
A worker change requires packaged and installed checks plus the owner's release decision.

### High-value consolidation

**P7. Keep typed evidence through rendering (GI-08/09, medium, independent).** First move retry
to an internal cause. Then give script results a bounded Language projection and migrate each
remaining family with measured output parity. Reuse Outcome, typed facts and the lean envelope.
Delete a text key reader as its last use moves. Risk includes extra tokens and accidental data
retention. Preserve the four revision shapes until separately decided. **Done when** text-only
clients receive the useful answer, flow references retain full results, audit sentinels stay
absent, and changes to omission or prose cannot affect dispatch count.

**P8. Share input descriptions where useful (GI-10, medium, independent of P7 correctness).**
Pilot tabs with closed actions, shared applicability and existing bounds. Keep CLI syntax and
lenient reading separate. Remove duplicate action lists only after the catalog, decoder,
requirements and CLI fixtures agree. Avoid an all-tool schema rewrite. **Done when** changing
an action's common constraint has one definition, a deliberately missing arm fails a check,
and schema portability, examples, unknown-field behavior and the size budget pass. Stop the
pilot if it adds more exceptions than it removes.

**P9. Make registration lifecycle complete (GI-12, medium, independent).** First connect
LaunchAgent inspection and owned removal to the full journey. Then share the candidate
predicate and an intent-specific closed resource list between host, setup, doctor and preview.
Reuse native inspection and format edits. Remove duplicate platform lists. Keep app-container,
manual and foreign states explicit. Preview detail may grow, while install ownership must never
expand. **Done when** stable preview and apply agree, drift causes a reported recheck,
inspection errors are visible and install twice then remove leaves unrelated resources intact.

**P10. Make roster data effective (GI-13, small to medium, can follow P9).** Resolve environment
overrides with typed root and fallback fields, preserving stored Windows lookup and explicit
special behavior. Remove discarded fields or reject them. Reuse embedded tiles with a checked
lookup. Changing a fallback can move a client file, so compare the entire existing roster on
all target contexts first. **Done when** the 23 rows maintain their intended output, each
declared field is effective or rejected, and a fixture using an existing dialect and root
requires no new dispatch or UI code.

**P11. Protect update staging (GI-14, medium, independent).** Move the common stage/start path
into host update and transfer attempt ownership explicitly. Reuse Fetch, digest verification,
fixed installation and readiness. Remove shared-directory replacement and blanket pruning.
Preserve CLI and window eligibility differences. Avoid waiting on an installer while holding
its lock. **Done when** deterministic concurrent attempts cannot delete one another, bad or
partial downloads never start, abandoned staging is recoverable and a failed replacement
cannot be reported as ready. Test actual detached handoff on Windows and Linux.

### Incremental simplification and optional work

**P12. Prove capability claims and contracts (GI-11/15/16, medium, independent).** Reuse
CI, protocol fixtures, typed generation and release custody. First distinguish source, built,
packaged and interactively verified targets. Then require explicit guarded behavior in transport
fixtures and generate one closed vocabulary with TS examples. Remove only superseded mirrors
and fake-only feature flags. Avoid accidentally rejecting future tolerant inputs or enabling an
unverified target. **Done when** target selection matches artifacts, unsupported cases explain
themselves, a missing choice or handler fails conformance, and real relay tests still cover
late admission. Native macOS distribution is a separate project.

**P13. Remove needless dependencies (GI-19 and section 5, small, optional).** Bind the control
observer in assembly and move product control types inward with narrow re-exports if needed.
Retire the transport-taking facade method after its callers move. Keep callback ordering and
unchanged wire names. **Done when** concurrent control and reconnect cases pass and the
authority no longer requires a browser port to publish control changes. Leave the two JS
comparator copies alone while their shared vectors suffice. If packaging later needs a shared
source, verify both standalone artifacts before removing either copy.

**Deliberately avoid** a flag day, an additional browser family, service split, general plugin
loader, event bus, policy in the extension, one universal backend trait, speculative retry,
a new test-count target, or a release conductor. Existing processes and checked-in artifacts
remain usable at each step. For rollback, keep each internal change independently reversible.
Do not reverse persisted human choices, restore superseded tab ownership, downgrade an installed
service or replay an effect to recover a failed migration.

## 10. Areas that should remain unchanged

- The sole service authority, one executor, one workspace aggregate and the closed domain events.
  Separate approval and tab lifetimes inside those modules without inventing another runtime.
- Identity-bound per-user IPC, same-build desktop admission, plural profiles, leases and
  generation fences. A human's tab is never inferred from an opener, title or active window.
- The edge's safe-method resend list and the browser relay's hello and heartbeat machinery.
  Their respective failure evidence is materially different.
- The browser-specific home of CDP, focus, frame identity, real inputs, screenshot geometry,
  capture suppression, local buffering, ARIA interaction and isolated-world cancellation.
  Keep Acorn's parsing role distinct from the translator's conservative expression selection.
- Separate authority for document access and complete screenshots. Retain current control
  checks after writer contention, even when preflight already succeeded. Repeated checks at
  different times can be the only evidence that preconditions still hold.
- Distinct workbench audiences and their shared availability function, content-free retained
  history, independent storage health and explicit manual update checks. Preserve the managed
  policy trust and cache rules. Do not add periodic discovery or outbound telemetry.
- Per-format surgical config edits, platform-specific ACLs, peer identity, detach and native
  registration. Keep the fixed install home, development channel protection, release custody,
  user-owned data, historical ADRs and existing public identity.

## 11. Open questions and limitations

1. ADR-0209 D6 mentions an interactive floor of 60 s and an unattended credential policy
   exception. `ops/admission.rs:219-226` uses remaining time or zero. Ordinary calls top out
   at 30 s. The production path reviewed did not establish the named exception. Decide how
   consent interacts with the end-to-end deadline and which rules are expressible before
   changing policy grammar. Do not extend a caller's deadline implicitly.
2. Does a successfully reserved permanent human choice remain a requested policy edit when
   the originating operation is cancelled? Section 6 separates durability from execution.
   The product should specify what the two surfaces say at that boundary.
3. Which previously deployed Protocol 4 pairs are expected to support the new popup interactions?
   `compatibility.json` describes release blocks. `C/connection.rs:112-158,255-277` checks
   hello and identity. Neither alone proves receipt of an optional interaction. Establish
   a mixed-version fixture before choosing a correlated mechanism. Also decide whether queued
   handoffs require FIFO delivery or only the latest unconsumed tab per workspace.
4. The intended meaning of a successful bulk close with deliberately kept tabs needs an
   explicit acceptance example. The current operation reports kept tabs on its normal exit.
   Whatever the chosen wording, earlier verified effects must survive later failures.
5. This is a repository-wide architectural review with representative control-flow traces,
   not a line-by-line certification or a system penetration test. The analysis covered the five
   crates, browser workspaces, workbench assets, packaging, release automation, skills and
   test surfaces at their relevant boundaries. Historical material was used for design evidence.
   Private and machine-local material and unrelated untracked reports were excluded.
6. No Rust build or Rust test suite, fresh TypeScript compilation, installed process journey,
   native UI, external service check, package publication, deployment or real browser exercise
   was performed. The JS suites used checked-in outputs. The reported release evidence is
   historical. No measured throughput, idle CPU, real-world failure frequency or memory
   improvement is claimed. GI-03 and GI-14 require deterministic concurrency tests. GI-04's
   live service and physical browser half remains unverified.
7. Exact change counts for future platforms depend on their actual native interfaces. The
   change exercises are lower bounds. The priority is to make an existing behavior inherited
   wherever possible and to make unsupported behavior explicit when a mechanism genuinely differs.
