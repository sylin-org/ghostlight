//! Ghostlight-authored refusal vocabulary, model codes, summaries, and recovery steps.

use serde::{Deserialize, Serialize};

use super::observed::Observed;
use super::workspace_reason::{
    held_tab_summary, ImageSize, StaleHelp, WorkspaceReason, LEAVE_HELD_TAB,
};
use super::{
    Outcome, HUMAN_PAUSE_DIRECTIVE, HUMAN_STOP_DIRECTIVE, OPEN_FIRST_TAB, READ_DIALOG_FIRST,
    SUMMARY_MAX_CHARS,
};
use crate::governance::ReasonCode;
use crate::intake::session::IntakeChannel;
use crate::language::document_refusal::{self, DocumentCause};
use crate::language::field_problem::{self, ControlRef, RejectedField};
use crate::language::page_refusal::{self, PageGesture, PageRefusal};
use crate::language::phrase::one_line_bounded;
use crate::language::{adapter, channel_switch, deployment, setup};
use crate::workspace::WorkspaceError;

/// Why Ghostlight's own control page is refused, after the address that was asked for.
///
/// The rule covers one origin, not the machine: a model testing a local server must not conclude
/// that every loopback address is closed, and no policy lifts this refusal (ADR-0199 amendment of
/// 2026-10-15).
const OWN_CONTROL_PAGE_REFUSED: &str =
    "Ghostlight's own control page and is never automated. Other ports on this computer are not affected.";

/// Maximum number of visible characters a sentence quotes from what a page script threw. The
/// whole description, as the browser bounded it, stays in [`super::EXCEPTION_FACT`].
pub(super) const SCRIPT_EXCEPTION_MAX_CHARS: usize = 500;

fn browser_choices(browsers: &[String]) -> String {
    match browsers {
        [] => "a supported Chromium".into(),
        [browser] => format!("a {browser}"),
        [first, second] => format!("a {first} or {second}"),
        [head @ .., last] => format!("a {}, or {last}", head.join(", ")),
    }
}

/// Why configured authority refused a job, in the words a person needs to act on it.
///
/// It groups the governance reason codes by the sentence each reads as ([`BlockedReason::of`]).
/// Durable history keeps this group, never the code.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlockedReason {
    /// Saving history is unavailable while policy requires it.
    AuditUnavailable,
    /// The host was not granted by every authority layer.
    Host,
    /// The host or scheme is independently protected.
    ProtectedHost,
    /// The address is Ghostlight's own control page on this computer.
    OwnWorkbench,
    /// The capability was not granted by every authority layer.
    Capability,
    /// Model-driven tab closure was refused.
    TabClose,
    /// Binary screenshot permission was refused.
    Screenshot,
    /// Configured policy could not be validated.
    InvalidAuthority,
    /// A runtime control is holding browser work.
    Hold,
    /// A runtime control ended the session.
    SessionEnded,
    /// Authority refused for a reason with no more specific wording.
    Unspecified,
}

#[cfg(test)]
impl BlockedReason {
    /// One governance reason code that reads as this group, for tests that build refusals.
    pub(crate) const fn code(self) -> ReasonCode {
        match self {
            Self::Host => ReasonCode::HostDenied,
            Self::ProtectedHost => ReasonCode::ProtectedHost,
            Self::OwnWorkbench => ReasonCode::OwnWorkbench,
            Self::Capability => ReasonCode::CapabilityDenied,
            Self::TabClose => ReasonCode::TabCloseDenied,
            Self::Screenshot => ReasonCode::ScreenshotDenied,
            Self::InvalidAuthority => ReasonCode::InvalidAuthority,
            Self::Hold => ReasonCode::RuntimeHold,
            Self::SessionEnded => ReasonCode::SessionEnded,
            Self::AuditUnavailable => ReasonCode::AuditUnavailable,
            Self::Unspecified => ReasonCode::InvalidRequest,
        }
    }
}

#[cfg(test)]
impl CheckFailure {
    /// The reason code of the decision a result with this check failure reports, for tests.
    pub(crate) const fn decision_code(self) -> ReasonCode {
        match self {
            Self::Blocked(reason) => reason.code(),
            _ => ReasonCode::Permitted,
        }
    }
}

impl BlockedReason {
    /// The sentence group a governance reason code reads as.
    #[must_use]
    pub const fn of(code: ReasonCode) -> Self {
        match code {
            ReasonCode::HostDenied => Self::Host,
            ReasonCode::ProtectedHost => Self::ProtectedHost,
            ReasonCode::OwnWorkbench => Self::OwnWorkbench,
            ReasonCode::CapabilityDenied => Self::Capability,
            ReasonCode::TabCloseDenied => Self::TabClose,
            ReasonCode::ScreenshotDenied => Self::Screenshot,
            ReasonCode::InvalidAuthority => Self::InvalidAuthority,
            ReasonCode::RuntimeHold => Self::Hold,
            ReasonCode::SessionEnded => Self::SessionEnded,
            ReasonCode::AuditUnavailable => Self::AuditUnavailable,
            ReasonCode::Permitted | ReasonCode::InvalidRequest | ReasonCode::ChannelDenied => {
                Self::Unspecified
            }
        }
    }
}

/// Whose policy layer refused a request, in the words its refusal names it by.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PolicyAuthor {
    /// The organization managing this computer.
    Organization,
    /// The person using this computer.
    User,
}

/// Closed product-language reason for a browser-readiness recovery failure.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BrowserRecoveryReason {
    /// No supported browser installation was found.
    BrowserAbsent,
    /// Starting the selected browser failed.
    LaunchFailed,
    /// Only an unsupported sandboxed package was found.
    SandboxedPackage,
    /// The selected browser does not have the Ghostlight extension.
    ExtensionAbsent,
    /// The native messaging registration cannot be used safely.
    NativeHostUnavailable,
    /// Another Ghostlight installation owns the native messaging registration.
    OwnedElsewhere,
    /// The selected adapter did not arrive within the bounded wait.
    HandshakeTimeout,
}

impl BrowserRecoveryReason {
    /// The reason's model code.
    #[must_use]
    pub const fn fact(self) -> &'static str {
        match self {
            Self::BrowserAbsent => "browser_absent",
            Self::LaunchFailed => "browser_launch_failed",
            Self::SandboxedPackage => "browser_sandboxed",
            Self::ExtensionAbsent => "browser_extension_absent",
            Self::NativeHostUnavailable => "native_host_unavailable",
            Self::OwnedElsewhere => "native_host_owned_elsewhere",
            Self::HandshakeTimeout => "browser_handshake_timeout",
        }
    }
}

