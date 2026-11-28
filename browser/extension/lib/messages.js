(function installGhostlightMessages(root, factory) {
  const api = factory();
  root.GhostlightMessages = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis, function createGhostlightMessagesApi() {
  "use strict";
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
  });
  const APPROVAL_CHOICE = Object.freeze({
    ALLOW_ONCE: "allow_once",
    ALLOW_SESSION: "allow_session",
    ALWAYS_ALLOW: "always_allow",
    DENY: "deny"
  });
  const OFFSCREEN = Object.freeze({
    TARGET: "ghostlight-offscreen",
    ENCODE: "encode_recording",
    RELEASE: "release_recording"
  });
  const TRANSFER = Object.freeze({ OBJECT_URL: "object_url", BASE64: "base64" });
  const COMMAND = Object.freeze({ TOGGLE_HOLD: "toggle-hold" });
  return Object.freeze({ PAGE, OFFSCREEN, TRANSFER, COMMAND, APPROVAL_CHOICE });
});
