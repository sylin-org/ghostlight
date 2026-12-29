# Desktop compatibility ledger

## RESUME HERE

Opened 2026-12-28. Planned, no runs claimed. Read the [bootstrap](BOOTSTRAP.md).
Start DC1 on Omarchy. Capture the first Open before warming the desktop with a
rehearsal. DC2 through DC4 can proceed independently when the relevant desktop
is available. Reuse the [e1d585b6 inventory](../arch-2/LINUX.md#fleet-rollout-of-e1d585b6-on-2026-12-28)
after checking what is installed. Restore temporary helpers as needed.

| Task | Scope | Requires | State |
| --- | --- | --- | --- |
| [DC1](#dc1) | Omarchy first focus | L5 visible and unlocked | Ready |
| [DC2](#dc2) | Guix browser and tray comparison | L8a visible and unlocked | Ready |
| [DC3](#dc3) | Approval and final dispatch | Test policy and both surfaces | Ready |
| [DC4](#dc4) | Selection, lending and waits | Two workspaces and attended browser | Ready |
| [DC5](#dc5) | Partial progress and repeat safety | DC4 selection, permitted test closes | Waiting |
| [DC6](#dc6) | Reconcile physical evidence | DC1 to DC5 for affected rows | Waiting |

### DC1

[Omarchy](../arch-2/LINUX.md#fleet-rollout-of-e1d585b6-on-2026-12-28) mapped the
window without a Ghostlight activation on the first Open. Two later sequences passed.
With Chrome active, trace workspace, map, activation and focus order from before
launch. Compare a native GTK window launched the same way. Repeat close, reopen and
eight concurrent Opens. Record whether focus never arrived or was lost, and who
received it. Require one responsive focused window or document the reproducible
limit and evidence for attribution. A later success cannot erase a first miss.

### DC2

On [Guix](../arch-2/LINUX.md#guix-sway-store-acceptance-on-2026-12-28) preserve
the working loader setup. Use the same benign cross-origin fixture in ordinary
Chromium and a managed tab on XWayland. Compare frame targeting, navigation and
settlement against a working desktop. Record the first divergence. Investigate
native Wayland startup separately. Check exported tray actions against Swaybar
clicks, Applications and CLI. Record each result independently.

### DC3

Reconcile [P2](../arch-2/P2.md#acceptance), [P3](../arch-2/P3.md#acceptance),
[P6](../arch-2/P6.md#acceptance) and [P12](../arch-2/P12.md#acceptance)
(GI-01, GI-03, GI-11, GI-17). Start from [Bluefin](../arch-2/LEDGER.md#bluefin-live-acceptance-on-2026-12-28).
Compare workbench and negotiated popup for a single prompt, scoped grants, expiry,
subject and policy changes, failed saves and competing choices. Verify disk after
restart, live authority, both replies and actual edits. A reserved edit can persist
after cancellation. A stopped call cannot resume. Require at most one write and one
effect, zero unauthorized edits or leaked values. Verify Hold, End, cancellation and
replacement at final send. Keep forced timing and lost receipts in deterministic
tests, recording separately what real relay and browser runs demonstrate.

### DC4

Finish [P5](../arch-2/P5.md#acceptance) and [P6](../arch-2/P6.md#acceptance)
(GI-04 to GI-06, GI-17). Lend from the toolbar to a named waiter. Compare group,
binding, selected handle and UI after a stale recipient, rejected placement, lost
reply and reconnect. No fallback, orphan or replay. Verify ordinary localhost versus
the workbench, focused flow versus ambiguous omission, failed focus and sibling
isolation. Race scoped CLI and MCP waits with cancellation, expiry and replacement.
One valid claim consumes once. Verify bounded digests and subscription cleanup.
Use barriers for ordering that a physical gesture cannot establish.

### DC5

Finish [P4](../arch-2/P4.md#acceptance) (GI-07, GI-18). Bluefin kept all three
tabs. Use a designated setup that already permits test closes for a mixed kept
and closed sweep. Interrupt a close and a key sequence. Compare physical state,
workspace, text, structured counts and redacted audit against the prefix fixtures.
Distinguish confirmed, kept, uncertain and unsent work. Never replay a possible effect.

### DC6

Reconcile A, B, C and installed recovery by candidate on L1 through L5, L7 and
L8a. Record each journey separately. Include launcher and tray fallback, focus,
one renderer while shown and none after close, service recovery without a surprise
window, Quit and normal logout without respawn. Coordinate logout with the user.
Verify reconnect and first useful task without replay. Keep the published popup
limitation distinct from candidate results. Reference [RR3 and RR4](../release-readiness/LEDGER.md)
for real client display and version pairings. L6 remains excluded. Report gaps,
platform limitations and any unresolved defects before closing.

## Run log and deviations

No new observations. Carry forward the [original evidence](../arch-2/LEDGER.md#finding-review).
