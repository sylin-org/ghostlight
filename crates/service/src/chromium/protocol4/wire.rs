//! Adapter protocol 4: the frozen browser primitive vocabulary.
//!
//! Every frame, primitive, argument and outcome the service and the Chromium extension exchange
//! is a type here. The vocabulary carries mechanism only, with no product semantics: the service
//! classifies effects and owns every sentence, and the extension reports facts.
//!
//! Every reader is tolerant. No type uses `deny_unknown_fields`, and each closed enum the
//! extension sends has an `Unknown` or `Other` arm, so a newer extension never breaks an older
//! service. Within protocol 4 nothing is removed or renamed. The mirrors of the physical
//! vocabulary (`DiagnosticEntry`, `DiagnosticSource`, `DiagnosticDetail`, `RecordingSummary`,
//! `Encoded`, `Delivery`, `Readiness`, the presentation types and the runtime control state)
//! convert in the one direction each crosses: what the service sends from the types the rest of
//! the service uses, and what the extension sends into them, so the wire can stay tolerant while
//! the service stays strict.

mod frames;
mod mirrors;
mod primitives;

pub use frames::{Assets, Event, Hello, Inbound, Outbound, PopupApproval, PopupSession, Receipt};
pub use mirrors::{
    ClickShape, Delivery, DiagnosticDetail, DiagnosticEntry, DiagnosticSource, Encoded,
    PresentationActivity, PresentationKind, Readiness, RecordingState, RecordingStopReason,
    RecordingSummary, RuntimeControlState, UnknownVariant,
};
pub use primitives::{
    AccessibilitySnapshot, AxNode, AxQuery, AxSnapshot, Call, CallAnswer, CallFailure, CallMode,
    Called, Capture, CaptureBudget, CaptureClip, Captured, CloseTab, DiagnosticsFacts,
    DiagnosticsOp, Dialog, DialogFacts, DialogOp, DocumentGuard, EvaluateMain, Evaluated, Failure,
    FrameFact, FrameInventory, FrameRef, GuardDoc, Input, InputDone, InputStep, InputStop,
    KeyAction, ListTabs, MouseAction, MouseButton, Navigate, Navigated, NavigationTarget, Notice,
    NoticeSignal, OpenTab, Point, Primitive, RecordingFacts, RecordingOp, RecordingTarget, Rect,
    ResizeWindow, SetZoom, Tab, TabClosed, TabFocused, TabOpened, TabRef, Tabs, ViewFacts,
    WindowResized, WorldCall, Zoomed, PAGE_REFUSED_REPLAY,
};

use serde::Serialize;

use crate::chromium as physical;

/// Adapter protocol major spoken by this module.
pub const PROTOCOL: u16 = 4;
/// Name of the isolated world that runs the service's page assets.
pub const WORLD_NAME: &str = "ghostlight";
/// Platform identity a Chromium extension names in its hello.
pub const PLATFORM: &str = "ghostlight/chromium";
/// Largest service-to-extension frame sent whole. Chromium caps host-to-extension messages at
/// 1 MiB, so anything larger travels as command chunks.
pub const DIRECT_FRAME_BYTES: usize = 768 * 1024;
/// Most decoded bytes one command chunk carries. Base64 keeps the chunk frame under 1 MiB.
pub const CHUNK_PAYLOAD_BYTES: usize = 512 * 1024;
/// Largest serialized request one chunked transfer carries.
pub const TRANSFER_MAX_BYTES: usize = 8 * 1024 * 1024;
/// Most chunks one transfer carries.
pub const TRANSFER_MAX_CHUNKS: u16 = 64;
/// Chromium's cap on one host-to-extension message.
const NATIVE_MESSAGE_BYTES: usize = 1024 * 1024;
const _: () = assert!(4 * CHUNK_PAYLOAD_BYTES.div_ceil(3) < NATIVE_MESSAGE_BYTES);
const _: () = assert!(TRANSFER_MAX_BYTES <= CHUNK_PAYLOAD_BYTES * TRANSFER_MAX_CHUNKS as usize);
// A recording GIF returned to a client travels base64-encoded inside one transfer.
const _: () = assert!(4 * physical::RECORDING_TRANSFER_MAX_BYTES.div_ceil(3) < TRANSFER_MAX_BYTES);
/// Most world calls one `call` primitive carries. A route sends one call per document, so the
/// limit is never below the document limit and a route never splits. The wire fixes the number;
/// the assertion below only keeps the document limit from passing it.
pub const MAX_WORLD_CALLS: usize = 256;
const _: () = assert!(MAX_WORLD_CALLS >= physical::documents::DOCUMENT_LIMIT);
/// Most steps one `input` primitive carries.
pub const MAX_INPUT_STEPS: usize = 4096;
/// Most unseen frames a guard or inventory reports.
pub const MAX_UNSEEN: usize = 64;

