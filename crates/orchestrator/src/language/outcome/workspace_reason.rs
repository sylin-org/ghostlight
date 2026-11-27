//! Stable workspace-unusable refusal reasons, recovery copy, and handle-recovery helpers.

use serde::{Deserialize, Serialize};

use super::OPEN_FIRST_TAB;
use crate::workspace::StaleReason;

/// What a stale-target refusal offers beyond the word (ADR-0198 Decision 28).
///
/// It is recovery help for the model and never reaches the audit: the serialized reason keeps
/// only the stale word.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub enum StaleHelp {
    /// Nothing the page found is worth naming.
    #[default]
    None,
    /// The facts list candidate controls, each with a handle, for the model to pick from.
    /// `named` is whether each carries its name and row context, which governance can withhold:
    /// without them a candidate is told apart by its role and place alone.
    Candidates {
        /// Whether the candidates carry their name and row context.
        named: bool,
    },
    /// Exactly one control on the page is the one the handle named, and the call can be repeated
    /// with it because nothing was sent.
    Replacement {
        /// The catalog tool the refused call used.
        tool: &'static str,
        /// The handle of the replacement control.
        target: String,
    },
}

/// The one step out of a held tab: the two calls that take it away from the refused page
/// (ADR-0203 Decision 2.4). Each is authorized on its own, never on the page the tab shows.
pub(super) const LEAVE_HELD_TAB: &str = "Call browser_navigate with the tab and an allowed url to leave the page, or browser_tabs with action close to close the tab.";

/// Say what a held tab shows and what Ghostlight will not do there, naming the refused host when
/// it is known.
pub(super) fn held_tab_summary(host: Option<&str>) -> String {
    match host {
        Some(host) => format!("That tab shows {host}, which this session may not use, so Ghostlight will not read or act on it there."),
        None => "That tab shows a page this session may not use, so Ghostlight will not read or act on it there.".into(),
    }
}

/// The size of a view's image, in pixels.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ImageSize {
    /// The image's width.
    pub width: u32,
    /// The image's height.
    pub height: u32,
}

