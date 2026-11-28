//! Protocol 4 primitive requests, outcomes, and failure vocabularies.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::mirrors::{
    ClickShape, Delivery, DiagnosticDetail, DiagnosticEntry, DiagnosticSource, Encoded,
    PresentationActivity, PresentationKind, Readiness, RecordingSummary,
};
use crate::browser::adapter as physical;

/// One primitive request: a frozen mechanism with typed arguments.
///
/// An unknown primitive name is answered `unsupported` by the extension. A new primitive gets a
/// new name and an existing one never changes meaning.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "name", content = "args", rename_all = "snake_case")]
pub enum Primitive {
    /// List tabs.
    ListTabs(ListTabs),
    /// Open, group or adopt one tab.
    OpenTab(OpenTab),
    /// Navigate a tab.
    Navigate(Navigate),
    /// Bring a tab and its window into view.
    FocusTab(TabRef),
    /// Close a tab.
    CloseTab(CloseTab),
    /// Set a tab's zoom.
    SetZoom(SetZoom),
    /// Resize a tab's window.
    ResizeWindow(ResizeWindow),
    /// Inventory a tab's frames.
    Frames(TabRef),
    /// Run calls in the isolated world.
    Call(Call),
    /// Evaluate a script in the page's main world.
    EvaluateMain(EvaluateMain),
    /// Read the tab's view geometry.
    View(TabRef),
    /// Dispatch input steps.
    Input(Input),
    /// Capture an image.
    Capture(Capture),
    /// Inspect or handle a JavaScript dialog.
    Dialog(Dialog),
    /// Read or clear browser diagnostics.
    Diagnostics(DiagnosticsOp),
    /// Run a recording operation.
    Recording(RecordingOp),
    /// Read the accessibility tree of one frame.
    AccessibilitySnapshot(AccessibilitySnapshot),
}

// ---- document identity ----

/// One exact document: a frame and the loader that produced its current content.
#[derive(Clone, Debug, Eq, PartialEq, Hash, Ord, PartialOrd, Serialize, Deserialize)]
pub struct FrameRef {
    /// Browser frame identity.
    pub frame_id: String,
    /// Browser loader identity; it changes when the document is replaced.
    pub loader_id: String,
}

/// One document a guard names, with the URL the service admitted.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GuardDoc {
    /// Browser frame identity.
    pub frame_id: String,
    /// Browser loader identity.
    pub loader_id: String,
    /// URL the service admitted for this document.
    pub url: String,
}

/// Mechanical currency check the extension runs right before it acts.
///
/// When `exact` is set, the current inventory must equal `documents` (same set, same URLs), be
/// complete, and have exactly `unseen` unseen frames. Otherwise each listed document must be
/// current with the same origin.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DocumentGuard {
    /// The documents the service admitted.
    pub documents: Vec<GuardDoc>,
    /// Whether the inventory must equal `documents` exactly.
    pub exact: bool,
    /// Unseen frame count an exact guard requires.
    #[serde(default)]
    pub unseen: u16,
}

// ---- arguments ----

/// Arguments that name only a tab.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TabRef {
    /// The tab.
    pub tab_id: u64,
}

/// Arguments of `list_tabs`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ListTabs {
    /// Limit the listing to these tabs and the tabs they opened. When absent, every tab is listed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tab_ids: Option<Vec<u64>>,
}

/// Arguments of `open_tab`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OpenTab {
    /// URL to open; required unless adopting.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// Stable identity of the tab group.
    pub group_key: String,
    /// Display title of the tab group.
    pub group_title: String,
    /// An existing tab the service chose to adopt instead of opening one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adopt_tab_id: Option<u64>,
    /// Whether the new tab's window takes focus.
    pub focus_window: bool,
    /// Longest wait for the tab to become ready.
    pub ready_timeout_ms: u64,
}

/// Arguments of `navigate`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Navigate {
    /// The tab to navigate.
    pub tab_id: u64,
    /// Where to go.
    pub to: NavigationTarget,
    /// Whether to accept a `beforeunload` prompt.
    #[serde(default)]
    pub discard_beforeunload: bool,
    /// Longest wait for the tab to become ready.
    pub ready_timeout_ms: u64,
}

