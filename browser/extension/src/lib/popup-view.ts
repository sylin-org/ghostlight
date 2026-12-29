// Ghostlight -- what the toolbar popup says. A pure function from the extension's connection
// snapshot, the toggle shortcut and the computer it runs on to the words and the actions; no DOM,
// no chrome.*. The words live here once, so the popup script only places them, the options page
// reads the same connection sentence, and a test can read every state.
import type { GhostlightSetupViewApi, SetupLightState } from "./setup-view.ts";
import type { GhostlightSharedApi } from "./shared.ts";

export type PopupLightState = SetupLightState | "held";
export type PopupIntent = "hold" | "resume" | "end_session" | "start_session";
export type PopupOpenTarget = "setup";
export type PopupLinkKind = "connected" | "outdated" | "browser_outdated" | "absent" | "start";

export interface BrowsingActivityEntry {
  client_label?: string | null;
  [key: string]: unknown;
}

export interface PendingApprovalInput {
  id?: unknown;
  agent?: unknown;
  host?: unknown;
  summary?: unknown;
  is_credential?: unknown;
  can_always_allow?: unknown;
}

export interface PendingApprovalView {
  id: string;
  agent: string;
  host: string;
  summary: string;
  alwaysAllowLabel: string | null;
}

export interface PopupSessionInput {
  workspace?: unknown;
  agent?: unknown;
  group_title?: unknown;
}

export interface PopupSessionView {
  workspace: string;
  agent: string;
  group_title: string;
}

export interface ActiveTabInput {
  tab_id?: unknown;
  title?: unknown;
  host?: unknown;
  shareable?: unknown;
  already_managed?: unknown;
}

export interface PopupShareModel {
  label: string;
  disabled: boolean;
  sessionLabel: string;
  sessions: PopupSessionView[];
  defaultWorkspace: string | null;
}

export interface PopupSnapshot {
  link_state?: string;
  connected?: boolean;
  compatible?: boolean;
  adapter_refusal?: string | null;
  recording_tabs: number;
  attached_tabs?: number;
  control_state?: string | null;
  activity?: BrowsingActivityEntry[] | null;
  pending_approval?: PendingApprovalInput | null;
  sessions?: PopupSessionInput[] | null;
  active_tab?: ActiveTabInput | null;
}

export interface PopupViewOptions {
  recipient?: string | null;
  shortcut?: string | null;
  platform?: string | null;
}

export interface ConnectionOptions {
  platform?: string | null;
}

export interface PopupSetupAction {
  label: string;
  open: PopupOpenTarget;
}

export interface PopupControlAction {
  label: string;
  intent: PopupIntent;
  key?: string;
}

export type PopupPrimaryAction = PopupSetupAction | PopupControlAction;

export interface PopupShowAction {
  label: string;
  kind: "show_ghostlight";
}

export interface PopupReleaseAction {
  label: string;
  release: true;
}

export interface PopupViewModel {
  light: PopupLightState;
  eyebrow: string;
  title: string;
  line: string;
  line2: string | null;
  note: string | null;
  approval: PendingApprovalView | null;
  share: PopupShareModel | null;
  primary: PopupPrimaryAction | null;
  secondary: PopupControlAction | null;
  quiet: PopupControlAction | null;
  release: PopupReleaseAction | null;
  show: PopupShowAction | null;
  settings: PopupShowAction | null;
}

export interface ConnectionViewModel {
  title: string;
  line: string;
  needsSetup: boolean;
  setupLabel: string | null;
  show: PopupShowAction | null;
}

