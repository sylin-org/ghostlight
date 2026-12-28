# ADR-0211: Generic invokers, specific implementors

Date: 2026-12-28

Status: Accepted by owner direction on 2026-12-28. No change to published behavior.

## Context

The [assessment](../research/generic-invokers-specific-implementors.md) at `1b8f249a`
traces 19 findings through five crates and the browser workspace. A service can already
execute the same request for MCP, CLI and flow. Yet workspace release clears a different
approval broker from the one that granted access. A worker can mark a tab managed before
the service accepts it. A later failure can hide earlier closes. A simplified port can
pass tests without performing the final writer check.

The stale recipient was reproduced in a worker fixture. The two races in GI-03 and GI-14
are hypotheses to exercise under controlled interleavings. The review did not establish a
live browser incident, an exploit or a rate of failure.

Build on [ADR-0203](0203-one-owner-for-each-fact.md),
[ADR-0209](0209-the-3-0-lean-domain-architecture.md) and
[ADR-0210](0210-co-pilot-tab-lending-cli-scopes-and-progressive-trust.md).
D1 clarifies and amends the timing of 0209 D6. D2 makes a
change to 0210 D1 placement order. D1 and D5 specify the results owed by 0210 D3.
The [batch](../tasks/arch-2/BOOTSTRAP.md) distinguishes compatible work from those
choices. Other decisions remain in force. No version, new policy
key, new supported pair, store submission or release is decided here.

## Decision

An invoker supplies identity, intent, deadline and cancellation. The service owner of a
guarantee derives it once and checks it wherever the underlying evidence can change.
An implementor supplies the physical operation, its limitations and a receipt the owner
can verify. For example, a new caller inherits authorization and completion by entering
the executor. A new browser command must prove when it was written and what subject
answered. It cannot inherit an optimistic success default.

Keep one executor, workspace aggregate, authority facade, Chromium port and completion
path. Keep edge protocol handling, extension-local Chrome and DOM work, OS identity,
native registration and file syntax with their implementors. Keep plural workspaces,
browsers and connections. Do not add a process, crate, registry of handlers, event bus,
workflow engine or universal backend trait.

### D1. Bind human assent to the live subject and workspace (GI-01, GI-02, GI-03)

Construct one broker per service graph. Inject the same handle into session, executor and
workbench. Actual workspace end clears its pending work and short grants. A delayed release
has no such effect until it succeeds. Notify outside workspace locks.

Authority combines a typed live subject, required caller acknowledgement and applicable
policy. Deny wins. Credential input requires human assent even under ordinary allow.
An ordinary grant cannot satisfy it. Preserve scoped, expiring grants keyed by workspace,
host, capabilities and subject. Never offer or honor permanent credential consent.
Resolve mixed fills before any edit. Recheck physical subject, authority, runtime and
deadline after the wait and at the writer. Keep ordinary all-open work prompt-free.

The deadline rule is to use the remaining monotonic request budget, including any parent
budget. No implicit 60-second extension. A required prompt with no reachable UI or time
left fails closed. Defer the unattended exception mentioned in 0209 D6. Schema 5 gains
no new grammar and no current broad allow implies that exception.

Both surfaces submit to one broker transition. Reserve a still-live request once. Expiry,
cancellation or release first means no write. A winning reservation accepts a separate
human request to edit policy. Recheck exact-host eligibility, writable user layer and
managed ceilings under the policy writer. Persist atomically without a broker or workspace
lock, publish after commit and settle once. Abandonment before commit grants nothing.
After reservation, cancellation can stop the invocation but cannot revoke the human edit.
Report a committed edit and a stopped invocation separately on either surface. Never
grant on storage failure or dispatch after cancellation. Recover committed state from
policy on restart.

### D2. Make the workspace authoritative for tab custody (GI-04, GI-05, GI-06)

A human popup gesture is the only source of a lend. Service checks the exact live browser,
eligible HTTP(S) tab, own workbench endpoint and requested recipient. An invalid named
recipient cannot fall back to another. A compatible unaddressed offer may wait. Preserve
the bounded eight-entry buffer, oldest compatible first, expiring the oldest on overflow.
Within a workspace retain the latest unconsumed share for the wait result. Replacing that
notification never releases an accepted tab. Invalidate stale browser lives.

Distinguish rejected, buffered, reserved and accepted. Reserve before extension placement,
verify the physical tab and group, then confirm the same offer at the service. Report success
only after acceptance. Reconcile lost replies against actual ownership. Undo only placement
still attributable to that attempt. Never close a human tab as compensation. D7 governs
peers unable to confirm.

Session records exact transitions from confirmed share, open, focus, close and loss.
Opening or focusing another tab ends the shared preference. Normal omission can then be
ambiguous. A flow can keep its own explicit target from the returned transition. Waiters
subscribe and check under one synchronization discipline. Cancellation or expiry observed
before consumption leaves the offer intact. Wake on change, cancellation, teardown or
deadline. Unsubscribe on every exit.

### D3. Account for every dispatched member (GI-07, GI-18)

Operations share pure progress reduction with composition. Keep the original target set
and each tool's preflight. Separate terminal status from known, absent and possible effects.
Retain confirmed progress, deliberate skips, uncertainty and unreached work through every
exit, including local cleanup failure. No whole-operation replay advice after a possible
effect. Finish once with bounded facts and content-free audit counts.

For example, closing A and C while a local interlock protects B completes the sweep with
two closed and one kept, effect applied. B remains bound. All kept means zero closed and
no effect. A lost receipt for C instead preserves A, records B as kept and C as uncertain,
and cannot claim completion. Keys must settle each actual landing before another stroke
and evaluate the requested final expectation once.

### D4. Keep behavior independent of presentation (GI-08, GI-09, GI-10)

