// SPDX-License-Identifier: Apache-2.0 OR MIT
// Generated from crates/service/src/chromium/protocol4/typescript.rs.
// Run `GHOSTLIGHT_PROTOCOL_UPDATE=1 cargo test -p ghostlight-service protocol_dts_matches_the_rust_wire`
// to regenerate after a deliberate protocol-4 wire change. Do not edit by hand.

/** Adapter protocol major spoken by this declaration. */
export declare const PROTOCOL: 4;
/** Name of the isolated world that runs the service page assets. */
export declare const WORLD_NAME: "ghostlight";
/** Platform identity a Chromium extension names in its hello. */
export declare const PLATFORM: "ghostlight/chromium";
/** Largest service-to-extension frame sent whole before chunking. */
export declare const DIRECT_FRAME_BYTES: 786432;
/** Most decoded bytes one command chunk carries. */
export declare const CHUNK_PAYLOAD_BYTES: 524288;
/** Largest serialized request one chunked transfer carries. */
export declare const TRANSFER_MAX_BYTES: 8388608;
/** Most chunks one transfer carries. */
export declare const TRANSFER_MAX_CHUNKS: 64;
/** Most world calls one `call` primitive carries. */
export declare const MAX_WORLD_CALLS: 256;
/** Most steps one `input` primitive carries. */
export declare const MAX_INPUT_STEPS: 4096;
/** Most unseen frames a guard or inventory reports. */
export declare const MAX_UNSEEN: 64;
/** Uncorrelated error code sent when the extension hello protocol is unsupported. */
export declare const ADAPTER_INCOMPATIBLE: "adapter_incompatible";
/** Export failure reason when the target page refuses a recording replay. */
export declare const PAGE_REFUSED_REPLAY: "the page did not accept the replay";

/** Human approval decisions recognized by the service. */
export type ApprovalChoice =
  | "allow_once"
  | "allow_session"
  | "always_allow"
  | "deny";

/** Closed names of the protocol-4 primitives. */
export type PrimitiveName =
  | "list_tabs"
  | "open_tab"
  | "navigate"
  | "focus_tab"
  | "close_tab"
  | "set_zoom"
  | "resize_window"
  | "frames"
  | "call"
  | "evaluate_main"
  | "view"
  | "input"
  | "capture"
  | "dialog"
  | "diagnostics"
  | "recording"
  | "accessibility_snapshot";

/** Closed vocabulary of isolated-world message kinds. */
export type WorldKind =
  | "read_text"
  | "inspect"
  | "inspect_tree"
  | "find"
  | "query_semantic"
  | "describe"
  | "describe_focused"
  | "verify_focused_text"
  | "box"
  | "prepare_fill"
  | "verify_fill_retained"
  | "observe"
  | "activate"
  | "hover"
  | "focus"
  | "scroll_point"
  | "viewport_point"
  | "scroll_offset"
  | "hit_point"
  | "owner_box"
  | "owner_probe"
  | "focus_probe"
  | "require_focused"
  | "fill_local"
  | "focus_text_field"
  | "submit_fill"
  | "type_text"
  | "clear_focused"
  | "scroll"
  | "upload_files"
  | "drop_files"
  | "attach_file";

/** Closed failure codes a page asset reports. */
export type AssetErrorCode =
  | "stale_locator"
  | "not_visible"
  | "disabled"
  | "read_only"
  | "not_editable"
  | "not_fillable"
  | "option_missing"
  | "credential_authorization_required"
  | "submit_outside_form"
  | "not_file_input"
  | "no_focused_control"
  | "focus_lost"
  | "outside_viewport"
  | "no_subject"
  | "unknown_kind"
  | "invalid_request"
  | "runtime_missing"
  | "cancelled"
  | "unsatisfied"
  | "not_retained"
  | "payload_mismatch"
  | "page_exception";

/** Closed failure codes of a receipt frame. */
export type Failure =
  | "unsupported"
  | "invalid_request"
  | "tab_missing"
  | "debugger_unavailable"
  | "document_changed"
  | "dialog_open"
  | "timeout"
  | "cancelled"
  | "local_interlock"
  | "capture_too_large"
  | "browser_refused"
  | "session_lost"
  | "no_history_entry"
  | "answer_too_large"
  | "other";