/// Closed product-language reason the browser a call needed could not take it. In every case
/// nothing was sent, and the call waited first when there was evidence the browser was returning
/// (ADR-0196 Decision 12).
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BrowserUnavailableReason {
    /// The browser still holds a connection but did not answer within the wait.
    NotAnswering,
    /// The browser is not connected, and no other browser is.
    NotConnected,
    /// The browser is not connected, but a different browser is.
    WrongProfile,
    /// The browser connection stayed busy with other work.
    Busy,
}

impl BrowserUnavailableReason {
    /// The reason's model code.
    #[must_use]
    pub const fn fact(self) -> &'static str {
        match self {
            Self::NotAnswering => "browser_not_answering",
            Self::NotConnected => "browser_disconnected",
            Self::WrongProfile => "browser_wrong_profile",
            Self::Busy => "browser_busy",
        }
    }
}

/// Why the condition a caller asked Ghostlight to check after an applied action was not
/// confirmed.
///
/// The action already happened in every case. The cause only says why the check that was meant
/// to follow it did not confirm the page state the caller expected.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckFailure {
    /// The page was checked, and the expected condition did not hold.
    Unmet,
    /// A human control or configured authority refused the check.
    Blocked(BlockedReason),
    /// The caller cancelled before the check finished.
    Cancelled,
    /// The call ran out of time before the check finished.
    DeadlineExpired,
    /// The browser disconnected before the check finished.
    Disconnected,
    /// Ghostlight could not reach a browser to run the check.
    BrowserUnavailable,
    /// The page could not be read in full for the check: a document it needs could not be
    /// used, or an absence held only in the part that was read.
    DocumentUnavailable,
    /// The browser could not run the check or answered outside the contract.
    BrowserRefused,
}

/// The one recovery step when the extension and the service disagree about the bridge contract:
/// only the person can update the extension, and the way to do it now is the one the extension
/// itself is told ([`adapter::UPDATE_NOW`]).
fn update_extension_then_repeat() -> String {
    format!(
        "Ask the user to update Ghostlight in Browser (to update now, {}), then repeat the call.",
        adapter::UPDATE_NOW
    )
}

/// The one recovery step when the selected browser did not start or its adapter did not arrive.
/// It speaks to the model, which cannot open a browser for the person (ADR-0147 Decision 3).
pub(crate) const ASK_FOR_THAT_BROWSER: &str = "Ask the user to open a window of that browser with the Ghostlight extension installed, then repeat the call.";

/// Whether a refusal that sends the person to the browser also says where the extension comes
/// from.
///
/// While setup is incomplete and no browser profile holds the extension, an agent that only
/// asks the user to open a browser leaves them with nothing to open it for. Once the extension
/// is in some profile, or setup is complete, the refusal is the plain one.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum ExtensionAdvice {
    /// The extension is installed somewhere or setup is done; the refusal adds nothing.
    #[default]
    Plain,
    /// Setup is incomplete and no profile has the extension, so the refusal names the store
    /// listing and the Ghostlight window.
    AddFromStore,
}

impl ExtensionAdvice {
    /// The advice for the facts the executor read when it built the refusal.
    ///
    /// Both facts are read at the moment of the refusal, and the profile scan is only needed
    /// while setup is incomplete.
    #[must_use]
    pub const fn resolve(setup_complete: bool, extension_in_a_profile: bool) -> Self {
        if setup_complete || extension_in_a_profile {
            Self::Plain
        } else {
            Self::AddFromStore
        }
    }

    /// The one safe next step the advice adds, when it adds one.
    fn step(self) -> Option<String> {
        match self {
            Self::Plain => None,
            Self::AddFromStore => Some(format!(
                "Ask the user to add Ghostlight in Browser from {}, or to open the Ghostlight window on this computer for the setup steps, then repeat the call.",
                setup::STORE_LISTING_URL
            )),
        }
    }
}

/// The one recovery step after an action whose check did not confirm it.
///
/// A repeat may apply the action twice, so the step is to look first.
const CHECK_BEFORE_REPEATING: &str =
    "Check the page with browser_read or browser_inspect before repeating; the action already happened.";

/// Sentence for an applied action whose check never ran.
const CHECK_NOT_RUN: &str = "The expected condition was not checked";

/// What an unconfirmed action says when its check could not read the whole page. It covers a
/// check that could not run and an absence that held only where it was read, so it does not say
/// the condition failed.
const CHECK_UNPROVEN: &str =
    "The expected condition could not be confirmed because the page could not be read in full.";

/// Render why an applied action's requested check did not confirm it, then the action itself.
///
/// The failure leads, so a sentence cut short anywhere still says the check fell short. The
/// action sentence always follows, because the action really happened. Pause and Stop keep
/// their fixed directives first (ADR-0126).
fn unconfirmed_summary(action: &Outcome, cause: CheckFailure) -> String {
    let done = action.summary();
    match cause {
        CheckFailure::Unmet => {
            format!("The expected condition did not hold after the action. {done}")
        }
        CheckFailure::Blocked(BlockedReason::Hold) => {
            format!("{HUMAN_PAUSE_DIRECTIVE} {CHECK_NOT_RUN}. {done}")
        }
        CheckFailure::Blocked(BlockedReason::SessionEnded) => {
            format!("{HUMAN_STOP_DIRECTIVE} {CHECK_NOT_RUN}. {done}")
        }
        CheckFailure::Blocked(reason) => {
            format!("{CHECK_NOT_RUN}. {} {done}", blocked(reason, &None, &None))
        }
        CheckFailure::Cancelled => {
            format!("{CHECK_NOT_RUN} because the call was cancelled. {done}")
        }
        CheckFailure::DeadlineExpired => {
            format!("{CHECK_NOT_RUN} because the call ran out of time. {done}")
        }
        CheckFailure::Disconnected => {
            format!("{CHECK_NOT_RUN} because the browser disconnected. {done}")
        }
        CheckFailure::BrowserUnavailable => {
            format!("{CHECK_NOT_RUN} because Ghostlight could not reach the browser. {done}")
        }
        CheckFailure::DocumentUnavailable => {
            format!("{CHECK_UNPROVEN} {done}")
        }
        CheckFailure::BrowserRefused => {
            format!("{CHECK_NOT_RUN} because the browser could not run the check. {done}")
        }
    }
}

/// Recovery for a refusal of configured authority, by the sentence group of its code.
fn blocked_next_steps(reason: BlockedReason) -> Vec<String> {
    match reason {
        // Policy is the one thing the caller can ask about. The human controls are pinned
        // step-free by ADR-0126, a storage outage recovers by itself, and an unreadable policy
        // has nothing to explain.
        BlockedReason::Host
        | BlockedReason::ProtectedHost
        | BlockedReason::Capability
        | BlockedReason::TabClose
        | BlockedReason::Screenshot
        | BlockedReason::Unspecified => {
            vec!["Call policy_explain to see what this session may do.".into()]
        }
        // No policy lifts it, and the sentence already says other ports are open.
        BlockedReason::OwnWorkbench
        | BlockedReason::AuditUnavailable
        | BlockedReason::InvalidAuthority
        | BlockedReason::Hold
        | BlockedReason::SessionEnded => vec![],
    }
}

