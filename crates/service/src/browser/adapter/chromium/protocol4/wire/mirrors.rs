//! Tolerant protocol 4 mirrors of the orchestrator's physical browser vocabulary.

use serde::{Deserialize, Serialize};

use crate::browser::adapter as physical;

/// A wire value that the physical vocabulary has no counterpart for.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct UnknownVariant;

impl std::fmt::Display for UnknownVariant {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("the extension sent a value this service does not know")
    }
}

impl std::error::Error for UnknownVariant {}

/// Runtime control state as the extension understands it.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RuntimeControlState {
    /// Effects may proceed.
    Active,
    /// Effects are held.
    Held,
    /// The admitted session has ended.
    Ended,
}

impl RuntimeControlState {
    /// Every runtime control state.
    pub const ALL: [Self; 3] = [Self::Active, Self::Held, Self::Ended];

    /// The wire word for this runtime control state.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Held => "held",
            Self::Ended => "ended",
        }
    }
}

impl From<physical::RuntimeControlState> for RuntimeControlState {
    fn from(state: physical::RuntimeControlState) -> Self {
        match state {
            physical::RuntimeControlState::Active => Self::Active,
            physical::RuntimeControlState::Held => Self::Held,
            physical::RuntimeControlState::Ended => Self::Ended,
        }
    }
}

/// Browser-local readiness of a tab.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Readiness {
    /// A document is still loading.
    Loading,
    /// The document reported complete.
    Complete,
    /// A readiness this service does not know.
    #[serde(other)]
    Unknown,
}

impl Readiness {
    /// Every readiness value, including the catch-all.
    pub const ALL: [Self; 3] = [Self::Loading, Self::Complete, Self::Unknown];

    /// The wire word for this readiness value.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Loading => "loading",
            Self::Complete => "complete",
            Self::Unknown => "unknown",
        }
    }
}

impl From<Readiness> for physical::BrowserReadiness {
    fn from(readiness: Readiness) -> Self {
        match readiness {
            Readiness::Loading => Self::Loading,
            Readiness::Complete => Self::Complete,
            Readiness::Unknown => Self::Unknown,
        }
    }
}

/// Which diagnostic sources a read covers.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticSource {
    /// Console and network evidence.
    Both,
    /// Console evidence only.
    Console,
    /// Network evidence only.
    Network,
}

impl DiagnosticSource {
    /// Every diagnostic source.
    pub const ALL: [Self; 3] = [Self::Both, Self::Console, Self::Network];

    /// The wire word for this diagnostic source.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Both => "both",
            Self::Console => "console",
            Self::Network => "network",
        }
    }
}

impl From<physical::DiagnosticSource> for DiagnosticSource {
    fn from(source: physical::DiagnosticSource) -> Self {
        match source {
            physical::DiagnosticSource::Both => Self::Both,
            physical::DiagnosticSource::Console => Self::Console,
            physical::DiagnosticSource::Network => Self::Network,
        }
    }
}

/// How much a diagnostics read returns.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticDetail {
    /// Warnings, errors, exceptions and failed HTTP activity.
    Problems,
    /// Every retained entry.
    All,
}

impl DiagnosticDetail {
    /// Every diagnostic detail level.
    pub const ALL: [Self; 2] = [Self::Problems, Self::All];

    /// The wire word for this diagnostic detail level.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Problems => "problems",
            Self::All => "all",
        }
    }
}

impl From<physical::DiagnosticDetail> for DiagnosticDetail {
    fn from(detail: physical::DiagnosticDetail) -> Self {
        match detail {
            physical::DiagnosticDetail::Problems => Self::Problems,
            physical::DiagnosticDetail::All => Self::All,
        }
    }
}

/// One bounded volatile diagnostic observation.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "entry", rename_all = "snake_case")]
pub enum DiagnosticEntry {
    /// One console call or uncaught exception.
    Console {
        /// Opaque cursor for this retained observation.
        cursor: String,
        /// Adapter wall-clock observation time.
        timestamp_ms: u64,
        /// Bounded console level.
        level: String,
        /// Bounded untrusted console text.
        text: String,
        /// Sanitized source origin and path, or `invalid:` when provenance cannot be proven.
        url: String,
    },
    /// One sanitized network request observation.
    Network {
        /// Opaque cursor for this retained observation.
        cursor: String,
        /// Adapter wall-clock observation time.
        timestamp_ms: u64,
        /// Bounded HTTP method.
        method: String,
        /// URL reduced to origin and path.
        url: String,
        /// Bounded resource kind.
        resource_type: String,
        /// HTTP response status when observed.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        status: Option<u16>,
        /// Bounded failure category when loading failed.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        failure: Option<String>,
        /// Sanitized bounded response body preview when available for failed requests.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        body_preview: Option<String>,
    },
    /// An entry kind this service does not know.
    #[serde(other)]
    Unknown,
}

