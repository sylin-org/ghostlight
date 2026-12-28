//! Deterministic TypeScript declaration generator for Chromium adapter protocol 4.
//!
//! Renders `browser/protocol/protocol.d.ts` directly from the authoritative Rust constants,
//! enum `ALL` slices, and wire structures in `wire` and `world`, and pins that checked-in
//! declaration file with a contract test so the Rust wire and TypeScript types cannot drift.

use std::fmt::Write;

use super::wire;
use super::world;

/// Render the complete, pure-ASCII TypeScript declaration file for adapter protocol 4.
#[must_use]
pub fn render_protocol_dts() -> String {
    let mut out = String::with_capacity(16 * 1024);
    write_header(&mut out);
    write_constants(&mut out);
    write_unions(&mut out);
    write_core_types(&mut out);
    write_primitive_args(&mut out);
    write_primitive_union(&mut out);
    write_outcomes(&mut out);
    write_frames(&mut out);
    out
}

fn push_lines(out: &mut String, lines: &[&str]) {
    for line in lines {
        out.push_str(line);
        out.push('\n');
    }
}

fn ts_string(value: &str) -> String {
    serde_json::to_string(value).expect("ASCII wire literal serializes")
}

fn write_const_number(out: &mut String, doc: &str, name: &str, value: impl std::fmt::Display) {
    let _ = writeln!(out, "/** {doc} */");
    let _ = writeln!(out, "export declare const {name}: {value};");
}

fn write_const_string(out: &mut String, doc: &str, name: &str, value: &str) {
    let _ = writeln!(out, "/** {doc} */");
    let _ = writeln!(out, "export declare const {name}: {};", ts_string(value));
}

fn write_string_union<'a>(
    out: &mut String,
    doc: &str,
    name: &str,
    values: impl IntoIterator<Item = &'a str>,
) {
    let values: Vec<&'a str> = values.into_iter().collect();
    assert!(!values.is_empty(), "{name} must have at least one variant");
    let _ = writeln!(out, "/** {doc} */");
    let _ = writeln!(out, "export type {name} =");
    for (index, value) in values.iter().enumerate() {
        let suffix = if index + 1 == values.len() { ";" } else { "" };
        let _ = writeln!(out, "  | {}{suffix}", ts_string(value));
    }
    out.push('\n');
}

fn write_header(out: &mut String) {
    push_lines(
        out,
        &[
            "// SPDX-License-Identifier: Apache-2.0 OR MIT",
            "// Generated from crates/service/src/chromium/protocol4/typescript.rs.",
            "// Run `GHOSTLIGHT_PROTOCOL_UPDATE=1 cargo test -p ghostlight-service protocol_dts_matches_the_rust_wire`",
            "// to regenerate after a deliberate protocol-4 wire change. Do not edit by hand.",
            "",
        ],
    );
}

fn write_constants(out: &mut String) {
    write_const_number(
        out,
        "Adapter protocol major spoken by this declaration.",
        "PROTOCOL",
        wire::PROTOCOL,
    );
    write_const_string(
        out,
        "Name of the isolated world that runs the service page assets.",
        "WORLD_NAME",
        wire::WORLD_NAME,
    );
    write_const_string(
        out,
        "Platform identity a Chromium extension names in its hello.",
        "PLATFORM",
        wire::PLATFORM,
    );
    write_const_number(
        out,
        "Largest service-to-extension frame sent whole before chunking.",
        "DIRECT_FRAME_BYTES",
        wire::DIRECT_FRAME_BYTES,
    );
    write_const_number(
        out,
        "Most decoded bytes one command chunk carries.",
        "CHUNK_PAYLOAD_BYTES",
        wire::CHUNK_PAYLOAD_BYTES,
    );
    write_const_number(
        out,
        "Largest serialized request one chunked transfer carries.",
        "TRANSFER_MAX_BYTES",
        wire::TRANSFER_MAX_BYTES,
    );
    write_const_number(
        out,
        "Most chunks one transfer carries.",
        "TRANSFER_MAX_CHUNKS",
        wire::TRANSFER_MAX_CHUNKS,
    );
    write_const_number(
        out,
        "Most world calls one `call` primitive carries.",
        "MAX_WORLD_CALLS",
        wire::MAX_WORLD_CALLS,
    );
    write_const_number(
        out,
        "Most steps one `input` primitive carries.",
        "MAX_INPUT_STEPS",
        wire::MAX_INPUT_STEPS,
    );
    write_const_number(
        out,
        "Most unseen frames a guard or inventory reports.",
        "MAX_UNSEEN",
        wire::MAX_UNSEEN,
    );
    write_const_string(
        out,
        "Uncorrelated error code sent when the extension hello protocol is unsupported.",
        "ADAPTER_INCOMPATIBLE",
        wire::error_code::ADAPTER_INCOMPATIBLE,
    );
    write_const_string(
        out,
        "Export failure reason when the target page refuses a recording replay.",
        "PAGE_REFUSED_REPLAY",
        wire::PAGE_REFUSED_REPLAY,
    );
    out.push('\n');
}

