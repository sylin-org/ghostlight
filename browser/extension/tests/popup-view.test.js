"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const shared = require("../lib/shared.js");
const popup = require("../lib/popup-view.js");

const { INTENT, OPEN, LIGHT } = popup;
const WIN = "win";
const LINUX = "linux";
const SHORTCUT = "Alt+Shift+P";
const REFUSAL = "Ghostlight in Browser is out of date. It updates itself within a day; to update now, open chrome://extensions, turn on Developer mode and click Update.";

function snapshot(patch = {}) {
  return {
    connected: true,
    compatible: true,
    control_state: "active",
    link_state: shared.LINK_CONNECTED,
    attached_tabs: 0,
    recording_tabs: 0,
    activity: [],
    ...patch
  };
}

function away(linkState, patch = {}) {
  return snapshot({ connected: false, link_state: linkState, ...patch });
}

function actions(view) {
  return { primary: view.primary, secondary: view.secondary, quiet: view.quiet, release: view.release };
}

test("connected and active is ready, with a pause and a quiet end", () => {
  const view = popup.popupView(snapshot(), { shortcut: SHORTCUT, platform: WIN });
  assert.equal(view.light, LIGHT.WAITING);
  assert.equal(view.eyebrow, "Ghostlight");
  assert.equal(view.title, "Ready");
  assert.equal(view.line, "No agent is browsing.");
  assert.equal(view.line2, null);
  assert.equal(view.note, null);
  assert.deepEqual(actions(view), {
    primary: null,
    secondary: { label: "Pause agents", intent: INTENT.HOLD, key: SHORTCUT },
    quiet: { label: "End session", intent: INTENT.END_SESSION },
    release: null
  });
  assert.deepEqual(view.settings, { label: "Settings", kind: "show_ghostlight" });
  assert.deepEqual(view.show, { label: "Open Ghostlight", kind: "show_ghostlight" });
  assert.equal(view.approval, null);
});

test("one client browsing is named, several clients are not", () => {
  const one = popup.popupView(snapshot({
    activity: [{ client_label: "Claude Code", label: "Reading" }, { client_label: "Claude Code", label: "Clicking" }]
  }));
  assert.equal(one.line, "Claude Code is browsing.");
  const several = popup.popupView(snapshot({
    activity: [{ client_label: "Claude Code", label: "Reading" }, { client_label: "Cursor", label: "Clicking" }]
  }));
  assert.equal(several.line, "Agents are browsing.");
  const unnamed = popup.popupView(snapshot({ activity: [{ client_label: "", label: "Reading" }] }));
  assert.equal(unnamed.line, "Agents are browsing.");
});

test("held offers a primary resume with the shortcut", () => {
  const view = popup.popupView(snapshot({ control_state: "held" }), { shortcut: SHORTCUT, platform: LINUX });
  assert.equal(view.light, LIGHT.HELD);
  assert.equal(view.title, "Paused");
  assert.equal(view.line, "Agents can't use this browser until you resume.");
  assert.deepEqual(actions(view), {
    primary: { label: "Resume agents", intent: INTENT.RESUME, key: SHORTCUT },
    secondary: null,
    quiet: { label: "End session", intent: INTENT.END_SESSION },
    release: null
  });
});

test("an ended session offers a new one and no end", () => {
  const view = popup.popupView(snapshot({ control_state: "ended" }), { shortcut: SHORTCUT });
  assert.equal(view.light, LIGHT.HELD);
  assert.equal(view.title, "Session ended");
  assert.equal(view.line, "Agents can't use this browser until you start a new session.");
  assert.deepEqual(actions(view), {
    primary: { label: "Start a new session", intent: INTENT.START_SESSION },
    secondary: null,
    quiet: null,
    release: null
  });
});

