// Ghostlight -- what the setup page says. A pure function from the extension's connection snapshot
// and the computer it runs on to the words, the command and the three steps; no DOM, no chrome.*.
// The words live here, once, so the page script only places them and a test can read them all.
import type { GhostlightMessagesApi } from "./messages.ts";
import type { GhostlightSharedApi } from "./shared.ts";

export type SetupState =
  | "computer"
  | "start"
  | "update"
  | "update_browser"
  | "met"
  | "unsupported";

export type SetupStepState = "done" | "current" | "todo" | "off";
export type SetupLightState = "waiting" | "lit" | "off";
export type SetupPlatform = "win" | "linux";

export interface SetupHeadline {
  readonly lead: string;
  readonly accent: string;
  readonly trail: string;
}

export interface SetupCommand {
  readonly label: string;
  readonly text: string;
  readonly prompt: boolean;
}

export interface SetupFallback {
  readonly title: string;
  readonly text: string;
  readonly command: SetupCommand;
}

export interface SetupStep {
  state: SetupStepState;
  word: string;
}

export interface SetupAction {
  label: string;
  kind: "show_ghostlight";
}

export interface SetupViewInput {
  link_state?: string;
  connected?: boolean;
  compatible?: boolean;
  platform?: string | null;
  browser?: string | null;
  refusal?: string | null;
}

export interface SetupViewModel {
  state: SetupState;
  eyebrow: string;
  headline: SetupHeadline;
  lead: string | null;
  command: SetupCommand | null;
  fallback: SetupFallback | null;
  live: string | null;
  steps: SetupStep[];
  light: SetupLightState;
  action: SetupAction | null;
}

export interface FallbackDueInput {
  openedAt: number;
  copiedAt?: number | null;
  now: number;
  visible: boolean;
  connected: boolean;
}

export interface GhostlightSetupViewApi {
  readonly STATE: {
    readonly COMPUTER: "computer";
    readonly START: "start";
    readonly UPDATE: "update";
    readonly UPDATE_BROWSER: "update_browser";
    readonly MET: "met";
    readonly UNSUPPORTED: "unsupported";
  };
  readonly STEP: {
    readonly DONE: "done";
    readonly CURRENT: "current";
    readonly TODO: "todo";
    readonly OFF: "off";
  };
  readonly LIGHT: {
    readonly WAITING: "waiting";
    readonly LIT: "lit";
    readonly OFF: "off";
  };
  readonly PLATFORM: {
    readonly WIN: "win";
    readonly LINUX: "linux";
  };
  readonly SHOW_GHOSTLIGHT: "show_ghostlight";
  readonly FALLBACK_AFTER_COPY_MS: 90000;
  readonly FALLBACK_AFTER_OPEN_MS: 120000;
  readonly WORDS: {
    readonly title: "Set up Ghostlight";
    readonly eyebrow: "Set up Ghostlight";
    readonly steps: readonly ["This computer", "Your browser", "Your agent"];
    readonly added: "Added";
    readonly installed: "Installed";
    readonly notSupported: "Not supported";
    connectedIn(browser: string): string;
    readonly stepSuffix: {
      readonly done: ", done";
      readonly current: ", current step";
      readonly off: ", not supported";
      readonly todo: "";
    };
    readonly waiting: "Waiting for this computer.";
    readonly install: SetupHeadline;
    readonly update: SetupHeadline;
    readonly updateBrowser: SetupHeadline;
    readonly open: SetupHeadline;
    readonly openLead: {
      readonly win: "It is in the Start menu.";
      readonly linux: "It is in your applications.";
    };
    readonly met: {
      readonly headline: SetupHeadline;
      readonly lead: "One step left: your agent.";
      readonly announcement: "Your browser and this computer are connected. One step left: your agent.";
      readonly action: "Open Ghostlight";
    };
    readonly unsupported: {
      readonly headline: SetupHeadline;
      readonly lead: "It does not run on this computer yet.";
    };
    readonly copy: "Copy";
    readonly copied: "Copied";
    readonly copyName: "Copy command";
    readonly fallback: {
      readonly title: "Ran it inside another app?";
      readonly text: "Run this once from a regular terminal.";
    };
  };
  readonly LINKS: {
    readonly documentation: { readonly label: "Documentation"; readonly url: "https://sylin.org/ghostlight/" };
  };
  readonly COMMANDS: {
    readonly win: { readonly install: SetupCommand; readonly finish: SetupCommand };
    readonly linux: { readonly install: SetupCommand; readonly finish: SetupCommand };
  };
  platformKey(os: unknown): SetupPlatform | null;
  shortBrowser(name: unknown): string;
  view(input?: SetupViewInput): SetupViewModel;
  fallbackDue(input: FallbackDueInput): boolean;
}

