//! The world messages of adapter protocol 4: what the service says to a page asset, and what the
//! asset says back.
//!
//! The extension passes a world message through unread, and the asset answers inside an envelope
//! the extension does not parse either. This module is the only place either side is spelled:
//! one typed constructor per message kind, the closed set of asset error codes, the envelope
//! decoder, and the typed values the translation reads.
//!
//! Every message carries two classes that the document scope enforces. Its scope class says which
//! documents may receive it: content kinds only reach documents the authority allowed, metadata
//! kinds reach any document in the admitted tree. Its effect class says what the call can have
//! changed, so a failure after an effect is never reported as clean.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use thiserror::Error;

use super::wire::{CallAnswer, Point};
use crate::chromium::{
    BrowserOutcome, BrowserReadiness, FieldNow, ObservedTarget, PhysicalActionSubject,
    PhysicalField, PhysicalFile, StaleLookup, TreeNode, TreeNodeKind,
};
use crate::language::area::LeftOut;
use crate::language::field_problem::FieldProblems;
use crate::language::page_refusal::PageRefusal;
use crate::session::StaleReason;
use EffectClass::{Effect, Read};
use ScopeClass::{Content, Metadata};

/// A coordinate as the page reads it: a whole number stays a whole number, so a message built
/// from a point equals the same message written by hand.
fn coordinate(value: f64) -> Value {
    if value.fract() == 0.0 && value.abs() < MAX_EXACT_INTEGER {
        json!(value as i64)
    } else {
        json!(value)
    }
}

/// The member of every message that names its kind.
const KIND_FIELD: &str = "kind";
/// The member that carries a kind's shared preparation budget in milliseconds.
const SETTLE_MS_FIELD: &str = "settle_ms";
/// The member that says whether a kind waits for the page to stop moving.
const VISUAL_SETTLE_FIELD: &str = "visual_settle";
/// The envelope member that says whether the asset succeeded.
const OK_FIELD: &str = "ok";
/// The envelope member that carries a successful value.
const VALUE_FIELD: &str = "value";
/// The envelope member that lists the locators the call followed through a re-render. It is
/// absent unless the call followed one.
const REBOUND_FIELD: &str = "rebound";
/// The envelope member that carries a failure.
const ERROR_FIELD: &str = "error";
/// The failure member that names its code.
const CODE_FIELD: &str = "code";
/// The failure member that carries its description.
const MESSAGE_FIELD: &str = "message";
/// The failure member that carries the optional detail a code does not say.
const DETAIL_FIELD: &str = "detail";
/// The detail member of a stale locator that names why.
const STALE_FIELD: &str = "stale";
/// The detail member that tells a page looked again for the control. A stale detail without it
/// carries no lookup.
const LOOKUP_MARKER_FIELD: &str = "matched";
/// Longest description of a failure kept from the asset.
const MESSAGE_MAX_CHARS: usize = 500;
/// The description of an answer that is not an envelope.
const MALFORMED_ENVELOPE: &str = "the page asset answered without an envelope";
/// How long a filled value must keep its value before it counts as retained.
const FILL_RETAINED_STABLE_MS: u64 = 250;
/// How often a filled value is read back while it settles.
const FILL_RETAINED_POLL_MS: u64 = 25;
/// The largest magnitude below which every whole number is exact as a float.
const MAX_EXACT_INTEGER: f64 = 9_007_199_254_740_992.0;

/// The closed vocabulary of world message kinds.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum WorldKind {
    /// Read page text.
    ReadText,
    /// List controls or structure.
    Inspect,
    /// Read the structure tree.
    InspectTree,
    /// Find targets by visible text.
    Find,
    /// Find targets by role and name.
    QuerySemantic,
    /// Describe targets by locator.
    Describe,
    /// Describe the focused control.
    DescribeFocused,
    /// Check that the focused control takes text.
    VerifyFocusedText,
    /// Measure a target.
    Box,
    /// Validate a fill and wait for a stable form.
    PrepareFill,
    /// Wait until filled values are retained.
    VerifyFillRetained,
    /// Wait for a condition.
    Observe,
    /// Scroll a target into view and report where to click.
    Activate,
    /// Scroll a target into view and report where to hover.
    Hover,
    /// Focus a target.
    Focus,
    /// Scroll a page point into view.
    ScrollPoint,
    /// Map a page point to the viewport.
    ViewportPoint,
    /// Report the scroll offset.
    ScrollOffset,
    /// Report what lies under a point.
    HitPoint,
    /// Measure the content box of the owner element.
    OwnerBox,
    /// Check whether the owner element lies under a point.
    OwnerProbe,
    /// Report whether the page holds focus.
    FocusProbe,
    /// Require that the page holds focus.
    RequireFocused,
    /// Fill one control that takes no keystrokes.
    FillLocal,
    /// Focus a text control for browser typing.
    FocusTextField,
    /// Click the submit control of a validated fill.
    SubmitFill,
    /// Type into a control.
    TypeText,
    /// Clear the focused control.
    ClearFocused,
    /// Scroll a target or the page.
    Scroll,
    /// Attach files to a file input.
    UploadFiles,
    /// Drop files at a point.
    DropFiles,
    /// Attach the call's attachment to a file input.
    AttachFile,
}