impl TryFrom<DiagnosticEntry> for physical::DiagnosticEntry {
    type Error = UnknownVariant;

    fn try_from(entry: DiagnosticEntry) -> Result<Self, UnknownVariant> {
        match entry {
            DiagnosticEntry::Console {
                cursor,
                timestamp_ms,
                level,
                text,
                url,
            } => Ok(Self::Console {
                cursor,
                timestamp_ms,
                level,
                text,
                url,
            }),
            DiagnosticEntry::Network {
                cursor,
                timestamp_ms,
                method,
                url,
                resource_type,
                status,
                failure,
                body_preview,
            } => Ok(Self::Network {
                cursor,
                timestamp_ms,
                method,
                url,
                resource_type,
                status,
                failure,
                body_preview,
            }),
            DiagnosticEntry::Unknown => Err(UnknownVariant),
        }
    }
}

/// Extension-owned recording lifecycle.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecordingState {
    /// Capture is active.
    Recording,
    /// Capture stopped normally and frames remain temporarily available.
    Frozen,
    /// Capture stopped through a safety path and kept partial frames.
    Interrupted,
    /// A state this service does not know.
    #[serde(other)]
    Unknown,
}

impl RecordingState {
    /// Every recording state, including the catch-all.
    pub const ALL: [Self; 4] = [
        Self::Recording,
        Self::Frozen,
        Self::Interrupted,
        Self::Unknown,
    ];

    /// The wire word for this recording state.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Recording => "recording",
            Self::Frozen => "frozen",
            Self::Interrupted => "interrupted",
            Self::Unknown => "unknown",
        }
    }
}

impl TryFrom<RecordingState> for physical::RecordingState {
    type Error = UnknownVariant;

    fn try_from(state: RecordingState) -> Result<Self, UnknownVariant> {
        match state {
            RecordingState::Recording => Ok(Self::Recording),
            RecordingState::Frozen => Ok(Self::Frozen),
            RecordingState::Interrupted => Ok(Self::Interrupted),
            RecordingState::Unknown => Err(UnknownVariant),
        }
    }
}

/// Why an extension-owned recording stopped.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecordingStopReason {
    /// The document set changed before further imagery could be admitted.
    DocumentBoundary,
    /// The caller stopped capture.
    Explicit,
    /// The absolute deadline elapsed.
    HardTimeout,
    /// The memory ceiling was reached.
    MemoryLimit,
    /// The browser target or debugger attachment disappeared.
    BrowserDetached,
    /// A runtime hold revoked ongoing capture.
    RuntimeHeld,
    /// The service connection disappeared while capture was active.
    ServiceDisconnected,
    /// One encoded frame exceeded the per-frame ceiling.
    FrameTooLarge,
    /// A reason this service does not know.
    #[serde(other)]
    Unknown,
}

impl RecordingStopReason {
    /// Every recording stop reason, including the catch-all.
    pub const ALL: [Self; 9] = [
        Self::DocumentBoundary,
        Self::Explicit,
        Self::HardTimeout,
        Self::MemoryLimit,
        Self::BrowserDetached,
        Self::RuntimeHeld,
        Self::ServiceDisconnected,
        Self::FrameTooLarge,
        Self::Unknown,
    ];

    /// The wire word for this recording stop reason.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::DocumentBoundary => "document_boundary",
            Self::Explicit => "explicit",
            Self::HardTimeout => "hard_timeout",
            Self::MemoryLimit => "memory_limit",
            Self::BrowserDetached => "browser_detached",
            Self::RuntimeHeld => "runtime_held",
            Self::ServiceDisconnected => "service_disconnected",
            Self::FrameTooLarge => "frame_too_large",
            Self::Unknown => "unknown",
        }
    }
}

impl TryFrom<RecordingStopReason> for physical::RecordingStopReason {
    type Error = UnknownVariant;