Language owns shared variants, applicability and bounds. Pilot tabs only. Keep deliberate
leniency, branch refusals, CLI syntax, flow references and capability decisions explicit.
Keep private typed causes through retry and typed results through projection. Language
produces bounded useful text alongside facts. Intake owns protocol formatting, including
the four existing revision shapes. Preserve images and full flow data. Select audit fields
independently. A prose edit or omitted field must never change dispatch count.

### D5. Require truthful transport results (GI-11, GI-17, GI-19)

Require guarded dispatch at the actual writer, explicit unsupported cases and checked
receipt identity. Express optional digest behavior in fixtures. Bind the existing control
observer once in assembly. Authority owns control intent and state. Chromium converts
them to wire messages.

Keep the desired popup snapshot separate from per-connection delivery. Coalesce to the
latest view and bound retries by generation. A successful write cannot establish a human
decision. Settle choices from D1 with a correlated result. Never resend a decision as a
snapshot. A reconnect restores current state and cannot revive an expired prompt.

### D6. Own resources through verification (GI-12, GI-13, GI-14)

Host resolves an intent-specific list for preview, apply, doctor and removal. Every resource
has applicability, observed ownership, action or skip reason and a verification condition.
Reinspect under the appropriate lock. Surface drift, errors and partial success. Preserve
foreign material, private views, native ACLs and format-specific edits. Every roster field
must affect resolution or be rejected. Keep genuine special strategies explicit.

For a user-initiated update, share staging and start while retaining the different evidence
available to CLI and window under [ADR-0206](0206-a-version-check-the-person-starts.md).
Each attempt owns verified private staging through installer consumption or proven exit.
Use positive custody evidence. Spawn, elapsed time and version alone are insufficient.
Never wait on a child while holding its installation lock. Reclaim only abandoned owned
attempts. Keep permanent paths fixed and require an answering replacement before readiness.

### D7. Prove compatibility at the boundary (GI-15, GI-16)

Keep relay 4/5 openings on relay 6, Protocol 4 tolerance, stable MCP names, stored audit
compatibility and the current release blocks. Generate one closed approval vocabulary and
check serialized examples in Rust, strict TypeScript and the worker. Unknown wire input
must remain safe. Count a supported interaction only when both peers can demonstrate it.

Before changing packaged popup behavior, exercise published and candidate peers in both
directions. Record an explicit compatibility decision against
[compatibility.json](../../compatibility.json). Prefer negotiated additive confirmation
where proven. Otherwise plan a coordinated block change and leave the old contract intact
until decided. A new peer must disclose unavailable confirmation and keep unrelated work
usable. Never silently remove an existing supported pairing.

Separate source, native build, packaged selection and interactive evidence for each
target. Use the [desktop matrix](../tasks/arch-2/LINUX.md) to compare versions of the
same shell and different session types on the same candidate. CI package installation
cannot establish focus, tray, broker visibility or browser recovery. No macOS distribution
or additional browser family is implied.

### D7 amendment of 2026-12-28. Negotiate confirmed popup interactions

Use the [four peer combinations](../tasks/arch-2/PAIRS.md) on Protocol 4. A candidate
worker offers `popup_protocol: 1`. Only an exact echo linked to a valid browser life
enables correlated outcomes for that connection. Clear negotiation on reconnect.
A candidate worker without confirmation explains the missing interaction and leaves
ordinary operations usable. A candidate service continues to check legacy one-way
requests but cannot promise that an old worker waited before moving a tab. Keep the
published 3.0 block. Never send new exchanges to a peer that did not negotiate them.

The published worker ignored the service's canonical `pending_approval` field in the
fixture. The candidate reads that field, including explicit null, before the older
`approval` alias. Rolling back either side loses confirmation on reconnect and cannot
undo a committed decision or trigger a retry. Packaged and installed checks remain
required before making a public claim.

### D7 amendment of 2026-12-28. Apply a downloaded Store update when idle

The [Alpine run](../tasks/arch-2/LINUX.md#alpine-toolbar-handoff-on-2026-12-28)
found an old worker still active after Chromium downloaded its replacement.
A [native connection keeps the worker alive](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle).
The browser owns update discovery, delivery and installation. The worker
handles [onUpdateAvailable](https://developer.chrome.com/docs/extensions/develop/concepts/extensions-update-lifecycle)
locally. It never requests an update check, fetches code or changes service
update policy ([ADR-0206](0206-a-version-check-the-person-starts.md)).

After a quiet interval, let Chromium reload the extension. Defer while
requests, transfers, popup interactions, approvals, recordings, managed
tabs or browser attachments need this worker. Reload clears
[session storage](https://developer.chrome.com/docs/extensions/reference/api/storage).
Recheck after querying open popups. Heartbeats and refusals cannot restart
the interval. The replacement connects through the ordinary hello. Never
replay prior commands. This requires the outgoing worker to contain the
handler. Verify the enabled version and a browser action after reconnect.

## Consequences and alternatives

Small private result types, reservations and per-attempt state add lifecycle tests. They
replace guessed selection, stale cache invalidation and optimistic delivery. A single
global broker would couple unrelated service graphs. A mutex held through disk writes
would block unrelated decisions. Converting every sequence to flow would invent steps
and audit records. A universal schema generator would obscure legitimate differences
between teaching, accepting and authorizing an input. Stop the pilot if complexity grows.

Land reversible slices, remove the old path once the replacement proves the same promise,
and keep the contracts current with each change. Never roll back by replaying effects,
undoing human policy, taking back a tab or downgrading a live installation. The
[ledger](../tasks/arch-2/LEDGER.md) records evidence for all 19 findings, including any
deferred cleanup and missing native proof.
