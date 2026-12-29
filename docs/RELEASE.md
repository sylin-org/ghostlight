# Releasing Ghostlight 2.0

This is the release plan for the current implementation, the 2.0 line (ADR-0197). The completed
0.8 publication record and the 0.8 harvest layer were retired on 2026-08-27 and live only in git
history. The old raw-binary packages and implementation cannot be relabeled; their accumulated
platform facts and publication lessons are carried by this pipeline and its records.

Gate state and evidence for the 1.x releases are kept in the
[1.x release gate record](RELEASE-CHECKLIST.md). This file remains the process authority; the
checklist points here instead of restating the process.

No release action is authorized merely by this document. Tags, pushes, packages, store
submissions, registry mutations, website publication, and external messages require explicit owner
approval.

## Process rule

A release step must do at least one of these:

- prevent a failure already observed in Ghostlight or its delivery chain;
- prove a promise a user will depend on; or
- make a published failure safer to diagnose or recover.

Keep candidate verification, immutable artifact publication, store reconciliation, and optional
directory work independent. Do not recreate the 0.8 master release conductor, make a trust-footer
date a build gate, commit generated checksums after tagging, or hold a release for an optional
directory submission.

## Branches

Prepare all work on `dev`; build and publish its exact candidate commit. Advance
`main` only after public delivery and compatible store delivery are observed.
Do not create a release branch. Incomplete experiments stay outside the candidate
in preserved archive tags or stashes until their work resumes on dev. Historical
records remain intact. Dependency updates are made on dev without automated PR
branches.

## Release unit

One Ghostlight version comprises three executable images and what delivers them:

- `ghostlight-service`, the service with its bundled workbench pages. It is at the product
  version.
- `ghostlight-desktop`, the shell that draws the window, the tray and the notices. It is built
  with the service and is at the product version.
- `ghostlight`, the edge: the MCP relay, the browser relay and the front door to the service. It
  and the `relay` crate it links are at the relay revision, `6.0.0` for relay protocol 6 (accepting
  revisions 4, 5 and 6). They change only with their protocol, so a service release keeps the
  edge's version (ADR-0199 Decision 8).
- the mandatory checksum-bound `ghostlight` npm launcher, whose bare command remains an MCP stdio
  edge and whose subcommands reach the native service;
- one Windows WinGet archive, the one-line installers (`get.ps1` and `get.sh`, served from
  `main`), and candidate-derived WinGet manifests (WinGet is a carrier for `ghostlight install`,
  which installs into `~/.ghostlight/bin` and never replaces a newer copy with an older one);
- the self-contained Windows Claude Desktop MCPB, a carrier that runs its bundled installer on
  every Claude Desktop start and installs only over an absent or older set. It ships with every
  release (ADR-0197 amendment of 2026-10-20, which ended its retirement after 2.0.0);
- the Ghostlight plugin (`packaging/plugin/ghostlight/`) for Claude-schema and ZCode
  marketplaces, at its own version (ADR-0144). The marketplaces read it from `main`, so it reaches
  its users when `main` advances, and its version moves only in the plugin step (Candidate gates);
- the independently delivered but contract-matched `Ghostlight in Browser` Chromium adapter from
  the Chrome Web Store, at its own version (the store ZIP is in the candidate); and
- checksums, GitHub build-provenance attestations, one SBOM per workspace crate, license notices,
  source archive, and release notes.

A package ships a tested set of the three images, and the images are raw binaries in the release.
The extension keeps its established name, store identity, artwork, settings, and permissions.

## Linux payloads for 3.0.2

Use scripts/build-linux-images.sh once per supported CPU. A single Linux set
contains the static musl edge and service and a dynamically linked GTK window.
The installer, npm launcher and in-product updater use the CPU alone. The
desktop needs WebKitGTK 4.1 and an indicator library. Alpine also needs
gcompat and libgcc. A host without a conventional loader needs a host runtime
that can launch the unchanged desktop executable. Never patch release bytes.
For Guix, follow the [private runtime procedure](guides/installation.md).
For a prior Linux install use the new installer or npm launcher for the
transition from the older libc-specific asset names.