/// Recovery for an applied action whose check did not confirm it.
///
/// Human controls and the history requirement stay step-free, as their own refusals are. A
/// policy refusal points to the policy. Everything else says to look before repeating.
fn unconfirmed_next_steps(cause: CheckFailure) -> Vec<String> {
    match cause {
        CheckFailure::Blocked(
            BlockedReason::Hold
            | BlockedReason::SessionEnded
            | BlockedReason::AuditUnavailable
            | BlockedReason::InvalidAuthority,
        ) => vec![],
        CheckFailure::Blocked(reason) => blocked_next_steps(reason),
        CheckFailure::Unmet
        | CheckFailure::Cancelled
        | CheckFailure::DeadlineExpired
        | CheckFailure::Disconnected
        | CheckFailure::BrowserUnavailable
        | CheckFailure::DocumentUnavailable
        | CheckFailure::BrowserRefused => vec![CHECK_BEFORE_REPEATING.into()],
    }
}

/// Who cancelled a call: the agent that sent it, or the end of its session or of Ghostlight.
///
/// A call's cancellation records its first cause and keeps it, so a later cancel never rewrites
/// who stopped the call.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CancelCause {
    /// The agent cancelled the call (`notifications/cancelled`).
    Client,
    /// The agent's session ended while the call waited or ran: its connection closed.
    SessionEnded,
    /// Ghostlight quit while the call waited or ran, or before it was admitted, for this reason.
    Quit(QuitCause),
}

/// Why Ghostlight was ending when it cancelled a call. It decides whether repeating the call
/// helps: the edge reconnects after a quit, a replacement or a reason this build does not know,
/// and leaves after an uninstall or the end of the person's sign-in session.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum QuitCause {
    /// The person quit Ghostlight. The next call starts it again.
    Quit,
    /// A newer Ghostlight is taking over, and it serves the next call.
    Replace,
    /// Ghostlight is being removed, so nothing answers a repeated call.
    Uninstall,
    /// The person's sign-in session on this computer is ending, so nothing answers a repeated
    /// call.
    SignOut,
    /// No stream of any role was open for the idle limit. The next call starts Ghostlight again.
    Idle,
    /// The quit named a reason this build does not know. The edge reconnects, as after a quit.
    Unknown,
}

impl QuitCause {
    /// Every cause, for tests that cover each.
    pub const ALL: [Self; 6] = [
        Self::Quit,
        Self::Replace,
        Self::Uninstall,
        Self::SignOut,
        Self::Idle,
        Self::Unknown,
    ];

    /// Whether a Ghostlight answers the same call repeated in a moment.
    #[must_use]
    pub const fn repeat_helps(self) -> bool {
        matches!(
            self,
            Self::Quit | Self::Replace | Self::Idle | Self::Unknown
        )
    }
}

/// The step of work that never started because Ghostlight was ending, when a Ghostlight answers
/// the call repeated in a moment.
pub(crate) const REPEAT_IN_A_MOMENT: &str = "Try the call again in a moment.";

/// The step that moves a session whose browser left to one of several connected browsers: among
/// several, naming one is the only thing that moves it (W-D5).
pub(crate) const MOVE_TO_CONNECTED_BROWSER: &str = "To work in one of the connected browsers instead, call browser_tabs with action list, then browser_navigate with new_tab true and that browser.";

/// What kind of refusal the browser answered a job with.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PrimitiveCause {
    /// The browser refused the job in words of its own.
    Refused,
    /// Another debugger, such as the browser's developer tools, holds the tab.
    DebuggerUnavailable,
    /// The browser ended Ghostlight's control of the tab before the job ran.
    SessionLost,
    /// The page's answer was larger than one message from the browser can carry.
    AnswerTooLarge,
}

impl PrimitiveCause {
    /// The cause's model code.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Refused => "browser_primitive_failed",
            Self::DebuggerUnavailable => "debugger_unavailable",
            Self::SessionLost => "session_lost",
            Self::AnswerTooLarge => "answer_too_large",
        }
    }
}

/// What kept the files of an upload from being prepared.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FileProblem {
    /// A path could not be opened or read for its size.
    Unavailable,
    /// A path names something that is not a file.
    NotAFile,
    /// One file is over the upload ceiling.
    FileTooLarge,
    /// The files together are over the upload ceiling.
    UploadTooLarge,
    /// A file could not be read to its end.
    ReadFailed,
    /// A file changed while it was read.
    Changed,
    /// A path has no usable file name.
    InvalidName,
    /// An inline file's data is not standard base64.
    NotBase64,
    /// The captured image the call named is stale or belongs to another tab.
    StaleCapture,
}

impl FileProblem {
    /// The problem's model code.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Unavailable => "file_unavailable",
            Self::NotAFile => "not_a_file",
            Self::FileTooLarge => "file_too_large",
            Self::UploadTooLarge => "upload_too_large",
            Self::ReadFailed => "file_read_failed",
            Self::Changed => "file_changed",
            Self::InvalidName => "invalid_file_name",
            Self::NotBase64 => "inline_file_not_base64",
            Self::StaleCapture => "capture_stale",
        }
    }
}

/// The `reason` fact of a refusal because this session already works in another browser.
pub const BROWSER_PINNED_FACT: &str = "browser_pinned";

