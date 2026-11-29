# Ghostlight 3.0.0 candidate & Ghostlight in Browser 3.0.0 -- store submission, 2026-11-28

The owner authorized building the `3.0.0` release candidate and staging `Ghostlight in Browser`
`3.0.0` on 2026-11-28 ("go for it!").

## Candidate source & workflow evidence

- **Candidate source revision:** `3640c4da4590fdb97336b446a07a5b71ec6a8438` (`dev`:
  `chore(release): prepare 3.0.0 plugin manifests, release notes, and preflight`).
- **Push CI (`ci.yml`):** GitHub Actions run `46211142313`, **11/11 jobs green** (`format`,
  `supply-chain`, `release-truth`, `extension` on Ubuntu & Windows, `rust` on Ubuntu & Windows,
  `process-journeys` on Ubuntu & Windows, `browser-journeys` on Ubuntu & Windows).
- **Release candidate build (`release.yml`):** GitHub Actions run `46211766955`, **10/10 jobs
  green** (`quality-gate`, `supply-chain`, `release-binaries` Windows x64 + Linux GNU x64,
  `release-binaries-musl` Alpine static/shell x64, `extension-artifact`, `candidate-bundle` with
  keyless GitHub build-provenance attestations, and clean-runner `install-from-bundle` MCP +
  browser + uninstall journeys on Ubuntu 22.04, Ubuntu 24.04, and Alpine).
- **Local verification:** `scripts/check-release-candidate.ps1 -CandidateDirectory dist/release-candidate`
  verified all **18 candidate artifacts** (`SHA256SUMS` + `release-candidate.json` = 20 release
  files), and `gh attestation verify` verified keyless GitHub build provenance against
  `sylin-org/ghostlight/.github/workflows/release.yml` at `3640c4da4590fdb97336b446a07a5b71ec6a8438`.

### Candidate `SHA256SUMS`

```text
48ea2cac7bd94d0eaddefd9538befeda6cdad36ec6c878eb1fe1a6fadd58354d  ghostlight-3.0.0.tgz
520632d37d1abd7ef24a44ec83f1d249b80c8409069cd75aea3d76fdb948a177  ghostlight-desktop-x86_64-pc-windows-msvc.exe
d4bc6922eb5b78fce06ca5160692f8be3d77382cdd599063c76f4e2fb6d74fca  ghostlight-desktop-x86_64-unknown-linux-gnu
8701b8cc99854c08f5466585ba22765a3617050e606ff5978f6ab580df07e420  ghostlight-desktop-x86_64-unknown-linux-musl
42011d9e9aebb9e351797e3c0203281eedf48f24fbd275ceb55191275e921767  ghostlight-extension-v3.0.0.zip
8f4010e3a4e875de3fde08f0e9fd03ffd55fecca5b2e35b746ae6920bbaa4fb2  ghostlight-service-x86_64-pc-windows-msvc.exe
b9d08fcfaab011822ba8c3326657a2407761a534dc9a467366642d033d3095f7  ghostlight-service-x86_64-unknown-linux-gnu
e119992627ff2493ee481231d769496882c9d5b3ee2d52b1a4c135a465943685  ghostlight-service-x86_64-unknown-linux-musl
aa68c96f066ba4c6d575746238cd00932ea03f12a03dd1f05b0c7ff0f75c10dd  ghostlight-v3.0.0-sbom-ghostlight-desktop.cyclonedx.json
5c085e270d9bc94cc511a8adce2447c5124cadf4f11b8168e515a81ec99cc32b  ghostlight-v3.0.0-sbom-ghostlight-relay.cyclonedx.json
ee96227f91f34164ea4506f481c08dc7783a543db6543b7949e0e4877d92c30b  ghostlight-v3.0.0-sbom-ghostlight-service.cyclonedx.json
942b763aa49c0e3467eabbda9251c2b5a38a17eead28e36386d42fb409f45612  ghostlight-v3.0.0-sbom-ghostlight-win-peer.cyclonedx.json
07527c235ffc6f8f678580e2c12472088be94f77b8eb7feabc69354d4d00a5b2  ghostlight-v3.0.0-sbom-ghostlight.cyclonedx.json
675024209e47945773caf3bca41f030710209e2f39fd0935669a7c814c4883c8  ghostlight-v3.0.0-x86_64-pc-windows-msvc.zip
1a6fc94473ec9ea4a3e4dd90effb0721692aa1724b3ccc1d87c0f64aff04523a  ghostlight-v3.0.0.mcpb
f6e402ced9ed4d98ab945979b8684a5f9d9eaa4b6c3927e1fa36683e61723588  ghostlight-x86_64-pc-windows-msvc.exe
0adde14c544206121fa488a162c316938573397dbbabd2a1ae61464aca6486dc  ghostlight-x86_64-unknown-linux-gnu
f3940a1ab313a2bf2baf2d86483f96948138d5b9f6ad141dc02f835a9bbc470c  ghostlight-x86_64-unknown-linux-musl
```

