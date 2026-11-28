# Ghostlight for a compliance team

Ghostlight enforces signed, host-scoped RAWX policy over visible browser work on the user's own
endpoint. There is no vendor policy cloud: your organization owns the policy manifest, the Ed25519
and ML-DSA-65 signing keys, the endpoint bootstrap, and the file or HTTPS distribution URL.

## Roll out safely

1. Author minimal Schema 5 (or Schema 4) grants that allow (`allowed`) or Step-Up gate (`ask`) the
   exact hosts and independent RAWX capabilities each role needs. Any capability an organization
   sets to `ask` or leaves denied cannot be escalated to `Always allow` by a local user policy.
2. Run a short pilot with no policy to collect content-minimized `audit.jsonl` traffic.
3. Validate and preview your candidate manifest before deployment with `ghostlight policy validate`,
   `ghostlight policy explain`, and `ghostlight policy simulate <policy.json> <audit.jsonl>`.
4. Generate offline signing keys (`ghostlight policy keygen`) and publish a monotonically sequenced
   bundle (`ghostlight policy publish`).
5. Deploy `managed.json` via MDM/GPO (`%PROGRAMDATA%\Ghostlight\managed.json` on Windows,
   `/etc/ghostlight/managed.json` on Linux).
6. Verify organization identity, sequence number, and signature status on the workbench **Policy**
   tab (Policy Passport).

The complete schema, signing commands, bootstrap paths, and failure behavior are in
[`governance-configuration.md`](governance-configuration.md).

## What to verify

Exercise one permitted read, one permitted action, a host denial, a capability denial, and a
model-driven close denial. The MCP result, browser receipt, workbench History, Policy Passport,
and JSONL audit must agree. An enforced denial must carry the same denial id and grant attribution
as audit.

Test update failure too. A bad signature, rollback, malformed source, or unreachable source must
retain the active verified bundle. A configured cold start without a valid source or cache must
fail closed. Repeated denials must leave later permitted requests available without a session
review or resume. Credential-input acknowledgement must not override configured policy or a
person's Pause or End session; without acknowledgement, the call returns guidance and creates no
session hold.

## Collect evidence

Set `GHOSTLIGHT_AUDIT_FILE` to an organization-collected local path and use the endpoint's existing
file collector. Each record carries opaque correlation ids, the complete RAWX requirement set,
decision attribution, managed `policy_seq`, optional CLI `provenance.session_scope`, terminal
outcome, governed host, and bounded measurements. It excludes paths, queries, fragments, arbitrary
page text, selectors, form values, file contents, scripts, screenshots, dialog text, policy rules,
and credentials.

Ghostlight does not upload audit or send direct syslog/HTTP. The exact record contract and safe
collection pattern are in [`siem-integration.md`](siem-integration.md).

## Keep the human controls

Managed policy does not replace visibility. Keep the toolbar, denial receipts, dedicated tab
group, workbench history, Step-Up approval prompts, and explicit pause, resume, and end-session
controls available. In-page feedback remains passive, with interactive runtime control in the
Ghostlight window and the extension toolbar popup. The browser-local preserve-tabs setting remains a
second gate beneath policy.

Before rollout, require the checksum-bound package, matching extension, provenance attestation,
clean install/upgrade/uninstall evidence, visible-browser policy journey, and native notification
smoke test in [`../1.0/ACCEPTANCE.md`](../1.0/ACCEPTANCE.md).