test("the lantern is lit only while an agent is browsing", () => {
  const browsing = { activity: [{ client_label: "Claude Code", label: "Reading" }] };
  assert.equal(popup.popupView(snapshot(browsing)).light, LIGHT.LIT);
  assert.equal(popup.popupView(snapshot({ activity: [] })).light, LIGHT.WAITING);
  assert.equal(popup.popupView(snapshot({ activity: undefined })).light, LIGHT.WAITING);
  for (const control of ["held", "ended"]) {
    assert.equal(popup.popupView(snapshot({ control_state: control, ...browsing })).light, LIGHT.HELD);
  }
  assert.equal(popup.popupView(away(shared.LINK_UNREACHABLE, browsing), { platform: WIN }).light, LIGHT.WAITING);
});

test("every connected state links to the Ghostlight window and no other state does", () => {
  for (const control of ["active", "held", "ended"]) {
    assert.deepEqual(popup.popupView(snapshot({ control_state: control })).show, { label: "Open Ghostlight", kind: "show_ghostlight" });
  }
  for (const linkState of [shared.LINK_HOST_ABSENT, shared.LINK_SERVICE_OUTDATED, shared.LINK_UNREACHABLE]) {
    assert.equal(popup.popupView(away(linkState), { platform: WIN }).show, null);
  }
  assert.equal(popup.popupView(snapshot({ compatible: false, link_state: shared.LINK_UNREACHABLE })).show, null);
});

test("there is no key cap without a shortcut", () => {
  for (const shortcut of [null, undefined, ""]) {
    const active = popup.popupView(snapshot(), { shortcut });
    assert.deepEqual(active.secondary, { label: "Pause agents", intent: INTENT.HOLD });
    const held = popup.popupView(snapshot({ control_state: "held" }), { shortcut });
    assert.deepEqual(held.primary, { label: "Resume agents", intent: INTENT.RESUME });
  }
  assert.deepEqual(popup.popupView(snapshot()).secondary, { label: "Pause agents", intent: INTENT.HOLD });
});

test("the recording note is singular for one tab, plural otherwise, and shows beside every state", () => {
  assert.equal(popup.popupView(snapshot({ recording_tabs: 1 })).note, "Recording in 1 tab.");
  assert.equal(popup.popupView(snapshot({ recording_tabs: 3 })).note, "Recording in 3 tabs.");
  assert.equal(popup.popupView(snapshot({ recording_tabs: 0 })).note, null);
  assert.equal(popup.popupView(snapshot({ control_state: "held", recording_tabs: 2 })).note, "Recording in 2 tabs.");
  assert.equal(popup.popupView(away(shared.LINK_UNREACHABLE, { recording_tabs: 1 })).note, "Recording in 1 tab.");
});

test("a missing native host or an incompatible service says Ghostlight is not answering", () => {
  for (const view of [
    popup.popupView(away(shared.LINK_HOST_ABSENT), { platform: WIN }),
    popup.popupView(snapshot({ connected: true, compatible: false, link_state: shared.LINK_UNREACHABLE }), { platform: WIN })
  ]) {
    assert.equal(view.light, LIGHT.WAITING);
    assert.equal(view.title, "Not connected");
    assert.equal(view.line, "Ghostlight on this computer isn't answering.");
    assert.equal(view.line2, null);
    assert.deepEqual(actions(view), {
      primary: { label: "Set up this computer", open: OPEN.SETUP },
      secondary: null,
      quiet: null,
      release: null
    });
  }
});

test("an unreachable link asks to open Ghostlight and says where it is", () => {
  const windows = popup.popupView(away(shared.LINK_UNREACHABLE), { platform: WIN });
  assert.equal(windows.light, LIGHT.WAITING);
  assert.equal(windows.title, "Not connected");
  assert.equal(windows.line, "Open Ghostlight on this computer.");
  assert.equal(windows.line2, "It is in the Start menu.");
  assert.deepEqual(actions(windows), { primary: null, secondary: null, quiet: null, release: null });

  const linux = popup.popupView(away(shared.LINK_UNREACHABLE), { platform: LINUX });
  assert.equal(linux.line, "Open Ghostlight on this computer.");
  assert.equal(linux.line2, "It is in your applications.");
  assert.deepEqual(actions(linux), { primary: null, secondary: null, quiet: null, release: null });

  const elsewhere = popup.popupView(away(shared.LINK_UNREACHABLE), { platform: "mac" });
  assert.equal(elsewhere.line2, null);
});