/// Where a `navigate` goes.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "to", rename_all = "snake_case")]
pub enum NavigationTarget {
    /// Load a URL.
    Url {
        /// The absolute URL.
        url: String,
    },
    /// Go back one history entry.
    Back,
    /// Go forward one history entry.
    Forward,
    /// Reload the document.
    Reload {
        /// Whether to bypass the cache.
        #[serde(default)]
        bypass_cache: bool,
    },
}

/// Arguments of `close_tab`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CloseTab {
    /// The tab to close.
    pub tab_id: u64,
    /// This close releases a tab from an ended workspace. If the preserve-tabs veto refuses it,
    /// the extension marks the tab released.
    #[serde(default)]
    pub released: bool,
}

/// Arguments of `set_zoom`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SetZoom {
    /// The tab to zoom.
    pub tab_id: u64,
    /// The zoom factor.
    pub zoom: f64,
}

/// Arguments of `resize_window`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ResizeWindow {
    /// A tab in the window to resize.
    pub tab_id: u64,
    /// Window width in pixels.
    pub width: u32,
    /// Window height in pixels.
    pub height: u32,
}

/// One call into the isolated world.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WorldCall {
    /// The document to call into. Absent means the tab's current top document, without a loader
    /// check, and is for unscoped top reads only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame: Option<FrameRef>,
    /// The asset receives the owner element of this child frame (inside `frame`) as `this`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_of: Option<String>,
    /// Message the extension passes through unread: `{kind, ...}`, built only by the world codec.
    pub message: Value,
}

/// How a `call` runs its calls.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CallMode {
    /// In order. After the first answer that is not `ok:true`, the rest are skipped.
    Sequence,
    /// Concurrently. Complete when all answer.
    Parallel,
    /// Concurrently. Complete at the first `ok:true`, cancel the rest by token, and skip any
    /// still pending.
    Race,
}

impl CallMode {
    /// Every call execution mode.
    pub const ALL: [Self; 3] = [Self::Sequence, Self::Parallel, Self::Race];

    /// The wire word for this call mode.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Sequence => "sequence",
            Self::Parallel => "parallel",
            Self::Race => "race",
        }
    }
}

/// Arguments of `call`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Call {
    /// The tab whose documents are called.
    pub tab_id: u64,
    /// How the calls run.
    pub mode: CallMode,
    /// The calls, 1 to [`MAX_WORLD_CALLS`](super::MAX_WORLD_CALLS).
    pub calls: Vec<WorldCall>,
    /// Currency check run right before the calls.
    #[serde(default)]
    pub guard: Option<DocumentGuard>,
    /// Bounded wait after the calls for the page to settle.
    #[serde(default)]
    pub settle_ms: u64,
    /// Longest the whole primitive may take.
    pub timeout_ms: u64,
}

/// Arguments of `evaluate_main`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EvaluateMain {
    /// The tab to evaluate in.
    pub tab_id: u64,
    /// The script source.
    pub script: String,
    /// Longest result string returned.
    pub max_result_chars: usize,
    /// Currency check run right before the script.
    #[serde(default)]
    pub guard: Option<DocumentGuard>,
    /// Bounded wait after the script for the page to settle.
    #[serde(default)]
    pub settle_ms: u64,
    /// Longest the script may run before it is terminated.
    pub timeout_ms: u64,
}

/// Arguments of `input`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Input {
    /// The tab that receives the input.
    pub tab_id: u64,
    /// A world call run right before the first step, for example a focus check.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub precondition: Option<WorldCall>,
    /// The steps, 1 to [`MAX_INPUT_STEPS`](super::MAX_INPUT_STEPS).
    pub steps: Vec<InputStep>,
    /// Currency check run right before the steps.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard: Option<DocumentGuard>,
    /// Bounded wait after the steps for the page to settle.
    #[serde(default)]
    pub settle_ms: u64,
    /// Longest the whole primitive may take.
    pub timeout_ms: u64,
}

