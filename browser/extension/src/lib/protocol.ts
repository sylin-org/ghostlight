// Ghostlight -- the closed vocabulary and bounds of adapter protocol 4.
import type {
  CallFailure,
  Failure,
  InboundFrame,
  ReceiptFrame,
  TabFact
} from "../../../protocol/protocol.d.ts";

export interface CodedError<C extends string = string> extends Error {
  code: C;
}

export interface GhostlightProtocolApi {
  readonly vocabulary: unknown;
  isKnown(list: string, value: unknown): boolean;
  failure<C extends string = Failure | CallFailure | string>(code: C, message: string): CodedError<C>;
  dialogOpen(): CodedError<"dialog_open">;
  groupAgentName(title: string): string;
  legacyGroupTitles(title: string): string[];
  readonly DIALOG_OPEN_MESSAGE: "A JavaScript dialog blocks the page.";
  readonly FRAME: Readonly<Record<string, string>>;
  readonly EVENT: Readonly<Record<string, string>>;
  readonly RECEIPT_FAILURE: Readonly<Record<string, Failure>>;
  readonly CALL_FAILURE: Readonly<Record<string, CallFailure>>;
  readonly RUNTIME_STATE: Readonly<Record<string, string>>;
  readonly RECORDING_STOP_REASON: Readonly<Record<string, string>>;
  readonly UNKNOWN_DIALOG_TYPE: "unknown";
  readonly CHUNK_PAYLOAD_BYTES: 524288;
  readonly TRANSFER_MAX_BYTES: 8388608;
  readonly TRANSFER_MAX_CHUNKS: 64;
  readonly RELAY_FRAME_BYTES: 8388608;
  fitted<T extends InboundFrame | Record<string, unknown>>(frame: T): T | ReceiptFrame | null;
  readonly PROTOCOL: 4;
  readonly WORLD_NAME: "ghostlight";
  readonly NATIVE_HOST_NAME: "org.sylin.ghostlight";
  readonly PLATFORM: "ghostlight/chromium";
  readonly DIRECT_FRAME_BYTES: 786432;
  readonly MAX_WORLD_CALLS: 256;
  readonly MAX_INPUT_STEPS: 4096;
  readonly MAX_UNSEEN: 64;
  readonly MAX_AX_NODES: 5000;
  readonly MAX_PAUSE_MS: 1000;
  readonly URL_CHARS: 8192;
  readonly TITLE_CHARS: 500;
  readonly GROUP_TITLE_CHARS: 120;
  readonly HELLO_TIMEOUT_MS: 10000;
}

