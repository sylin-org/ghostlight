# Ghostlight 3.0.2 delivery and Guix desktop verification

The [candidate run](https://github.com/sylin-org/ghostlight/actions/runs/52564317838)
used revision `fee221857a069877af5e09c25a81199dabe64e39` after the
[push CI run](https://github.com/sylin-org/ghostlight/actions/runs/52561306294)
passed. The release scripts verified provenance and draft contents. All 20 files
downloaded from [GitHub](https://github.com/sylin-org/ghostlight/releases/tag/v3.0.2)
matched the 18 candidate artifacts, manifest and checksums. The public npm
launcher tarball matched SHA-256
`c88117dbda214e8e0b0a97f0928a385ddb34b4e921eb1bd40ec1ceadf155a0d6`.
The 3.0.1 adapter ZIP was identical to the prior release. No new Store submission
was needed. WinGet and the MCP Registry still have a separate 3.0.0 baseline.
Full channel parity remains open.

## Linux results

- All nine installations planned two swaps each with no deletions or registration
  failures. The existing relays matched the new release. All 27 installed files
  matched the release checksums, and browser registrations were unchanged.
- Fresh MCP sessions on all nine returned the same 23 tools using protocol
  2025-11-25. Seven existing 3.0.0 browser sessions connected. A separate i686
  Chromium profile installed the 3.0.1 adapter from the Store and connected with
  the installed native messaging registration. Removing the temporary profile
  left the regular browser closed. One desktop with a known browser freeze was
  checked on disk and over MCP only. Across nine installed profiles, 297 script,
  markup and stylesheet files matched the two corresponding release ZIPs.
- Guix used the tagged setup script with two existing rooted store packages.
  The CLI opened the desktop and started WebKit. With no connected physical
  outputs, a separate temporary Sway compositor verified the installed application
  entry mapped a visible Ghostlight window. The window closed cleanly and the
  browser stayed connected. The test covered window lifecycle, not rendering on
  physical hardware. No global loader, patched executable or persistent display
  configuration was needed.