/** Closed failure codes of one world call. */
export type CallFailure =
  | "document_changed"
  | "frame_missing"
  | "owner_missing"
  | "dialog_open"
  | "timeout"
  | "cancelled"
  | "session_lost"
  | "page_exception"
  | "unserializable"
  | "other";

/** How a `call` primitive executes its calls. */
export type CallMode =
  | "sequence"
  | "parallel"
  | "race";

/** What a mouse input step does. */
export type MouseAction =
  | "moved"
  | "pressed"
  | "released"
  | "wheel";

/** The mouse button an input step involves. */
export type MouseButton =
  | "none"
  | "left"
  | "middle"
  | "right";

/** What a key input step does. */
export type KeyAction =
  | "down"
  | "up"
  | "raw_down"
  | "char";

/** Browser-local readiness of a tab. */
export type Readiness =
  | "loading"
  | "complete"
  | "unknown";

/** Authoritative runtime control state published by the service. */
export type RuntimeControlState =
  | "active"
  | "held"
  | "ended";

/** Closed content-free presentation signal kinds. */
export type PresentationKind =
  | "start"
  | "target"
  | "progress"
  | "completion"
  | "denial";

/** Established Ghostlight presentation activity treatments. */
export type PresentationActivity =
  | "quiet"
  | "navigate"
  | "click"
  | "hover"
  | "drag"
  | "type"
  | "key"
  | "scroll"
  | "read"
  | "find"
  | "screenshot"
  | "zoom"
  | "fill"
  | "upload"
  | "script"
  | "wait"
  | "dialog";

/** Why an extension-owned recording stopped. */
export type RecordingStopReason =
  | "document_boundary"
  | "explicit"
  | "hard_timeout"
  | "memory_limit"
  | "browser_detached"
  | "runtime_held"
  | "service_disconnected"
  | "frame_too_large"
  | "unknown";

/** Extension-owned recording lifecycle. */
export type RecordingState =
  | "recording"
  | "frozen"
  | "interrupted"
  | "unknown";

/** Which diagnostic sources a read covers. */
export type DiagnosticSource =
  | "both"
  | "console"
  | "network";

/** How much a diagnostics read returns. */
export type DiagnosticDetail =
  | "problems"
  | "all";

/** One exact document: a frame and the loader that produced its current content. */
export interface FrameRef {
  frame_id: string;
  loader_id: string;
}

/** One document a guard names, with the URL the service admitted. */
export interface GuardDoc {
  frame_id: string;
  loader_id: string;
  url: string;
}

/** Mechanical currency check the extension runs right before it acts. */
export interface DocumentGuard {
  documents: GuardDoc[];
  exact: boolean;
  unseen?: number;
}

/** A physical tab fact reported on the wire. */
export interface TabFact {
  tab_id: number;
  title: string;
  url: string;
  active: boolean;
  readiness: Readiness;
}

/** One frame in a tab's inventory. */
export interface FrameFact {
  frame_id: string;
  loader_id: string;
  parent_frame_id?: string | null;
  url: string;
  unreachable?: boolean;
}

/** Outcome of `frames`. */
export interface FrameInventory {
  frames: FrameFact[];
  complete: boolean;
  unseen?: string[];
}

/** Message delivered to a page asset in the isolated world. */
export interface WorldMessage {
  kind: WorldKind;
  [field: string]: unknown;
}

/** One call into the isolated world. */
export interface WorldCall {
  frame?: FrameRef | null;
  owner_of?: string | null;
  message: WorldMessage;
}

/** Failure payload returned inside a `WorldReply` envelope. */
export interface WorldError {
  code: AssetErrorCode;
  message: string;
  detail?: unknown;
}

/** Envelope returned by the isolated-world page runtime. */
export type WorldReply =
  | {
      ok: true;
      value: unknown;
      rebound?: string[];
    }
  | {
      ok: false;
      error: WorldError;
    };