/// One step of an `input` primitive.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "step", rename_all = "snake_case")]
pub enum InputStep {
    /// One mouse event.
    Mouse {
        /// What the mouse does.
        action: MouseAction,
        /// Horizontal position in top-viewport CSS pixels.
        x: f64,
        /// Vertical position in top-viewport CSS pixels.
        y: f64,
        /// The button involved.
        #[serde(default)]
        button: MouseButton,
        /// Bitmask of buttons held.
        #[serde(default)]
        buttons: u8,
        /// Click count for press and release.
        #[serde(default)]
        click_count: u8,
        /// Bitmask of held modifier keys.
        #[serde(default)]
        modifiers: u8,
        /// Horizontal wheel delta.
        #[serde(default)]
        delta_x: f64,
        /// Vertical wheel delta.
        #[serde(default)]
        delta_y: f64,
        /// Pointer pressure.
        #[serde(default)]
        force: f64,
    },
    /// One key event.
    Key {
        /// What the key does.
        action: KeyAction,
        /// The key value.
        key: String,
        /// The physical key code.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        code: Option<String>,
        /// The legacy virtual key code.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        key_code: Option<u16>,
        /// Text the key produces.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        /// Text the key produces without modifiers.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unmodified_text: Option<String>,
        /// Bitmask of held modifier keys.
        #[serde(default)]
        modifiers: u8,
    },
    /// Insert text at the focus without key events.
    InsertText {
        /// The text.
        text: String,
    },
    /// Press at the first point, move through the path, release at the last point. An
    /// intercepted HTML5 drag is replayed as dragEnter, dragOver and drop at the last point.
    Drag {
        /// The path, in top-viewport CSS pixels.
        path: Vec<Point>,
        /// Bitmask of held modifier keys.
        #[serde(default)]
        modifiers: u8,
    },
    /// Wait.
    Pause {
        /// Milliseconds to wait, at most 1000.
        ms: u16,
    },
}

/// What a mouse step does.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MouseAction {
    /// Move the pointer.
    Moved,
    /// Press a button.
    Pressed,
    /// Release a button.
    Released,
    /// Turn the wheel.
    Wheel,
}

impl MouseAction {
    /// Every mouse step action.
    pub const ALL: [Self; 4] = [Self::Moved, Self::Pressed, Self::Released, Self::Wheel];

    /// The wire word for this mouse action.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Moved => "moved",
            Self::Pressed => "pressed",
            Self::Released => "released",
            Self::Wheel => "wheel",
        }
    }
}

/// The button a mouse step involves.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MouseButton {
    /// No button.
    #[default]
    None,
    /// The primary button.
    Left,
    /// The middle button.
    Middle,
    /// The secondary button.
    Right,
}

impl MouseButton {
    /// Every mouse button.
    pub const ALL: [Self; 4] = [Self::None, Self::Left, Self::Middle, Self::Right];

    /// The wire word for this mouse button.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Left => "left",
            Self::Middle => "middle",
            Self::Right => "right",
        }
    }
}

/// What a key step does.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeyAction {
    /// Key down with text.
    Down,
    /// Key up.
    Up,
    /// Key down without text.
    RawDown,
    /// Character input.
    Char,
}

impl KeyAction {
    /// Every key step action.
    pub const ALL: [Self; 4] = [Self::Down, Self::Up, Self::RawDown, Self::Char];

    /// The wire word for this key action.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Down => "down",
            Self::Up => "up",
            Self::RawDown => "raw_down",
            Self::Char => "char",
        }
    }
}

/// A point in top-viewport CSS pixels.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Point {
    /// Horizontal position.
    pub x: f64,
    /// Vertical position.
    pub y: f64,
}

/// The region a `capture` covers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "clip", rename_all = "snake_case")]
pub enum CaptureClip {
    /// The visible viewport.
    Viewport,
    /// The whole page.
    FullPage,
    /// A rectangle in top-viewport CSS pixels. The extension adds the visual viewport's page
    /// offset from the same metrics read and clamps at zero.
    ViewportRect {
        /// Left edge.
        left: f64,
        /// Top edge.
        top: f64,
        /// Width.
        width: f64,
        /// Height.
        height: f64,
    },
    /// A rectangle in page coordinates.
    PageRect {
        /// Left edge.
        x: f64,
        /// Top edge.
        y: f64,
        /// Width.
        width: f64,
        /// Height.
        height: f64,
    },
}