impl WorldKind {
    /// Every kind the service can build.
    pub const ALL: [Self; 32] = [
        Self::ReadText,
        Self::Inspect,
        Self::InspectTree,
        Self::Find,
        Self::QuerySemantic,
        Self::Describe,
        Self::DescribeFocused,
        Self::VerifyFocusedText,
        Self::Box,
        Self::PrepareFill,
        Self::VerifyFillRetained,
        Self::Observe,
        Self::Activate,
        Self::Hover,
        Self::Focus,
        Self::ScrollPoint,
        Self::ViewportPoint,
        Self::ScrollOffset,
        Self::HitPoint,
        Self::OwnerBox,
        Self::OwnerProbe,
        Self::FocusProbe,
        Self::RequireFocused,
        Self::FillLocal,
        Self::FocusTextField,
        Self::SubmitFill,
        Self::TypeText,
        Self::ClearFocused,
        Self::Scroll,
        Self::UploadFiles,
        Self::DropFiles,
        Self::AttachFile,
    ];

    /// The word the page asset dispatches this kind on.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ReadText => "read_text",
            Self::Inspect => "inspect",
            Self::InspectTree => "inspect_tree",
            Self::Find => "find",
            Self::QuerySemantic => "query_semantic",
            Self::Describe => "describe",
            Self::DescribeFocused => "describe_focused",
            Self::VerifyFocusedText => "verify_focused_text",
            Self::Box => "box",
            Self::PrepareFill => "prepare_fill",
            Self::VerifyFillRetained => "verify_fill_retained",
            Self::Observe => "observe",
            Self::Activate => "activate",
            Self::Hover => "hover",
            Self::Focus => "focus",
            Self::ScrollPoint => "scroll_point",
            Self::ViewportPoint => "viewport_point",
            Self::ScrollOffset => "scroll_offset",
            Self::HitPoint => "hit_point",
            Self::OwnerBox => "owner_box",
            Self::OwnerProbe => "owner_probe",
            Self::FocusProbe => "focus_probe",
            Self::RequireFocused => "require_focused",
            Self::FillLocal => "fill_local",
            Self::FocusTextField => "focus_text_field",
            Self::SubmitFill => "submit_fill",
            Self::TypeText => "type_text",
            Self::ClearFocused => "clear_focused",
            Self::Scroll => "scroll",
            Self::UploadFiles => "upload_files",
            Self::DropFiles => "drop_files",
            Self::AttachFile => "attach_file",
        }
    }
}

/// Which documents may receive a message.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ScopeClass {
    /// Reads or changes page content: only documents the authority allowed.
    Content,
    /// Reads geometry or focus only: any document in the admitted tree.
    Metadata,
}

/// What a message can have changed in the page.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum EffectClass {
    /// Is not the action: reads the page, or only positions it for one, such as scrolling a
    /// target into view or focusing it.
    Read,
    /// Is the action or part of it.
    Effect,
}

/// One message for a page asset, built only by the constructors in this module.
#[derive(Clone, Debug, PartialEq)]
pub struct Message {
    kind: WorldKind,
    payload: Value,
    scope: ScopeClass,
    effect: EffectClass,
    settles: bool,
}

impl Message {
    fn new(kind: WorldKind, scope: ScopeClass, effect: EffectClass, fields: Value) -> Self {
        let mut payload = match fields {
            Value::Object(members) => members,
            _ => Map::new(),
        };
        payload.retain(|_, member| !member.is_null());
        payload.insert(
            KIND_FIELD.to_owned(),
            Value::String(kind.as_str().to_owned()),
        );
        Self {
            kind,
            payload: Value::Object(payload),
            scope,
            effect,
            settles: false,
        }
    }

    fn settling(mut self) -> Self {
        self.settles = true;
        self
    }

    /// The kind this message names.
    #[must_use]
    pub const fn kind(&self) -> WorldKind {
        self.kind
    }

    /// The message as the `call` primitive carries it.
    #[must_use]
    pub fn to_json(&self) -> Value {
        self.payload.clone()
    }

    /// Which documents may receive this message.
    #[must_use]
    pub const fn scope_class(&self) -> ScopeClass {
        self.scope
    }

    /// What this message can have changed.
    #[must_use]
    pub const fn effect_class(&self) -> EffectClass {
        self.effect
    }

    /// Whether this kind receives the scope's remaining preparation budget.
    #[must_use]
    pub const fn takes_settle(&self) -> bool {
        self.settles
    }