## Public privacy policy pre-submission check

- Updated `src/_data/ghostlight-privacy.fallback.md` in `sylin-org/website` (`3e3033c`, `Last
  updated: 2026-11-28`) and verified `npm test` (`36` HTML pages, `1222` internal references, `9`
  agent documents) before pushing.
- Verified live `https://sylin.org/ghostlight/privacy/` serves `Last updated: 2026-11-28` with the
  `4xx`/`5xx` credential-redacted body preview, **Hand this tab to Ghostlight**, and Step-Up
  approval disclosures prior to submitting to the Chrome Web Store.

## Store operations (`scripts/publish-extension.ps1`, Chrome Web Store API V2)

Uploaded the workflow-built, provenance-attested `dist/release-candidate/assets/ghostlight-extension-v3.0.0.zip`
(SHA-256 `42011d9e9aebb9e351797e3c0203281eedf48f24fbd275ceb55191275e921767`, byte-identical to
local Windows `scripts/package-extension.ps1` output and `tests/golden/extension-2.0.0.files.sha256`):

| Step | Result |
| --- | --- |
| Plan | API automation ready; version `3.0.0`; SHA-256 `42011d9e9aebb9e351797e3c0203281eedf48f24fbd275ceb55191275e921767`; no request made |
| Status before | Item `lejccfmoeogmhemakeknjjdhkfkgncdl`; published `2.0.2` at 100 percent; no submitted revision |
| Upload | `SUCCEEDED`; draft version `3.0.0` |
| Submit | `PENDING_REVIEW`; publish type `STAGED_PUBLISH` |
| Status after | Published `2.0.2` at 100 percent; submitted `3.0.0` `PENDING_REVIEW` |

Approval does not publish `3.0.0`. `docs/public-status.json` and `server.json` remain at `2.0.3` /
`2.0.2` until the owner authorizes the `3.0.0` public cutover once Chrome Web Store review
approves the staged `3.0.0` package.

## Ready-to-run cutover sequence (after CWS approval + owner go-ahead)

1. Tag `v3.0.0` at exact candidate source revision `3640c4da4590fdb97336b446a07a5b71ec6a8438`, push
   `v3.0.0`, draft with `-NotesFile docs/release/notes-v3.0.0.md`, and publish GitHub release
   `v3.0.0` via `scripts/publish-github-release.ps1`.
2. Fast-forward `main` to `dev` (publishing the `3.0.0` installer scripts and `3.0.0` plugin
   manifests).
3. Publish `ghostlight@3.0.0` to npm via `scripts/publish-npm.ps1` (using `local/.npmrc`) and
   verify tarball delivery.
4. Publish the approved staged Chrome Web Store `3.0.0` revision via
   `scripts/publish-extension.ps1 -Action Publish -Execute` and reconcile observed feed state with
   `scripts/reconcile-chrome-store.ps1 -WriteObservedState`.
5. Update `docs/public-status.json`, `server.json`, public version pins (`README.md`,
   `llms-install.md`, `docs/guides/installation.md`, `docs/trust/supply-chain.md`,
   `docs/trust/faq.md`), and the `CHANGELOG.md` `[3.0.0]` release date; verify
   `scripts/check-public-surfaces.ps1 -Online`, fast-forward `main`, and run
   `scripts/publish-website.ps1`.
6. Publish `org.sylin/ghostlight` `3.0.0` to the MCP Registry (`scripts/publish-mcp-registry.ps1`)
   and prepare/submit the `3.0.0` WinGet manifest PR (`dist/winget-manifest`).