/// Stable language reason for an unusable workspace resource.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceReason {
    /// The call named no tab and this session has none yet.
    NoTab,
    /// The call named no tab and several of this session's tabs could be meant.
    AmbiguousTab,
    /// The named tab handle names no open tab of this session: its tab closed, its binding was
    /// forgotten, or the session never issued it.
    TabUnavailable,
    /// The tab is still open, but its page committed a new document while the call worked on it
    /// (ADR-0205 Decision 8).
    PageChanged,
    /// The target handle no longer names a control, for the reason given.
    StaleTarget {
        reason: StaleReason,
        #[serde(skip)]
        help: StaleHelp,
    },
    /// The view no longer matches current rendered coordinates.
    StaleView,
    /// A target or view handle belongs to another of this session's tabs than the one the call
    /// named. The model hears that tab's handle; the audit keeps the cause word alone.
    HandleOnOtherTab(#[serde(skip)] Option<String>),
    /// One fill named fields, or a submit target, on more than one tab.
    FieldsOnSeveralTabs,
    /// Coordinates reach outside the image of the view they name, whose size the sentence gives.
    /// The audit keeps the cause word alone.
    OutsideImage(#[serde(skip)] Option<ImageSize>),
    /// The selected tab shows a page governance refused. `Refusal::TabHeld` names its host.
    TabHeld,
    /// Another invocation owns the workspace lease.
    WorkspaceBusy,
    /// The selected resource belongs elsewhere.
    OwnershipMismatch { owner: Option<String> },
    /// The workspace is no longer admitted.
    WorkspaceClosed,
}

impl WorkspaceReason {
    /// Say which handle went stale and how, rather than that something is "not usable".
    #[must_use]
    pub fn summary(&self) -> String {
        match self {
            Self::NoTab => "This session has no open tab yet.".into(),
            Self::AmbiguousTab => {
                "More than one tab is open in this session, so the call must name one.".into()
            }
            Self::TabUnavailable => "That tab handle names no open tab in this session.".into(),
            Self::PageChanged => {
                "The page or a document it embeds changed or stopped answering while Ghostlight was working on it."
                    .into()
            }
            Self::StaleTarget { reason, help } => match (reason, help) {
                (StaleReason::Removed, StaleHelp::Replacement { .. }) => {
                    "That target is no longer on the page. One control on the page has the same role, name and row."
                }
                (StaleReason::Removed, _) => "That target is no longer on the page.",
                (StaleReason::Navigated, _) => "That target belongs to an older version of the page.",
                (StaleReason::TabClosed, _) => "That target's tab is closed.",
                (StaleReason::Unknown, _) => "Ghostlight does not know that target handle.",
            }
            .into(),
            Self::StaleView => "The page has moved since that screenshot was taken.".into(),
            Self::HandleOnOtherTab(Some(tab)) => {
                format!("That handle belongs to {tab}, another of this session's tabs.")
            }
            Self::HandleOnOtherTab(None) => {
                "That handle belongs to another of this session's tabs.".into()
            }
            Self::FieldsOnSeveralTabs => {
                "A fill works in one tab, and these targets are on more than one.".into()
            }
            Self::OutsideImage(Some(ImageSize { width, height })) => format!(
                "Those coordinates are outside the view's image, which is {width} by {height} pixels."
            ),
            Self::OutsideImage(None) => "Those coordinates are outside the view's image.".into(),
            Self::TabHeld => held_tab_summary(None),
            Self::WorkspaceBusy => {
                "Another Ghostlight action is already using this session.".into()
            }
            Self::OwnershipMismatch { owner: Some(owner) } => {
                format!("That handle belongs to another Ghostlight session ({owner}).")
            }
            Self::OwnershipMismatch { owner: None } => {
                "That handle belongs to a different Ghostlight session.".into()
            }
            Self::WorkspaceClosed => "This Ghostlight session has ended.".into(),
        }
    }

    /// Render the stable structured fact value.
    #[must_use]
    pub const fn as_fact(&self) -> &'static str {
        match self {
            Self::NoTab => "no_tab",
            Self::AmbiguousTab => "ambiguous_tab",
            Self::TabUnavailable => "tab_unavailable",
            Self::PageChanged => "page_changed",
            Self::StaleTarget { .. } => "stale_target",
            Self::StaleView => "stale_view",
            Self::HandleOnOtherTab(_) => "handle_on_other_tab",
            Self::FieldsOnSeveralTabs => "fields_on_several_tabs",
            Self::OutsideImage(_) => "outside_image",
            Self::TabHeld => "tab_held",
            Self::WorkspaceBusy => "workspace_busy",
            Self::OwnershipMismatch { .. } => "ownership_mismatch",
            Self::WorkspaceClosed => "workspace_closed",
        }
    }

    /// Render zero or one safe contextual recovery actions for this reason.
    #[must_use]
    pub fn next_steps(&self) -> Vec<String> {
        match self {
            Self::NoTab => vec![OPEN_FIRST_TAB.into()],
            Self::AmbiguousTab => {
                vec!["Repeat the call with tab set to the handle of the tab you mean, listed in tabs.".into()]
            }
            Self::TabUnavailable => {
                vec!["Call browser_tabs with action list to obtain current tab handles.".into()]
            }
            Self::PageChanged => {
                vec!["Repeat the call; it works on the page the tab shows now.".into()]
            }
            Self::StaleTarget { reason, help } => vec![match (reason, help) {
                (StaleReason::Removed, StaleHelp::Replacement { tool, target }) => {
                    format!("Repeat {tool} with target {target}.")
                }
                (StaleReason::Removed, StaleHelp::Candidates { named: true }) => {
                    "Pick a target from recovery_candidates by its context, or call browser_find for current target handles."
                        .into()
                }
                (StaleReason::Removed, StaleHelp::Candidates { named: false }) => {
                    "Pick a target from recovery_candidates by its role and nth, or call browser_find for current target handles."
                        .into()
                }
                (StaleReason::Removed | StaleReason::Unknown, _) => {
                    "Call browser_find or browser_inspect to obtain current target handles.".into()
                }
                (StaleReason::Navigated, _) => {
                    "Call browser_inspect to obtain current target handles.".into()
                }
                (StaleReason::TabClosed, _) => "Call browser_tabs to choose an open tab.".into(),
            }],
            Self::StaleView => {
                vec!["Call browser_screenshot to obtain a current view handle.".into()]
            }
            Self::HandleOnOtherTab(_) => vec![
                "Repeat the call with handles from one tab, and with tab left out or set to that tab."
                    .into(),
            ],
            Self::FieldsOnSeveralTabs => {
                vec!["Make one browser_fill_form call for each tab.".into()]
            }
            Self::OutsideImage(_) => vec![
                "Repeat with coordinates inside the image, or call browser_screenshot for a new view."
                    .into(),
            ],
            Self::TabHeld => vec![LEAVE_HELD_TAB.into()],
            Self::WorkspaceBusy => {
                vec!["Wait for the active Ghostlight invocation to finish.".into()]
            }
            Self::OwnershipMismatch { owner: Some(_) } => {
                vec!["Call browser_tabs with action list to see this session's tabs, then continue with those handles.".into()]
            }
            Self::OwnershipMismatch { owner: None } => {
                vec!["Collect fresh handles from this session, then continue with those.".into()]
            }
            Self::WorkspaceClosed => vec![
                "Start over; the next call opens a fresh session and old handles will not work."
                    .into(),
            ],
        }
    }
}