    /// Give a settling kind the preparation budget left in milliseconds and the agent's intent.
    /// `requested` is false only when the agent turned settling off; a budget that is spent
    /// (zero) with `requested` true still tells the page the agent wants settling. Any other kind
    /// is returned unchanged.
    #[must_use]
    pub fn with_settle(mut self, settle_ms: u64, requested: bool) -> Self {
        if self.settles {
            if let Value::Object(members) = &mut self.payload {
                members.insert(SETTLE_MS_FIELD.to_owned(), json!(settle_ms));
                members.insert(VISUAL_SETTLE_FIELD.to_owned(), json!(requested));
            }
        }
        self
    }
}

/// Read page text, from one target or the whole document. `mode` is `article` or `visible`.
#[must_use]
pub fn read_text(locator: Option<&str>, mode: Option<&str>, max_chars: usize) -> Message {
    read_text_from(locator, mode, max_chars, 0)
}

/// Read page text from a character offset, from one target or the whole document.
#[must_use]
pub fn read_text_from(
    locator: Option<&str>,
    mode: Option<&str>,
    max_chars: usize,
    offset: usize,
) -> Message {
    Message::new(
        WorldKind::ReadText,
        Content,
        Read,
        json!({
            "locator": locator,
            "mode": mode,
            "max_chars": max_chars,
            "offset": (offset > 0).then_some(offset),
        }),
    )
    .settling()
}

/// List controls or structure of one inspection kind.
#[must_use]
pub fn inspect(inspect_kind: &str, max_items: usize) -> Message {
    inspect_under(None, inspect_kind, max_items)
}

/// List controls or structure of one inspection kind, optionally scoped below a target locator.
#[must_use]
pub fn inspect_under(locator: Option<&str>, inspect_kind: &str, max_items: usize) -> Message {
    Message::new(
        WorldKind::Inspect,
        Content,
        Read,
        json!({"locator": locator, "inspect_kind": inspect_kind, "max_items": max_items}),
    )
    .settling()
}

/// Read the structure tree below a target, or below the document body.
#[must_use]
pub fn inspect_tree(locator: Option<&str>, max_depth: usize, max_nodes: usize) -> Message {
    Message::new(
        WorldKind::InspectTree,
        Content,
        Read,
        json!({"locator": locator, "max_depth": max_depth, "max_nodes": max_nodes}),
    )
    .settling()
}

/// Find targets by visible text.
#[must_use]
pub fn find(text: &str, find_kind: &str, max_results: usize) -> Message {
    find_under(None, text, find_kind, max_results)
}

/// Find targets by visible text, optionally scoped below a target locator.
#[must_use]
pub fn find_under(
    locator: Option<&str>,
    text: &str,
    find_kind: &str,
    max_results: usize,
) -> Message {
    Message::new(
        WorldKind::Find,
        Content,
        Read,
        json!({"locator": locator, "text": text, "find_kind": find_kind, "max_results": max_results}),
    )
    .settling()
}

/// Find at most `max_results` targets by accessible name and optional role.
#[must_use]
pub fn query_semantic(
    name: &str,
    role: Option<&str>,
    exact: bool,
    form_scope: bool,
    max_results: usize,
) -> Message {
    Message::new(
        WorldKind::QuerySemantic,
        Content,
        Read,
        json!({"name": name, "role": role, "exact": exact, "form_scope": form_scope,
               "max_results": max_results}),
    )
    .settling()
}

/// Describe targets by their local locators.
#[must_use]
pub fn describe(locators: &[String]) -> Message {
    Message::new(
        WorldKind::Describe,
        Content,
        Read,
        json!({"locators": locators}),
    )
}

/// Describe the focused control.
#[must_use]
pub fn describe_focused() -> Message {
    Message::new(WorldKind::DescribeFocused, Content, Read, json!({}))
}

/// Check that the focused control takes text.
#[must_use]
pub fn verify_focused_text(allow_credentials: bool, locator: Option<&str>) -> Message {
    Message::new(
        WorldKind::VerifyFocusedText,
        Content,
        Read,
        json!({"allow_credentials": allow_credentials, "locator": locator}),
    )
}

/// Measure a target without moving the page.
#[must_use]
pub fn box_(locator: &str) -> Message {
    Message::new(WorldKind::Box, Content, Read, json!({"locator": locator}))
}

/// Validate every field and the submit control, and wait for the form to be stable, before any
/// field is edited. The wait draws on the request's shared settle budget.
#[must_use]
pub fn prepare_fill(
    fields: &[PhysicalField],
    allow_credentials: bool,
    submit_locator: Option<&str>,
) -> Message {
    Message::new(
        WorldKind::PrepareFill,
        Content,
        Read,
        json!({
            "fields": fields,
            "allow_credentials": allow_credentials,
            "submit_locator": submit_locator,
        }),
    )
    .settling()
}