/// Why a browser job did not complete in Ghostlight's product language.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Refusal {
    /// The bounded admission queue could not accept another request.
    Capacity,
    /// Model-facing input did not match the catalog.
    InvalidRequest,
    /// Cancellation won before workspace admission.
    CancelledBeforeStart { by: CancelCause },
    /// The invocation deadline expired before workspace admission.
    DeadlineBeforeStart,
    /// Configured authority blocked the job.
    ///
    /// The host is present whenever the refused work named one. It is the same deliberate
    /// exception the audit already makes for a governed host: it answers "where was the agent
    /// trying to go", and the identifying detail of a URL lives after it.
    ///
    /// The origin is the address as the caller wrote it, scheme and port included, and never a
    /// path, query or fragment. Only the refusal of Ghostlight's own control page says it,
    /// because the rest of that sentence is about which port is refused. The observed facts and
    /// the audit summary never carry it: they keep the host alone.
    AuthorityBlocked {
        /// The governance reason code, the refusal's model code.
        code: ReasonCode,
        host: Option<String>,
        origin: Option<String>,
    },
    /// A policy's switch turned off the channel the request arrived on, so nothing ran
    /// (ADR-0202 Decision 22a). The connection stays open, so the caller hears why.
    ChannelOff {
        /// The channel the request's connection declared.
        channel: IntakeChannel,
        /// Whose layer turned it off.
        author: PolicyAuthor,
    },
    /// The browser-local physical safety setting refused the action.
    LocalInterlock,
    /// Credential input requires the caller to acknowledge the user's explicit instruction. It
    /// names the control that asked.
    CredentialAuthorization { control: ControlRef },
    /// The browser returned a receipt outside the negotiated contract.
    IncompatibleReceipt,
    /// The browser adapter predates the physical command meaning the service requires.
    BrowserAdapterOutdated,
    /// The job ran out of time.
    DeadlineExpired {
        /// True when the deadline fired before any dispatch could happen.
        before_dispatch: bool,
        /// True when the call's own `timeout_ms` set this deadline and is still below the
        /// maximum, so raising it is advice the decoder will take. A call already at the maximum,
        /// and one whose deadline an edge supplied, never get that advice.
        timeout_adjustable: bool,
    },
    /// The browser answered the job with its own bounded refusal.
    BrowserPrimitive {
        /// The browser's own words; never retained.
        detail: String,
        /// What kind of refusal the browser's answer was.
        cause: PrimitiveCause,
    },
    /// The page refused the call's control before acting on it, so nothing happened.
    PageRefused {
        /// Why the page refused the control.
        refusal: PageRefusal,
        /// What the call would have done to it.
        gesture: PageGesture,
    },
    /// A form fill was applied, but the page changed some fields back before the values settled.
    FieldsReverted {
        /// How many of the call's fields held their values.
        set: usize,
        /// Every field the page changed, with what it holds now.
        reverted: Vec<RejectedField>,
    },
    /// A form fill was refused before any edit because fields cannot take their values.
    FieldValuesRejected {
        /// Every field the page refused, with what would succeed.
        fields: Vec<RejectedField>,
        /// How many fields the call asked to fill.
        total: usize,
    },
    /// A document the work needs could not be used, for the cause the raising site named.
    DocumentUnavailable { cause: DocumentCause },
    /// The job was cancelled after it started but before any browser command was sent.
    ///
    /// The cause is absent when the browser reported the cancellation and the call's own
    /// cancellation was never requested.
    CancelledBeforeDispatch { by: Option<CancelCause> },
    /// The browser this session works in could not take the call, so nothing was sent.
    BrowserUnavailable { reason: BrowserUnavailableReason },
    /// Ghostlight and the browser extension disagree about the bridge contract: a protocol,
    /// authentication, or incompatible-version failure. The disagreement can surface in the
    /// browser's answer to a request it already received, so this says nothing about whether the
    /// request was sent.
    BrowserContract,
    /// Several browsers are connected and the call did not say which one it meant.
    BrowserAmbiguous,
    /// The named browser is not connected.
    BrowserUnknown,
    /// This session already works in a different browser.
    BrowserPinned,
    /// Startup is left to the person: the posture is manual, or more than one browser could
    /// serve and none of them is a usable browser that last connected.
    BrowserStartupManual {
        browsers: Vec<String>,
        /// Whether the person also needs to hear where the extension comes from.
        extension: ExtensionAdvice,
    },
    /// Automatic readiness recovery failed before any browser effect.
    BrowserRecoveryFailed {
        reason: BrowserRecoveryReason,
        /// Whether the person also needs to hear where the extension comes from. It only
        /// changes the advice for [`BrowserRecoveryReason::HandshakeTimeout`]: a browser
        /// Ghostlight started whose adapter never arrived is, while no profile has the extension,
        /// a browser without it. [`BrowserRecoveryReason::ExtensionAbsent`] always names the
        /// store.
        extension: ExtensionAdvice,
    },
    /// The connection was lost after dispatch, before a completion receipt.
    ConnectionLost,
    /// Cancellation arrived after dispatch, before a completion receipt.
    ///
    /// The cause is absent when the browser reported the cancellation and the call's own
    /// cancellation was never requested.
    CancelledAfterDispatch { by: Option<CancelCause> },
    /// A dispatched effect cannot be determined.
    EffectUnknown,
    /// The page threw while running the script the call sent. The script may have acted before
    /// it threw, so the effect is unknown, but the browser said what was thrown: `exception` is
    /// the page's own description. Durable history keeps only that a script threw.
    ScriptThrew { exception: String },
    /// A denied new-tab landing has an unknown final state.
    LandingDeniedUnknown {
        /// The governance reason code that denied the landing, the refusal's model code.
        code: ReasonCode,
    },
    /// The selected workspace resource is unusable.
    WorkspaceUnusable { reason: WorkspaceReason },
    /// The selected tab shows a page governance refused, on `host` when its address has one
    /// (ADR-0203 Decisions 2.4 and 5.5).
    ///
    /// The host is for the model and the audit's observed host. The closed audit facts keep the
    /// workspace cause `tab_held` alone, as audit v2 has always written it.
    TabHeld { host: Option<String> },
    /// Explicit local files could not be prepared safely.
    FilesUnreadable {
        /// What kept the files from being prepared.
        problem: FileProblem,
    },
    /// A screenshot exceeded the result bound.
    CaptureTooLarge,
    /// A capture of a tab its window is not showing: the browser does not draw it.
    TabNotShowing,
    /// No JavaScript dialog was visible.
    NoDialogVisible,
    /// A JavaScript dialog blocks the page, so the browser could not take the work.
    DialogOpen,
    /// Back (or forward) found no earlier (or later) page in the tab's history, so nothing was
    /// sent.
    NoHistoryEntry { forward: bool },
    /// This session has no recording to act on.
    RecordingUnavailable,
    /// This session already holds a recording, so another cannot start.
    RecordingHeld,
    /// Retained recording frames could not produce a bounded GIF.
    RecordingExportFailed,
    /// The page did not take a saved replay at the target the call named; the recording is kept.
    RecordingNotAttached,
    /// The action was applied, but the condition the caller asked to check was not confirmed.
    ///
    /// The job did complete its effect. What it could not do is confirm the expected page state
    /// afterward, so the account names both the action and why the check fell short.
    ActionUnconfirmed {
        /// The applied action, in its own words.
        action: Box<Outcome>,
        /// Why the check did not confirm it.
        cause: CheckFailure,
        /// The reason code of the decision the result reports: the refusing one when governance
        /// refused the check, which is then the refusal's model code.
        code: ReasonCode,
    },
}

/// The model code of a call cancelled before the browser confirmed anything.
const CANCELLED_CODE: &str = "cancelled";
/// The model code of a call whose deadline passed.
const DEADLINE_CODE: &str = "deadline";
/// The model code of a call whose page access could not be verified.
const DOCUMENT_UNAVAILABLE_CODE: &str = "document_unavailable";
/// The model code of a disagreement about the bridge contract.
const BROWSER_CONTRACT_CODE: &str = "browser_contract_failed";
/// The model code of a dispatched effect that cannot be determined.
const EFFECT_UNKNOWN_CODE: &str = "browser_effect_unknown";
/// The model code of a page script that threw: its effect is unknown, and what it threw is known.
pub(super) const SCRIPT_THREW_CODE: &str = "script_threw";