/// Closed codes of the uncorrelated `error` frame the service sends.
pub mod error_code {
    /// The extension's hello names a protocol this service does not serve. The socket closes.
    pub const ADAPTER_INCOMPATIBLE: &str = "adapter_incompatible";
}

/// The closed names of the primitives, as the `name` tag of a request spells them.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PrimitiveName {
    /// `list_tabs`.
    ListTabs,
    /// `open_tab`.
    OpenTab,
    /// `navigate`.
    Navigate,
    /// `focus_tab`.
    FocusTab,
    /// `close_tab`.
    CloseTab,
    /// `set_zoom`.
    SetZoom,
    /// `resize_window`.
    ResizeWindow,
    /// `frames`.
    Frames,
    /// `call`.
    Call,
    /// `evaluate_main`.
    EvaluateMain,
    /// `view`.
    View,
    /// `input`.
    Input,
    /// `capture`.
    Capture,
    /// `dialog`.
    Dialog,
    /// `diagnostics`.
    Diagnostics,
    /// `recording`.
    Recording,
    /// `accessibility_snapshot`.
    AccessibilitySnapshot,
}

impl PrimitiveName {
    /// Every primitive the service can send.
    pub const ALL: [Self; 17] = [
        Self::ListTabs,
        Self::OpenTab,
        Self::Navigate,
        Self::FocusTab,
        Self::CloseTab,
        Self::SetZoom,
        Self::ResizeWindow,
        Self::Frames,
        Self::Call,
        Self::EvaluateMain,
        Self::View,
        Self::Input,
        Self::Capture,
        Self::Dialog,
        Self::Diagnostics,
        Self::Recording,
        Self::AccessibilitySnapshot,
    ];

    /// The `name` tag a request carries for this primitive.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ListTabs => "list_tabs",
            Self::OpenTab => "open_tab",
            Self::Navigate => "navigate",
            Self::FocusTab => "focus_tab",
            Self::CloseTab => "close_tab",
            Self::SetZoom => "set_zoom",
            Self::ResizeWindow => "resize_window",
            Self::Frames => "frames",
            Self::Call => "call",
            Self::EvaluateMain => "evaluate_main",
            Self::View => "view",
            Self::Input => "input",
            Self::Capture => "capture",
            Self::Dialog => "dialog",
            Self::Diagnostics => "diagnostics",
            Self::Recording => "recording",
            Self::AccessibilitySnapshot => "accessibility_snapshot",
        }
    }
}

/// The word serde writes for a closed wire value, such as a failure code, or empty for a value
/// that is not a word.
#[must_use]
pub fn name_of(value: &impl Serialize) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn decode<T: serde::de::DeserializeOwned>(value: Value) -> T {
        serde_json::from_value(value).expect("decodes")
    }

    /// A word a newer extension sends and this service does not know decodes to its type's
    /// catch-all, so an extension update never breaks the service it talks to. The golden
    /// tolerance fixtures cover frames, events, receipt failures, call answers, readiness and
    /// input stops; these are the types they do not.
    #[test]
    fn a_word_from_a_newer_extension_decodes_to_its_catch_all() {
        const NEWER: &str = "from_the_future";
        assert_eq!(decode::<CallFailure>(json!(NEWER)), CallFailure::Other);
        assert_eq!(
            decode::<RecordingFacts>(json!({"result": NEWER})),
            RecordingFacts::Unknown
        );
        assert_eq!(
            decode::<DiagnosticEntry>(json!({"entry": NEWER})),
            DiagnosticEntry::Unknown
        );
        assert_eq!(
            decode::<Delivery>(json!({"delivery": NEWER})),
            Delivery::Unknown
        );
    }
}