fn write_unions(out: &mut String) {
    let choices = crate::session::approvals::ApprovalChoice::ALL
        .map(|choice| serde_json::to_value(choice).expect("approval choices serialize"));
    write_string_union(
        out,
        "Human approval decisions recognized by the service.",
        "ApprovalChoice",
        choices
            .iter()
            .map(|choice| choice.as_str().expect("approval wire name")),
    );
    write_string_union(
        out,
        "Closed names of the protocol-4 primitives.",
        "PrimitiveName",
        wire::PrimitiveName::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Closed vocabulary of isolated-world message kinds.",
        "WorldKind",
        world::WorldKind::ALL.iter().map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Closed failure codes a page asset reports.",
        "AssetErrorCode",
        world::AssetErrorCode::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Closed failure codes of a receipt frame.",
        "Failure",
        wire::Failure::ALL.iter().map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Closed failure codes of one world call.",
        "CallFailure",
        wire::CallFailure::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "How a `call` primitive executes its calls.",
        "CallMode",
        wire::CallMode::ALL.iter().map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "What a mouse input step does.",
        "MouseAction",
        wire::MouseAction::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "The mouse button an input step involves.",
        "MouseButton",
        wire::MouseButton::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "What a key input step does.",
        "KeyAction",
        wire::KeyAction::ALL.iter().map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Browser-local readiness of a tab.",
        "Readiness",
        wire::Readiness::ALL.iter().map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Authoritative runtime control state published by the service.",
        "RuntimeControlState",
        wire::RuntimeControlState::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Closed content-free presentation signal kinds.",
        "PresentationKind",
        wire::PresentationKind::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Established Ghostlight presentation activity treatments.",
        "PresentationActivity",
        wire::PresentationActivity::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Why an extension-owned recording stopped.",
        "RecordingStopReason",
        wire::RecordingStopReason::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Extension-owned recording lifecycle.",
        "RecordingState",
        wire::RecordingState::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "Which diagnostic sources a read covers.",
        "DiagnosticSource",
        wire::DiagnosticSource::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
    write_string_union(
        out,
        "How much a diagnostics read returns.",
        "DiagnosticDetail",
        wire::DiagnosticDetail::ALL
            .iter()
            .map(|variant| variant.as_str()),
    );
}

fn write_core_types(out: &mut String) {
    push_lines(
        out,
        &[
            "/** One exact document: a frame and the loader that produced its current content. */",
            "export interface FrameRef {",
            "  frame_id: string;",
            "  loader_id: string;",
            "}",
            "",
            "/** One document a guard names, with the URL the service admitted. */",
            "export interface GuardDoc {",
            "  frame_id: string;",
            "  loader_id: string;",
            "  url: string;",
            "}",
            "",
            "/** Mechanical currency check the extension runs right before it acts. */",
            "export interface DocumentGuard {",
            "  documents: GuardDoc[];",
            "  exact: boolean;",
            "  unseen?: number;",
            "}",
            "",
            "/** A physical tab fact reported on the wire. */",
            "export interface TabFact {",
            "  tab_id: number;",
            "  title: string;",
            "  url: string;",
            "  active: boolean;",
            "  readiness: Readiness;",
            "}",
            "",
            "/** One frame in a tab's inventory. */",
            "export interface FrameFact {",
            "  frame_id: string;",
            "  loader_id: string;",
            "  parent_frame_id?: string | null;",
            "  url: string;",
            "  unreachable?: boolean;",
            "}",
            "",
            "/** Outcome of `frames`. */",
            "export interface FrameInventory {",
            "  frames: FrameFact[];",
            "  complete: boolean;",
            "  unseen?: string[];",
            "}",
            "",
            "/** Message delivered to a page asset in the isolated world. */",
            "export interface WorldMessage {",
            "  kind: WorldKind;",
            "  [field: string]: unknown;",
            "}",
            "",
            "/** One call into the isolated world. */",
            "export interface WorldCall {",
            "  frame?: FrameRef | null;",
            "  owner_of?: string | null;",
            "  message: WorldMessage;",
            "}",
            "",
            "/** Failure payload returned inside a `WorldReply` envelope. */",
            "export interface WorldError {",
            "  code: AssetErrorCode;",
            "  message: string;",
            "  detail?: unknown;",
            "}",
            "",
            "/** Envelope returned by the isolated-world page runtime. */",
            "export type WorldReply =",
            "  | {",
            "      ok: true;",
            "      value: unknown;",
            "      rebound?: string[];",
            "    }",
            "  | {",
            "      ok: false;",
            "      error: WorldError;",
            "    };",
            "",
            "/** One answer within a `call` receipt. */",
            "export type CallAnswer =",
            "  | {",
            "      status: \"returned\";",
            "      envelope: WorldReply;",
            "    }",
            "  | {",
            "      status: \"failed\";",
            "      code: CallFailure;",
            "      message?: string;",
            "      started: boolean;",
            "    }",
            "  | {",
            "      status: \"skipped\";",
            "    };",
            "",
            "/** A point in top-viewport CSS pixels. */",
            "export interface Point {",
            "  x: number;",
            "  y: number;",
            "}",
            "",
            "/** One step of an `input` primitive. */",
            "export type InputStep =",
            "  | {",
            "      step: \"mouse\";",
            "      action: MouseAction;",
            "      x: number;",
            "      y: number;",
            "      button?: MouseButton;",
            "      buttons?: number;",
            "      click_count?: number;",
            "      modifiers?: number;",
            "      delta_x?: number;",
            "      delta_y?: number;",
            "      force?: number;",
            "    }",
            "  | {",
            "      step: \"key\";",
            "      action: KeyAction;",
            "      key: string;",
            "      code?: string | null;",
            "      key_code?: number | null;",
            "      text?: string | null;",
            "      unmodified_text?: string | null;",
            "      modifiers?: number;",
            "    }",
            "  | {",
            "      step: \"insert_text\";",
            "      text: string;",
            "    }",
            "  | {",
            "      step: \"drag\";",
            "      path: Point[];",
            "      modifiers?: number;",
            "    }",
            "  | {",
            "      step: \"pause\";",
            "      ms: number;",
            "    };",
            "",
            "/** The region a `capture` covers. */",
            "export type CaptureClip =",
            "  | { clip: \"viewport\" }",
            "  | { clip: \"full_page\" }",
            "  | { clip: \"viewport_rect\"; left: number; top: number; width: number; height: number }",
            "  | { clip: \"page_rect\"; x: number; y: number; width: number; height: number };",
            "",
            "/** The size limits a `capture` must fit. */",
            "export interface CaptureBudget {",
            "  max_side: number;",
            "  max_pixels: number;",
            "  min_scale: number;",
            "  magnify: boolean;",
            "  qualities: number[];",
            "  max_base64_chars: number;",
            "}",
            "",
            "/** One bounded volatile diagnostic observation. */",
            "export type DiagnosticEntry =",
            "  | {",
            "      entry: \"console\";",
            "      cursor: string;",
            "      timestamp_ms: number;",
            "      level: string;",
            "      text: string;",
            "      url: string;",
            "    }",
            "  | {",
            "      entry: \"network\";",
            "      cursor: string;",
            "      timestamp_ms: number;",
            "      method: string;",
            "      url: string;",
            "      resource_type: string;",
            "      status?: number | null;",
            "      failure?: string | null;",
            "      body_preview?: string | null;",
            "    };",
            "",
            "/** Content-free shape of one governed click. */",
            "export interface ClickShape {",
            "  clicks: number;",
            "  button: string;",
            "}",
            "",
            "/** A presentation signal without its tab; the locator is frame-local. */",
            "export interface NoticeSignal {",
            "  invocation: string;",
            "  signal: PresentationKind;",
            "  activity: PresentationActivity;",
            "  phase: string;",
            "  label?: string | null;",
            "  detail?: string | null;",
            "  locator?: string | null;",
            "  click?: ClickShape | null;",
            "}",
            "",
            "/** A one-way presentation notice. */",
            "export interface Notice {",
            "  tab_id: number;",
            "  frame?: FrameRef | null;",
            "  signal: NoticeSignal;",
            "  defer_until_visible: boolean;",
            "}",
            "",
        ],
    );
}

fn write_primitive_args(out: &mut String) {
    push_lines(
        out,
        &[
            "/** Arguments that name only a tab. */",
            "export interface TabRef {",
            "  tab_id: number;",
            "}",
            "",
            "/** Arguments of `list_tabs`. */",
            "export interface ListTabs {",
            "  tab_ids?: number[] | null;",
            "}",
            "",
            "/** Arguments of `open_tab`. */",
            "export interface OpenTab {",
            "  url?: string | null;",
            "  group_key: string;",
            "  group_title: string;",
            "  adopt_tab_id?: number | null;",
            "  focus_window: boolean;",
            "  ready_timeout_ms: number;",
            "}",
            "",
            "/** Where a `navigate` goes. */",
            "export type NavigationTarget =",
            "  | { to: \"url\"; url: string }",
            "  | { to: \"back\" }",
            "  | { to: \"forward\" }",
            "  | { to: \"reload\"; bypass_cache?: boolean };",
            "",
            "/** Arguments of `navigate`. */",
            "export interface Navigate {",
            "  tab_id: number;",
            "  to: NavigationTarget;",
            "  discard_beforeunload?: boolean;",
            "  ready_timeout_ms: number;",
            "}",
            "",
            "/** Arguments of `close_tab`. */",
            "export interface CloseTab {",
            "  tab_id: number;",
            "  released?: boolean;",
            "}",
            "",
            "/** Arguments of `set_zoom`. */",
            "export interface SetZoom {",
            "  tab_id: number;",
            "  zoom: number;",
            "}",
            "",
            "/** Arguments of `resize_window`. */",
            "export interface ResizeWindow {",
            "  tab_id: number;",
            "  width: number;",
            "  height: number;",
            "}",
            "",
            "/** Arguments of `call`. */",
            "export interface Call {",
            "  tab_id: number;",
            "  mode: CallMode;",
            "  calls: WorldCall[];",
            "  guard?: DocumentGuard | null;",
            "  settle_ms?: number;",
            "  timeout_ms: number;",
            "}",
            "",
            "/** Arguments of `evaluate_main`. */",
            "export interface EvaluateMain {",
            "  tab_id: number;",
            "  script: string;",
            "  max_result_chars: number;",
            "  guard?: DocumentGuard | null;",
            "  settle_ms?: number;",
            "  timeout_ms: number;",
            "}",
            "",
            "/** Arguments of `input`. */",
            "export interface Input {",
            "  tab_id: number;",
            "  precondition?: WorldCall | null;",
            "  steps: InputStep[];",
            "  guard?: DocumentGuard | null;",
            "  settle_ms?: number;",
            "  timeout_ms: number;",
            "}",
            "",
            "/** Arguments of `capture`. */",
            "export interface Capture {",
            "  tab_id: number;",
            "  clip: CaptureClip;",
            "  budget: CaptureBudget;",
            "}",
            "",
            "/** A dialog operation. */",
            "export type DialogOp =",
            "  | { op: \"status\" }",
            "  | { op: \"handle\"; accept: boolean; text?: string | null };",
            "",
            "/** Arguments of `dialog`. */",
            "export interface Dialog {",
            "  tab_id: number;",
            "  op: DialogOp;",
            "}",
            "",
            "/** A diagnostics operation. */",
            "export type DiagnosticsOp =",
            "  | {",
            "      op: \"read\";",
            "      tab_id: number;",
            "      source: DiagnosticSource;",
            "      detail: DiagnosticDetail;",
            "      match_text?: string | null;",
            "      after?: string | null;",
            "      limit: number;",
            "      binding?: string | null;",
            "      guard?: DocumentGuard | null;",
            "    }",
            "  | {",
            "      op: \"clear\";",
            "      tab_ids: number[];",
            "    };",
            "",
            "/** Where an exported recording goes. */",
            "export type RecordingTarget =",
            "  | { destination: \"download\"; file_name: string }",
            "  | { destination: \"client\" }",
            "  | {",
            "      destination: \"page\";",
            "      tab_id: number;",
            "      call: WorldCall;",
            "      guard?: DocumentGuard | null;",
            "    };",
            "",
            "/** A recording operation. */",
            "export type RecordingOp =",
            "  | { op: \"start\"; tab_id: number; watch?: GuardDoc[] | null }",
            "  | { op: \"status\"; recording_id: string }",
            "  | { op: \"stop\"; recording_id: string }",
            "  | {",
            "      op: \"export\";",
            "      recording_id: string;",
            "      destination: RecordingTarget;",
            "      max_output_bytes: number;",
            "    }",
            "  | { op: \"discard\"; recording_id: string };",
            "",
            "/** A role and name filter for an accessibility snapshot. */",
            "export interface AxQuery {",
            "  role?: string | null;",
            "  name?: string | null;",
            "}",
            "",
            "/** Arguments of `accessibility_snapshot`. */",
            "export interface AccessibilitySnapshot {",
            "  tab_id: number;",
            "  frame: FrameRef;",
            "  max_nodes: number;",
            "  max_depth?: number | null;",
            "  query?: AxQuery | null;",
            "  guard?: DocumentGuard | null;",
            "}",
            "",
        ],
    );
}

fn primitive_args_type(name: wire::PrimitiveName) -> &'static str {
    match name {
        wire::PrimitiveName::ListTabs => "ListTabs",
        wire::PrimitiveName::OpenTab => "OpenTab",
        wire::PrimitiveName::Navigate => "Navigate",
        wire::PrimitiveName::FocusTab | wire::PrimitiveName::Frames | wire::PrimitiveName::View => {
            "TabRef"
        }
        wire::PrimitiveName::CloseTab => "CloseTab",
        wire::PrimitiveName::SetZoom => "SetZoom",
        wire::PrimitiveName::ResizeWindow => "ResizeWindow",
        wire::PrimitiveName::Call => "Call",
        wire::PrimitiveName::EvaluateMain => "EvaluateMain",
        wire::PrimitiveName::Input => "Input",
        wire::PrimitiveName::Capture => "Capture",
        wire::PrimitiveName::Dialog => "Dialog",
        wire::PrimitiveName::Diagnostics => "DiagnosticsOp",
        wire::PrimitiveName::Recording => "RecordingOp",
        wire::PrimitiveName::AccessibilitySnapshot => "AccessibilitySnapshot",
    }
}

