// Ghostlight -- the words the extension's own parts send each other: its pages and the worker, and
// the worker and the offscreen document. They never leave the browser, so they are not protocol
// words; protocol.js holds those.

export interface GhostlightMessagesApi {
  readonly PAGE: {
    readonly UI_SNAPSHOT: "ui_snapshot";
    readonly UI_STATE_CHANGED: "ui_state_changed";
    readonly GET_PREFERENCES: "get_preferences";
    readonly SET_PREFERENCES: "set_preferences";
    readonly RUNTIME_CONTROL: "runtime_control";
    readonly APPROVAL_DECISION: "approval_decision";
    readonly SHARE_TAB: "share_tab";
    readonly SHOW_GHOSTLIGHT: "show_ghostlight";
    readonly RELEASE_DEBUGGER_SESSIONS: "release_debugger_sessions";
    readonly CONNECTION_DIAGNOSTICS: "connection_diagnostics";
  };
  readonly OFFSCREEN: {
    readonly TARGET: "ghostlight-offscreen";
    readonly ENCODE: "encode_recording";
    readonly RELEASE: "release_recording";
  };
  readonly TRANSFER: {
    readonly OBJECT_URL: "object_url";
    readonly BASE64: "base64";
  };
  readonly COMMAND: {
    readonly TOGGLE_HOLD: "toggle-hold";
  };
  readonly APPROVAL_CHOICE: {
    readonly ALLOW_ONCE: "allow_once";
    readonly ALLOW_SESSION: "allow_session";
    readonly ALWAYS_ALLOW: "always_allow";
    readonly DENY: "deny";
  };
}

(function installGhostlightMessages(
  root: GlobalGhostlightRegistry,
  factory: () => GhostlightMessagesApi
) {
  const api = factory();
  root.GhostlightMessages = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis, function createGhostlightMessagesApi(): GhostlightMessagesApi {
  "use strict";

  // What a page asks the worker, and the one broadcast the worker sends every page when its state
  // changes.
  const PAGE = Object.freeze({
    UI_SNAPSHOT: "ui_snapshot",
    UI_STATE_CHANGED: "ui_state_changed",
    GET_PREFERENCES: "get_preferences",
    SET_PREFERENCES: "set_preferences",
    RUNTIME_CONTROL: "runtime_control",
    APPROVAL_DECISION: "approval_decision",
    SHARE_TAB: "share_tab",
    SHOW_GHOSTLIGHT: "show_ghostlight",
    RELEASE_DEBUGGER_SESSIONS: "release_debugger_sessions",
    CONNECTION_DIAGNOSTICS: "connection_diagnostics"
  } as const);

  // Human step-up approval choices sent from the popup to the worker.
  const APPROVAL_CHOICE = Object.freeze({
    ALLOW_ONCE: "allow_once",
    ALLOW_SESSION: "allow_session",
    ALWAYS_ALLOW: "always_allow",
    DENY: "deny"
  } as const);

  // The offscreen document's address and what the worker asks of it.
  const OFFSCREEN = Object.freeze({
    TARGET: "ghostlight-offscreen",
    ENCODE: "encode_recording",
    RELEASE: "release_recording"
  } as const);

  // The two forms an encoded GIF comes back in: an object URL a download reads without the bytes
  // passing through the worker, or the bytes as base64 for a destination that must receive them.
  const TRANSFER = Object.freeze({ OBJECT_URL: "object_url", BASE64: "base64" } as const);

  // The keyboard commands manifest.json declares, which cannot import this file; a test ties them.
  const COMMAND = Object.freeze({ TOGGLE_HOLD: "toggle-hold" } as const);

  return Object.freeze({ PAGE, OFFSCREEN, TRANSFER, COMMAND, APPROVAL_CHOICE });
});

export {};