/** One answer within a `call` receipt. */
export type CallAnswer =
  | {
      status: "returned";
      envelope: WorldReply;
    }
  | {
      status: "failed";
      code: CallFailure;
      message?: string;
      started: boolean;
    }
  | {
      status: "skipped";
    };

/** A point in top-viewport CSS pixels. */
export interface Point {
  x: number;
  y: number;
}

/** One step of an `input` primitive. */
export type InputStep =
  | {
      step: "mouse";
      action: MouseAction;
      x: number;
      y: number;
      button?: MouseButton;
      buttons?: number;
      click_count?: number;
      modifiers?: number;
      delta_x?: number;
      delta_y?: number;
      force?: number;
    }
  | {
      step: "key";
      action: KeyAction;
      key: string;
      code?: string | null;
      key_code?: number | null;
      text?: string | null;
      unmodified_text?: string | null;
      modifiers?: number;
    }
  | {
      step: "insert_text";
      text: string;
    }
  | {
      step: "drag";
      path: Point[];
      modifiers?: number;
    }
  | {
      step: "pause";
      ms: number;
    };

/** The region a `capture` covers. */
export type CaptureClip =
  | { clip: "viewport" }
  | { clip: "full_page" }
  | { clip: "viewport_rect"; left: number; top: number; width: number; height: number }
  | { clip: "page_rect"; x: number; y: number; width: number; height: number };

/** The size limits a `capture` must fit. */
export interface CaptureBudget {
  max_side: number;
  max_pixels: number;
  min_scale: number;
  magnify: boolean;
  qualities: number[];
  max_base64_chars: number;
}

/** One bounded volatile diagnostic observation. */
export type DiagnosticEntry =
  | {
      entry: "console";
      cursor: string;
      timestamp_ms: number;
      level: string;
      text: string;
      url: string;
    }
  | {
      entry: "network";
      cursor: string;
      timestamp_ms: number;
      method: string;
      url: string;
      resource_type: string;
      status?: number | null;
      failure?: string | null;
      body_preview?: string | null;
    };

/** Content-free shape of one governed click. */
export interface ClickShape {
  clicks: number;
  button: string;
}

/** A presentation signal without its tab; the locator is frame-local. */
export interface NoticeSignal {
  invocation: string;
  signal: PresentationKind;
  activity: PresentationActivity;
  phase: string;
  label?: string | null;
  detail?: string | null;
  locator?: string | null;
  click?: ClickShape | null;
}

/** A one-way presentation notice. */
export interface Notice {
  tab_id: number;
  frame?: FrameRef | null;
  signal: NoticeSignal;
  defer_until_visible: boolean;
}

/** Arguments that name only a tab. */
export interface TabRef {
  tab_id: number;
}

/** Arguments of `list_tabs`. */
export interface ListTabs {
  tab_ids?: number[] | null;
}

/** Arguments of `open_tab`. */
export interface OpenTab {
  url?: string | null;
  group_key: string;
  group_title: string;
  adopt_tab_id?: number | null;
  focus_window: boolean;
  ready_timeout_ms: number;
}

/** Where a `navigate` goes. */
export type NavigationTarget =
  | { to: "url"; url: string }
  | { to: "back" }
  | { to: "forward" }
  | { to: "reload"; bypass_cache?: boolean };

/** Arguments of `navigate`. */
export interface Navigate {
  tab_id: number;
  to: NavigationTarget;
  discard_beforeunload?: boolean;
  ready_timeout_ms: number;
}

/** Arguments of `close_tab`. */
export interface CloseTab {
  tab_id: number;
  released?: boolean;
}

/** Arguments of `set_zoom`. */
export interface SetZoom {
  tab_id: number;
  zoom: number;
}

/** Arguments of `resize_window`. */
export interface ResizeWindow {
  tab_id: number;
  width: number;
  height: number;
}

/** Arguments of `call`. */
export interface Call {
  tab_id: number;
  mode: CallMode;
  calls: WorldCall[];
  guard?: DocumentGuard | null;
  settle_ms?: number;
  timeout_ms: number;
}

/** Arguments of `evaluate_main`. */
export interface EvaluateMain {
  tab_id: number;
  script: string;
  max_result_chars: number;
  guard?: DocumentGuard | null;
  settle_ms?: number;
  timeout_ms: number;
}