/// Wait until every filled value has kept its value for the stable interval and answer with what
/// the page holds in the fields worth reading back, or fail with `not_retained` at `limit_ms`,
/// naming the fields the page changed.
#[must_use]
pub fn verify_fill_retained(
    fields: &[PhysicalField],
    allow_credentials: bool,
    limit_ms: u64,
) -> Message {
    Message::new(
        WorldKind::VerifyFillRetained,
        Content,
        Read,
        json!({
            "fields": fields,
            "allow_credentials": allow_credentials,
            "stable_ms": FILL_RETAINED_STABLE_MS,
            "poll_ms": FILL_RETAINED_POLL_MS,
            "limit_ms": limit_ms,
        }),
    )
}

/// Wait for a condition. With `until_satisfied`, a condition still unmet at the timeout fails
/// with `unsatisfied`, so a race between documents can tell a loser from a winner.
#[must_use]
pub fn observe(
    condition: &str,
    value: Option<&str>,
    locator: Option<&str>,
    timeout_ms: u64,
    until_satisfied: bool,
) -> Message {
    Message::new(
        WorldKind::Observe,
        Content,
        Read,
        json!({
            "condition": condition,
            "value": value,
            "locator": locator,
            "timeout_ms": timeout_ms,
            "until_satisfied": until_satisfied,
        }),
    )
}

/// Scroll a target into view and report its rectangle and subject, ready for a click.
#[must_use]
pub fn activate(locator: &str) -> Message {
    Message::new(
        WorldKind::Activate,
        Content,
        Read,
        json!({"locator": locator}),
    )
}

/// Scroll a target into view and report its rectangle and subject, ready for a hover.
#[must_use]
pub fn hover(locator: &str) -> Message {
    Message::new(WorldKind::Hover, Content, Read, json!({"locator": locator}))
}

/// Scroll a target into view and focus it.
#[must_use]
pub fn focus(locator: &str) -> Message {
    Message::new(WorldKind::Focus, Content, Read, json!({"locator": locator}))
}

/// Scroll a page point into view and report it in viewport coordinates.
#[must_use]
pub fn scroll_point(x: f64, y: f64) -> Message {
    Message::new(
        WorldKind::ScrollPoint,
        Content,
        Read,
        json!({"x": coordinate(x), "y": coordinate(y)}),
    )
}

/// Map a page point to the viewport, failing with `outside_viewport` when it is not visible.
#[must_use]
pub fn viewport_point(x: f64, y: f64) -> Message {
    Message::new(
        WorldKind::ViewportPoint,
        Metadata,
        Read,
        json!({"x": coordinate(x), "y": coordinate(y)}),
    )
}

/// Report the document's scroll offset.
#[must_use]
pub fn scroll_offset() -> Message {
    Message::new(WorldKind::ScrollOffset, Metadata, Read, json!({}))
}

/// Report what lies under a point of the viewport, or of the page when `page` is set.
#[must_use]
pub fn hit_point(x: f64, y: f64, page: bool) -> Message {
    Message::new(
        WorldKind::HitPoint,
        Metadata,
        Read,
        json!({"x": coordinate(x), "y": coordinate(y), "page": page}),
    )
}

/// Measure the content box of the owner element. The call names the child frame it owns.
#[must_use]
pub fn owner_box() -> Message {
    Message::new(WorldKind::OwnerBox, Metadata, Read, json!({}))
}

/// Say whether the owner element lies under a point, and where its content box starts.
#[must_use]
pub fn owner_probe(x: f64, y: f64) -> Message {
    Message::new(
        WorldKind::OwnerProbe,
        Metadata,
        Read,
        json!({"x": coordinate(x), "y": coordinate(y)}),
    )
}

/// Say whether this document holds the page's focus.
#[must_use]
pub fn focus_probe() -> Message {
    Message::new(WorldKind::FocusProbe, Metadata, Read, json!({}))
}

/// Fail with `focus_lost` unless this document holds the page's focus on a non-frame element.
#[must_use]
pub fn require_focused() -> Message {
    Message::new(WorldKind::RequireFocused, Metadata, Read, json!({}))
}

/// Fill one control that takes no keystrokes.
#[must_use]
pub fn fill_local(field: &PhysicalField, allow_credentials: bool) -> Message {
    Message::new(
        WorldKind::FillLocal,
        Content,
        Effect,
        json!({"field": field, "allow_credentials": allow_credentials}),
    )
}

/// Focus a text control so the browser can type its value.
#[must_use]
pub fn focus_text_field(field: &PhysicalField, allow_credentials: bool) -> Message {
    Message::new(
        WorldKind::FocusTextField,
        Content,
        Effect,
        json!({"field": field, "allow_credentials": allow_credentials}),
    )
    .settling()
}

/// Click the submit control after the fields were filled. The click runs after the answer, so a
/// dialog it opens cannot block the call.
#[must_use]
pub fn submit_fill(
    fields: &[PhysicalField],
    submit_locator: &str,
    allow_credentials: bool,
) -> Message {
    Message::new(
        WorldKind::SubmitFill,
        Content,
        Effect,
        json!({
            "fields": fields,
            "submit_locator": submit_locator,
            "allow_credentials": allow_credentials,
        }),
    )
}