/// The size limits a `capture` must fit.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CaptureBudget {
    /// Longest image side in pixels.
    pub max_side: u32,
    /// Most pixels in the image.
    pub max_pixels: u32,
    /// Smallest scale the extension may shrink to.
    pub min_scale: f64,
    /// Whether the extension may magnify a small clip.
    pub magnify: bool,
    /// JPEG qualities to try, best first.
    pub qualities: Vec<u8>,
    /// Longest base64 string the receipt may carry.
    pub max_base64_chars: usize,
}

/// Arguments of `capture`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Capture {
    /// The tab to capture.
    pub tab_id: u64,
    /// The region to capture.
    pub clip: CaptureClip,
    /// The size limits.
    pub budget: CaptureBudget,
}

/// Arguments of `dialog`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Dialog {
    /// The tab that holds the dialog.
    pub tab_id: u64,
    /// What to do about it.
    pub op: DialogOp,
}

/// A dialog operation.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum DialogOp {
    /// Report whether a dialog is showing, with its bounded message.
    Status,
    /// Accept or dismiss the showing dialog.
    Handle {
        /// Whether to accept.
        accept: bool,
        /// Text for a prompt dialog.
        #[serde(default)]
        text: Option<String>,
    },
}

/// A diagnostics operation.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum DiagnosticsOp {
    /// Read retained console and network entries.
    Read {
        /// The tab to read.
        tab_id: u64,
        /// Which sources to read.
        source: DiagnosticSource,
        /// How much to return.
        detail: DiagnosticDetail,
        /// Text an entry must contain.
        #[serde(default)]
        match_text: Option<String>,
        /// Cursor after which to read.
        #[serde(default)]
        after: Option<String>,
        /// Most entries to return, 1 to 200.
        limit: u16,
        /// Opaque key of the admitted document set; a different key resets the tab's ring.
        #[serde(default)]
        binding: Option<String>,
        /// Currency check run right before the read.
        #[serde(default)]
        guard: Option<DocumentGuard>,
    },
    /// Clear retained entries.
    Clear {
        /// The tabs to clear.
        tab_ids: Vec<u64>,
    },
}

/// A recording operation.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum RecordingOp {
    /// Start capturing a tab.
    Start {
        /// The tab to record.
        tab_id: u64,
        /// Stop with `document_boundary` when the inventory no longer equals this set.
        #[serde(default)]
        watch: Option<Vec<GuardDoc>>,
    },
    /// Report a recording's state.
    Status {
        /// The recording.
        recording_id: String,
    },
    /// Stop capturing.
    Stop {
        /// The recording.
        recording_id: String,
    },
    /// Encode a stopped recording and deliver it.
    Export {
        /// The recording.
        recording_id: String,
        /// Where the GIF goes.
        destination: RecordingTarget,
        /// Largest encoded GIF in bytes.
        max_output_bytes: usize,
    },
    /// Erase a recording.
    Discard {
        /// The recording.
        recording_id: String,
    },
}

/// Where an exported recording goes.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "destination", rename_all = "snake_case")]
pub enum RecordingTarget {
    /// The browser's own download mechanism.
    Download {
        /// Base file name, without a path.
        file_name: String,
    },
    /// Hand the bytes back to the service once.
    Client,
    /// The extension runs `call` with the encoded GIF as the call's attachment.
    Page {
        /// The tab that receives the GIF.
        tab_id: u64,
        /// The call that consumes the GIF.
        call: WorldCall,
        /// Currency check run right before the call.
        #[serde(default)]
        guard: Option<DocumentGuard>,
    },
}

/// Arguments of `accessibility_snapshot`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AccessibilitySnapshot {
    /// The tab to read.
    pub tab_id: u64,
    /// The exact document to read.
    pub frame: FrameRef,
    /// Most nodes to return, at most 5000.
    pub max_nodes: u32,
    /// Deepest level to return.
    #[serde(default)]
    pub max_depth: Option<u32>,
    /// Keep only nodes that match.
    #[serde(default)]
    pub query: Option<AxQuery>,
    /// Currency check run right before the read.
    #[serde(default)]
    pub guard: Option<DocumentGuard>,
}