/** Arguments of `input`. */
export interface Input {
  tab_id: number;
  precondition?: WorldCall | null;
  steps: InputStep[];
  guard?: DocumentGuard | null;
  settle_ms?: number;
  timeout_ms: number;
}

/** Arguments of `capture`. */
export interface Capture {
  tab_id: number;
  clip: CaptureClip;
  budget: CaptureBudget;
}

/** A dialog operation. */
export type DialogOp =
  | { op: "status" }
  | { op: "handle"; accept: boolean; text?: string | null };

/** Arguments of `dialog`. */
export interface Dialog {
  tab_id: number;
  op: DialogOp;
}

/** A diagnostics operation. */
export type DiagnosticsOp =
  | {
      op: "read";
      tab_id: number;
      source: DiagnosticSource;
      detail: DiagnosticDetail;
      match_text?: string | null;
      after?: string | null;
      limit: number;
      binding?: string | null;
      guard?: DocumentGuard | null;
    }
  | {
      op: "clear";
      tab_ids: number[];
    };

/** Where an exported recording goes. */
export type RecordingTarget =
  | { destination: "download"; file_name: string }
  | { destination: "client" }
  | {
      destination: "page";
      tab_id: number;
      call: WorldCall;
      guard?: DocumentGuard | null;
    };

/** A recording operation. */
export type RecordingOp =
  | { op: "start"; tab_id: number; watch?: GuardDoc[] | null }
  | { op: "status"; recording_id: string }
  | { op: "stop"; recording_id: string }
  | {
      op: "export";
      recording_id: string;
      destination: RecordingTarget;
      max_output_bytes: number;
    }
  | { op: "discard"; recording_id: string };

/** A role and name filter for an accessibility snapshot. */
export interface AxQuery {
  role?: string | null;
  name?: string | null;
}

/** Arguments of `accessibility_snapshot`. */
export interface AccessibilitySnapshot {
  tab_id: number;
  frame: FrameRef;
  max_nodes: number;
  max_depth?: number | null;
  query?: AxQuery | null;
  guard?: DocumentGuard | null;
}

/** One primitive request: a frozen mechanism with typed arguments. */
export type Primitive =
  | { name: "list_tabs"; args: ListTabs }
  | { name: "open_tab"; args: OpenTab }
  | { name: "navigate"; args: Navigate }
  | { name: "focus_tab"; args: TabRef }
  | { name: "close_tab"; args: CloseTab }
  | { name: "set_zoom"; args: SetZoom }
  | { name: "resize_window"; args: ResizeWindow }
  | { name: "frames"; args: TabRef }
  | { name: "call"; args: Call }
  | { name: "evaluate_main"; args: EvaluateMain }
  | { name: "view"; args: TabRef }
  | { name: "input"; args: Input }
  | { name: "capture"; args: Capture }
  | { name: "dialog"; args: Dialog }
  | { name: "diagnostics"; args: DiagnosticsOp }
  | { name: "recording"; args: RecordingOp }
  | { name: "accessibility_snapshot"; args: AccessibilitySnapshot };

/** Outcome of `list_tabs`. */
export interface Tabs {
  tabs: TabFact[];
}

/** Outcome of `open_tab`. */
export interface TabOpened {
  tab: TabFact;
  adopted?: boolean;
}

/** Outcome of `navigate`. */
export interface Navigated {
  tab: TabFact;
}

/** Outcome of `focus_tab`. */
export interface TabFocused {
  tab_id: number;
  active: boolean;
  window_focused: boolean;
}

/** Outcome of `close_tab`. */
export interface TabClosed {
  tab_id: number;
}

/** Outcome of `set_zoom`. */
export interface Zoomed {
  tab_id: number;
  zoom: number;
}

/** Outcome of `resize_window`. */
export interface WindowResized {
  tab_id: number;
  width: number;
  height: number;
  affected_tab_ids: number[];
}

/** Outcome of `call`. */
export interface Called {
  answers: CallAnswer[];
}

/** Outcome of `evaluate_main`. */
export interface Evaluated {
  value?: string;
  truncated?: boolean;
  exception?: string | null;
}