export interface GhostlightPopupViewApi {
  readonly LIGHT: {
    readonly WAITING: "waiting";
    readonly LIT: "lit";
    readonly OFF: "off";
    readonly HELD: "held";
  };
  readonly INTENT: {
    readonly HOLD: "hold";
    readonly RESUME: "resume";
    readonly END_SESSION: "end_session";
    readonly START_SESSION: "start_session";
  };
  readonly OPEN: {
    readonly SETUP: "setup";
  };
  readonly WORDS: {
    readonly eyebrow: "Ghostlight";
    readonly ready: "Ready";
    readonly idle: "No agent is browsing.";
    oneBrowsing(client: string): string;
    readonly manyBrowsing: "Agents are browsing.";
    readonly pause: "Pause agents";
    readonly held: { readonly title: "Paused"; readonly line: "Agents can't use this browser until you resume." };
    readonly resume: "Resume agents";
    readonly ended: {
      readonly title: "Session ended";
      readonly line: "Agents can't use this browser until you start a new session.";
    };
    readonly startSession: "Start a new session";
    readonly endSession: "End session";
    recording(tabs: number): string;
    readonly notConnected: "Not connected";
    readonly notAnswering: "Ghostlight on this computer isn't answering.";
    readonly setUp: "Set up this computer";
    readonly outdated: {
      readonly title: "Update needed";
      readonly line: "Update Ghostlight on this computer.";
      readonly action: "Update this computer";
    };
    readonly browserOutdated: { readonly title: "Update needed"; readonly line: "Update Ghostlight in Browser." };
    release(tabs: number): string;
    readonly settings: "Settings";
    readonly show: string;
    readonly connected: { readonly title: "Connected"; readonly line: "Ghostlight on this computer is answering." };
    readonly approval: {
      readonly title: "Approval required";
      readonly allowOnce: "Allow once";
      readonly allowSession: "Allow 15m";
      alwaysAllow(host: string): string;
      readonly deny: "Deny";
    };
    readonly share: {
      readonly hand: "Hand this tab to Ghostlight";
      readonly shared: "Shared with Ghostlight";
      readonly sessionLabel: "Send to session";
      readonly retired: "Session unavailable";
      readonly choose: "Choose another session";
    };
  };
  popupView(snapshot: PopupSnapshot, options?: PopupViewOptions): PopupViewModel;
  connection(snapshot: PopupSnapshot, options?: ConnectionOptions): ConnectionViewModel;
}

interface DisconnectedWords {
  title: string;
  line: string;
  line2: string | null;
  action: PopupSetupAction | null;
}