/// A role and name filter for an accessibility snapshot.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AxQuery {
    /// Required role.
    #[serde(default)]
    pub role: Option<String>,
    /// Required accessible name.
    #[serde(default)]
    pub name: Option<String>,
}

/// A one-way presentation notice.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Notice {
    /// The tab to present on.
    pub tab_id: u64,
    /// The frame that holds the target, when the signal names one.
    #[serde(default)]
    pub frame: Option<FrameRef>,
    /// The content-free signal.
    pub signal: NoticeSignal,
    /// Whether to hold the signal until the tab is visible.
    pub defer_until_visible: bool,
}

/// A presentation signal without its tab; the locator is frame-local.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NoticeSignal {
    /// Opaque invocation correlation handle.
    pub invocation: String,
    /// Closed content-free signal kind.
    pub signal: PresentationKind,
    /// Closed content-free activity treatment.
    pub activity: PresentationActivity,
    /// Fixed Ghostlight-authored phase label.
    pub phase: String,
    /// Fixed Ghostlight-authored activity label, which the page draws as its caption. A frame
    /// without one shows no caption: the page has no words of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Fixed Ghostlight-authored supporting detail.
    #[serde(default)]
    pub detail: Option<String>,
    /// Frame-local locator used only for indication.
    #[serde(default)]
    pub locator: Option<String>,
    /// Content-free shape of the click being confirmed.
    #[serde(default)]
    pub click: Option<ClickShape>,
}

// ---- outcomes (the `ok` object of each primitive) ----

/// A physical tab fact.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Tab {
    /// Browser tab id.
    pub tab_id: u64,
    /// Bounded title.
    #[serde(default)]
    pub title: String,
    /// Current URL, or the pending URL while loading.
    #[serde(default)]
    pub url: String,
    /// Whether the browser reports the tab active.
    #[serde(default)]
    pub active: bool,
    /// Browser-local readiness.
    pub readiness: Readiness,
}

impl From<Tab> for physical::PhysicalTab {
    /// The physical tab the rest of the service uses.
    fn from(tab: Tab) -> Self {
        Self {
            tab_id: tab.tab_id,
            title: tab.title,
            url: tab.url,
            active: tab.active,
            readiness: tab.readiness.into(),
        }
    }
}

/// Outcome of `list_tabs`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Tabs {
    /// The tabs.
    pub tabs: Vec<Tab>,
}

/// Outcome of `open_tab`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TabOpened {
    /// The opened or adopted tab.
    pub tab: Tab,
    /// Whether an existing tab was adopted.
    #[serde(default)]
    pub adopted: bool,
}

/// Outcome of `navigate`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Navigated {
    /// The tab after navigation.
    pub tab: Tab,
}

/// Outcome of `focus_tab`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TabFocused {
    /// The focused tab.
    pub tab_id: u64,
    /// Whether the tab is now active.
    pub active: bool,
    /// Whether its window is now focused.
    pub window_focused: bool,
}

/// Outcome of `close_tab`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TabClosed {
    /// The closed tab.
    pub tab_id: u64,
}

/// Outcome of `set_zoom`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Zoomed {
    /// The zoomed tab.
    pub tab_id: u64,
    /// The zoom factor now in effect.
    pub zoom: f64,
}

/// Outcome of `resize_window`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WindowResized {
    /// The tab named by the request.
    pub tab_id: u64,
    /// Window width now in effect.
    pub width: u32,
    /// Window height now in effect.
    pub height: u32,
    /// Every tab that shares the resized window.
    pub affected_tab_ids: Vec<u64>,
}

/// One frame in a tab's inventory.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FrameFact {
    /// Browser frame identity.
    pub frame_id: String,
    /// Browser loader identity.
    pub loader_id: String,
    /// The parent frame; absent for the top frame.
    #[serde(default)]
    pub parent_frame_id: Option<String>,
    /// The document's URL.
    pub url: String,
    /// Whether the frame shows an error page for a failed load.
    #[serde(default)]
    pub unreachable: bool,
}

