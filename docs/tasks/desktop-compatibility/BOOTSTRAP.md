# Desktop compatibility

Read [RESUME HERE](LEDGER.md#resume-here), [AGENTS](../../../AGENTS.md),
[DEV-LOOP](../../DEV-LOOP.md), [ADR-0211](../../adr/0211-generic-invokers-specific-implementors.md)
and the [arch-2 handoff](../arch-2/LEDGER.md#integration-and-close).
Use the [Linux run board](../arch-2/LEDGER.md#linux-run-board) and
[journeys A through C and recovery](../arch-2/LINUX.md#journeys-and-pass-conditions)
as the baseline. The ledger holds task scopes, dependencies and results.

## Work on one desktop at a time

- Start with the installed build. Record image and extension identities, native display
  backend, desktop, browser, visible output and lock state. Use standard adapters and
  [Linux helpers](../../../tests/linux/README.md). Verify a real browser connection
  before any browser journey. Request a KVM switch or unlock only for the next live run.
- Compare with a native application or unmanaged browser under the same conditions.
  Separate Ghostlight defects from compositor policy, missing desktop services and
  browser limitations. Time-box platform diagnosis. Record inconclusive results.
  Avoid changing desktop policy, browser flags or security settings to manufacture a pass.
- Use disposable tabs, inert inputs and a controlled policy. Ask for the actual human
  gesture when a test requires it. Label automated decisions separately. Keep private
  data, credentials, machine identifiers and raw traces out of the repository.
- Restore the intended worker, policy and normal startup. Remove only owned fixtures.
  Leave L6 out per the owner's freeze exception. Do not displace a release test from
  the [release readiness batch](../release-readiness/LEDGER.md).

## Finish a task

Use the linked package criteria and [acceptance contract](../../1.0/ACCEPTANCE.md).
Record revision, environment, action, expected and actual result, cleanup and next
step in the ledger. Preserve failures alongside reruns. If a Ghostlight fix is needed,
record the reproduction, replace the faulty path, run the applicable AGENTS checks
and repeat affected journeys. Update the ledger in the same signed-off commit.
Report platform limits and missing evidence separately from passes. No release action.