test("an outdated service offers an update, and outranks a missing host", () => {
  const view = popup.popupView(
    away(shared.LINK_SERVICE_OUTDATED, { compatible: false, last_error: "Specified native messaging host not found." }),
    { platform: WIN }
  );
  assert.equal(view.light, LIGHT.WAITING);
  assert.equal(view.title, "Update needed");
  assert.equal(view.line, "Update Ghostlight on this computer.");
  assert.deepEqual(view.primary, { label: "Update this computer", open: OPEN.SETUP });
  assert.equal(view.secondary, null);
});

test("a debugger release is offered only when not connected and tabs are attached", () => {
  const one = popup.popupView(away(shared.LINK_UNREACHABLE, { attached_tabs: 1 }), { platform: WIN });
  assert.deepEqual(one.release, { label: "Release debugger session (1 tab)", release: true });
  const many = popup.popupView(away(shared.LINK_HOST_ABSENT, { attached_tabs: 4 }), { platform: WIN });
  assert.deepEqual(many.release, { label: "Release debugger sessions (4 tabs)", release: true });
  assert.equal(popup.popupView(away(shared.LINK_UNREACHABLE, { attached_tabs: 0 })).release, null);
  assert.equal(popup.popupView(snapshot({ attached_tabs: 2 })).release, null);
  assert.equal(popup.popupView(snapshot({ attached_tabs: 2, control_state: "held" })).release, null);
});

test("the connection sentence agrees with the popup for each link state", () => {
  const cases = [
    away(shared.LINK_HOST_ABSENT),
    away(shared.LINK_SERVICE_OUTDATED, { compatible: false }),
    away(shared.LINK_ADAPTER_OUTDATED, { compatible: false, adapter_refusal: REFUSAL }),
    away(shared.LINK_UNREACHABLE),
    snapshot({ compatible: false, link_state: shared.LINK_UNREACHABLE })
  ];
  for (const platform of [WIN, LINUX]) {
    for (const entry of cases) {
      const view = popup.popupView(entry, { platform });
      const connection = popup.connection(entry, { platform });
      assert.equal(connection.title, view.title);
      assert.ok(connection.line.startsWith(view.line));
      assert.equal(connection.line, view.line2 ? `${view.line} ${view.line2}` : view.line);
      assert.equal(connection.needsSetup, view.primary !== null);
      assert.equal(connection.setupLabel, view.primary ? view.primary.label : null);
      assert.deepEqual(connection.show, view.show);
    }
  }
  const connected = popup.connection(snapshot(), { platform: WIN });
  assert.deepEqual(connected, {
    title: "Connected",
    line: "Ghostlight on this computer is answering.",
    needsSetup: false,
    setupLabel: null,
    show: { label: "Open Ghostlight", kind: "show_ghostlight" }
  });
});

test("the options connection is Connected for a live link whatever the session says", () => {
  for (const controlState of ["active", "held", "ended"]) {
    const connection = popup.connection(snapshot({ control_state: controlState }), { platform: WIN });
    assert.equal(connection.title, popup.WORDS.connected.title);
    assert.equal(connection.needsSetup, false);
  }
});

test("an extension the service refused says to update Ghostlight in Browser, with the service's own words", () => {
  const view = popup.popupView(away(shared.LINK_ADAPTER_OUTDATED, { compatible: false, adapter_refusal: REFUSAL }), { platform: WIN });
  assert.equal(view.light, LIGHT.WAITING);
  assert.equal(view.title, "Update needed");
  assert.equal(view.line, "Update Ghostlight in Browser.");
  assert.equal(view.line2, REFUSAL);
  assert.equal(view.primary, null, "nothing on this computer needs doing");
  assert.equal(view.show, null);
  const bare = popup.popupView(away(shared.LINK_ADAPTER_OUTDATED, { compatible: false, adapter_refusal: null }), { platform: WIN });
  assert.equal(bare.line, "Update Ghostlight in Browser.");
  assert.equal(bare.line2, null);
  const connection = popup.connection(away(shared.LINK_ADAPTER_OUTDATED, { compatible: false, adapter_refusal: REFUSAL }), { platform: LINUX });
  assert.equal(connection.line, `Update Ghostlight in Browser. ${REFUSAL}`);
  assert.equal(connection.needsSetup, false);
});