/// Type into a control, clearing it first when asked.
#[must_use]
pub fn type_text(locator: &str, text: &str, clear_first: bool, allow_credentials: bool) -> Message {
    Message::new(
        WorldKind::TypeText,
        Content,
        Effect,
        json!({
            "locator": locator,
            "text": text,
            "clear_first": clear_first,
            "allow_credentials": allow_credentials,
        }),
    )
}

/// Clear the focused control.
#[must_use]
pub fn clear_focused(allow_credentials: bool, locator: Option<&str>) -> Message {
    Message::new(
        WorldKind::ClearFocused,
        Content,
        Effect,
        json!({"allow_credentials": allow_credentials, "locator": locator}),
    )
}

/// Scroll a target into view, or the page in a direction by an amount.
#[must_use]
pub fn scroll(locator: Option<&str>, direction: Option<&str>, amount: Option<&str>) -> Message {
    Message::new(
        WorldKind::Scroll,
        Content,
        Effect,
        json!({"locator": locator, "direction": direction, "amount": amount}),
    )
}

/// Attach files to a file input.
#[must_use]
pub fn upload_files(locator: &str, files: &[PhysicalFile]) -> Message {
    Message::new(
        WorldKind::UploadFiles,
        Content,
        Effect,
        json!({"locator": locator, "files": files}),
    )
}

/// Drop files at a viewport point.
#[must_use]
pub fn drop_files(x: f64, y: f64, files: &[PhysicalFile]) -> Message {
    Message::new(
        WorldKind::DropFiles,
        Content,
        Effect,
        json!({"x": coordinate(x), "y": coordinate(y), "files": files}),
    )
}

/// Attach the call's attachment to a file input under a file name.
#[must_use]
pub fn attach_file(locator: &str, file_name: &str) -> Message {
    Message::new(
        WorldKind::AttachFile,
        Content,
        Effect,
        json!({"locator": locator, "file_name": file_name}),
    )
}

// ---- failures ----

/// Closed code of a failure a page asset reports. A code this service does not know decodes as
/// [`AssetErrorCode::PageException`], the code that assumes the page may have changed.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssetErrorCode {
    /// The locator names no live element of this world.
    StaleLocator,
    /// The target is not visible.
    NotVisible,
    /// The target is disabled.
    Disabled,
    /// The target is read-only.
    ReadOnly,
    /// The target does not take text.
    NotEditable,
    /// The target cannot be filled.
    NotFillable,
    /// The select has no such option.
    OptionMissing,
    /// A credential-class target needs the user's authorization.
    CredentialAuthorizationRequired,
    /// The submit control lies outside the form.
    SubmitOutsideForm,
    /// The target is not a file input.
    NotFileInput,
    /// No control holds the focus.
    NoFocusedControl,
    /// The target lost the focus.
    FocusLost,
    /// The point lies outside the viewport.
    OutsideViewport,
    /// Nothing lies under the point.
    NoSubject,
    /// The asset does not know the message kind.
    UnknownKind,
    /// The message failed validation.
    InvalidRequest,
    /// The asset is not installed in this world. The extension's call shim reports it.
    RuntimeMissing,
    /// A cancel token interrupted the call.
    Cancelled,
    /// A condition stayed unmet until its timeout.
    Unsatisfied,
    /// A filled value did not stay.
    NotRetained,
    /// A file payload disagrees with its declared size or encoding.
    PayloadMismatch,
    /// The page threw, or the code is unknown.
    #[serde(other)]
    PageException,
}

impl AssetErrorCode {
    /// Every error code a page asset reports, including the `page_exception` catch-all.
    pub const ALL: [Self; 22] = [
        Self::StaleLocator,
        Self::NotVisible,
        Self::Disabled,
        Self::ReadOnly,
        Self::NotEditable,
        Self::NotFillable,
        Self::OptionMissing,
        Self::CredentialAuthorizationRequired,
        Self::SubmitOutsideForm,
        Self::NotFileInput,
        Self::NoFocusedControl,
        Self::FocusLost,
        Self::OutsideViewport,
        Self::NoSubject,
        Self::UnknownKind,
        Self::InvalidRequest,
        Self::RuntimeMissing,
        Self::Cancelled,
        Self::Unsatisfied,
        Self::NotRetained,
        Self::PayloadMismatch,
        Self::PageException,
    ];