## Candidate gates

Before spending a candidate build, inspect release access without exposing credential values:

```powershell
pwsh -File scripts/check-release-access.ps1 -CredentialFile local/.ghostlight-release.env -Online
```

The command is read-only. GitHub and npm access are required for their publication channels. MCP
Registry and Chrome API credentials enable optional automation and are reported without becoming
release blockers. npm authentication lives only in the gitignored, owner-private `local/.npmrc`.
Use `npm login --userconfig local/.npmrc` to refresh it. The access check and npm publisher use
that repo-local configuration; do not write release tokens into the shared home npm config.

Chrome can always be submitted through its Developer Dashboard, which is the
fallback used by 0.8. API V2 automation requires `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`,
`CWS_REFRESH_TOKEN`, `CWS_ITEM_ID`, and `CWS_PUBLISHER_ID`. If desired, a revoked refresh token can
be replaced with `scripts/get-cws-refresh-token.ps1`; the helper validates OAuth state and PKCE,
stores the token in the machine-local credential file, and never prints it.
The non-secret publisher id may instead be supplied to the Chrome access and publication scripts
with `-PublisherId`; OAuth secrets remain in the machine-local credential file.

### Source

The clippy row closes on green CI for the release SHA on both OS lanes (ubuntu-latest and
windows-latest); the local preflight does not repeat it.

```sh
node scripts/build-browser.mjs
npx --prefix browser tsc -p browser/tsconfig.json --noEmit
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npm --prefix browser/extension test
node --test "browser/page-runtime/tests/*.test.js"
npm test --prefix packaging/npm
node --test packaging/mcpb/test/launcher.test.js
cargo audit
cargo deny check licenses bans sources
cargo build --workspace --target-dir .target-ghostlight-1.0
node tests/process-journey.mjs
node --check crates/service/ui/app.js
node --check tests/workbench-preview-server.mjs
pwsh -NoProfile -File scripts/check-public-surfaces.ps1 -Release
pwsh -NoProfile -File scripts/check-repository-integrity.ps1
pwsh -NoProfile -File scripts/package-extension.ps1
```

CI runs the Rust, extension, and process tiers on Windows and Linux. The extension artifact
uses a fixed file order and timestamp, so one packager given identical input produces identical
ZIP bytes. Two packagers need not agree: the same tree gave `cfa6226d...` packaged on a Linux
test machine and `bddfb37a...` in the release workflow (2026-10-20). The release workflow's
artifact is the one a store submission uploads, and the one the freeze record holds. The ordinary
public truth check is offline and deterministic. `scripts/check-public-surfaces.ps1 -Online` is a manual
reconciliation against GitHub, npm, the Chrome update feed, the official MCP Registry, and the
canonical website; a transient external outage does not make an otherwise valid source commit
fail CI.

ADR-0102 Decision 9's dogfooding boundary is a per-feature review check, not a standing release
gate. The durable invariant behind it is the frozen set: `crates/edge`, `crates/relay` and
`browser/extension/` change only when an already-real process boundary requires it, never to carry a
product feature, and the extension stays policy-free. Two guards hold that set. The edge guard,
`node --test tests/guards/connectors.test.mjs`, ties `crates/edge` and `crates/relay` to the last
published relay revision. The extension freeze, `tests/guards/extension-freeze.test.mjs`, holds
every packaged extension file (ADR-0200 Decision 16). Review each release's diff against that rule
rather than against an empty one. ADR-0102's own acceptance item 9 states the boundary more strictly
than its decision body does; reconciling the two in a marked amendment is a G0 item in the
[1.x release gate record](RELEASE-CHECKLIST.md).

### The plugin

