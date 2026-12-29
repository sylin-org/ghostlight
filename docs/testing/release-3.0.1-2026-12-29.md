# Ghostlight 3.0.1 delivery on 2026-12-29

[Release](https://github.com/sylin-org/ghostlight/releases/tag/v3.0.1) from
`35710bbf9b9e1a53bc74dba4b83d688a6b9ae99f`.
[CI](https://github.com/sylin-org/ghostlight/actions/runs/52474718644) and
[candidate verification](https://github.com/sylin-org/ghostlight/actions/runs/52475878483)
passed. The latter includes installed browser checks on Ubuntu and Alpine.
The release publisher verified the candidate and provenance. All twenty assets
were retrieved from the public release.

The Chrome Web Store accepted the candidate ZIP with SHA-256
`be3b98e1565a2054ccae6329c819bcd0b446dc64fd8a80c6d190d6378540853b`.
The publisher reported 100 percent distribution. The public update feed and
a fresh Chromium install independently confirmed 3.0.1.

## Linux observations

- Eight x86_64 deployments left development through the managed restore operation.
  Debian i686 received a fresh install. The service, desktop and command matched
  their published SHA-256 hashes on all nine desktops. All nine services answered
  on the release channel.
- Seven running browsers connected with 3.0.0 and the i686 browser connected
  with 3.0.1. The installed JavaScript, HTML and CSS matched the corresponding
  extension release on all nine systems. Store packaging can alter icons and
  manifests. The ninth browser stayed closed following earlier desktop freezes.
- Guix ran the unmodified command and service, including a browser connection.
  Its desktop could not start because the conventional ELF interpreter was absent.
  No binary was patched. Browser readiness alone does not establish window readiness.
- A connected 3.0.0 browser does not prove the newer popup confirmation behavior.
  See [pairing guarantees](../tasks/arch-2/PAIRS.md).

## Remaining distribution work

The GitHub release includes the candidate npm tarball with SHA-256
`842fcf5e445b35e1f8792d7ea9aacf0fd9c0dd575fea65ab65d13bd8ee409eab`.
npm, the official MCP Registry and WinGet still report 3.0.0. The coordinated
public version remains at 3.0.0 pending reconciliation. The online parity check
must continue to flag this difference. Use the [release procedure](../RELEASE.md)
for downstream delivery and verify the package bytes again before advancing pins.
