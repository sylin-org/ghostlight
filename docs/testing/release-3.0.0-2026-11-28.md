# Ghostlight 3.0.0 publication -- 2026-11-28

The publication sequence of [`docs/RELEASE.md`](../RELEASE.md), run on the owner's Windows machine
at the owner's explicit direction ("Go for it!").

## Source

- `v3.0.0`, tagged on candidate source revision `3640c4da4590fdb97336b446a07a5b71ec6a8438` (`dev`:
  `chore(release): prepare 3.0.0 plugin manifests, release notes, and preflight`).
- Push CI run `46211142313` passed `11/11` jobs on that commit across Windows and Linux, including
  process journeys and browser journeys.
- Release candidate run `46211766955` passed `10/10` jobs and assembled the complete `3.0.0` bundle
  (18 payload artifacts plus `SHA256SUMS` and `release-candidate.json` = 20 release files), with
  CycloneDX SBOMs for all 5 workspace crates, keyless Sigstore GitHub build-provenance attestations,
  and clean-runner bundle install, MCP, browser, and uninstall journeys on Ubuntu 22.04, Ubuntu
  24.04, and Alpine. `scripts/check-release-candidate.ps1`, `gh attestation verify`, and the
  publish scripts verified the bundle locally.
- 3.0.0 ships the 5-crate Rust domain workspace and unified TypeScript `browser/` workspace
  ([ADR-0209](../adr/0209-the-3-0-lean-domain-architecture.md)) together with human-initiated tab
  lending, named CLI `--session` scopes, progressive trust Step-Up approvals, and Agent Skills
  ([ADR-0210](../adr/0210-co-pilot-tab-lending-cli-scopes-and-progressive-trust.md)). Relay 6
  accepts Relay 4 and 5 openings, and Chrome adapter `3.0.0` pairs with the `3.0` service block in
  [`compatibility.json`](../../compatibility.json).
- Before Chrome Web Store submission, `sylin-org/website` (`3e3033c`) refreshed
  `https://sylin.org/ghostlight/privacy/` (`Last updated: 2026-11-28`), and the workflow-built
  `ghostlight-extension-v3.0.0.zip` (SHA-256
  `42011d9e9aebb9e351797e3c0203281eedf48f24fbd275ceb55191275e921767`) was uploaded and staged via
  Chrome Web Store API V2 ([store submission record](extension-3.0.0-store-submission-2026-11-28.md)).

## Channels, in the order they were published

1. Chrome Web Store: after Chrome Web Store review approved the staged `3.0.0` revision of
   `Ghostlight in Browser` (`lejccfmoeogmhemakeknjjdhkfkgncdl`), it was published at 100 percent.
   The public CRX update feed served `3.0.0` (CRX SHA-256
   `7f57fe103cf8dc9382a9c6368e646de1be044ba63ac9b76f3b74788ad73121ab`), observed and recorded with
   `scripts/reconcile-chrome-store.ps1 -WriteObservedState`.
2. GitHub: the release `v3.0.0` (`https://github.com/sylin-org/ghostlight/releases/tag/v3.0.0`),
   drafted and published with `scripts/publish-github-release.ps1` using
   [`docs/release/notes-v3.0.0.md`](../release/notes-v3.0.0.md), marked `latest`, not a draft and
   not a prerelease, with all 20 release files (the 18 artifacts, `SHA256SUMS`, and
   `release-candidate.json`). The script verified every provenance attestation and re-downloaded
   every draft asset for an exact SHA-256 comparison before flipping the draft live.
3. `main`: fast-forwarded to `dev` (`85b1e495`, and then to the public-status commit) so the
   `sylin.org` short installer commands (`get.ps1` and `get.sh`) and plugin manifests serve `3.0.0`.
4. npm: `ghostlight@3.0.0`, published with `scripts/publish-npm.ps1` and served under `latest`. The
   public tarball downloaded from `https://registry.npmjs.org/ghostlight/-/ghostlight-3.0.0.tgz`
   matched the candidate's exact SHA-256
   (`48ea2cac7bd94d0eaddefd9538befeda6cdad36ec6c878eb1fe1a6fadd58354d`, npm shasum
   `61c51b40bedfd60a3d1a03de3963a26e3ce2a92f`).
5. MCP Registry: `org.sylin/ghostlight 3.0.0`, published with `scripts/publish-mcp-registry.ps1`
   and verified as `latest` at
   `https://registry.modelcontextprotocol.io/v0.1/servers?search=org.sylin%2Fghostlight&version=latest`.
6. Website: `scripts/publish-website.ps1 -Version 3.0.0` refreshed `sylin-org/website`, and
   `scripts/check-public-surfaces.ps1 -Online` confirmed that GitHub, npm, the Chrome update feed,
   the official MCP Registry, and `https://sylin.org/ghostlight/` agree on `3.0.0` with Chrome
   adapter `3.0.0`.
7. WinGet: at publication WinGet served `2.0.3` (observed with `winget show`, after
   [microsoft/winget-pkgs#479983](https://github.com/microsoft/winget-pkgs/pull/479983) merged). On
   the owner's go the same day, the `3.0.0` manifests went to
   [microsoft/winget-pkgs#492118](https://github.com/microsoft/winget-pkgs/pull/492118), generated
   by `scripts/prepare-winget-manifest.ps1 -ValidateWinGet` from this release's own assets. The
   installer hash in the manifest
   (`675024209e47945773caf3bca41f030710209e2f39fd0935669a7c814c4883c8`) is the one in the public
   release's `SHA256SUMS`. WinGet serves `2.0.3` until Microsoft merges it.

## Public consumer smoke

- Windows, the owner's machine (without modifying the local development channel):
  `npx --yes ghostlight@3.0.0 --version` resolved from the public npm registry and reported
  `ghostlight 3.0.0`, and `npx --yes ghostlight@3.0.0 status --json` connected cleanly to the live
  `3.0.0` service (`running: true`, `version: "3.0.0"`, browser attached).
