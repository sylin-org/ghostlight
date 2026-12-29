# Protocol 4 popup compatibility

This is the P12 design evidence for [ADR-0211 D7](../../adr/0211-generic-invokers-specific-implementors.md).
The published peer is 3.0.0 at `1b8f249a`. A candidate speaks the same adapter
protocol and offers one additive popup exchange. Keep the 3.0 release block intact.
Versions alone never enable the exchange.

## Negotiation

The worker offers `popup_protocol: 1` on hello. The service echoes exactly 1 in
`hello_accepted` only for a recognized offer with a valid browser life. A missing,
malformed or unknown offer or response does not enable confirmation. Reconnect and
replacement start with no negotiated state. Match results to the live connection and
the requesting interaction. No action is replayed on timeout or reconnect.

| Service | Extension | Required behavior |
| --- | --- | --- |
| Published | Published | Keep original one-way events. There is no confirmation. |
| Published | Candidate | Missing echo leaves the browser connected. Explain that the service cannot confirm these popup actions. Workbench decisions and ordinary browser work remain available. |
| Candidate | Published | Omit the echo and new results. Continue accepting the old events and checking ownership. Never credit the old worker with confirmed placement or policy persistence. |
| Candidate | Candidate | Only exact negotiation permits reserved placement and correlated decision results. A stale reply, lost reply or retired recipient cannot announce success. |

The legacy extension places a tab before the service sees it. Only updating that
extension can reverse this ordering. Do not ship the new guarantee as a property of
every legacy pairing. Reverting either peer loses confirmation at the next handshake.
Preserve accepted tabs, grants and unrelated relay traffic. Never down-install a
running service as a compatibility test.

## Evidence on 2026-12-28

- The released worker harness in `browser/extension/tests/worker.test.js` sent no
  offer. It accepted a hello answer without an echo, with 1 and with unknown 2,
  ignored a future popup-result frame and acknowledged heartbeat 113 in all three.
  Each run used a fresh in-memory fake Chrome port.
- Feeding the actual `frames/popup_context.json` fixture to that worker displayed
  one session and no pending approval. Adding the alias `approval` displayed
  `approval_1`. The checked-in service sends `pending_approval`. The existing
  worker test used the alias alone. The new worker must read the canonical field
  first, including explicit null, and tolerate the old alias.
- The connection tests exercise the real Protocol 4 reader, unknown choices,
  defaulted readiness, repeated attachment and invalid life. P12 uses a simulated
  confirmation responder for the candidate. P6 must replace it with the production
  handshake and repeat the matrix with candidate bytes. The relay 4, 5 and 6 opening
  check belongs to `intake::opening`. None of these fixtures proves desktop display.

The P6 rerun used the 1b8f249a worker and extracted candidate ZIP bytes
(SHA-256 019511937f821f70a8d42764def526eebd6c9267b339a6e827d74181aaa1cd8f)
against both scripted native ports. All four acknowledged heartbeat 113. The old
worker stayed one-way and missed the canonical prompt against either fixture.
The new worker displayed the canonical prompt and declined sharing without an
echo. With the echo it waited for reservation and acceptance. The production
reader and generation replacement tests also passed. The [Alpine Store rerun](LINUX.md#alpine-toolbar-handoff-on-2026-12-28)
verified the published adapter with a development service, including
reconnect and live tool use. The [Bluefin development run](LINUX.md#bluefin-development-extension-and-renderer-lifetime-on-2026-12-28)
verified negotiated popup lending, decisions, explicit unpacked reload
and reconnection with the candidate service. The same Chromium process
then reconnected to the restored Store copy. A published service with
the candidate worker and a real in-place Store update remain open.

The [L3 recipient retest](LINUX.md#bluefin-handoff-and-approval-retest-on-2026-12-28)
changed only popup.js and lib/popup-view.js. The worker and both protocols
are unchanged. Reviewed 44 files in the keyed development ZIP, SHA-256
f5f018d46f3d3968d89d9c413364fa7a0af1e28bd636defc4b8c8d22bd3ce22a.
The corresponding unkeyed ZIP recorded by the freeze guard has SHA-256
0a961d33eaf8f3dfc27d82af04188d113d3efc121dcc83bbf7a3ff2cfac2f82d.
Neither package was submitted.
