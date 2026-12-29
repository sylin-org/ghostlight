(function installGhostlightPopupView(root, factory) {
  const required = typeof module !== "undefined" && module.exports;
  const shared = required ? require("./shared.js") : root.GhostlightShared;
  const setup = required ? require("./setup-view.js") : root.GhostlightSetupView;
  const api = factory(shared, setup);
  root.GhostlightPopupView = api;
  if (required) module.exports = api;
})(globalThis, function createGhostlightPopupView(shared, setup) {
  "use strict";
  const LIGHT = Object.freeze({ ...setup.LIGHT, HELD: "held" });
  const INTENT = Object.freeze({
    HOLD: "hold",
    RESUME: "resume",
    END_SESSION: "end_session",
    START_SESSION: "start_session"
  });
  const OPEN = Object.freeze({ SETUP: "setup" });
  const CONTROL = Object.freeze({ HELD: "held", ENDED: "ended" });
  const LINK = Object.freeze({
    CONNECTED: "connected",
    OUTDATED: "outdated",
    BROWSER_OUTDATED: "browser_outdated",
    ABSENT: "absent",
    START: "start"
  });
  const WORDS = Object.freeze({
    eyebrow: "Ghostlight",
    ready: "Ready",
    idle: "No agent is browsing.",
    oneBrowsing: (client) => `${client} is browsing.`,
    manyBrowsing: "Agents are browsing.",
    pause: "Pause agents",
    held: Object.freeze({ title: "Paused", line: "Agents can't use this browser until you resume." }),
    resume: "Resume agents",
    ended: Object.freeze({
      title: "Session ended",
      line: "Agents can't use this browser until you start a new session."
    }),
    startSession: "Start a new session",
    endSession: "End session",
    recording: (tabs) => tabs === 1 ? "Recording in 1 tab." : `Recording in ${tabs} tabs.`,
    notConnected: "Not connected",
    notAnswering: "Ghostlight on this computer isn't answering.",
    setUp: "Set up this computer",
    outdated: Object.freeze({
      title: "Update needed",
      line: "Update Ghostlight on this computer.",
      action: "Update this computer"
    }),
    browserOutdated: Object.freeze({ title: "Update needed", line: "Update Ghostlight in Browser." }),
    release: (tabs) => tabs === 1 ? "Release debugger session (1 tab)" : `Release debugger sessions (${tabs} tabs)`,
    settings: "Settings",
    show: setup.WORDS.met.action,
    connected: Object.freeze({ title: "Connected", line: "Ghostlight on this computer is answering." }),
    approval: Object.freeze({
      title: "Approval required",
      allowOnce: "Allow once",
      allowSession: "Allow 15m",
      alwaysAllow: (host) => `Always allow on ${host}`,
      deny: "Deny"
    }),
    share: Object.freeze({
      hand: "Hand this tab to Ghostlight",
      shared: "Shared with Ghostlight",
      sessionLabel: "Send to session",
      retired: "Session unavailable",
      choose: "Choose another session"
    })
  });
  const OPEN_LINE = `${setup.WORDS.open.lead}${setup.WORDS.open.accent}${setup.WORDS.open.trail}`;
  function link(snapshot) {
    if (snapshot.link_state === shared.LINK_ADAPTER_OUTDATED) return LINK.BROWSER_OUTDATED;
    if (snapshot.link_state === shared.LINK_SERVICE_OUTDATED) return LINK.OUTDATED;
    if (snapshot.connected && snapshot.compatible) return LINK.CONNECTED;
    if (snapshot.link_state === shared.LINK_HOST_ABSENT || !snapshot.compatible) return LINK.ABSENT;
    return LINK.START;
  }
  function disconnected(kind, platform, refusal) {
    const key = setup.platformKey(platform);
    const place = key ? setup.WORDS.openLead[key] : null;
    if (kind === LINK.BROWSER_OUTDATED) {
      return {
        title: WORDS.browserOutdated.title,
        line: WORDS.browserOutdated.line,
        line2: typeof refusal === "string" && refusal !== "" ? refusal : null,
        action: null
      };
    }
    if (kind === LINK.OUTDATED) {
      return {
        title: WORDS.outdated.title,
        line: WORDS.outdated.line,
        line2: null,
        action: { label: WORDS.outdated.action, open: OPEN.SETUP }
      };
    }
    if (kind === LINK.ABSENT) {
      return {
        title: WORDS.notConnected,
        line: WORDS.notAnswering,
        line2: null,
        action: { label: WORDS.setUp, open: OPEN.SETUP }
      };
    }
    return { title: WORDS.notConnected, line: OPEN_LINE, line2: place, action: null };
  }
  function browsingEntries(activity) {
    return Array.isArray(activity) ? activity : [];
  }
  function browsing(entries) {
    if (entries.length === 0) return WORDS.idle;
    const first = entries[0]?.client_label;
    const same = typeof first === "string" && first !== "" && entries.every((entry) => entry?.client_label === first);
    return same ? WORDS.oneBrowsing(first) : WORDS.manyBrowsing;
  }
  function showWindow(kind) {
    return kind === LINK.CONNECTED ? { label: WORDS.show, kind: setup.SHOW_GHOSTLIGHT } : null;
  }
  function keyed(action, shortcut) {
    return typeof shortcut === "string" && shortcut !== "" ? { ...action, key: shortcut } : action;
  }
  function pendingApproval(value) {
    if (!value || typeof value !== "object") return null;
    if (typeof value.id !== "string" || value.id === "") return null;
    const host = typeof value.host === "string" ? value.host : "";
    const canAlwaysAllow = value.can_always_allow === true && value.is_credential !== true && host !== "";
    return {
      id: value.id,
      agent: typeof value.agent === "string" ? value.agent : "",
      host,
      summary: typeof value.summary === "string" ? value.summary : "",
      alwaysAllowLabel: canAlwaysAllow ? WORDS.approval.alwaysAllow(host) : null
    };
  }
  function shareView(sessionsInput, activeTab, recipient) {
    if (!activeTab || typeof activeTab !== "object" || activeTab.shareable !== true) return null;
    if (activeTab.already_managed === true) {
      return {
        label: WORDS.share.shared,
        disabled: true,
        sessionLabel: WORDS.share.sessionLabel,
        sessions: [],
        defaultWorkspace: null
      };
    }
    const sessions = [];
    if (Array.isArray(sessionsInput)) {
      for (const entry of sessionsInput) {
        if (!entry || typeof entry !== "object") continue;
        if (typeof entry.workspace !== "string" || entry.workspace === "") continue;
        sessions.push({
          workspace: entry.workspace,
          agent: typeof entry.agent === "string" && entry.agent !== "" ? entry.agent : WORDS.eyebrow,
          group_title: typeof entry.group_title === "string" ? entry.group_title : ""
        });
      }
    }
    const retired = recipient !== null && !sessions.some((entry) => entry.workspace === recipient);
    return {
      label: retired ? WORDS.share.retired : WORDS.share.hand,
      disabled: retired,
      sessionLabel: WORDS.share.sessionLabel,
      sessions,
      defaultWorkspace: retired ? null : recipient ?? sessions[0]?.workspace ?? null
    };
  }
  function popupView(snapshot, { shortcut = null, platform = null, recipient = null } = {}) {
    const kind = link(snapshot);
    const show = showWindow(kind);
    const view = {
      light: LIGHT.WAITING,
      eyebrow: WORDS.eyebrow,
      title: "",
      line: "",
      line2: null,
      note: snapshot.recording_tabs > 0 ? WORDS.recording(snapshot.recording_tabs) : null,
      approval: null,
      share: null,
      primary: null,
      secondary: null,
      quiet: null,
      release: null,
      show,
      settings: kind === LINK.CONNECTED ? { label: WORDS.settings, kind: setup.SHOW_GHOSTLIGHT } : null
    };
    if (kind !== LINK.CONNECTED) {
      const words = disconnected(kind, platform, snapshot.adapter_refusal);
      view.title = words.title;
      view.line = words.line;
      view.line2 = words.line2;
      view.primary = words.action;
      const attached = snapshot.attached_tabs || 0;
      if (attached > 0) view.release = { label: WORDS.release(attached), release: true };
      return view;
    }
    view.approval = pendingApproval(snapshot.pending_approval);
    if (snapshot.control_state === CONTROL.ENDED) {
      view.light = LIGHT.HELD;
      view.title = WORDS.ended.title;
      view.line = WORDS.ended.line;
      view.primary = { label: WORDS.startSession, intent: INTENT.START_SESSION };
      return view;
    }
    view.quiet = { label: WORDS.endSession, intent: INTENT.END_SESSION };
    if (snapshot.control_state === CONTROL.HELD) {
      view.light = LIGHT.HELD;
      view.title = WORDS.held.title;
      view.line = WORDS.held.line;
      view.primary = keyed({ label: WORDS.resume, intent: INTENT.RESUME }, shortcut);
      return view;
    }
    const entries = browsingEntries(snapshot.activity);
    if (entries.length > 0) view.light = LIGHT.LIT;
    view.title = WORDS.ready;
    view.line = browsing(entries);
    view.share = shareView(snapshot.sessions, snapshot.active_tab, recipient);
    view.secondary = keyed({ label: WORDS.pause, intent: INTENT.HOLD }, shortcut);
    return view;
  }
  function connection(snapshot, { platform = null } = {}) {
    const kind = link(snapshot);
    if (kind === LINK.CONNECTED) {
      return {
        title: WORDS.connected.title,
        line: WORDS.connected.line,
        needsSetup: false,
        setupLabel: null,
        show: showWindow(kind)
      };
    }
    const words = disconnected(kind, platform, snapshot.adapter_refusal);
    return {
      title: words.title,
      line: words.line2 ? `${words.line} ${words.line2}` : words.line,
      needsSetup: words.action !== null,
      setupLabel: words.action ? words.action.label : null,
      show: null
    };
  }
  return Object.freeze({ LIGHT, INTENT, OPEN, WORDS, popupView, connection });
});