    /// The wire word for this asset error code.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::StaleLocator => "stale_locator",
            Self::NotVisible => "not_visible",
            Self::Disabled => "disabled",
            Self::ReadOnly => "read_only",
            Self::NotEditable => "not_editable",
            Self::NotFillable => "not_fillable",
            Self::OptionMissing => "option_missing",
            Self::CredentialAuthorizationRequired => "credential_authorization_required",
            Self::SubmitOutsideForm => "submit_outside_form",
            Self::NotFileInput => "not_file_input",
            Self::NoFocusedControl => "no_focused_control",
            Self::FocusLost => "focus_lost",
            Self::OutsideViewport => "outside_viewport",
            Self::NoSubject => "no_subject",
            Self::UnknownKind => "unknown_kind",
            Self::InvalidRequest => "invalid_request",
            Self::RuntimeMissing => "runtime_missing",
            Self::Cancelled => "cancelled",
            Self::Unsatisfied => "unsatisfied",
            Self::NotRetained => "not_retained",
            Self::PayloadMismatch => "payload_mismatch",
            Self::PageException => "page_exception",
        }
    }

    /// The page refusal this code reports, when it refuses the call's control for a reason the
    /// service names in its own words.
    #[must_use]
    pub const fn page_refusal(self) -> Option<PageRefusal> {
        match self {
            Self::NotVisible => Some(PageRefusal::NotVisible),
            Self::Disabled => Some(PageRefusal::Disabled),
            Self::ReadOnly => Some(PageRefusal::ReadOnly),
            Self::NotEditable => Some(PageRefusal::NotEditable),
            _ => None,
        }
    }

    /// Whether a failure with this code proves the call changed nothing. An effect kind raises
    /// these only before its first mutation. `cancelled`, `not_retained` and `page_exception` can
    /// follow a mutation.
    #[must_use]
    pub const fn is_pre_effect(self) -> bool {
        !matches!(
            self,
            Self::Cancelled | Self::NotRetained | Self::PageException
        )
    }
}

/// What a failure says beyond its code and message, decoded by the code that carried it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AssetDetail {
    /// The fields a refused fill could not take.
    Fields(FieldProblems),
    /// Why a locator no longer names a control, and what the page found when it looked again.
    Stale {
        /// The page's word, or unknown for any other.
        reason: StaleReason,
        /// The page's lookup, when it made one and this build reads all of it.
        lookup: Option<StaleLookup>,
    },
}

impl AssetDetail {
    /// Decode the detail a failure with `code` carried. A fill refusal's detail is read as its
    /// fields and is absent when this build does not know every word it used. A stale locator
    /// always has a reason: the page's word `removed`, and any other or missing word as
    /// `unknown`. A removed one also carries the page's lookup when the detail holds one that
    /// decodes whole. Other codes carry fields or nothing.
    fn decode(code: AssetErrorCode, detail: Option<&Value>) -> Option<Self> {
        if code == AssetErrorCode::StaleLocator {
            let removed = detail
                .and_then(|detail| detail.get(STALE_FIELD))
                .and_then(Value::as_str)
                .is_some_and(|word| word == StaleReason::Removed.word());
            if !removed {
                return Some(Self::Stale {
                    reason: StaleReason::Unknown,
                    lookup: None,
                });
            }
            let lookup = detail
                .filter(|detail| detail.get(LOOKUP_MARKER_FIELD).is_some())
                .and_then(|detail| serde_json::from_value(detail.clone()).ok());
            return Some(Self::Stale {
                reason: StaleReason::Removed,
                lookup,
            });
        }
        detail.and_then(FieldProblems::decode).map(Self::Fields)
    }
}

/// A failure a page asset reported.
#[derive(Clone, Debug, Eq, Error, PartialEq)]
#[error("{message}")]
pub struct AssetError {
    /// The closed failure code.
    pub code: AssetErrorCode,
    /// The asset's bounded description, which may reach the model.
    pub message: String,
    /// What the failure says beyond its code, when the asset reported it and this build knows
    /// every word it used. An unknown word leaves the failure as its code and message.
    pub detail: Option<AssetDetail>,
}

impl AssetError {
    fn malformed() -> Self {
        Self {
            code: AssetErrorCode::PageException,
            message: MALFORMED_ENVELOPE.to_owned(),
            detail: None,
        }
    }
}

/// Decode one envelope: `{ok:true,value}` or `{ok:false,error:{code,message,detail?}}`.
///
/// # Errors
///
/// Returns the asset's failure. Anything that is not an envelope is a `page_exception`, the code
/// that assumes the page may have changed.
pub fn decode_envelope(envelope: &Value) -> Result<Value, AssetError> {
    match envelope.get(OK_FIELD).and_then(Value::as_bool) {
        Some(true) => Ok(envelope.get(VALUE_FIELD).cloned().unwrap_or(Value::Null)),
        Some(false) => {
            let error = envelope.get(ERROR_FIELD);
            let code = error
                .and_then(|error| error.get(CODE_FIELD))
                .and_then(Value::as_str)
                .map_or(AssetErrorCode::PageException, |code| {
                    serde_json::from_value(Value::String(code.to_owned()))
                        .unwrap_or(AssetErrorCode::PageException)
                });
            let message = error
                .and_then(|error| error.get(MESSAGE_FIELD))
                .and_then(Value::as_str)
                .unwrap_or_default()
                .chars()
                .take(MESSAGE_MAX_CHARS)
                .collect();
            let detail = AssetDetail::decode(code, error.and_then(|error| error.get(DETAIL_FIELD)));
            Err(AssetError {
                code,
                message,
                detail,
            })
        }
        None => Err(AssetError::malformed()),
    }
}