/** Outcome of `view`: the tab's view geometry. */
export interface ViewFacts {
  visual_page_x: number;
  visual_page_y: number;
  visual_css_width: number;
  visual_css_height: number;
  content_css_width: number;
  content_css_height: number;
  device_scale: number;
  zoom: number;
}

/** Why an `input` primitive stopped before its last step. */
export type InputStop =
  | { reason: "dialog"; dialog_type?: string }
  | { reason: "cancelled" };

/** Outcome of `input`. */
export interface InputDone {
  precondition?: CallAnswer | null;
  completed_steps: number;
  stopped?: InputStop | null;
  native_drag?: boolean;
}

/** A rectangle in CSS pixels. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Outcome of `capture`. */
export interface Captured {
  mime_type: string;
  data: string;
  width: number;
  height: number;
  output_scale: number;
  clip: Rect;
  view: ViewFacts;
}

/** Outcome of `dialog`. */
export interface DialogFacts {
  present: boolean;
  dialog_type?: string;
  message?: string | null;
  default_prompt?: string | null;
  url?: string | null;
  handled?: boolean;
  accepted?: boolean;
}

/** Outcome of `diagnostics`. */
export interface DiagnosticsFacts {
  entries?: DiagnosticEntry[];
  cursor?: string | null;
  truncated?: boolean;
  evicted?: boolean;
  capture_started?: boolean;
  omitted_count?: number;
  cleared_count?: number;
}

/** Content-free physical facts about one extension-owned recording. */
export interface RecordingSummary {
  recording_id: string;
  tab_id: number;
  state: RecordingState;
  frame_count: number;
  bytes_held: number;
  duration_ms: number;
  hard_expires_unix_ms?: number | null;
  retention_expires_unix_ms?: number | null;
  stop_reason?: RecordingStopReason | null;
  source_urls: string[];
  source_urls_complete?: boolean;
}

/** Content-free measurements of one encoded recording GIF. */
export interface Encoded {
  frame_count: number;
  captured_frame_count: number;
  duration_ms: number;
  width: number;
  height: number;
  byte_count: number;
}

/** How the extension delivered an exported recording GIF. */
export type Delivery =
  | { delivery: "attached"; tab_id: number }
  | { delivery: "downloaded" }
  | { delivery: "returned"; mime_type: string; data: string };

/** Outcome of `recording`. */
export type RecordingFacts =
  | { result: "started"; summary: RecordingSummary; existing: boolean }
  | { result: "status"; summary: RecordingSummary }
  | { result: "stopped"; summary: RecordingSummary; changed: boolean }
  | {
      result: "exported";
      summary: RecordingSummary;
      encoded: Encoded;
      delivery: Delivery;
    }
  | { result: "export_failed"; reason: string }
  | { result: "discarded"; recording_id: string; released_bytes: number }
  | { result: "not_found" };

/** One accessibility node. */
export interface AxNode {
  node_id: string;
  parent_id?: string | null;
  role: string;
  name?: string;
  value?: string | null;
  properties?: [string, string][];
}

/** Outcome of `accessibility_snapshot`. */
export interface AxSnapshot {
  nodes: AxNode[];
  truncated: boolean;
}

/** The extension's opening frame: who it is and what it speaks. */
export interface Hello {
  kind: "hello";
  protocol: number;
  browser_id: string;
  life?: string | null;
  browser_name?: string | null;
  platform?: string | null;
  engine_version?: string | null;
  adapter_version: string;
  popup_protocol?: number;
  attended?: boolean;
}

/** The page assets the service ships to the extension in `hello_accepted`. */
export interface Assets {
  id: string;
  source: string;
}

/** The service's answer to a hello: service identity, control state, and page assets. */
export interface HelloAccepted {
  kind: "hello_accepted";
  popup_protocol?: number;
  service_epoch: string;
  service_version: string;
  control_state: RuntimeControlState;
  assets: Assets;
}