This step is the one place the plugin's version is checked and raised. Its marketplaces serve
the files `main` holds under the version those files name, so an edit that reaches `main` at an
unchanged version ships with no version to tell it apart. Before the candidate commit is
chosen, compare the plugin with `main`:

```sh
git diff --stat main -- packaging/plugin/ghostlight .claude-plugin/marketplace.json marketplace.json
```

When a file differs and the version still equals `main`'s, raise the version on `dev` in the four
places the integrity script pins: both manifests and both catalog entries. The raise is in the
candidate commit, so it reaches `main` with the release and never before.

### Desktop and package

For Windows and Linux:

1. Build a native release bundle with the original Ghostlight icon and bundled local UI.
2. Verify the package contains byte-exact Apache, MIT, commercial-module, and plain-language
   licensing files, then verify the published checksum and GitHub build-provenance attestation.
3. Install as an ordinary user on a clean machine.
4. Verify tray launch where the desktop provides one, non-tray Open access, open/hide/quit,
   desktop-startup failure, global search, plural snapshots, Status, notifications, MCP
   integrations connect/disconnect, JSONC/TOML preservation, and no remote WebView access.
5. Verify the native-host manifest names the installed edge, `~/.ghostlight/bin/ghostlight`
   (through `~/.ghostlight/manifests/org.sylin.ghostlight.json` on Windows, where every browser's
   registration names that fixed path).
6. Upgrade from the latest supported public release without clobbering unrelated state.
7. Uninstall and prove only Ghostlight-owned files, registrations, desktop entries, and selected
   harness entries are removed. Record the audit-retention choice.

Windows release binaries statically link the Microsoft Visual C++ runtime through
`.cargo/config.toml`. The clean-machine proof must still start every packaged executable on a
machine without a separately installed Visual C++ Redistributable; the build flag is a prevention,
not a substitute for the journey.

The manual `Build release candidate` workflow builds the three executables for Windows and Linux
from one locked workspace build, builds the deterministic WinGet archive, prepares the checksum-bound npm tarball and
self-contained MCPB, builds the deterministic extension archive and one pinned CycloneDX SBOM for
each workspace crate, then assembles one candidate unit:

- one WinGet archive;
- six versioned raw binaries;
- the Chromium adapter;
- one SBOM per workspace crate, including the audited Windows peer crate;
- the npm launcher tarball; and
- the Claude Desktop MCPB.

`release-candidate.json` binds the normalized artifact coordinates, exact byte lengths, SHA-256
values, the version, the full source revision, and release status. `SHA256SUMS` is independently
recomputed by `scripts/check-release-candidate.ps1`. GitHub Actions creates build-provenance
attestations for every file in the candidate unit. The workflow uploads the unit for fourteen days.
It does not tag, platform-sign, publish, or mutate a store.

This deliberately retains the 0.8 trust model. Ghostlight has no Windows Authenticode certificate
and does not require one for 2.0. Artifact integrity comes from the immutable checksums and GitHub's
keyless build-provenance attestations, not a maintainer-held or platform code-signing key.

`ghostlight native-host check|install|uninstall` is the package-facing registration seam. It covers
Chrome, Edge, Brave, and Chromium; repairs missing or Ghostlight-owned stale state; and leaves
malformed or foreign state untouched. The package installs no Run key, scheduled task, or
systemd user service. The MCP edge and the browser edge start the service when it is not running.

### Browser and MCP journeys

Use the [pre-release integration matrix](testing/pre-release-integration.md) for executable
Windows installed-stack checks, both cold installation orders with Chrome already running,
and the required visible Linux/package evidence. A passing development lane does not close
the package, store-adapter, clean-machine, or actual MCP-client gates.

Run the accepted matrix in [`1.0/ACCEPTANCE.md`](1.0/ACCEPTANCE.md) with a visible ordinary browser
profile. Include two supported Chromium families where available and at least three supported MCP
harnesses. Exercise concurrent sessions, screenshots, semantic and coordinate input, file upload,
dialogs, scripts, governed agent denial, blocked agent close, explicit agent tab creation, group
reuse across windows, orchestrator restart, browser restart, extension reload, and unknown-effect
non-replay.