/// Whether one envelope says the call followed a handle through a re-render.
///
/// The envelope lists the page-private locators it followed. Only the fact leaves the adapter:
/// the locators themselves never do (ADR-0198 Decision 17).
#[must_use]
pub fn envelope_rebound(envelope: &Value) -> bool {
    envelope
        .get(REBOUND_FIELD)
        .and_then(Value::as_array)
        .is_some_and(|followed| !followed.is_empty())
}

/// Whether one call answer says the call followed a handle through a re-render. Only an answer
/// the asset gave has an envelope to say so.
#[must_use]
pub fn answer_rebound(answer: &CallAnswer) -> bool {
    match answer {
        CallAnswer::Returned { envelope } => envelope_rebound(envelope),
        CallAnswer::Failed { .. } | CallAnswer::Skipped | CallAnswer::Unknown => false,
    }
}

/// Decode the envelope of one call answer. Only an answer the asset gave has one: a call that
/// failed in the extension or never ran answers `None`.
#[must_use]
pub fn decode_answer(answer: &CallAnswer) -> Option<Result<Value, AssetError>> {
    match answer {
        CallAnswer::Returned { envelope } => Some(decode_envelope(envelope)),
        CallAnswer::Failed { .. } | CallAnswer::Skipped | CallAnswer::Unknown => None,
    }
}

// ---- typed values ----

/// A rectangle in a document's own viewport CSS pixels, as `getBoundingClientRect` reports it.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    /// Left edge.
    pub left: f64,
    /// Top edge.
    pub top: f64,
    /// Width.
    pub width: f64,
    /// Height.
    pub height: f64,
}

impl Rect {
    /// The middle of the rectangle.
    #[must_use]
    pub fn center(&self) -> Point {
        Point {
            x: self.left + self.width / 2.0,
            y: self.top + self.height / 2.0,
        }
    }
}

/// The content box of an owner element: where a child document's viewport starts inside its
/// parent's, and its size.
pub type OwnerBox = Rect;

/// A target brought into view: where it is and what it is.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Prepared {
    /// The target's rectangle in its document's viewport.
    pub rectangle: Rect,
    /// The role and name the action will use.
    pub subject: PhysicalActionSubject,
}

/// Bounded page text.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Text {
    /// The text.
    pub text: String,
    /// Whether the text was cut at its bound.
    #[serde(default)]
    pub truncated: bool,
    /// Total character length of the underlying text when the page reports it.
    #[serde(default)]
    pub total_chars: Option<usize>,
    /// The document's title.
    #[serde(default)]
    pub title: String,
    /// The document's URL.
    #[serde(default)]
    pub url: String,
}

/// The answer to an article read: text, and whether an article was found at all.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Article {
    /// The article text, or empty when none was found.
    pub text: String,
    /// Whether the text was cut at its bound.
    #[serde(default)]
    pub truncated: bool,
    /// Total character length of the underlying text when the page reports it.
    #[serde(default)]
    pub total_chars: Option<usize>,
    /// Whether the document holds an article.
    pub article_found: bool,
    /// The document's title.
    #[serde(default)]
    pub title: String,
    /// The document's URL.
    #[serde(default)]
    pub url: String,
}

impl Article {
    /// The article as the text outcome of a tab.
    #[must_use]
    pub fn into_text(self, tab_id: u64) -> BrowserOutcome {
        BrowserOutcome::Text {
            tab_id,
            text: self.text,
            truncated: self.truncated,
            total_chars: self.total_chars,
            title: self.title,
            url: self.url,
        }
    }
}

/// Targets one document observed.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Targets {
    /// The targets, each with a document-local locator.
    pub targets: Vec<ObservedTarget>,
    /// Whether more targets existed than were returned.
    #[serde(default)]
    pub truncated: bool,
    /// How many forms the document holds, whatever the answer kept. Absent when the message
    /// does not number forms.
    #[serde(default)]
    pub forms: u32,
    /// How many items the document left out of `targets`, by key. Absent when it left none out.
    #[serde(default)]
    pub left_out: LeftOut,
    /// Whether the document has an open modal dialog. Absent when the document reports none.
    #[serde(default)]
    pub modal_open: bool,
}

/// The page names a node's kind in its own word. A word outside the closed set is a container,
/// so a tree never carries a kind the service does not know.
impl<'de> Deserialize<'de> for TreeNodeKind {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let word = String::deserialize(deserializer)?;
        Ok(TreeNodeKind::ALL
            .into_iter()
            .find(|kind| kind.as_str() == word)
            .unwrap_or(TreeNodeKind::Container))
    }
}