impl Refusal {
    /// The refusal's closed model code: the `reason` fact its result carries (ADR-0203 Decision
    /// 5.1). It is distinct from the tag durable history keeps, which `audit()` writes.
    #[must_use]
    pub fn reason(&self) -> &'static str {
        match self {
            Self::Capacity => "capacity",
            Self::InvalidRequest => "invalid_input",
            Self::CancelledBeforeStart { .. } | Self::CancelledBeforeDispatch { .. } => {
                CANCELLED_CODE
            }
            Self::DeadlineBeforeStart | Self::DeadlineExpired { .. } => DEADLINE_CODE,
            Self::AuthorityBlocked { code, .. } | Self::LandingDeniedUnknown { code } => {
                code.as_str()
            }
            Self::ChannelOff { .. } => ReasonCode::ChannelDenied.as_str(),
            Self::LocalInterlock => "browser_local_interlock",
            Self::CredentialAuthorization { .. } => "credential_authorization_required",
            Self::IncompatibleReceipt => "incompatible_browser_receipt",
            Self::BrowserAdapterOutdated | Self::BrowserContract => BROWSER_CONTRACT_CODE,
            Self::BrowserPrimitive { cause, .. } => cause.as_str(),
            Self::PageRefused { refusal, .. } => refusal.as_str(),
            Self::FieldsReverted { .. } => field_problem::REVERTED_REASON,
            Self::FieldValuesRejected { .. } => field_problem::REJECTED_REASON,
            Self::DocumentUnavailable { .. } => DOCUMENT_UNAVAILABLE_CODE,
            Self::BrowserUnavailable { reason } => reason.fact(),
            Self::BrowserAmbiguous => "browser_ambiguous",
            Self::BrowserUnknown => "browser_unknown",
            Self::BrowserPinned => BROWSER_PINNED_FACT,
            Self::BrowserStartupManual { .. } => "browser_startup_manual",
            Self::BrowserRecoveryFailed { reason, .. } => reason.fact(),
            Self::ConnectionLost | Self::CancelledAfterDispatch { .. } | Self::EffectUnknown => {
                EFFECT_UNKNOWN_CODE
            }
            Self::ScriptThrew { .. } => SCRIPT_THREW_CODE,
            Self::WorkspaceUnusable { reason } => reason.as_fact(),
            Self::TabHeld { .. } => WorkspaceReason::TabHeld.as_fact(),
            Self::FilesUnreadable { problem } => problem.as_str(),
            Self::CaptureTooLarge => "screenshot_too_large",
            Self::TabNotShowing => "tab_not_showing",
            Self::NoDialogVisible => "no_dialog_visible",
            Self::DialogOpen => "dialog_open",
            Self::NoHistoryEntry { .. } => "no_history_entry",
            Self::RecordingUnavailable => "not_found",
            Self::RecordingHeld => "held",
            Self::RecordingExportFailed => "recording_export_failed",
            Self::RecordingNotAttached => "recording_not_attached",
            Self::ActionUnconfirmed { cause, code, .. } => match cause {
                CheckFailure::Unmet => "expectation_unmet",
                CheckFailure::Blocked(_) => code.as_str(),
                CheckFailure::Cancelled => CANCELLED_CODE,
                CheckFailure::DeadlineExpired => DEADLINE_CODE,
                CheckFailure::Disconnected => BrowserUnavailableReason::NotConnected.fact(),
                CheckFailure::BrowserUnavailable => "browser_unavailable",
                CheckFailure::DocumentUnavailable => DOCUMENT_UNAVAILABLE_CODE,
                CheckFailure::BrowserRefused => "browser_refused",
            },
        }
    }

    /// Render the bounded Ghostlight-authored account of the refusal.
    #[must_use]
    pub fn summary(&self) -> String {
        match self {
            Self::Capacity => "The work queue is full. This request was not started.",
            Self::InvalidRequest => "The call does not match the Ghostlight catalog.",
            Self::CancelledBeforeStart { by } => match by {
                CancelCause::Client => "The agent cancelled the browser job before it started.",
                CancelCause::SessionEnded => {
                    "The agent's session ended before the browser job started."
                }
                CancelCause::Quit(_) => "Ghostlight quit before the browser job started.",
            },
            Self::DeadlineBeforeStart => {
                "The browser job deadline expired while waiting for the workspace."
            }
            Self::AuthorityBlocked { code, host, origin } => {
                return blocked(BlockedReason::of(*code), host, origin)
            }
            Self::ChannelOff { channel, author } => return channel_off(*channel, *author),
            Self::LocalInterlock => {
                "Kept the tab open: Preserve Ghostlight tabs is on. To let agents close tabs, turn it off in the Ghostlight in Browser settings."
            }
            Self::CredentialAuthorization { control } => {
                return format!("Nothing was typed. {} is credential-class.", control.phrase());
            }
            Self::IncompatibleReceipt => {
                "The browser answered in a form Ghostlight does not recognize."
            }
            Self::BrowserAdapterOutdated => {
                "This browser command needs a newer Ghostlight extension."
            }
            Self::BrowserPrimitive {
                detail,
                cause: PrimitiveCause::Refused,
            } => {
                return format!("The browser refused this job: {detail}.");
            }
            Self::BrowserPrimitive {
                cause: PrimitiveCause::DebuggerUnavailable,
                ..
            } => "The browser would not let Ghostlight control this tab: another debugger holds it.",
            Self::BrowserPrimitive {
                cause: PrimitiveCause::SessionLost,
                ..
            } => "The browser ended Ghostlight's control of this tab before the job ran.",
            Self::BrowserPrimitive {
                cause: PrimitiveCause::AnswerTooLarge,
                ..
            } => "The page's answer was too large for the browser to send back in one message.",
            Self::PageRefused { refusal, gesture } => {
                return page_refusal::summary(*refusal, *gesture);
            }
            Self::FieldValuesRejected { fields, total } => {
                return field_problem::rejected_summary(fields, *total, SUMMARY_MAX_CHARS);
            }
            Self::FieldsReverted { set, reverted } => {
                return field_problem::reverted_summary(*set, reverted, SUMMARY_MAX_CHARS);
            }
            Self::DocumentUnavailable { cause } => document_refusal::summary(*cause),
            Self::DeadlineExpired {
                before_dispatch, ..
            } => {
                if *before_dispatch {
                    "The job ran out of time before anything changed in the browser."
                } else {
                    "The job ran out of time before the browser confirmed what the sent command did."
                }
            }
            Self::CancelledBeforeDispatch { by } => match by {
                None => "Cancelled before anything reached the browser.",
                Some(CancelCause::Client) => {
                    "The agent cancelled before anything reached the browser."
                }
                Some(CancelCause::SessionEnded) => {
                    "The agent's session ended before anything reached the browser."
                }
                Some(CancelCause::Quit(_)) => "Ghostlight quit before anything reached the browser.",
            },
            Self::BrowserUnavailable { reason } => match reason {
                BrowserUnavailableReason::NotAnswering => {
                    "The browser this session works in stopped answering. Nothing was sent."
                }
                BrowserUnavailableReason::NotConnected => {
                    "The browser this session works in is not connected. Nothing was sent."
                }
                BrowserUnavailableReason::WrongProfile => {
                    "This session works in a browser that is not connected, and more than one other browser is. Nothing was sent."
                }
                BrowserUnavailableReason::Busy => {
                    "The browser connection was busy, so nothing was sent."
                }
            },
            Self::BrowserContract => {
                "Ghostlight and the browser extension do not agree on this request."
            }
            Self::BrowserAmbiguous => {
                "More than one browser is connected, so there is no single place to open this."
            }
            Self::BrowserUnknown => "That browser is not connected.",
            Self::BrowserPinned => "This session is already working in a different browser.",
            Self::BrowserStartupManual { browsers, .. } => {
                let choices = browser_choices(browsers);
                return format!(
                    "No browser is connected. Ask the user to open {choices} browser window with the Ghostlight extension installed, then repeat the call."
                );
            }
            Self::BrowserRecoveryFailed { reason, .. } => match reason {
                BrowserRecoveryReason::BrowserAbsent => {
                    "No supported Chromium browser is installed."
                }
                BrowserRecoveryReason::LaunchFailed => {
                    "Ghostlight could not start the selected browser."
                }
                BrowserRecoveryReason::SandboxedPackage => {
                    "The installed browser is sandboxed, so it cannot connect to Ghostlight."
                }
                BrowserRecoveryReason::ExtensionAbsent => {
                    "The selected browser does not have the Ghostlight extension installed and turned on."
                }
                BrowserRecoveryReason::NativeHostUnavailable => {
                    "The browser cannot use Ghostlight's native messaging registration."
                }
                BrowserRecoveryReason::OwnedElsewhere => {
                    "Another Ghostlight installation owns the browser registration."
                }
                BrowserRecoveryReason::HandshakeTimeout => {
                    "The Ghostlight adapter did not connect in time after the browser started."
                }
            },
            Self::ConnectionLost => "Connection lost before the browser confirmed completion.",
            Self::EffectUnknown | Self::CancelledAfterDispatch { by: None } => "The browser never confirmed what the sent command did.",
            Self::ScriptThrew { exception } => return script_threw_summary(exception),
            Self::CancelledAfterDispatch { by: Some(CancelCause::Client) } => {
                "The agent cancelled before the browser confirmed what the sent command did."
            }
            Self::CancelledAfterDispatch { by: Some(CancelCause::SessionEnded) } => {
                "The agent's session ended before the browser confirmed what the sent command did."
            }
            Self::CancelledAfterDispatch { by: Some(CancelCause::Quit(_)) } => {
                "Ghostlight quit before the browser confirmed what the sent command did."
            }
            Self::LandingDeniedUnknown { .. } => {
                "The new tab's final state is unknown after its landing was blocked."
            }
            Self::WorkspaceUnusable { reason } => return reason.summary(),
            Self::TabHeld { host } => return held_tab_summary(host.as_deref()),
            Self::FilesUnreadable { problem } => return files_unreadable_summary(*problem),
            Self::CaptureTooLarge => "The screenshot was too large to return.",
            Self::TabNotShowing => {
                "Nothing was captured: another tab is showing in this tab's window, and the browser draws only the tab it shows."
            }
            Self::NoDialogVisible => "No JavaScript dialog is currently visible.",
            Self::DialogOpen => "A JavaScript dialog is open on this page, so nothing was sent.",
            Self::NoHistoryEntry { forward: false } => {
                "This tab has no earlier page in its history, so nothing was sent."
            }
            Self::NoHistoryEntry { forward: true } => {
                "This tab has no later page in its history, so nothing was sent."
            }
            Self::RecordingUnavailable => "This session has no recording.",
            Self::RecordingHeld => "This session already has a recording.",
            Self::RecordingExportFailed => "The recording could not be turned into a replay.",
            Self::RecordingNotAttached => {
                "The page did not take the replay at that target, so nothing was attached; the recording is kept."
            }
            Self::ActionUnconfirmed { action, cause, .. } => {
                return unconfirmed_summary(action, *cause);
            }
        }
        .into()
    }

    /// Render at most two safe contextual recovery actions for this refusal.
    #[must_use]
    pub fn next_steps(&self) -> Vec<String> {
        match self {
            Self::InvalidRequest => {
                vec!["Match the call to the advertised schema; the invalid_input detail states exactly what to change.".into()]
            }
            Self::Capacity | Self::DeadlineBeforeStart => vec![
                "Repeat the call when the current Ghostlight action has finished.".into(),
            ],
            Self::CancelledBeforeStart {
                by: CancelCause::Quit(quit),
            } if quit.repeat_helps() => vec![REPEAT_IN_A_MOMENT.into()],
            Self::AuthorityBlocked { code, .. } => blocked_next_steps(BlockedReason::of(*code)),
            Self::LocalInterlock => vec![
                "The tab stays open because the user chose to keep Ghostlight's tabs; continue without closing it."
                    .into(),
            ],
            Self::CredentialAuthorization { .. } => vec![
                "If the user explicitly authorized it, repeat with user_authorized_credentials true; otherwise ask the user to type it."
                    .into(),
            ],
            // The extension and the service disagree about the bridge contract, whichever side
            // noticed it; only the person can reload or update the extension.
            Self::IncompatibleReceipt | Self::BrowserAdapterOutdated | Self::BrowserContract => {
                vec![update_extension_then_repeat()]
            }
            // Only several connected browsers reach this: a session whose browser left moves to
            // the only one connected by itself, and among several the agent names one (W-D5;
            // ADR-0196 Decision 12 amendment, 2026-11-13).
            Self::BrowserUnavailable {
                reason: BrowserUnavailableReason::WrongProfile,
            } => vec![
                "Ask the user to reopen the browser this session started in, then repeat the call.".into(),
                MOVE_TO_CONNECTED_BROWSER.into(),
            ],
            Self::BrowserUnavailable { reason } => vec![match reason {
                BrowserUnavailableReason::NotAnswering => {
                    "Check that the browser window is open and responsive, then repeat the call."
                }
                BrowserUnavailableReason::NotConnected => {
                    "Ask the user to reopen that browser, then repeat the call."
                }
                BrowserUnavailableReason::Busy | BrowserUnavailableReason::WrongProfile => {
                    "Repeat the call."
                }
            }
            .into()],
            Self::BrowserPrimitive {
                cause: PrimitiveCause::Refused,
                ..
            } => vec![
                "Read the browser's stated reason, adjust the call or the page, then repeat."
                    .into(),
            ],
            Self::BrowserPrimitive {
                cause: PrimitiveCause::DebuggerUnavailable,
                ..
            } => vec![
                "Ask the user to close the browser's developer tools for this tab, then repeat the call."
                    .into(),
            ],
            Self::BrowserPrimitive {
                cause: PrimitiveCause::SessionLost,
                ..
            } => vec!["Repeat the call; Ghostlight takes control of the tab again.".into()],
            Self::BrowserPrimitive {
                cause: PrimitiveCause::AnswerTooLarge,
                ..
            } => vec![
                "Ask for less: lower max_chars, max_items or max_results, or read one target."
                    .into(),
            ],
            Self::PageRefused { refusal, .. } => page_refusal::next_steps(*refusal),
            Self::FieldValuesRejected { fields, .. } => field_problem::rejected_next_steps(fields),
            Self::FieldsReverted { reverted, .. } => field_problem::rejected_next_steps(reverted),
            Self::DocumentUnavailable { cause } => document_refusal::next_steps(*cause),
            // Only advice the decoder will take: timeout_ms never grows past its maximum. After
            // dispatch the first job is learning whether the action already happened.
            Self::DeadlineExpired {
                before_dispatch: false,
                ..
            } => vec![
                "Check the page with browser_read or browser_screenshot before repeating; the action may already have happened."
                    .into(),
            ],
            Self::DeadlineExpired {
                before_dispatch: true,
                timeout_adjustable: true,
            } => vec![
                "Repeat with a longer timeout_ms when the page genuinely needs more time."
                    .into(),
            ],
            Self::DeadlineExpired {
                before_dispatch: true,
                timeout_adjustable: false,
            } => vec![
                "Repeat the call; if the page is very large, narrow it first (a target, a smaller max_chars, or a smaller inspect scope)."
                    .into(),
            ],
            Self::BrowserAmbiguous | Self::BrowserUnknown => vec![
                "Call browser_tabs with action list to see the connected browsers.".into(),
                "Repeat the call with the browser handle you want it to open in.".into(),
            ],
            Self::BrowserPinned => vec![
                "Omit browser to continue in the browser this session already works in.".into(),
            ],
            Self::BrowserStartupManual { extension, .. } => extension.step().into_iter().collect(),
            Self::BrowserRecoveryFailed { reason, extension } => match reason {
                BrowserRecoveryReason::BrowserAbsent => vec![format!(
                    "{}, then run ghostlight install.",
                    deployment::install_a_native_browser()
                )],
                BrowserRecoveryReason::SandboxedPackage => vec![
                    "Install a supported native browser package; Snap and Flatpak browsers cannot start a native messaging host."
                        .into(),
                ],
                BrowserRecoveryReason::NativeHostUnavailable => {
                    vec!["Run ghostlight doctor, then repair the named browser registration.".into()]
                }
                BrowserRecoveryReason::OwnedElsewhere => vec![
                    "Ask the user to run ghostlight install from the Ghostlight installation that should own the browsers, then repeat the call."
                        .into(),
                ],
                // No profile of the started browser holds the extension turned on: it is missing or
                // turned off, and either way the person adds it or turns it on (S-D7).
                BrowserRecoveryReason::ExtensionAbsent => vec![format!(
                    "Ask the user to add or turn on Ghostlight in Browser from {}, or to open the Ghostlight window on this computer for the setup steps, then repeat the call.",
                    setup::STORE_LISTING_URL
                )],
                BrowserRecoveryReason::HandshakeTimeout => vec![extension.step().unwrap_or_else(|| {
                    ASK_FOR_THAT_BROWSER.into()
                })],
                BrowserRecoveryReason::LaunchFailed => vec![ASK_FOR_THAT_BROWSER.into()],
            },
            Self::WorkspaceUnusable { reason } => reason.next_steps(),
            Self::TabHeld { .. } => vec![LEAVE_HELD_TAB.into()],
            Self::FilesUnreadable { problem } => files_unreadable_next_steps(*problem),
            Self::TabNotShowing => vec![
                "Call browser_tabs with action focus for this tab, then repeat the screenshot; browser_read and browser_inspect read the page without it."
                    .into(),
            ],
            Self::CaptureTooLarge => vec![
                "Capture the viewport or a smaller region instead of the full page.".into(),
            ],
            Self::DialogOpen => vec![READ_DIALOG_FIRST.into()],
            Self::NoHistoryEntry { .. } => vec![OPEN_FIRST_TAB.into()],
            Self::RecordingUnavailable => vec![
                "Call browser_record with action start to begin a recording.".into(),
            ],
            Self::RecordingHeld => vec![
                "Call browser_record with action save or discard to finish the current recording, then start again."
                    .into(),
            ],
            Self::RecordingExportFailed => vec![
                "Inspect recording status, then discard it or start a shorter recording."
                    .into(),
            ],
            Self::RecordingNotAttached => vec!["Save again with target set to a file input that takes images (browser_inspect lists inputs of type file), or with download true.".into()],
            Self::EffectUnknown | Self::ConnectionLost | Self::CancelledAfterDispatch { .. } => vec![
                "If a JavaScript dialog may be open on the page, handle it with browser_dialog; handling checks the page directly."
                    .into(),
                "Then observe the page with browser_read or browser_inspect to learn what happened."
                    .into(),
            ],
            Self::ScriptThrew { .. } => vec![
                "Check what the script changed with browser_read or browser_inspect before you run it again."
                    .into(),
            ],
            Self::ActionUnconfirmed { cause, .. } => unconfirmed_next_steps(*cause),
            _ => vec![],
        }
    }

    /// Project the content-free facts named by this refusal into the audit vocabulary.
    #[must_use]
    pub fn observed(&self) -> Observed {
        match self {
            Self::AuthorityBlocked { host, .. } | Self::TabHeld { host } => Observed {
                host: host.clone(),
                ..Observed::default()
            },
            // The action happened, so its measurements stand beside the sentence that names it.
            Self::ActionUnconfirmed { action, .. } => action.observed(),
            _ => Observed::default(),
        }
    }
}