Verify [ADR-0164's human-browsing boundary](adr/0164-govern-only-ghostlight-work.md) with the
candidate service and loaded adapter. Manual navigation, including a protected URL, produces no
Ghostlight activity, audit, policy response, notification, or tab hold. Child tabs and popups are
not automatically adopted, grouped, or attached to a debugger, including during agent work.
Manually moving a tab never causes regrouping, and manual closure remains available. The next
agent request checks the current destination; document changes still expire cached agent targets.

## Publication sequence

After all gates are evidenced and the owner approves, advance one independently recoverable channel
at a time:

1. Freeze versions and compatibility; build each release artifact from the approved commit.
2. Verify artifacts independently, including exact embedded UI/icon bytes and native-host paths.
3. Publish the matching browser adapter through deferred store publication if the store supports
   it.
4. Publish provenance-attested platform packages and immutable source/binary release assets.
5. Publish the exact candidate-bound npm tarball. Then publish candidate-derived WinGet
   manifests only after the referenced WinGet archive is observable.
6. Publish MCP Registry metadata only after the exact npm coordinate is observable.
7. Reconcile store feeds and public compatibility from independently downloaded artifacts.
8. Update `docs/public-status.json`, README release language, trust review stamps, website copy,
   distribution records, and changelog from observed public state.
9. Run one public install-to-first-task smoke per platform.

Never claim a platform, store, package manager, or compatibility combination before the public
artifact is independently observable.

### The 2.0 cutover

2.0 is a hard cutover (ADR-0200 Decision 16 and its amendments). There is no prerelease tag (the
owner, 2026-10-19): the release candidate is the bundle the release workflow builds from the
candidate commit, the staged extension waits for approval, and the cutover is then one sitting
from the same commit as the candidate. The detailed commands are in
[store-disclosure-2.0.md](release/store-disclosure-2.0.md).

Before the cutover, while every 1.x user is untouched:

1. Dispatch the release workflow on the candidate commit (`gh workflow run release.yml --ref dev`),
   download its `release-candidate` bundle and verify it with `scripts/check-release-candidate.ps1`.
2. Prove the install on Windows PowerShell 5.1, PowerShell 7 and a Linux shell: run the one-line
   installer from the candidate commit with `GHOSTLIGHT_FROM` naming the unpacked bundle
   ([installation guide](guides/installation.md#test-a-build-before-its-release)). The store still
   serves the 1.x extension, so load `extension/` from the candidate commit unpacked; its pinned
   key gives it the development id the install registers.
3. Upgrade a 1.x install on another machine while the store still serves 1.x. On a test machine
   that never ran 2.0, install 1.3.14 the way a user did (`npx -y ghostlight@1.3.14 install` and
   the store extension) and use it once from an agent. Keep no `npx ghostlight` client entry and
   no 1.x Claude Desktop extension on it, since either would put 1.x back. Then run step 2's
   installer command from a regular terminal and check: exactly one service runs, the policy moved to
   `~/.ghostlight/policy`, the 1.x audit log is archived under `state`, on Windows the Start-menu
   shortcut and the Installed apps entry are 2.0's, the 1.x popup says version mismatch, the
   agent's words are right, and the unpacked 2.0 extension reaches Ready.
4. Publish the 2.0 privacy page: put `docs/legal/PRIVACY.md` from the candidate commit on
   `https://sylin.org/ghostlight/privacy/` (the website repository, `sylin-org/website`), so
   reviewers read the text that matches the package. For 1.x users it only discloses more than
   their version does.
5. Submit the extension as `STAGED_PUBLISH` and wait for approval.

The cutover, in one sitting, in this order:

1. Publish `v2.0.0` as GitHub's latest release.
2. Fast-forward `main` to that commit, because the short commands fetch their scripts from `main`.
   This also publishes the plugin at the version its step set (Candidate gates, The plugin).
3. Publish the npm launcher with `scripts/publish-npm.ps1`. It refuses unless the GitHub release
   `v2.0.0` exists. Until it runs, npm's latest stays 1.3.14, so
   `npx ghostlight deployment install --restore` resolves a launcher with no 2.0 `--restore`. The
   final MCPB is a `v2.0.0` release asset with no publish step of its own.
4. Prove the frozen one-line strings and the launcher restore commands.
5. Publish the staged extension only when steps 1 to 4 hold and the public privacy page carries
   the 2.0 text.
6. On a clean profile on Windows and on Linux, run the public path once: the short install
   command, Add in the window, the store's 2.0 extension, the first prompt, and Ready.
7. Commit the public state on `dev` from what step 6 and the channels show:
   `docs/public-status.json`, `server.json`, `compatibility.json`, the README's "Where it stands
   today" block and its release details, `llms-install.md`, the installation guide (both keep
   their WinGet caveat, since the WinGet manifest is submitted only in step 9), the trust
   pages' "currently serve" lines (`supply-chain.md`, `faq.md`), and the date `v2.0.0` became the
   latest release in place of `Unreleased` in the CHANGELOG `[2.0.0]` heading (the tag keeps
   `Unreleased`). `scripts/check-public-surfaces.ps1 -Online` must pass. Then fast-forward `main`
   to that commit and rebuild the website with `scripts/publish-website.ps1` (a `-DryRun` first),
   which refreshes its install and public-status fallbacks.
8. Publish the MCP Registry record with `scripts/publish-mcp-registry.ps1` once npm serves
   `ghostlight@2.0.0` and `server.json` names it.
9. Submit the WinGet manifests once the `v2.0.0` archive is observable:
   `scripts/prepare-winget-manifest.ps1 -CandidateDirectory dist/release-candidate -ValidateWinGet`,
   then a pull request to `microsoft/winget-pkgs`. Until it merges, `winget install
   Sylin.Ghostlight` installs 1.x, which the 2.0 extension refuses; the release notes, the README
   and the installation guide say so.
10. Once the `microsoft/winget-pkgs` pull request merges, commit on `dev` the README and
    installation guide lines that say WinGet carries 2.0, in place of the caveat, and fast-forward
    `main` to that commit.

The MCP Registry and WinGet follow their observable inputs and never hold the steps before them.

Chrome upload and submission are separate explicit operations. `scripts/publish-extension.ps1`
defaults to `Plan` and makes no request. `Upload` and `Submit` each require both the named action
and `-Execute`; submission defaults to `STAGED_PUBLISH` so review approval does not silently make
the adapter public. The script uses Chrome Web Store API V2, validates the package version and hash,
and refuses warned or taken-down items before submission. The plan always prints the exact manual
Developer Dashboard workflow, and the access check reports stale API credentials without making
them a release blocker. Missing or broken API automation never blocks the release or store
submission.

GitHub release creation and publication are also separate. `scripts/publish-github-release.ps1`
defaults to `Plan`; `CreateDraft` and `PublishDraft` each require `-Execute`. It requires an existing
remote `v<version>` tag at the candidate source revision, verifies every GitHub provenance
attestation against this repository and the release workflow, and re-downloads every draft asset
for an exact hash comparison before publication. It never creates a tag. `-Prerelease <suffix>`
publishes the same candidate as a GitHub prerelease tagged `v<version>-<suffix>` (`rc.1` makes
`v<version>-rc.1`): the release is created with `--prerelease`, is never latest, and carries the
candidate's version in its binaries. 2.0 publishes no prerelease (The 2.0 cutover).

`scripts/publish-npm.ps1` defaults to `Plan`. Publication requires `Publish -Execute`, the exact
tarball SHA-256, a candidate that contains that same npm asset, an observable matching GitHub
release, and a valid GitHub provenance attestation for the tarball. The launcher carries all six
raw-binary hashes, rechecks cached binaries on every invocation, and refuses downloads outside the
fixed GitHub release host chain. npm publication is mandatory for 2.0; MCP Registry publication
remains downstream of it.

The MCP Registry is downstream of the public npm coordinate in `server.json`.
`scripts/publish-mcp-registry.ps1` defaults to an offline `Plan` and reports why the current
metadata is not publishable. `Publish` requires `-Execute`, an exact verified candidate with matching
versions, a publicly observable npm package at that exact version, successful official publisher
validation, and the recovered DNS credential. It logs out in a `finally` block. Registry failure
cannot hold up or roll back any other publication channel.

## Chrome API procedure

Use the existing API setup first for owner-authorized Chrome releases. The credential
file is `local/.ghostlight-release.env`, an explicit owner-approved storage exception
documented in [local/README.md](../local/README.md). Account, client, publisher identity
and recovery details live in ignored `local/CHROME-RELEASE.md`. Historical references
to `~/.ghostlight-release.env` are not the current machine's credential location.
Do not ask the owner to supply IDs already saved there, or recreate working credentials.

Run from the repository root in PowerShell 7. Select the already verified ZIP for the
intended release; the version below is an example, not a standing release target.
Compare the printed SHA-256 to the artifact's custody record before upload.

```powershell
$chromeRelease = @{
    ZipPath = 'dist/ghostlight-extension-v1.1.4.zip'
    CredentialFile = 'local/.ghostlight-release.env'
}
& scripts/publish-extension.ps1 @chromeRelease -Action Plan
& scripts/publish-extension.ps1 @chromeRelease -Action Status -Execute
& scripts/publish-extension.ps1 @chromeRelease -Action Upload -Execute
& scripts/publish-extension.ps1 @chromeRelease -Action Submit -PublishType STAGED_PUBLISH -Execute
& scripts/publish-extension.ps1 @chromeRelease -Action Status -Execute
```

Execute these individually and inspect each response before continuing:

- Plan must report API automation ready and the intended ZIP version/hash. Plan makes
  no API call. Missing settings can return exit code zero without making any request.
- Status must identify the expected item and current published/submitted versions.
  The current script requires `-Execute` even for this read-only action.
- Upload must return SUCCEEDED and the intended draft version. Stop on another state.
- Submit must confirm the review state and STAGED_PUBLISH. Review approval alone will
  not publish this revision. Inspect unexpected errors or warnings before retrying.
- The final independent Status must show the intended submitted version and state.
  Record these results, the ZIP hash and publish type in the dated custody document
  and `docs/STATUS.md`; keep tokens and secrets out of evidence.

If an existing review prevents upload, inspect its version and authorization before
using the script's Cancel action. Do not automatically cancel or replace a submission.
If a response is uncertain, read Status before repeating a mutation.

After approval, use `-Action Publish -Execute` only within owner authorization for
public publication. Then verify public delivery with
`scripts/reconcile-chrome-store.ps1 -WriteObservedState` before updating public claims.
Keep package publication and its compatibility requirements coordinated with the adapter.

Recovery starts with the saved local file and runbook. The existing PKCE helper is
`scripts/get-cws-refresh-token.ps1 -CredentialFile local/.ghostlight-release.env`.
The successful recovery used Google Auth Platform In production before minting an
offline refresh token; do not return to Testing to repair credentials. Access-token
expiry is normal and handled by the scripts; it does not require new user consent.
Refresh tokens can still expire or be revoked. Request user interaction only for an
actual login, consent or credential-management step that requires it. If a tool blocks
dashboard navigation, respect the restriction and use the authorized API route.

## Rollback

Published versions and tags remain immutable. If a release is defective, mark the affected channel
clearly and publish a higher corrected version. Browser stores generally require forward version
movement, so an adapter rollback is a higher-version code correction. Preserve evidence and do not
rewrite a failed candidate as a pass.