    fn try_from(reason: RecordingStopReason) -> Result<Self, UnknownVariant> {
        match reason {
            RecordingStopReason::DocumentBoundary => Ok(Self::DocumentBoundary),
            RecordingStopReason::Explicit => Ok(Self::Explicit),
            RecordingStopReason::HardTimeout => Ok(Self::HardTimeout),
            RecordingStopReason::MemoryLimit => Ok(Self::MemoryLimit),
            RecordingStopReason::BrowserDetached => Ok(Self::BrowserDetached),
            RecordingStopReason::RuntimeHeld => Ok(Self::RuntimeHeld),
            RecordingStopReason::ServiceDisconnected => Ok(Self::ServiceDisconnected),
            RecordingStopReason::FrameTooLarge => Ok(Self::FrameTooLarge),
            RecordingStopReason::Unknown => Err(UnknownVariant),
        }
    }
}

/// Content-free physical facts about one extension-owned recording.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RecordingSummary {
    /// Opaque extension-minted recording identity.
    pub recording_id: String,
    /// Tab captured by this recording.
    pub tab_id: u64,
    /// Current lifecycle.
    pub state: RecordingState,
    /// Retained compressed frames.
    pub frame_count: usize,
    /// Decoded bytes retained by the extension.
    pub bytes_held: usize,
    /// Elapsed time since capture started.
    pub duration_ms: u64,
    /// Absolute capture deadline while capture is active.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hard_expires_unix_ms: Option<u64>,
    /// Absolute memory-erasure deadline after capture stops.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retention_expires_unix_ms: Option<u64>,
    /// Why capture stopped, once it has.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stop_reason: Option<RecordingStopReason>,
    /// Bounded HTTP(S) document URLs encountered during capture.
    pub source_urls: Vec<String>,
    /// Whether the bounded set covers every captured document, embeds included.
    #[serde(default)]
    pub source_urls_complete: bool,
}

impl TryFrom<RecordingSummary> for physical::PhysicalRecordingSummary {
    type Error = UnknownVariant;

    fn try_from(summary: RecordingSummary) -> Result<Self, UnknownVariant> {
        Ok(Self {
            tab_id: summary.tab_id,
            state: summary.state.try_into()?,
            frame_count: summary.frame_count,
            bytes_held: summary.bytes_held,
            duration_ms: summary.duration_ms,
            hard_expires_unix_ms: summary.hard_expires_unix_ms,
            retention_expires_unix_ms: summary.retention_expires_unix_ms,
            stop_reason: summary.stop_reason.map(TryInto::try_into).transpose()?,
            source_urls: summary.source_urls,
            source_urls_complete: summary.source_urls_complete,
        })
    }
}

/// Content-free measurements of one encoded recording GIF.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Encoded {
    /// Frames kept in the animation after fidelity was traded to fit the budget.
    pub frame_count: usize,
    /// Frames the recording captured.
    pub captured_frame_count: usize,
    /// How long the animation plays.
    pub duration_ms: u64,
    /// Animation width in pixels.
    pub width: u32,
    /// Animation height in pixels.
    pub height: u32,
    /// Encoded GIF size.
    pub byte_count: usize,
}

impl From<Encoded> for physical::EncodedRecording {
    fn from(encoded: Encoded) -> Self {
        Self {
            frame_count: encoded.frame_count,
            captured_frame_count: encoded.captured_frame_count,
            duration_ms: encoded.duration_ms,
            width: encoded.width,
            height: encoded.height,
            byte_count: encoded.byte_count,
        }
    }
}

/// How the extension delivered an exported recording GIF.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "delivery", rename_all = "snake_case")]
pub enum Delivery {
    /// The extension attached the GIF to a page file input.
    Attached {
        /// The tab that received it.
        tab_id: u64,
    },
    /// The extension wrote the GIF through the browser's download mechanism.
    Downloaded,
    /// The GIF crossed once, for the service.
    Returned {
        /// Exact media type of the GIF.
        mime_type: String,
        /// Base64 GIF bytes.
        data: String,
    },
    /// A delivery this service does not know.
    #[serde(other)]
    Unknown,
}

impl TryFrom<Delivery> for physical::RecordingDelivery {
    type Error = UnknownVariant;

    fn try_from(delivery: Delivery) -> Result<Self, UnknownVariant> {
        match delivery {
            Delivery::Attached { tab_id } => Ok(Self::Attached { tab_id }),
            Delivery::Downloaded => Ok(Self::Downloaded),
            Delivery::Returned { mime_type, data } => Ok(Self::Returned { mime_type, data }),
            Delivery::Unknown => Err(UnknownVariant),
        }
    }
}

/// Content-free shape of one governed click, carried so its confirmation can be drawn.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ClickShape {
    /// How many clicks landed.
    pub clicks: u8,
    /// Which button produced them.
    pub button: String,
}

