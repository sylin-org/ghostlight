# Roadmap

Ghostlight 2.0.3 is the latest published release (with `Ghostlight in Browser` 2.0.2 in the Chrome
Web Store). The `dev` branch carries the 3.0 lean domain workspace ([ADR-0209](docs/adr/0209-the-3-0-lean-domain-architecture.md))
and the 3.1 co-pilot additions ([ADR-0210](docs/adr/0210-co-pilot-tab-lending-cli-scopes-and-progressive-trust.md)).

The release steps are in [`docs/RELEASE.md`](docs/RELEASE.md), current branch state in
[`docs/STATUS.md`](docs/STATUS.md), and the acceptance contract in
[`docs/1.0/ACCEPTANCE.md`](docs/1.0/ACCEPTANCE.md).

## On `dev` toward the next release

- **Lean 5-crate Rust workspace and strict TypeScript `browser/` workspace (ADR-0209):**
  `crates/service` owns the 23 typed vertical `ops/` slices, single-source `agents.toml` catalog,
  universal dual `TextContent` + lean `structuredContent` MCP rendering, arrival digests, native
  ARIA combobox fills, and redacted `4xx`/`5xx` diagnostic previews; `crates/relay` and
  `crates/edge` speak Relay 6 while accepting Relay 4 and 5 openings.
- **Visible co-pilot workflows (ADR-0210):** human-initiated tab lending (**Hand this tab to
  Ghostlight** + zero-polling `await_shared`), 11 first-class CLI verbs with `--session <name>`
  named scopes and `session_scope` audit attribution, Schema 5 `ask` Step-Up approvals with
  **Always allow on `<host>`** and the **Use Co-Pilot Guardrails** preset, and Agent Skills
  (`ghostlight`, `ghostlight-cli`, `ghostlight-verify`).

## Next

- **macOS desktop validation and notarized release artifacts:** source support for macOS (`Relay 6`
  peer credentials, native-host and `LaunchAgents` installers, `ghostlight-desktop`) is in `dev`;
  interactive menu-bar (`NSStatusItem`), `WKWebView`, browser-profile journeys, and Developer ID
  notarization wait on physical Apple Silicon hardware.
- **Browser families behind the existing port:** add browser families only behind the closed browser
  port without moving policy into an adapter.
- **Standing boundaries:** keep policy local, monotonic, inspectable, and payload-free. Ghostlight
  will not add telemetry, activation, update polling, or a hosted control plane.

Historical proposals remain in the ADR, design, research, and business records. They are evidence,
not automatic roadmap commitments. Use
[GitHub Discussions](https://github.com/sylin-org/ghostlight/discussions) for a concrete user job;
accepted work receives an ADR or an explicit contract amendment.