/// The refusal that says what is true of a workspace error, and the `reason` fact word that names
/// it in the result.
///
/// A held tab names the host of the page that held it. A tab of another browser than the one the
/// session works in is the session's browser binding, so it is refused as the browser choice is.
/// Every other error is an unusable workspace resource, for its own reason.
#[must_use]
pub fn workspace_refusal(error: WorkspaceError) -> Refusal {
    let reason = match error {
        WorkspaceError::Held(hold) => return Refusal::TabHeld { host: hold.host() },
        WorkspaceError::BrowserPinned => return Refusal::BrowserPinned,
        WorkspaceError::NoTab => WorkspaceReason::NoTab,
        WorkspaceError::AmbiguousTab => WorkspaceReason::AmbiguousTab,
        WorkspaceError::StaleTab => WorkspaceReason::TabUnavailable,
        WorkspaceError::PageChanged => WorkspaceReason::PageChanged,
        WorkspaceError::StaleTarget { reason } => WorkspaceReason::StaleTarget {
            reason,
            help: StaleHelp::None,
        },
        WorkspaceError::StaleView => WorkspaceReason::StaleView,
        WorkspaceError::HandleOnOtherTab { tab } => {
            WorkspaceReason::HandleOnOtherTab(Some(tab.as_str().to_owned()))
        }
        WorkspaceError::FieldsOnSeveralTabs => WorkspaceReason::FieldsOnSeveralTabs,
        WorkspaceError::OutsideImage { width, height } => {
            WorkspaceReason::OutsideImage(Some(ImageSize { width, height }))
        }
        WorkspaceError::Busy => WorkspaceReason::WorkspaceBusy,
        WorkspaceError::NotOwnedTab
        | WorkspaceError::NotOwnedTarget
        | WorkspaceError::NotOwnedView
        | WorkspaceError::PhysicalTabOwned => WorkspaceReason::OwnershipMismatch { owner: None },
        WorkspaceError::UnknownWorkspace => WorkspaceReason::WorkspaceClosed,
    };
    Refusal::WorkspaceUnusable { reason }
}