fn write_primitive_union(out: &mut String) {
    push_lines(
        out,
        &[
            "/** One primitive request: a frozen mechanism with typed arguments. */",
            "export type Primitive =",
        ],
    );
    for (index, name) in wire::PrimitiveName::ALL.iter().enumerate() {
        let suffix = if index + 1 == wire::PrimitiveName::ALL.len() {
            ";"
        } else {
            ""
        };
        let args = primitive_args_type(*name);
        let _ = writeln!(
            out,
            "  | {{ name: {}; args: {args} }}{suffix}",
            ts_string(name.as_str())
        );
    }
    out.push('\n');
}

fn write_outcomes(out: &mut String) {
    push_lines(
        out,
        &[
            "/** Outcome of `list_tabs`. */",
            "export interface Tabs {",
            "  tabs: TabFact[];",
            "}",
            "",
            "/** Outcome of `open_tab`. */",
            "export interface TabOpened {",
            "  tab: TabFact;",
            "  adopted?: boolean;",
            "}",
            "",
            "/** Outcome of `navigate`. */",
            "export interface Navigated {",
            "  tab: TabFact;",
            "}",
            "",
            "/** Outcome of `focus_tab`. */",
            "export interface TabFocused {",
            "  tab_id: number;",
            "  active: boolean;",
            "  window_focused: boolean;",
            "}",
            "",
            "/** Outcome of `close_tab`. */",
            "export interface TabClosed {",
            "  tab_id: number;",
            "}",
            "",
            "/** Outcome of `set_zoom`. */",
            "export interface Zoomed {",
            "  tab_id: number;",
            "  zoom: number;",
            "}",
            "",
            "/** Outcome of `resize_window`. */",
            "export interface WindowResized {",
            "  tab_id: number;",
            "  width: number;",
            "  height: number;",
            "  affected_tab_ids: number[];",
            "}",
            "",
            "/** Outcome of `call`. */",
            "export interface Called {",
            "  answers: CallAnswer[];",
            "}",
            "",
            "/** Outcome of `evaluate_main`. */",
            "export interface Evaluated {",
            "  value?: string;",
            "  truncated?: boolean;",
            "  exception?: string | null;",
            "}",
            "",
            "/** Outcome of `view`: the tab's view geometry. */",
            "export interface ViewFacts {",
            "  visual_page_x: number;",
            "  visual_page_y: number;",
            "  visual_css_width: number;",
            "  visual_css_height: number;",
            "  content_css_width: number;",
            "  content_css_height: number;",
            "  device_scale: number;",
            "  zoom: number;",
            "}",
            "",
            "/** Why an `input` primitive stopped before its last step. */",
            "export type InputStop =",
            "  | { reason: \"dialog\"; dialog_type?: string }",
            "  | { reason: \"cancelled\" };",
            "",
            "/** Outcome of `input`. */",
            "export interface InputDone {",
            "  precondition?: CallAnswer | null;",
            "  completed_steps: number;",
            "  stopped?: InputStop | null;",
            "  native_drag?: boolean;",
            "}",
            "",
            "/** A rectangle in CSS pixels. */",
            "export interface Rect {",
            "  x: number;",
            "  y: number;",
            "  width: number;",
            "  height: number;",
            "}",
            "",
            "/** Outcome of `capture`. */",
            "export interface Captured {",
            "  mime_type: string;",
            "  data: string;",
            "  width: number;",
            "  height: number;",
            "  output_scale: number;",
            "  clip: Rect;",
            "  view: ViewFacts;",
            "}",
            "",
            "/** Outcome of `dialog`. */",
            "export interface DialogFacts {",
            "  present: boolean;",
            "  dialog_type?: string;",
            "  message?: string | null;",
            "  default_prompt?: string | null;",
            "  url?: string | null;",
            "  handled?: boolean;",
            "  accepted?: boolean;",
            "}",
            "",
            "/** Outcome of `diagnostics`. */",
            "export interface DiagnosticsFacts {",
            "  entries?: DiagnosticEntry[];",
            "  cursor?: string | null;",
            "  truncated?: boolean;",
            "  evicted?: boolean;",
            "  capture_started?: boolean;",
            "  omitted_count?: number;",
            "  cleared_count?: number;",
            "}",
            "",
            "/** Content-free physical facts about one extension-owned recording. */",
            "export interface RecordingSummary {",
            "  recording_id: string;",
            "  tab_id: number;",
            "  state: RecordingState;",
            "  frame_count: number;",
            "  bytes_held: number;",
            "  duration_ms: number;",
            "  hard_expires_unix_ms?: number | null;",
            "  retention_expires_unix_ms?: number | null;",
            "  stop_reason?: RecordingStopReason | null;",
            "  source_urls: string[];",
            "  source_urls_complete?: boolean;",
            "}",
            "",
            "/** Content-free measurements of one encoded recording GIF. */",
            "export interface Encoded {",
            "  frame_count: number;",
            "  captured_frame_count: number;",
            "  duration_ms: number;",
            "  width: number;",
            "  height: number;",
            "  byte_count: number;",
            "}",
            "",
            "/** How the extension delivered an exported recording GIF. */",
            "export type Delivery =",
            "  | { delivery: \"attached\"; tab_id: number }",
            "  | { delivery: \"downloaded\" }",
            "  | { delivery: \"returned\"; mime_type: string; data: string };",
            "",
            "/** Outcome of `recording`. */",
            "export type RecordingFacts =",
            "  | { result: \"started\"; summary: RecordingSummary; existing: boolean }",
            "  | { result: \"status\"; summary: RecordingSummary }",
            "  | { result: \"stopped\"; summary: RecordingSummary; changed: boolean }",
            "  | {",
            "      result: \"exported\";",
            "      summary: RecordingSummary;",
            "      encoded: Encoded;",
            "      delivery: Delivery;",
            "    }",
            "  | { result: \"export_failed\"; reason: string }",
            "  | { result: \"discarded\"; recording_id: string; released_bytes: number }",
            "  | { result: \"not_found\" };",
            "",
            "/** One accessibility node. */",
            "export interface AxNode {",
            "  node_id: string;",
            "  parent_id?: string | null;",
            "  role: string;",
            "  name?: string;",
            "  value?: string | null;",
            "  properties?: [string, string][];",
            "}",
            "",
            "/** Outcome of `accessibility_snapshot`. */",
            "export interface AxSnapshot {",
            "  nodes: AxNode[];",
            "  truncated: boolean;",
            "}",
            "",
        ],
    );
}

