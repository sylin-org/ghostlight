# Release readiness

Read [RESUME HERE](LEDGER.md#resume-here), [AGENTS](../../../AGENTS.md),
[DEV-LOOP](../../DEV-LOOP.md), [ADR-0211](../../adr/0211-generic-invokers-specific-implementors.md),
[ADR-0200](../../adr/0200-the-install-journey.md) and the
[arch-2 handoff](../arch-2/LEDGER.md#integration-and-close). This batch collects
evidence for an owner decision. It grants no authority to publish, submit to a
store, push, merge, change public versions or alter a release channel.

## Candidate and isolation

- Identify the published and candidate images, package digests, carrier and target
  before testing. Keep the reviewed [peer matrix](../arch-2/PAIRS.md) and
  [target matrix](../../1.0/ACCEPTANCE.md#target-matrix) as expectations. Do not
  infer support from source, a fixture or a different OS.
- Use designated isolated test installations for registration, removal, mixed peers
  and update attempts. Verify home, native registration, client configuration, browser
  profile and endpoint isolation before writing. Preserve unrelated entries and the
  lab's development builds. Use standard adapters. Never downgrade to create a test.
- Keep development deployments, fixed-installation tests, release-channel swaps,
  explicit extension reloads and actual Store updates separate. Use local controlled
  artifacts for replacement tests. Coordinate desktop use with
  [desktop compatibility](../desktop-compatibility/LEDGER.md).
- Follow [Linux journeys D to F](../arch-2/LINUX.md#journeys-and-pass-conditions)
  and the native Windows contract. Record physical Mac evidence separately. Avoid
  external submissions and real user content in fixtures.

## Evidence

For each run record the target, revisions, hashes, expected behavior, observed
consumer or process result, recovery and residual gaps. Retain sanitized evidence.
Use applicable AGENTS checks for changes, including the extension freeze guard
for packaged bytes. Update the ledger with each signed-off commit. Mark a blocked
test with the missing prerequisite and continue independent work. Recheck affected
rows on artifact changes. Distinguish owner decisions from successful verification.
