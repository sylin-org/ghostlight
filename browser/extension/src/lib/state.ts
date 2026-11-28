// Ghostlight -- the extension's browser-local state: its storage keys, the person's preferences
// and the toolbar badge.
import type { RuntimeControlState } from "../../../protocol/protocol.d.ts";

export interface ExtensionPreferences {
  effects: boolean;
  captions: boolean;
  diagnostics: boolean;
  preserveTabs: boolean;
}

export interface PreferencesInput {
  effects?: unknown;
  captions?: unknown;
  diagnostics?: unknown;
  preserveTabs?: unknown;
}

export interface StoragePreferences {
  ghostlight_effects: boolean;
  ghostlight_captions: boolean;
  ghostlight_debug: boolean;
  ghostlight_preserve_tabs: boolean;
}

export interface BadgeSnapshot {
  control_state?: RuntimeControlState | string | null;
  recording_tabs: number;
}

export interface BadgeState {
  text: string;
  color: string;
}

export interface GhostlightStateApi {
  readonly BROWSER_ID_KEY: "ghostlight.browser_id";
  readonly LIFE_KEY: "ghostlight.life";
  readonly PRESENTATIONS_KEY: "ghostlight.presentations";
  readonly EFFECTS_KEY: "ghostlight_effects";
  readonly CAPTIONS_KEY: "ghostlight_captions";
  readonly DEBUG_KEY: "ghostlight_debug";
  readonly PRESERVE_TABS_KEY: "ghostlight_preserve_tabs";
  readonly DEFAULT_PREFERENCES: Readonly<ExtensionPreferences>;
  readonly BADGE_RECORDING: "#ef4444";
  readonly BADGE_TEXT_COLOR: "#08110f";
  newBrowserId(randomUuid: () => string): string;
  newLife(randomUuid: () => string): string;
  preferences(value?: PreferencesInput | null): ExtensionPreferences;
  preferencesFromStorage(value?: Record<string, unknown> | null): ExtensionPreferences;
  preferencesForStorage(value?: PreferencesInput | null): StoragePreferences;
  badge(snapshot: BadgeSnapshot): BadgeState;
}

(function installGhostlightState(
  root: GlobalGhostlightRegistry,
  factory: () => GhostlightStateApi
) {
  const api = factory();
  root.GhostlightState = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis, function createGhostlightState(): GhostlightStateApi {
  "use strict";

  const BROWSER_ID_KEY = "ghostlight.browser_id" as const;
  // The life of this extension in this browser run, kept in session storage. Chrome keeps it across a
  // worker and a native-host restart and clears it on a browser restart and on an extension reload,
  // update or disable, so one life names one browser run, in which tab ids are never reused.
  const LIFE_KEY = "ghostlight.life" as const;
  const PRESENTATIONS_KEY = "ghostlight.presentations" as const;
  const EFFECTS_KEY = "ghostlight_effects" as const;
  const CAPTIONS_KEY = "ghostlight_captions" as const;
  const DEBUG_KEY = "ghostlight_debug" as const;
  const PRESERVE_TABS_KEY = "ghostlight_preserve_tabs" as const;
  const DEFAULT_PREFERENCES: Readonly<ExtensionPreferences> = Object.freeze({
    effects: true,
    captions: false,
    diagnostics: false,
    preserveTabs: true
  });
  // The toolbar badge: the accent for a pause, red for a recording. The text is dark on every badge colour.
  const BADGE_HELD = "#5eead4" as const;
  const BADGE_RECORDING = "#ef4444" as const;
  const BADGE_TEXT_COLOR = "#08110f" as const;

  function newBrowserId(randomUuid: () => string): string {
    return `browser_${randomUuid().replaceAll("-", "")}`;
  }

  function newLife(randomUuid: () => string): string {
    return `life_${randomUuid().replaceAll("-", "")}`;
  }

  function preferences(value?: PreferencesInput | null): ExtensionPreferences {
    const source: PreferencesInput = value && typeof value === "object" ? value : {};
    return {
      effects: source.effects !== false,
      captions: source.captions === true,
      diagnostics: source.diagnostics === true,
      preserveTabs: source.preserveTabs !== false
    };
  }

  function preferencesFromStorage(value?: Record<string, unknown> | null): ExtensionPreferences {
    const source: Record<string, unknown> = value && typeof value === "object" ? value : {};
    return preferences({
      effects: source[EFFECTS_KEY],
      captions: source[CAPTIONS_KEY],
      diagnostics: source[DEBUG_KEY],
      preserveTabs: source[PRESERVE_TABS_KEY]
    });
  }

  function preferencesForStorage(value?: PreferencesInput | null): StoragePreferences {
    const normalized = preferences(value);
    return {
      [EFFECTS_KEY]: normalized.effects,
      [CAPTIONS_KEY]: normalized.captions,
      [DEBUG_KEY]: normalized.diagnostics,
      [PRESERVE_TABS_KEY]: normalized.preserveTabs
    };
  }

  function badge(snapshot: BadgeSnapshot): BadgeState {
    if (snapshot.control_state === "held") return { text: "II", color: BADGE_HELD };
    if (snapshot.recording_tabs > 0) return { text: "REC", color: BADGE_RECORDING };
    return { text: "", color: BADGE_HELD };
  }

  return Object.freeze({
    BROWSER_ID_KEY,
    LIFE_KEY,
    PRESENTATIONS_KEY,
    EFFECTS_KEY,
    CAPTIONS_KEY,
    DEBUG_KEY,
    PRESERVE_TABS_KEY,
    DEFAULT_PREFERENCES,
    BADGE_RECORDING,
    BADGE_TEXT_COLOR,
    newBrowserId,
    newLife,
    preferences,
    preferencesFromStorage,
    preferencesForStorage,
    badge
  });
});

export {};