/// Outcome of `frames`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FrameInventory {
    /// The frames the extension saw.
    pub frames: Vec<FrameFact>,
    /// Whether the inventory covers every frame.
    pub complete: bool,
    /// Frames the extension knows exist but could not describe, up to [`MAX_UNSEEN`](super::MAX_UNSEEN).
    #[serde(default)]
    pub unseen: Vec<String>,
}

/// One answer within a `call` receipt.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CallAnswer {
    /// The world answered `{ok:true,value}` or `{ok:false,error:{code,message}}`, unparsed by the
    /// extension.
    Returned {
        /// The world's answer.
        envelope: Value,
    },
    /// The call failed before or while running.
    Failed {
        /// The closed failure code.
        code: CallFailure,
        /// Bounded description.
        #[serde(default)]
        message: String,
        /// Whether the call started, so its effect is unknown.
        started: bool,
    },
    /// The call never ran.
    Skipped,
    /// A status this service does not know. Treat it as `Failed` with `Other` and `started`.
    #[serde(other)]
    Unknown,
}

/// Outcome of `call`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Called {
    /// One answer per call, in request order.
    pub answers: Vec<CallAnswer>,
}

/// Outcome of `evaluate_main`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Evaluated {
    /// The bounded result string.
    #[serde(default)]
    pub value: String,
    /// Whether the result was cut at the limit.
    #[serde(default)]
    pub truncated: bool,
    /// When the page threw, the bounded exception description.
    #[serde(default)]
    pub exception: Option<String>,
}

/// Outcome of `view`: the tab's view geometry.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
pub struct ViewFacts {
    /// Visual viewport left offset in page CSS pixels.
    pub visual_page_x: f64,
    /// Visual viewport top offset in page CSS pixels.
    pub visual_page_y: f64,
    /// Visual viewport width in CSS pixels.
    pub visual_css_width: f64,
    /// Visual viewport height in CSS pixels.
    pub visual_css_height: f64,
    /// Content width in CSS pixels.
    pub content_css_width: f64,
    /// Content height in CSS pixels.
    pub content_css_height: f64,
    /// Device pixel ratio.
    pub device_scale: f64,
    /// Browser zoom factor.
    pub zoom: f64,
}

/// Why an `input` primitive stopped before its last step.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "reason", rename_all = "snake_case")]
pub enum InputStop {
    /// A JavaScript dialog opened.
    Dialog {
        /// Dialog kind reported by the browser.
        #[serde(default)]
        dialog_type: String,
    },
    /// A `cancel` frame interrupted the steps.
    Cancelled,
    /// A reason this service does not know.
    #[serde(other)]
    Other,
}

/// Outcome of `input`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct InputDone {
    /// The precondition's answer, when the request carried one.
    #[serde(default)]
    pub precondition: Option<CallAnswer>,
    /// Steps fully dispatched.
    pub completed_steps: u32,
    /// Why the steps stopped early, when they did.
    #[serde(default)]
    pub stopped: Option<InputStop>,
    /// Whether the browser began a native drag that the extension replayed.
    #[serde(default)]
    pub native_drag: bool,
}

/// Outcome of `capture`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Captured {
    /// Media type of `data`.
    pub mime_type: String,
    /// Base64 image bytes.
    pub data: String,
    /// Image width in pixels.
    pub width: u32,
    /// Image height in pixels.
    pub height: u32,
    /// Scale from CSS pixels to image pixels.
    pub output_scale: f64,
    /// The captured region in page CSS pixels.
    pub clip: Rect,
    /// View geometry read with the capture.
    pub view: ViewFacts,
}

/// A rectangle in CSS pixels.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
pub struct Rect {
    /// Left edge.
    pub x: f64,
    /// Top edge.
    pub y: f64,
    /// Width.
    pub width: f64,
    /// Height.
    pub height: f64,
}