impl From<physical::ClickShape> for ClickShape {
    fn from(shape: physical::ClickShape) -> Self {
        Self {
            clicks: shape.clicks,
            button: shape.button,
        }
    }
}

/// Closed content-free presentation kinds.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PresentationKind {
    /// Operation began.
    Start,
    /// A target is being indicated.
    Target,
    /// Operation made progress.
    Progress,
    /// Operation completed.
    Completion,
    /// Authority denied work.
    Denial,
}

impl PresentationKind {
    /// Every presentation signal kind.
    pub const ALL: [Self; 5] = [
        Self::Start,
        Self::Target,
        Self::Progress,
        Self::Completion,
        Self::Denial,
    ];

    /// The wire word for this presentation kind.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Start => "start",
            Self::Target => "target",
            Self::Progress => "progress",
            Self::Completion => "completion",
            Self::Denial => "denial",
        }
    }
}

impl From<physical::PresentationKind> for PresentationKind {
    fn from(kind: physical::PresentationKind) -> Self {
        match kind {
            physical::PresentationKind::Start => Self::Start,
            physical::PresentationKind::Target => Self::Target,
            physical::PresentationKind::Progress => Self::Progress,
            physical::PresentationKind::Completion => Self::Completion,
            physical::PresentationKind::Denial => Self::Denial,
        }
    }
}

/// Established Ghostlight activity treatments the extension renders.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PresentationActivity {
    /// Deliberately no visual treatment.
    Quiet,
    /// Governed navigation.
    Navigate,
    /// Pointer activation.
    Click,
    /// Pointer hover.
    Hover,
    /// Pointer drag.
    Drag,
    /// Browser input typing.
    Type,
    /// Keyboard action.
    Key,
    /// Page scrolling.
    Scroll,
    /// Page reading or inspection.
    Read,
    /// Semantic find.
    Find,
    /// Screenshot capture.
    Screenshot,
    /// Visible zoom change.
    Zoom,
    /// Form field write.
    Fill,
    /// Local file upload.
    Upload,
    /// Page script evaluation.
    Script,
    /// Explicit waiting.
    Wait,
    /// Native browser dialog handling.
    Dialog,
}

impl PresentationActivity {
    /// Every presentation activity treatment.
    pub const ALL: [Self; 17] = [
        Self::Quiet,
        Self::Navigate,
        Self::Click,
        Self::Hover,
        Self::Drag,
        Self::Type,
        Self::Key,
        Self::Scroll,
        Self::Read,
        Self::Find,
        Self::Screenshot,
        Self::Zoom,
        Self::Fill,
        Self::Upload,
        Self::Script,
        Self::Wait,
        Self::Dialog,
    ];

    /// The wire word for this presentation activity.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Quiet => "quiet",
            Self::Navigate => "navigate",
            Self::Click => "click",
            Self::Hover => "hover",
            Self::Drag => "drag",
            Self::Type => "type",
            Self::Key => "key",
            Self::Scroll => "scroll",
            Self::Read => "read",
            Self::Find => "find",
            Self::Screenshot => "screenshot",
            Self::Zoom => "zoom",
            Self::Fill => "fill",
            Self::Upload => "upload",
            Self::Script => "script",
            Self::Wait => "wait",
            Self::Dialog => "dialog",
        }
    }
}

impl From<physical::PresentationActivity> for PresentationActivity {
    fn from(activity: physical::PresentationActivity) -> Self {
        match activity {
            physical::PresentationActivity::Quiet => Self::Quiet,
            physical::PresentationActivity::Navigate => Self::Navigate,
            physical::PresentationActivity::Click => Self::Click,
            physical::PresentationActivity::Hover => Self::Hover,
            physical::PresentationActivity::Drag => Self::Drag,
            physical::PresentationActivity::Type => Self::Type,
            physical::PresentationActivity::Key => Self::Key,
            physical::PresentationActivity::Scroll => Self::Scroll,
            physical::PresentationActivity::Read => Self::Read,
            physical::PresentationActivity::Find => Self::Find,
            physical::PresentationActivity::Screenshot => Self::Screenshot,
            physical::PresentationActivity::Zoom => Self::Zoom,
            physical::PresentationActivity::Fill => Self::Fill,
            physical::PresentationActivity::Upload => Self::Upload,
            physical::PresentationActivity::Script => Self::Script,
            physical::PresentationActivity::Wait => Self::Wait,
            physical::PresentationActivity::Dialog => Self::Dialog,
        }
    }
}