(function installGhostlightPopupView(
  root: GlobalGhostlightRegistry,
  factory: (shared: GhostlightSharedApi, setup: GhostlightSetupViewApi) => GhostlightPopupViewApi
) {
  const required = typeof module !== "undefined" && module.exports;
  const shared = required ? require("./shared.js") : root.GhostlightShared;
  const setup = required ? require("./setup-view.js") : root.GhostlightSetupView;
  const api = factory(shared, setup);
  root.GhostlightPopupView = api;
  if (required) module.exports = api;
})(globalThis, function createGhostlightPopupView(
  shared: GhostlightSharedApi,
  setup: GhostlightSetupViewApi
): GhostlightPopupViewApi {
  "use strict";

  // The popup's lantern: the setup page's lights, plus held, the waiting ghost with an amber ember
  // that the window and the tray also show for Paused and for an ended session. The lantern is lit
  // only while an agent is browsing; Ready with nobody browsing rests on the waiting pilot ember,
  // as the window's lamp rests in ink until work runs.
  const LIGHT = Object.freeze({ ...setup.LIGHT, HELD: "held" } as const);
  // The runtime_control intents the popup sends. The orchestrator owns the state each one moves.
  const INTENT = Object.freeze({
    HOLD: "hold",
    RESUME: "resume",
    END_SESSION: "end_session",
    START_SESSION: "start_session"
  } as const);
  // Where an action that opens a page goes. Setup links to Ghostlight documentation online.
  const OPEN = Object.freeze({ SETUP: "setup" } as const);
  const CONTROL = Object.freeze({ HELD: "held", ENDED: "ended" } as const);
  // How the popup reads the link: the one answer it needs from the snapshot.
  const LINK = Object.freeze({
    CONNECTED: "connected",
    OUTDATED: "outdated",
    BROWSER_OUTDATED: "browser_outdated",
    ABSENT: "absent",
    START: "start"
  } as const);

  const WORDS = Object.freeze({
    eyebrow: "Ghostlight",
    ready: "Ready",
    idle: "No agent is browsing.",
    oneBrowsing: (client: string) => `${client} is browsing.`,
    manyBrowsing: "Agents are browsing.",
    pause: "Pause agents",
    held: Object.freeze({ title: "Paused", line: "Agents can't use this browser until you resume." } as const),
    resume: "Resume agents",
    ended: Object.freeze({
      title: "Session ended",
      line: "Agents can't use this browser until you start a new session."
    } as const),
    startSession: "Start a new session",
    endSession: "End session",
    recording: (tabs: number) => (tabs === 1 ? "Recording in 1 tab." : `Recording in ${tabs} tabs.`),
    notConnected: "Not connected",
    notAnswering: "Ghostlight on this computer isn't answering.",
    setUp: "Set up this computer",
    outdated: Object.freeze({
      title: "Update needed",
      line: "Update Ghostlight on this computer.",
      action: "Update this computer"
    } as const),
    browserOutdated: Object.freeze({ title: "Update needed", line: "Update Ghostlight in Browser." } as const),
    release: (tabs: number) => (tabs === 1 ? "Release debugger session (1 tab)" : `Release debugger sessions (${tabs} tabs)`),
    settings: "Settings",
    show: setup.WORDS.met.action,
    connected: Object.freeze({ title: "Connected", line: "Ghostlight on this computer is answering." } as const),
    approval: Object.freeze({
      title: "Approval required",
      allowOnce: "Allow once",
      allowSession: "Allow 15m",
      alwaysAllow: (host: string) => `Always allow on ${host}`,
      deny: "Deny"
    } as const),
    share: Object.freeze({
      hand: "Hand this tab to Ghostlight",
      shared: "Shared with Ghostlight",
      sessionLabel: "Send to session",
      retired: "Session unavailable",
      choose: "Choose another session"
    } as const)
  } as const);

  // The sentence that asks the person to start Ghostlight: "Open Ghostlight on this computer."
  const OPEN_LINE = `${setup.WORDS.open.lead}${setup.WORDS.open.accent}${setup.WORDS.open.trail}`;

  function link(snapshot: PopupSnapshot): PopupLinkKind {
    if (snapshot.link_state === shared.LINK_ADAPTER_OUTDATED) return LINK.BROWSER_OUTDATED;
    if (snapshot.link_state === shared.LINK_SERVICE_OUTDATED) return LINK.OUTDATED;
    if (snapshot.connected && snapshot.compatible) return LINK.CONNECTED;
    if (snapshot.link_state === shared.LINK_HOST_ABSENT || !snapshot.compatible) return LINK.ABSENT;
    return LINK.START;
  }

  // The words for a link that is not connected; the popup and the options page both read these.
  // An extension the service refused as outdated adds the service's own sentence on how to update.
  function disconnected(
    kind: Exclude<PopupLinkKind, "connected">,
    platform: string | null,
    refusal: string | null | undefined
  ): DisconnectedWords {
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

  // What agents are doing in this browser now: one entry per running invocation.
  function browsingEntries(activity: BrowsingActivityEntry[] | null | undefined): BrowsingActivityEntry[] {
    return Array.isArray(activity) ? activity : [];
  }

  function browsing(entries: BrowsingActivityEntry[]): string {
    if (entries.length === 0) return WORDS.idle;
    const first = entries[0]?.client_label;
    const same = typeof first === "string" && first !== "" && entries.every((entry) => entry?.client_label === first);
    return same ? WORDS.oneBrowsing(first) : WORDS.manyBrowsing;
  }

  // The quiet link to the Ghostlight window. The worker can only ask the service to show it over
  // a live link, so it exists only while connected.
  function showWindow(kind: PopupLinkKind): PopupShowAction | null {
    return kind === LINK.CONNECTED ? { label: WORDS.show, kind: setup.SHOW_GHOSTLIGHT } : null;
  }

  // A hold or resume button carries the toggle shortcut when the browser has one.
  function keyed(action: PopupControlAction, shortcut: string | null): PopupControlAction {
    return typeof shortcut === "string" && shortcut !== "" ? { ...action, key: shortcut } : action;
  }

  function pendingApproval(value: PendingApprovalInput | null | undefined): PendingApprovalView | null {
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

  function shareView(
    sessionsInput: PopupSessionInput[] | null | undefined,
    activeTab: ActiveTabInput | null | undefined,
    recipient: string | null
  ): PopupShareModel | null {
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
    const sessions: PopupSessionView[] = [];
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
    // A roster refresh must never redirect a pending gesture, even to a sole survivor
    // or to an unaddressed offer when the last workspace disappears.
    const retired = recipient !== null && !sessions.some(entry => entry.workspace === recipient);
    return {
      label: retired ? WORDS.share.retired : WORDS.share.hand,
      disabled: retired,
      sessionLabel: WORDS.share.sessionLabel,
      sessions,
      defaultWorkspace: retired ? null : recipient ?? sessions[0]?.workspace ?? null
    };
  }

  function popupView(
    snapshot: PopupSnapshot,
    { shortcut = null, platform = null, recipient = null }: PopupViewOptions = {}
  ): PopupViewModel {
    const kind = link(snapshot);
    const show = showWindow(kind);
    const view: PopupViewModel = {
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

  // The connection sentence the options page shows. It agrees with the popup for every link state;
  // needsSetup says the person has a page to open, setupLabel is that button's name, and show is
  // the same quiet link to the Ghostlight window the popup offers.
  function connection(
    snapshot: PopupSnapshot,
    { platform = null }: ConnectionOptions = {}
  ): ConnectionViewModel {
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

export {};