/// Outcome of `dialog`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DialogFacts {
    /// Whether a dialog was showing.
    pub present: bool,
    /// Dialog kind reported by the browser.
    #[serde(default)]
    pub dialog_type: String,
    /// The dialog's message, bounded to 500 characters; status only.
    #[serde(default)]
    pub message: Option<String>,
    /// For a prompt, the text its field holds, which accept answers with, bounded to 500
    /// characters and empty when the field is empty; status only. An extension older than 2.0.1
    /// does not send it.
    #[serde(default)]
    pub default_prompt: Option<String>,
    /// The url of the frame that raised the dialog, bounded to the url limit; absent when the
    /// browser did not say.
    #[serde(default)]
    pub url: Option<String>,
    /// Whether the dialog was handled.
    #[serde(default)]
    pub handled: bool,
    /// Whether it was accepted.
    #[serde(default)]
    pub accepted: bool,
}

/// Outcome of `diagnostics`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DiagnosticsFacts {
    /// The retained entries read.
    #[serde(default)]
    pub entries: Vec<DiagnosticEntry>,
    /// Cursor for the next read.
    #[serde(default)]
    pub cursor: Option<String>,
    /// Whether more entries remain than the limit returned.
    #[serde(default)]
    pub truncated: bool,
    /// Whether older entries were evicted from the ring.
    #[serde(default)]
    pub evicted: bool,
    /// Whether this read began capture for the tab.
    #[serde(default)]
    pub capture_started: bool,
    /// Network entries left out because their URL is not allowed.
    #[serde(default)]
    pub omitted_count: usize,
    /// Entries erased by a clear.
    #[serde(default)]
    pub cleared_count: usize,
}

/// The reason a protocol-4 extension gives when the page did not take a replay at the save's
/// target: the target is not a file input, or not one that takes it. The words are the
/// extension's (`buffers.js`), fixed for protocol 4.
pub const PAGE_REFUSED_REPLAY: &str = "the page did not accept the replay";

/// Outcome of `recording`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum RecordingFacts {
    /// Capture started, or a recording already existed for the tab.
    Started {
        /// The recording's state.
        summary: RecordingSummary,
        /// Whether a recording already existed.
        existing: bool,
    },
    /// A recording's state.
    Status {
        /// The recording's state.
        summary: RecordingSummary,
    },
    /// Capture stopped.
    Stopped {
        /// The recording's state.
        summary: RecordingSummary,
        /// Whether this call changed the state.
        changed: bool,
    },
    /// The recording was encoded and delivered.
    Exported {
        /// The recording's state.
        summary: RecordingSummary,
        /// Measurements of the encoded GIF.
        encoded: Encoded,
        /// How the GIF was delivered.
        delivery: Delivery,
    },
    /// The export could not complete.
    ExportFailed {
        /// Bounded reason. [`PAGE_REFUSED_REPLAY`] says the page did not take the replay.
        reason: String,
    },
    /// The recording was erased.
    Discarded {
        /// The recording.
        recording_id: String,
        /// Bytes released.
        released_bytes: usize,
    },
    /// No such recording.
    NotFound,
    /// A result this service does not know.
    #[serde(other)]
    Unknown,
}

/// Outcome of `accessibility_snapshot`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AxSnapshot {
    /// The nodes, parents before children.
    pub nodes: Vec<AxNode>,
    /// Whether the node limit cut the tree.
    pub truncated: bool,
}

/// One accessibility node.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AxNode {
    /// Node identity within the snapshot.
    pub node_id: String,
    /// The parent node; absent for a root.
    #[serde(default)]
    pub parent_id: Option<String>,
    /// Accessibility role.
    pub role: String,
    /// Accessible name.
    #[serde(default)]
    pub name: String,
    /// Current value.
    #[serde(default)]
    pub value: Option<String>,
    /// Name and value pairs of the node's properties.
    #[serde(default)]
    pub properties: Vec<(String, String)>,
}

// ---- failure vocabulary ----