/** An extension event sent for controlled tabs or the browser as a whole. */
export type ProtocolEvent =
  | { event: "document_committed"; tab_id: number; url: string }
  | { event: "readiness_changed"; tab_id: number; readiness: Readiness }
  | { event: "dialog_changed"; tab_id: number; present: boolean; dialog_type?: string }
  | { event: "tab_closed"; tab_id: number }
  | { event: "attended" }
  | { event: "runtime_control_requested"; intent: string }
  | { event: "show_requested" }
  | { event: "approval_decided"; approval_id: string; choice: ApprovalChoice }
  | {
      event: "tab_shared";
      tab_id: number;
      url: string;
      title?: string;
      readiness?: Readiness;
      workspace?: string | null;
    };

/** The extension's answer to one request: facts, never judgement. */
export interface ReceiptFrame {
  kind: "receipt";
  correlation: string;
  ok?: unknown;
  failure?: Failure | null;
  message?: string | null;
  dispatched?: boolean;
  committed_urls?: string[];
  tab?: TabFact | null;
}

/** An inbound frame carrying an extension event. */
export interface EventFrame {
  kind: "event";
  event: ProtocolEvent;
}

/** The answer to a service heartbeat. */
export interface HeartbeatAckFrame {
  kind: "heartbeat_ack";
  sequence: number;
}

/** An uncorrelated extension error frame. */
export interface InboundErrorFrame {
  kind: "error";
  code?: string;
  message?: string;
}

export type PopupRequest =
  | { action: "offer"; tab: TabFact; workspace: string | null }
  | { action: "placed"; offer: string; tab: TabFact }
  | { action: "abort" | "check"; offer: string }
  | { action: "decide"; approval_id: string; choice: ApprovalChoice };

export type PopupResult =
  | { status: "reserved"; workspace: string | null; group_title: string | null }
  | { status: "accepted" | "buffered" | "rejected" | "uncertain" }
  | { status: "decided" | "saved" | "saved_stopped" | "save_failed" };

/** A frame the extension sends to the service. */
export type InboundFrame =
  | Hello
  | ReceiptFrame
  | { kind: "popup_request"; correlation: string; request: PopupRequest }
  | EventFrame
  | HeartbeatAckFrame
  | InboundErrorFrame;

/** One primitive for the extension to run. */
export interface RequestFrame {
  kind: "request";
  correlation: string;
  primitive: Primitive;
}

/** One part of a request too large to send whole. */
export interface CommandChunkFrame {
  kind: "command_chunk";
  transfer_id: string;
  correlation: string;
  index: number;
  count: number;
  total_bytes: number;
  sha256: string;
  data: string;
}

/** Interrupt the request with this correlation. One-way. */
export interface CancelFrame {
  kind: "cancel";
  correlation: string;
}

/** A one-way presentation notice frame. */
export interface NoticeFrame extends Notice {
  kind: "notice";
}

/** A runtime control state change frame. */
export interface ControlStateFrame {
  kind: "control_state";
  state: RuntimeControlState;
}

/** Bounded step-up approval metadata carried in `popup_context`. */
export interface PopupApproval {
  id: string;
  agent: string;
  host: string;
  tool: string;
  summary: string;
  capabilities: string[];
  is_credential: boolean;
  can_always_allow: boolean;
}

/** Active session summary carried in `popup_context` for human tab lending. */
export interface PopupSession {
  workspace: string;
  agent: string;
  group_title: string;
  tab_count: number;
}

/** Live popup context frame: pending step-up approval and active sessions. */
export interface PopupContextFrame {
  kind: "popup_context";
  pending_approval?: PopupApproval | null;
  sessions: PopupSession[];
}

/** Periodic liveness, never per request. */
export interface HeartbeatFrame {
  kind: "heartbeat";
  sequence: number;
}

/** An uncorrelated service error frame. */
export interface OutboundErrorFrame {
  kind: "error";
  code: string;
  message: string;
}

/** A frame the service sends to the extension. */
export type OutboundFrame =
  | HelloAccepted
  | RequestFrame
  | CommandChunkFrame
  | CancelFrame
  | NoticeFrame
  | ControlStateFrame
  | { kind: "popup_result"; correlation: string; result: PopupResult }
  | PopupContextFrame
  | HeartbeatFrame
  | OutboundErrorFrame;