/// Name what authority refused and where, instead of that authority refused.
///
/// "Authority blocked the browser job" is true of every denial there is, which makes it useless
/// to the person reading it. The reason code and the attempted host were both already on hand.
fn blocked(reason: BlockedReason, host: &Option<String>, origin: &Option<String>) -> String {
    match (reason, host.as_deref()) {
        (BlockedReason::AuditUnavailable, _) => "Browser work stopped because policy requires saved history. Ghostlight will check storage automatically; no action will be replayed.".into(),
        (BlockedReason::Host, Some(host)) => format!("Blocked: {host} is not an allowed host."),
        (BlockedReason::Host, None) => "Blocked: that host is not allowed.".into(),
        (BlockedReason::ProtectedHost, Some(host)) => {
            format!("Blocked: {host} is protected and is never automated.")
        }
        (BlockedReason::ProtectedHost, None) => {
            "Blocked: that host is protected and is never automated.".into()
        }
        (BlockedReason::OwnWorkbench, _) => match origin {
            Some(origin) => format!("Blocked: {origin} is {OWN_CONTROL_PAGE_REFUSED}"),
            None => format!("Blocked: that address is {OWN_CONTROL_PAGE_REFUSED}"),
        },
        (BlockedReason::Capability, _) => {
            "Blocked: this session may not take that kind of action.".into()
        }
        (BlockedReason::TabClose, _) => "Blocked: this session may not close tabs.".into(),
        (BlockedReason::Screenshot, _) => "Blocked: screenshots are disabled by policy.".into(),
        (BlockedReason::InvalidAuthority, _) => {
            "Blocked: the Ghostlight policy could not be read.".into()
        }
        // The two human controls are the only refusals that speak to the controller rather than
        // about the request. A model that reads "Blocked: Ghostlight is paused." has been told a
        // fact and left to guess; these tell it what to do, and are pinned by ADR-0126 Decisions 4
        // and 5. Pause is reversible and says so by not being terminal; stop ends the session.
        (BlockedReason::Hold, _) => HUMAN_PAUSE_DIRECTIVE.into(),
        (BlockedReason::SessionEnded, _) => HUMAN_STOP_DIRECTIVE.into(),
        (BlockedReason::Unspecified, Some(host)) => format!("Blocked by policy on {host}."),
        (BlockedReason::Unspecified, None) => "Blocked by Ghostlight policy.".into(),
    }
}