/// Closed failure code of a receipt. A code this service does not know decodes as `Other`.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Failure {
    /// Unknown primitive name. Always `dispatched:false`.
    Unsupported,
    /// Arguments failed validation, or a chunk transfer was rejected.
    InvalidRequest,
    /// The named tab does not exist.
    TabMissing,
    /// Attach was refused: restricted page, another debugger, or a dismissed infobar.
    DebuggerUnavailable,
    /// The guard failed, or a named frame is gone or has a new loader.
    DocumentChanged,
    /// A JavaScript dialog blocks the page.
    DialogOpen,
    /// The primitive's own timeout elapsed.
    Timeout,
    /// A `cancel` frame interrupted it.
    Cancelled,
    /// The preserve-tabs veto.
    LocalInterlock,
    /// No quality in the budget fits the size limit.
    CaptureTooLarge,
    /// The browser rejected the call, or the CDP allowlist refused a method.
    BrowserRefused,
    /// The debugger session detached mid-primitive.
    SessionLost,
    /// Back or forward found no entry that way in the tab's history. Always `dispatched:false`.
    /// A service older than 2.0.1 reads it as `Other`.
    NoHistoryEntry,
    /// The answer was larger than one relay frame, so the extension sent this failure in its place,
    /// keeping `dispatched`, the committed URLs and the tab. A service older than 2.0.1 reads it as
    /// `Other`.
    AnswerTooLarge,
    /// Anything else, described by the receipt's message.
    #[serde(other)]
    Other,
}

impl Failure {
    /// Every receipt failure code, including the catch-all.
    pub const ALL: [Self; 15] = [
        Self::Unsupported,
        Self::InvalidRequest,
        Self::TabMissing,
        Self::DebuggerUnavailable,
        Self::DocumentChanged,
        Self::DialogOpen,
        Self::Timeout,
        Self::Cancelled,
        Self::LocalInterlock,
        Self::CaptureTooLarge,
        Self::BrowserRefused,
        Self::SessionLost,
        Self::NoHistoryEntry,
        Self::AnswerTooLarge,
        Self::Other,
    ];

    /// The wire word for this receipt failure code.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Unsupported => "unsupported",
            Self::InvalidRequest => "invalid_request",
            Self::TabMissing => "tab_missing",
            Self::DebuggerUnavailable => "debugger_unavailable",
            Self::DocumentChanged => "document_changed",
            Self::DialogOpen => "dialog_open",
            Self::Timeout => "timeout",
            Self::Cancelled => "cancelled",
            Self::LocalInterlock => "local_interlock",
            Self::CaptureTooLarge => "capture_too_large",
            Self::BrowserRefused => "browser_refused",
            Self::SessionLost => "session_lost",
            Self::NoHistoryEntry => "no_history_entry",
            Self::AnswerTooLarge => "answer_too_large",
            Self::Other => "other",
        }
    }
}

/// Closed failure code of one world call. A code this service does not know decodes as `Other`.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CallFailure {
    /// The named document is gone or replaced.
    DocumentChanged,
    /// The named frame is gone.
    FrameMissing,
    /// The owner element of a child frame is gone.
    OwnerMissing,
    /// A JavaScript dialog blocks the page.
    DialogOpen,
    /// The call's time elapsed.
    Timeout,
    /// A `cancel` frame or a race interrupted it.
    Cancelled,
    /// The debugger session detached mid-call.
    SessionLost,
    /// The page threw.
    PageException,
    /// The world's answer could not be serialized.
    Unserializable,
    /// Anything else.
    #[serde(other)]
    Other,
}

impl CallFailure {
    /// Every world-call failure code, including the catch-all.
    pub const ALL: [Self; 10] = [
        Self::DocumentChanged,
        Self::FrameMissing,
        Self::OwnerMissing,
        Self::DialogOpen,
        Self::Timeout,
        Self::Cancelled,
        Self::SessionLost,
        Self::PageException,
        Self::Unserializable,
        Self::Other,
    ];

    /// The wire word for this world-call failure code.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::DocumentChanged => "document_changed",
            Self::FrameMissing => "frame_missing",
            Self::OwnerMissing => "owner_missing",
            Self::DialogOpen => "dialog_open",
            Self::Timeout => "timeout",
            Self::Cancelled => "cancelled",
            Self::SessionLost => "session_lost",
            Self::PageException => "page_exception",
            Self::Unserializable => "unserializable",
            Self::Other => "other",
        }
    }
}