/// A structure tree one document built.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct TreeValue {
    /// The root.
    pub tree: TreeNode,
    /// Whether the node budget cut the tree.
    #[serde(default)]
    pub truncated: bool,
}

/// How one field of a fill takes its value.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FieldKind {
    /// The page sets the value itself: selects, checkboxes, radios and other controls that take
    /// no keystrokes.
    Local,
    /// The browser types the value into the focused control as trusted input.
    BrowserText,
}

/// The answer to preparing a fill: how each field, in order, takes its value.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
pub struct FillPlan {
    /// One kind per field.
    pub field_kinds: Vec<FieldKind>,
}

/// The answer to verifying a fill whose values held.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
pub struct FillVerified {
    /// What the page holds in the fields worth reading back, by position in the document's
    /// field list.
    pub fields: Vec<FieldNow>,
}

/// The answer to a submit.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize)]
pub struct Submitted {
    /// Whether the submit click was scheduled.
    pub submitted: bool,
}

/// Where a scroll left a document, and the target it revealed.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Scrolled {
    /// The document's horizontal scroll offset.
    pub x: f64,
    /// The document's vertical scroll offset.
    pub y: f64,
    /// The role and name of the target brought into view, when the scroll named one.
    #[serde(default)]
    pub subject: Option<PhysicalActionSubject>,
    /// The direction a page scroll went, when the scroll named no target.
    #[serde(default)]
    pub direction: Option<String>,
    /// How far a page scroll moved, in CSS pixels.
    #[serde(default)]
    pub moved: Option<f64>,
    /// Whether what a page scroll moved is now at its end in that direction.
    #[serde(default)]
    pub at_end: Option<bool>,
}

/// A document's scroll offset.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct ScrollOffset {
    /// The horizontal offset.
    pub x: f64,
    /// The vertical offset.
    pub y: f64,
}

/// The answer to typing into a control.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Typed {
    /// The role and name of the control that took the text.
    #[serde(default)]
    pub subject: Option<PhysicalActionSubject>,
}

/// The answer to focusing a control, or to requiring that one holds the focus.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Focused {
    /// The role and name of the focused control, when the call named one.
    #[serde(default)]
    pub subject: Option<PhysicalActionSubject>,
}

/// The answer to attaching files to a control.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Uploaded {
    /// How many files the control now holds.
    pub uploaded_count: usize,
    /// How many bytes those files hold.
    pub uploaded_bytes: u64,
    /// The role and name of the control that took the files.
    #[serde(default)]
    pub subject: Option<PhysicalActionSubject>,
}

/// A page point placed in the top viewport.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct ViewportPoint {
    /// The point's horizontal position in the top document's viewport.
    pub x: f64,
    /// The point's vertical position in the top document's viewport.
    pub y: f64,
    /// The role and name of the element the top document finds under the point.
    #[serde(default)]
    pub subject: Option<PhysicalActionSubject>,
}

impl ViewportPoint {
    /// Where input must go to reach the point.
    #[must_use]
    pub const fn at(&self) -> Point {
        Point {
            x: self.x,
            y: self.y,
        }
    }
}

/// What lies under a point.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Hit {
    /// The point's horizontal position in this document's viewport.
    pub x: f64,
    /// The point's vertical position in this document's viewport.
    pub y: f64,
    /// Whether an embedded document lies under the point, so the caller must descend.
    pub embed: bool,
    /// The role and name of the element, absent for an embed.
    #[serde(default)]
    pub subject: Option<PhysicalActionSubject>,
}

/// The answer to an owner probe.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct OwnerProbe {
    /// Whether the owner element is the deepest element under the point.
    pub hit: bool,
    /// Where the owner's content box starts, horizontally.
    pub left: f64,
    /// Where the owner's content box starts, vertically.
    pub top: f64,
}

/// The answer to a focus probe.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize)]
pub struct FocusProbe {
    /// Whether this document holds the page's focus.
    pub focused: bool,
}

/// How far a document had loaded, as the page reports it.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DocumentReadiness {
    /// The document is still loading.
    Loading,
    /// The document is parsed and interactive.
    Interactive,
    /// The document reported complete.
    Complete,
    /// A readiness this service does not know.
    #[serde(other)]
    Unknown,
}

impl From<DocumentReadiness> for BrowserReadiness {
    fn from(readiness: DocumentReadiness) -> Self {
        match readiness {
            DocumentReadiness::Loading => Self::Loading,
            DocumentReadiness::Interactive => Self::Interactive,
            DocumentReadiness::Complete => Self::Complete,
            DocumentReadiness::Unknown => Self::Unknown,
        }
    }
}

/// The answer to an observation.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize)]
pub struct Observed {
    /// Whether the condition held.
    pub satisfied: bool,
    /// How long the asset waited.
    pub elapsed_ms: u64,
    /// How far the document had loaded when the wait ended.
    pub readiness: DocumentReadiness,
}

#[cfg(test)]
mod tests;