(function installGhostlightSetupView(
  root: GlobalGhostlightRegistry,
  factory: (shared: GhostlightSharedApi, messages: GhostlightMessagesApi) => GhostlightSetupViewApi
) {
  const required = typeof module !== "undefined" && module.exports;
  const shared = required ? require("./shared.js") : root.GhostlightShared;
  const messages = required ? require("./messages.js") : root.GhostlightMessages;
  const api = factory(shared, messages);
  root.GhostlightSetupView = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis, function createGhostlightSetupView(
  shared: GhostlightSharedApi,
  messages: GhostlightMessagesApi
): GhostlightSetupViewApi {
  "use strict";

  const STATE = Object.freeze({
    COMPUTER: "computer",
    START: "start",
    UPDATE: "update",
    UPDATE_BROWSER: "update_browser",
    MET: "met",
    UNSUPPORTED: "unsupported"
  } as const);
  const STEP = Object.freeze({ DONE: "done", CURRENT: "current", TODO: "todo", OFF: "off" } as const);
  const LIGHT = Object.freeze({ WAITING: "waiting", LIT: "lit", OFF: "off" } as const);
  const PLATFORM = Object.freeze({ WIN: "win", LINUX: "linux" } as const);
  // The one page message the met state sends. The worker answers it by asking the service to show
  // its window.
  const SHOW_GHOSTLIGHT = messages.PAGE.SHOW_GHOSTLIGHT;

  // A fallback appears only when Ghostlight still does not answer after the person had time to
  // run the command. The get script downloads three images, so a cold run is not instant.
  const FALLBACK_AFTER_COPY_MS = 90000 as const;
  const FALLBACK_AFTER_OPEN_MS = 120000 as const;

  const BROWSER_SHORT: Readonly<Record<string, string>> = Object.freeze({
    "google chrome": "Chrome",
    "microsoft edge": "Edge",
    "brave": "Brave"
  });
  const BROWSER_FALLBACK = "Chromium";

  const WORDS = Object.freeze({
    title: "Set up Ghostlight",
    eyebrow: "Set up Ghostlight",
    steps: Object.freeze(["This computer", "Your browser", "Your agent"] as const),
    added: "Added",
    installed: "Installed",
    notSupported: "Not supported",
    connectedIn: (browser: string) => `Connected in ${browser}`,
    // Appended to a step name for a screen reader, in this order of meaning.
    stepSuffix: Object.freeze({
      [STEP.DONE]: ", done",
      [STEP.CURRENT]: ", current step",
      [STEP.OFF]: ", not supported",
      [STEP.TODO]: ""
    } as const),
    waiting: "Waiting for this computer.",
    install: Object.freeze({ lead: "Install Ghostlight on ", accent: "this computer", trail: "." } as const),
    update: Object.freeze({ lead: "Update Ghostlight on ", accent: "this computer", trail: "." } as const),
    updateBrowser: Object.freeze({ lead: "Update ", accent: "Ghostlight in Browser", trail: "." } as const),
    open: Object.freeze({ lead: "Open Ghostlight on ", accent: "this computer", trail: "." } as const),
    openLead: Object.freeze({
      [PLATFORM.WIN]: "It is in the Start menu.",
      [PLATFORM.LINUX]: "It is in your applications."
    } as const),
    met: Object.freeze({
      headline: Object.freeze({ lead: "Your browser and this computer are ", accent: "connected", trail: "." } as const),
      lead: "One step left: your agent.",
      announcement: "Your browser and this computer are connected. One step left: your agent.",
      action: "Open Ghostlight"
    } as const),
    unsupported: Object.freeze({
      headline: Object.freeze({ lead: "Ghostlight runs on Windows and Linux.", accent: "", trail: "" } as const),
      lead: "It does not run on this computer yet."
    } as const),
    copy: "Copy",
    copied: "Copied",
    copyName: "Copy command",
    fallback: Object.freeze({
      title: "Ran it inside another app?",
      text: "Run this once from a regular terminal."
    } as const)
  } as const);

  const LINKS = Object.freeze({
    documentation: Object.freeze({ label: "Documentation", url: "https://sylin.org/ghostlight/" } as const)
  } as const);

  // Each command is shown in a panel. install is the get script one-liner; finish is the install's
  // own finishing command by full path, for a person who ran the first one inside another app.
  const COMMANDS = Object.freeze({
    [PLATFORM.WIN]: Object.freeze({
      install: Object.freeze({
        label: "Paste into PowerShell",
        text: "irm https://sylin.org/ghostlight/get.ps1 | iex",
        prompt: false
      } as const),
      finish: Object.freeze({
        label: "Paste into PowerShell from the Start menu",
        text: "~\\.ghostlight\\bin\\ghostlight.exe install",
        prompt: false
      } as const)
    } as const),
    [PLATFORM.LINUX]: Object.freeze({
      install: Object.freeze({
        label: "Paste into a terminal",
        text: "curl -fsSL https://sylin.org/ghostlight/get.sh | sh",
        prompt: true
      } as const),
      finish: Object.freeze({
        label: "Paste into a terminal",
        text: "~/.ghostlight/bin/ghostlight install",
        prompt: true
      } as const)
    } as const)
  } as const);

  // chrome.runtime.getPlatformInfo().os -> the two computers Ghostlight runs on, or null.
  function platformKey(os: unknown): SetupPlatform | null {
    if (os === "win") return PLATFORM.WIN;
    if (os === "linux") return PLATFORM.LINUX;
    return null;
  }

  function shortBrowser(name: unknown): string {
    const key = typeof name === "string" ? name.trim().toLowerCase() : "";
    return BROWSER_SHORT[key] ?? BROWSER_FALLBACK;
  }

  function step(state: SetupStepState, word: string = ""): SetupStep {
    return { state, word };
  }

  // The steps a person sees while this computer is the missing half: Ghostlight is not answering,
  // the browser side is already in place.
  function waitingSteps(): SetupStep[] {
    return [step(STEP.CURRENT), step(STEP.DONE, WORDS.added), step(STEP.TODO)];
  }

  // `refusal` is the service's own sentence when it refused this extension as outdated.
  function view({ link_state, connected, compatible, platform, browser, refusal = null }: SetupViewInput = {}): SetupViewModel {
    const key = platformKey(platform);
    if (!key) {
      return {
        state: STATE.UNSUPPORTED,
        eyebrow: WORDS.eyebrow,
        headline: WORDS.unsupported.headline,
        lead: WORDS.unsupported.lead,
        command: null,
        fallback: null,
        live: null,
        steps: [step(STEP.OFF, WORDS.notSupported), step(STEP.OFF), step(STEP.OFF)],
        light: LIGHT.OFF,
        action: null
      };
    }
    if (connected && compatible) {
      return {
        state: STATE.MET,
        eyebrow: WORDS.eyebrow,
        headline: WORDS.met.headline,
        lead: WORDS.met.lead,
        command: null,
        fallback: null,
        live: null,
        steps: [
          step(STEP.DONE, WORDS.installed),
          step(STEP.DONE, WORDS.connectedIn(shortBrowser(browser))),
          step(STEP.CURRENT)
        ],
        light: LIGHT.LIT,
        action: { label: WORDS.met.action, kind: SHOW_GHOSTLIGHT }
      };
    }
    if (link_state === shared.LINK_ADAPTER_OUTDATED) {
      return {
        state: STATE.UPDATE_BROWSER,
        eyebrow: WORDS.eyebrow,
        headline: WORDS.updateBrowser,
        lead: typeof refusal === "string" && refusal !== "" ? refusal : null,
        command: null,
        fallback: null,
        live: null,
        steps: [step(STEP.DONE, WORDS.installed), step(STEP.CURRENT), step(STEP.TODO)],
        light: LIGHT.WAITING,
        action: null
      };
    }
    const waiting = {
      eyebrow: WORDS.eyebrow,
      live: WORDS.waiting,
      steps: waitingSteps(),
      light: LIGHT.WAITING,
      action: null
    };
    if (link_state === shared.LINK_HOST_ABSENT || link_state === shared.LINK_SERVICE_OUTDATED) {
      const update = link_state === shared.LINK_SERVICE_OUTDATED;
      return {
        ...waiting,
        state: update ? STATE.UPDATE : STATE.COMPUTER,
        headline: update ? WORDS.update : WORDS.install,
        lead: null,
        command: COMMANDS[key].install,
        fallback: { ...WORDS.fallback, command: COMMANDS[key].finish }
      };
    }
    return {
      ...waiting,
      state: STATE.START,
      headline: WORDS.open,
      lead: WORDS.openLead[key],
      command: null,
      fallback: null
    };
  }

  // True when the fallback should show: Ghostlight still does not answer, the page is in front of
  // the person, and enough time passed. The clock is the copy when there was one, otherwise the
  // moment the page opened.
  function fallbackDue({ openedAt, copiedAt, now, visible, connected }: FallbackDueInput): boolean {
    if (connected || !visible) return false;
    if (typeof copiedAt === "number") return now - copiedAt >= FALLBACK_AFTER_COPY_MS;
    return now - openedAt >= FALLBACK_AFTER_OPEN_MS;
  }

  return Object.freeze({
    STATE,
    STEP,
    LIGHT,
    PLATFORM,
    SHOW_GHOSTLIGHT,
    FALLBACK_AFTER_COPY_MS,
    FALLBACK_AFTER_OPEN_MS,
    WORDS,
    LINKS,
    COMMANDS,
    platformKey,
    shortBrowser,
    view,
    fallbackDue
  });
});

export {};