test("a retired handoff recipient requires a fresh choice even with one or no survivors", () => {
  const show = (ids, recipient = null) => popup.popupView(snapshot({
    sessions: ids.map(workspace => ({ workspace, agent: workspace })),
    active_tab: { tab_id: 9, shareable: true }
  }), { recipient }).share;
  assert.equal(show(["a", "b"], "b").defaultWorkspace, "b");
  for (const ids of [["a", "c"], ["a"], []]) {
    const stale = show(ids, "b");
    assert.equal(stale.disabled, true);
    assert.equal(stale.defaultWorkspace, null);
  }
  assert.equal(show(["a"], "a").disabled, false);
  assert.equal(show([]).disabled, false, "a fresh unaddressed offer is still available");
});

test("connected states expose pending_approval, alwaysAllowLabel, share view, and disconnected states hide them", () => {
  const pending = { id: "approval_1", agent: "Claude Code", host: "bank.example", summary: "Enter password" };
  const connected = popup.popupView(snapshot({ pending_approval: pending }), { platform: WIN });
  assert.deepEqual(connected.approval, { ...pending, alwaysAllowLabel: null });
  assert.equal(connected.share, null);
  assert.deepEqual(connected.settings, { label: "Settings", kind: "show_ghostlight" });

  const grantable = popup.popupView(snapshot({
    pending_approval: { id: "approval_3", agent: "Claude Code", host: "docs.example", summary: "browser_click on docs.example", can_always_allow: true, is_credential: false },
    sessions: [
      { workspace: "ws_1", agent: "Claude Code", group_title: "\ud83d\udc7b Claude Code" },
      { workspace: "ws_2", agent: "Command line (verify)", group_title: "\ud83d\udc7b Command line (verify)" }
    ],
    active_tab: { tab_id: 9, title: "Docs", host: "docs.example", shareable: true, already_managed: false }
  }), { platform: WIN });
  assert.equal(grantable.approval.alwaysAllowLabel, "Always allow on docs.example");
  assert.deepEqual(grantable.share, {
    label: "Hand this tab to Ghostlight",
    disabled: false,
    sessionLabel: "Send to session",
    sessions: [
      { workspace: "ws_1", agent: "Claude Code", group_title: "\ud83d\udc7b Claude Code" },
      { workspace: "ws_2", agent: "Command line (verify)", group_title: "\ud83d\udc7b Command line (verify)" }
    ],
    defaultWorkspace: "ws_1"
  });

  const credential = popup.popupView(snapshot({
    pending_approval: { id: "approval_4", agent: "Claude Code", host: "bank.example", summary: "Fill password", can_always_allow: true, is_credential: true },
    active_tab: { tab_id: 9, title: "Bank", host: "bank.example", shareable: true, already_managed: true }
  }), { platform: WIN });
  assert.equal(credential.approval.alwaysAllowLabel, null, "credential prompts never offer Always allow");
  assert.equal(credential.share.label, "Shared with Ghostlight");
  assert.equal(credential.share.disabled, true);

  const sparse = popup.popupView(snapshot({ pending_approval: { id: "approval_2" } }), { platform: WIN });
  assert.deepEqual(sparse.approval, { id: "approval_2", agent: "", host: "", summary: "", alwaysAllowLabel: null });

  const disconnected = popup.popupView(away(shared.LINK_HOST_ABSENT, { pending_approval: pending }), { platform: WIN });
  assert.equal(disconnected.approval, null);
  assert.equal(disconnected.share, null);
  assert.equal(disconnected.settings, null);
  assert.deepEqual(disconnected.primary, { label: "Set up this computer", open: OPEN.SETUP });
});