/// Say which channel switch is off and whose policy turned it off.
///
/// No next step goes with it: the caller cannot turn the switch back on, and nothing it calls on
/// this connection will run until a person does.
fn channel_off(channel: IntakeChannel, author: PolicyAuthor) -> String {
    let whose = match author {
        PolicyAuthor::Organization => "the organization's",
        PolicyAuthor::User => "the user's",
    };
    let from = channel_switch::work_from(channel);
    format!("Blocked: {whose} Ghostlight policy turns off work from {from}.")
}

/// The sentence for a page script that threw: what it threw, as one bounded line in quotes, and
/// that it may already have acted.
fn script_threw_summary(exception: &str) -> String {
    const MAY_HAVE_ACTED: &str = "It may have changed the page before it threw.";
    match one_line_bounded(exception, SCRIPT_EXCEPTION_MAX_CHARS) {
        Some(exception) => format!("The script threw \"{exception}\". {MAY_HAVE_ACTED}"),
        None => format!("The script threw. {MAY_HAVE_ACTED}"),
    }
}

fn files_unreadable_summary(problem: FileProblem) -> String {
    match problem {
        FileProblem::Unavailable => "One of the selected local files could not be opened.",
        FileProblem::NotAFile => "One of the selected local paths is not a regular file.",
        FileProblem::FileTooLarge => {
            "One of the selected files exceeds Ghostlight's 5,000,000-byte upload ceiling."
        }
        FileProblem::UploadTooLarge => {
            "The selected files together exceed Ghostlight's 5,000,000-byte upload ceiling."
        }
        FileProblem::ReadFailed => "One of the selected local files could not be read completely.",
        FileProblem::Changed => {
            "One of the selected local files changed while Ghostlight was reading it."
        }
        FileProblem::InvalidName => "A file path has no usable file name.",
        FileProblem::NotBase64 => "An inline file's data_base64 is not valid standard base64.",
        FileProblem::StaleCapture => "The captured image is stale or belongs to another tab.",
    }
    .into()
}

fn files_unreadable_next_steps(problem: FileProblem) -> Vec<String> {
    vec![match problem {
        FileProblem::StaleCapture => {
            "Call browser_screenshot to capture a fresh image, then repeat browser_upload with source_image."
        }
        FileProblem::NotBase64 => {
            "Repeat browser_upload using valid standard base64 in files."
        }
        FileProblem::InvalidName => {
            "Repeat browser_upload using a valid file name in paths or files."
        }
        FileProblem::FileTooLarge => {
            "Choose a smaller file within the 5,000,000-byte upload limit."
        }
        FileProblem::UploadTooLarge => {
            "Upload fewer or smaller files within the 5,000,000-byte total limit."
        }
        FileProblem::Unavailable => {
            "Confirm each path in paths is an existing readable local file."
        }
        FileProblem::NotAFile => {
            "Confirm each path in paths points to a regular file, not a directory."
        }
        FileProblem::ReadFailed => {
            "Confirm each local file in paths is readable and retry."
        }
        FileProblem::Changed => {
            "Confirm the file is no longer being written, then repeat browser_upload."
        }
    }
    .into()]
}