(function installGhostlightProtocol(
  root: GlobalGhostlightRegistry,
  factory: () => GhostlightProtocolApi
) {
  const api = factory();
  root.GhostlightProtocol = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis, function createGhostlightProtocolApi(): GhostlightProtocolApi {
  "use strict";

  // The closed adapter protocol 4 vocabulary. tests/golden/protocol4/vocabulary.json is the shared
  // drift source: a test compares this object with that file, and nothing reads the file at runtime.
  // The extension never adds a name here that the service has not agreed to in that file.
  function deepFreeze<T>(value: T): T {
    if (value !== null && typeof value === "object") {
      for (const member of Object.values(value as Record<string, unknown>)) deepFreeze(member);
      Object.freeze(value);
    }
    return value;
  }

  const vocabulary = deepFreeze({
    protocol: 4,
    world_name: "ghostlight",
    native_host_name: "org.sylin.ghostlight",
    platform: "ghostlight/chromium",
    frame_kinds: {
      extension_to_service: ["hello", "receipt", "heartbeat_ack", "event", "popup_request"],
      service_to_extension: ["hello_accepted", "request", "command_chunk", "cancel", "notice", "control_state", "popup_context", "heartbeat", "error", "popup_result"],
      relay_to_extension: ["backend_unavailable"]
    },
    primitives: ["list_tabs", "open_tab", "navigate", "focus_tab", "close_tab", "set_zoom", "resize_window", "frames", "call",
      "evaluate_main", "view", "input", "capture", "dialog", "diagnostics", "recording", "accessibility_snapshot"],
    receipt_failures: ["unsupported", "invalid_request", "tab_missing", "debugger_unavailable", "document_changed", "dialog_open",
      "timeout", "cancelled", "local_interlock", "capture_too_large", "browser_refused", "session_lost", "no_history_entry", "answer_too_large", "other"],
    call_failures: ["document_changed", "frame_missing", "owner_missing", "dialog_open", "timeout", "cancelled", "session_lost",
      "page_exception", "unserializable", "other"],
    call_answers: ["returned", "failed", "skipped"],
    events: ["document_committed", "readiness_changed", "dialog_changed", "tab_closed", "attended", "runtime_control_requested", "show_requested", "approval_decided", "tab_shared"],
    runtime_control_intents: ["toggle_hold", "hold", "resume", "end_session", "start_session"],
    input_steps: ["mouse", "key", "insert_text", "drag", "pause"],
    mouse_actions: ["moved", "pressed", "released", "wheel"],
    mouse_buttons: ["none", "left", "middle", "right"],
    key_actions: ["down", "up", "raw_down", "char"],
    clips: ["viewport", "full_page", "viewport_rect", "page_rect"],
    call_modes: ["sequence", "parallel", "race"],
    navigation_targets: ["url", "back", "forward", "reload"],
    dialog_ops: ["status", "handle"],
    diagnostics_ops: ["read", "clear"],
    diagnostic_sources: ["both", "console", "network"],
    diagnostic_details: ["problems", "all"],
    recording_ops: ["start", "status", "stop", "export", "discard"],
    recording_destinations: ["download", "client", "page"],
    readiness: ["loading", "complete", "unknown"],
    control_states: ["active", "held", "ended"],
    runtime_states: ["active", "held", "ended", "disconnected"],
    recording_stop_reasons: ["document_boundary", "explicit", "hard_timeout", "memory_limit", "browser_detached", "runtime_held",
      "service_disconnected", "frame_too_large"],
    unknown_dialog_type: "unknown",
    group_title_prefix: "\u{1F47B} ",
    legacy_group_title_prefixes: ["Ghostlight - "],
    group_title_chars: 120,
    chunk_limits: { chunk_payload_bytes: 524288, transfer_max_bytes: 8388608, transfer_max_chunks: 64 },
    relay_frame_bytes: 8388608,
    clear_diagnostics_tabs: 256,
    limits: {
      direct_frame_bytes: 786432,
      max_world_calls: 256,
      max_input_steps: 4096,
      max_unseen: 64,
      max_ax_nodes: 5000,
      max_pause_ms: 1000,
      resize_width: { min: 320, max: 7680 },
      resize_height: { min: 240, max: 4320 },
      diagnostics_limit: { min: 1, max: 200 },
      url_chars: 8192,
      title_chars: 500,
      hello_timeout_ms: 10000
    }
  } as const);

  // True when `value` is a member of the closed list named `list` (a vocabulary key such as "primitives").
  function isKnown(list: string, value: unknown): boolean {
    const members = (vocabulary as Record<string, unknown>)[list];
    if (!Array.isArray(members)) throw new TypeError(`unknown vocabulary list: ${list}`);
    return members.includes(value);
  }

  // A closed list as a frozen map from each word's upper-snake name to the word, so a module writes
  // protocol.RECEIPT_FAILURE.TAB_MISSING instead of spelling the word again.
  function named<T extends string>(list: readonly T[]): Readonly<Record<string, T>> {
    return Object.freeze(Object.fromEntries(list.map((word) => [word.toUpperCase(), word]))) as Readonly<Record<string, T>>;
  }

  const RECEIPT_FAILURE = named<Failure>(vocabulary.receipt_failures);
  const FRAME = named(Object.values(vocabulary.frame_kinds).flat());
  const DIALOG_OPEN_MESSAGE = "A JavaScript dialog blocks the page." as const;

  /**
   * Builds a coded failure: an Error whose `code` is a protocol 4 receipt or call failure code.
   * Callers throw or reject with it so the worker can report the code unchanged.
   */
  function failure<C extends string = Failure | CallFailure | string>(code: C, message: string): CodedError<C> {
    return Object.assign(new Error(message), { code });
  }

  // A tab group the service names is titled with `group_title_prefix` and its agent's name. Earlier
  // releases used the prefixes in `legacy_group_title_prefixes` (2.0.0 wrote
  // "Ghostlight - <agent>"), so a group found under one is the same agent's group.

  /** The agent a group title names: the title without the current or a retired prefix, or the title as it is. */
  function groupAgentName(title: string): string {
    for (const prefix of [vocabulary.group_title_prefix, ...vocabulary.legacy_group_title_prefixes]) {
      if (title.startsWith(prefix)) return title.slice(prefix.length);
    }
    return title;
  }

  /** The titles earlier releases gave the group the current title `title` names; none for any other title. */
  function legacyGroupTitles(title: string): string[] {
    if (!title.startsWith(vocabulary.group_title_prefix)) return [];
    const agent = title.slice(vocabulary.group_title_prefix.length);
    return vocabulary.legacy_group_title_prefixes.map((prefix) => `${prefix}${agent}`);
  }

  /**
   * The failure for work that needs a renderer a JavaScript dialog is blocking: the receipt code
   * `dialog_open` with its one message. Anything that would wait on the page throws it at once.
   */
  function dialogOpen(): CodedError<"dialog_open"> {
    return failure(RECEIPT_FAILURE.DIALOG_OPEN as "dialog_open", DIALOG_OPEN_MESSAGE);
  }

  const ANSWER_TOO_LARGE_MESSAGE = "The answer is larger than one message to the service can carry.";

  /**
   * The frame as it may cross to the service. The browser relay reads at most
   * `relay_frame_bytes` of UTF-8 JSON per frame and ends the connection, every session's, on a
   * longer one. A frame that fits goes as it is; a receipt that does not becomes its request's
   * `answer_too_large` failure, keeping what the service needs to settle it; any other frame that
   * does not fit is dropped, and `null` says so.
   */
  function fitted<T extends InboundFrame | Record<string, unknown>>(frame: T): T | ReceiptFrame | null {
    const text = JSON.stringify(frame);
    // A UTF-16 code unit is at most three bytes of UTF-8, so a short text needs no count.
    if (text.length * 3 <= vocabulary.relay_frame_bytes) return frame;
    if (new TextEncoder().encode(text).length <= vocabulary.relay_frame_bytes) return frame;
    const candidate = frame as Partial<ReceiptFrame> | null | undefined;
    if (candidate?.kind !== FRAME.RECEIPT) return null;
    const fit: ReceiptFrame = {
      kind: FRAME.RECEIPT as "receipt",
      correlation: candidate.correlation as string,
      failure: RECEIPT_FAILURE.ANSWER_TOO_LARGE,
      message: ANSWER_TOO_LARGE_MESSAGE,
      dispatched: candidate.dispatched === true,
      committed_urls: Array.isArray(candidate.committed_urls) ? candidate.committed_urls : []
    };
    if (candidate.tab !== undefined) fit.tab = candidate.tab as TabFact | null;
    return fit;
  }

  return Object.freeze({
    vocabulary,
    isKnown,
    failure,
    dialogOpen,
    groupAgentName,
    legacyGroupTitles,
    DIALOG_OPEN_MESSAGE,
    FRAME,
    EVENT: named(vocabulary.events),
    RECEIPT_FAILURE,
    CALL_FAILURE: named<CallFailure>(vocabulary.call_failures),
    RUNTIME_STATE: named(vocabulary.runtime_states),
    RECORDING_STOP_REASON: named(vocabulary.recording_stop_reasons),
    UNKNOWN_DIALOG_TYPE: vocabulary.unknown_dialog_type,
    CHUNK_PAYLOAD_BYTES: vocabulary.chunk_limits.chunk_payload_bytes,
    TRANSFER_MAX_BYTES: vocabulary.chunk_limits.transfer_max_bytes,
    TRANSFER_MAX_CHUNKS: vocabulary.chunk_limits.transfer_max_chunks,
    RELAY_FRAME_BYTES: vocabulary.relay_frame_bytes,
    fitted,
    PROTOCOL: vocabulary.protocol,
    WORLD_NAME: vocabulary.world_name,
    NATIVE_HOST_NAME: vocabulary.native_host_name,
    PLATFORM: vocabulary.platform,
    DIRECT_FRAME_BYTES: vocabulary.limits.direct_frame_bytes,
    MAX_WORLD_CALLS: vocabulary.limits.max_world_calls,
    MAX_INPUT_STEPS: vocabulary.limits.max_input_steps,
    MAX_UNSEEN: vocabulary.limits.max_unseen,
    MAX_AX_NODES: vocabulary.limits.max_ax_nodes,
    MAX_PAUSE_MS: vocabulary.limits.max_pause_ms,
    URL_CHARS: vocabulary.limits.url_chars,
    TITLE_CHARS: vocabulary.limits.title_chars,
    GROUP_TITLE_CHARS: vocabulary.group_title_chars,
    HELLO_TIMEOUT_MS: vocabulary.limits.hello_timeout_ms
  });
});

export {};