fn write_frames(out: &mut String) {
    push_lines(
        out,
        &[
            "/** The extension's opening frame: who it is and what it speaks. */",
            "export interface Hello {",
            "  kind: \"hello\";",
            "  protocol: number;",
            "  browser_id: string;",
            "  life?: string | null;",
            "  browser_name?: string | null;",
            "  platform?: string | null;",
            "  engine_version?: string | null;",
            "  adapter_version: string;",
            "  popup_protocol?: number;",
            "  attended?: boolean;",
            "}",
            "",
            "/** The page assets the service ships to the extension in `hello_accepted`. */",
            "export interface Assets {",
            "  id: string;",
            "  source: string;",
            "}",
            "",
            "/** The service's answer to a hello: service identity, control state, and page assets. */",
            "export interface HelloAccepted {",
            "  kind: \"hello_accepted\";",
            "  popup_protocol?: number;",
            "  service_epoch: string;",
            "  service_version: string;",
            "  control_state: RuntimeControlState;",
            "  assets: Assets;",
            "}",
            "",
            "/** An extension event sent for controlled tabs or the browser as a whole. */",
            "export type ProtocolEvent =",
            "  | { event: \"document_committed\"; tab_id: number; url: string }",
            "  | { event: \"readiness_changed\"; tab_id: number; readiness: Readiness }",
            "  | { event: \"dialog_changed\"; tab_id: number; present: boolean; dialog_type?: string }",
            "  | { event: \"tab_closed\"; tab_id: number }",
            "  | { event: \"attended\" }",
            "  | { event: \"runtime_control_requested\"; intent: string }",
            "  | { event: \"show_requested\" }",
            "  | { event: \"approval_decided\"; approval_id: string; choice: ApprovalChoice }",
            "  | {",
            "      event: \"tab_shared\";",
            "      tab_id: number;",
            "      url: string;",
            "      title?: string;",
            "      readiness?: Readiness;",
            "      workspace?: string | null;",
            "    };",
            "",
            "/** The extension's answer to one request: facts, never judgement. */",
            "export interface ReceiptFrame {",
            "  kind: \"receipt\";",
            "  correlation: string;",
            "  ok?: unknown;",
            "  failure?: Failure | null;",
            "  message?: string | null;",
            "  dispatched?: boolean;",
            "  committed_urls?: string[];",
            "  tab?: TabFact | null;",
            "}",
            "",
            "/** An inbound frame carrying an extension event. */",
            "export interface EventFrame {",
            "  kind: \"event\";",
            "  event: ProtocolEvent;",
            "}",
            "",
            "/** The answer to a service heartbeat. */",
            "export interface HeartbeatAckFrame {",
            "  kind: \"heartbeat_ack\";",
            "  sequence: number;",
            "}",
            "",
            "/** An uncorrelated extension error frame. */",
            "export interface InboundErrorFrame {",
            "  kind: \"error\";",
            "  code?: string;",
            "  message?: string;",
            "}",
            "",
            "export type PopupRequest =",
            "  | { action: \"offer\"; tab: TabFact; workspace: string | null }",
            "  | { action: \"placed\"; offer: string; tab: TabFact }",
            "  | { action: \"abort\" | \"check\"; offer: string }",
            "  | { action: \"decide\"; approval_id: string; choice: ApprovalChoice };",
            "",
            "export type PopupResult =",
            "  | { status: \"reserved\"; workspace: string | null; group_title: string | null }",
            "  | { status: \"accepted\" | \"buffered\" | \"rejected\" | \"uncertain\" }",
            "  | { status: \"decided\" | \"saved\" | \"saved_stopped\" | \"save_failed\" };",
            "",
            "/** A frame the extension sends to the service. */",
            "export type InboundFrame =",
            "  | Hello",
            "  | ReceiptFrame",
            "  | { kind: \"popup_request\"; correlation: string; request: PopupRequest }",
            "  | EventFrame",
            "  | HeartbeatAckFrame",
            "  | InboundErrorFrame;",
            "",
            "/** One primitive for the extension to run. */",
            "export interface RequestFrame {",
            "  kind: \"request\";",
            "  correlation: string;",
            "  primitive: Primitive;",
            "}",
            "",
            "/** One part of a request too large to send whole. */",
            "export interface CommandChunkFrame {",
            "  kind: \"command_chunk\";",
            "  transfer_id: string;",
            "  correlation: string;",
            "  index: number;",
            "  count: number;",
            "  total_bytes: number;",
            "  sha256: string;",
            "  data: string;",
            "}",
            "",
            "/** Interrupt the request with this correlation. One-way. */",
            "export interface CancelFrame {",
            "  kind: \"cancel\";",
            "  correlation: string;",
            "}",
            "",
            "/** A one-way presentation notice frame. */",
            "export interface NoticeFrame extends Notice {",
            "  kind: \"notice\";",
            "}",
            "",
            "/** A runtime control state change frame. */",
            "export interface ControlStateFrame {",
            "  kind: \"control_state\";",
            "  state: RuntimeControlState;",
            "}",
            "",
            "/** Bounded step-up approval metadata carried in `popup_context`. */",
            "export interface PopupApproval {",
            "  id: string;",
            "  agent: string;",
            "  host: string;",
            "  tool: string;",
            "  summary: string;",
            "  capabilities: string[];",
            "  is_credential: boolean;",
            "  can_always_allow: boolean;",
            "}",
            "",
            "/** Active session summary carried in `popup_context` for human tab lending. */",
            "export interface PopupSession {",
            "  workspace: string;",
            "  agent: string;",
            "  group_title: string;",
            "  tab_count: number;",
            "}",
            "",
            "/** Live popup context frame: pending step-up approval and active sessions. */",
            "export interface PopupContextFrame {",
            "  kind: \"popup_context\";",
            "  pending_approval?: PopupApproval | null;",
            "  sessions: PopupSession[];",
            "}",
            "",
            "/** Periodic liveness, never per request. */",
            "export interface HeartbeatFrame {",
            "  kind: \"heartbeat\";",
            "  sequence: number;",
            "}",
            "",
            "/** An uncorrelated service error frame. */",
            "export interface OutboundErrorFrame {",
            "  kind: \"error\";",
            "  code: string;",
            "  message: string;",
            "}",
            "",
            "/** A frame the service sends to the extension. */",
            "export type OutboundFrame =",
            "  | HelloAccepted",
            "  | RequestFrame",
            "  | CommandChunkFrame",
            "  | CancelFrame",
            "  | NoticeFrame",
            "  | ControlStateFrame",
            "  | { kind: \"popup_result\"; correlation: string; result: PopupResult }",
            "  | PopupContextFrame",
            "  | HeartbeatFrame",
            "  | OutboundErrorFrame;",
        ],
    );
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use super::*;

    const PROTOCOL_DTS: &str = "browser/protocol/protocol.d.ts";
    const UPDATE_VARIABLE: &str = "GHOSTLIGHT_PROTOCOL_UPDATE";

    fn protocol_dts_path() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .join(PROTOCOL_DTS)
    }

    #[test]
    fn protocol_dts_matches_the_rust_wire() {
        let examples = super::super::golden::typescript_examples();
        let examples_path = protocol_dts_path().with_file_name("frames.test.ts");
        if std::env::var_os(UPDATE_VARIABLE).is_some() {
            fs::write(&examples_path, &examples).expect("protocol examples are writable");
        }
        assert_eq!(
            fs::read_to_string(&examples_path)
                .expect("protocol examples")
                .replace("\r\n", "\n"),
            examples,
            "regenerate serialized TypeScript examples with {UPDATE_VARIABLE}=1"
        );
        let rendered = render_protocol_dts();
        assert!(rendered.is_ascii(), "{PROTOCOL_DTS} must stay pure ASCII");
        let path = protocol_dts_path();
        if std::env::var_os(UPDATE_VARIABLE).is_some() {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).expect("protocol directory is writable");
            }
            fs::write(&path, &rendered).expect("protocol.d.ts is writable");
            return;
        }
        let on_disk = fs::read_to_string(&path)
            .unwrap_or_else(|error| panic!("{path:?}: {error}"))
            .replace("\r\n", "\n");
        assert_eq!(
            on_disk, rendered,
            "{PROTOCOL_DTS} drifted from the Rust protocol-4 wire; run with {UPDATE_VARIABLE}=1 to update"
        );
    }
}
