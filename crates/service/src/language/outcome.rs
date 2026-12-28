//! Ghostlight-authored outcome language and its content-minimized measurement projection.

mod observed;
mod refusal;
#[cfg(test)]
mod tests;
mod workspace_reason;

pub use observed::*;
#[cfg(test)]
pub(crate) use refusal::ASK_FOR_THAT_BROWSER;
pub(crate) use refusal::REPEAT_IN_A_MOMENT;
pub use refusal::*;
#[cfg(test)]
use refusal::{SCRIPT_EXCEPTION_MAX_CHARS, SCRIPT_THREW_CODE};
pub use workspace_reason::*;

use super::area::{LeftOut, LeftOutKey};
use super::choices::ScrollDirection;
use super::field_echo::{self, HeldField};
use super::phrase::{article, counted, counted_or_none, one_line_bounded};
use super::wait::{Finding, WaitCondition};
use super::MAX_INSPECT_ITEMS;

/// The most characters a result's summary keeps. Longer summaries are cut at this bound, so a
/// summary that lists many things measures itself against it.
pub const SUMMARY_MAX_CHARS: usize = 500;

/// A summary followed by one closed note, within `SUMMARY_MAX_CHARS`. The summary is cut, never
/// the note, so the note survives a summary that already fills the bound.
#[must_use]
pub fn with_note(summary: &str, note: &str) -> String {
    if note.is_empty() {
        return summary.into();
    }
    let room = SUMMARY_MAX_CHARS.saturating_sub(note.chars().count() + 1);
    let kept: String = summary.chars().take(room).collect();
    format!("{kept} {note}")
}

/// What a controller is told when a person has paused Ghostlight (ADR-0126 Decision 4).
///
/// A pause refuses the next browser effect rather than suspending the invocation, because a
/// human-scale pause outlives an MCP request timeout. The refusal is reversible: a resume restores
/// ordinary work without the caller doing anything.
pub const HUMAN_PAUSE_DIRECTIVE: &str =
    "The user paused Ghostlight. Wait for further instructions.";

/// What a controller is told when a person has stopped the session (ADR-0126 Decision 5).
///
/// Terminal. Effect facts follow this sentence where they exist, and no retry is ever suggested.
pub const HUMAN_STOP_DIRECTIVE: &str =
    "The user asked to interrupt the process. Wait for further instructions.";

/// The boundary line for Ghostlight's own control page, authored once.
///
/// The compiled authority ends its ceilings with it, so the person's Policy page, the watch view
/// and `policy_explain` say the same thing.
pub const OWN_CONTROL_PAGE_CEILING: &str =
    "Ghostlight's own control page on this computer is never automated.";

/// The one way to give an empty session its first page, shared by every result that finds none.
pub(super) const OPEN_FIRST_TAB: &str = "Call browser_navigate with url to open a page.";

/// The noun named by a target-listing outcome.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TargetNoun {
    /// A semantic search match.
    Match,
    /// An inspected control.
    Control,
    /// An inspected structural or mixed page item.
    Item,
}

/// The user-visible scope of one screenshot capture.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CaptureKind {
    /// Current visual viewport.
    Viewport,
    /// Full document surface.
    FullPage,
    /// One semantic target.
    Target,
    /// One magnified region from a current screenshot view.
    Region,
}

/// What kind of thing an action touched, in words Ghostlight is willing to put in an audit.
///
/// A page authors its own `role` attribute, so the string that arrives is page content and can
/// say anything at all. Narrowing it here, once, at the boundary where it arrives, is what lets
/// a completed action say "Clicked a button" instead of "Clicked a target": the closed value is
/// what gets stored and spoken. A separate, governed label may identify the physical target.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TargetRole {
    Button,
    Link,
    Checkbox,
    Radio,
    Textbox,
    Combobox,
    /// An always-open list of options, such as a multi-select.
    ListBox,
    Slider,
    /// A numeric input, which the page reports as a spin button.
    NumberField,
    /// A file input. The page reports it as a text field; only an upload, which knows it attached
    /// files there, names it so.
    FileField,
    Tab,
    MenuItem,
    Option,
    Heading,
    Image,
    /// Anything Ghostlight does not recognize, including whatever a page invented.
    Control,
}

impl TargetRole {
    /// Narrow a page-authored role attribute to the closed vocabulary.
    #[must_use]
    pub fn classify(role: &str) -> Self {
        match role.trim().to_ascii_lowercase().as_str() {
            "button" => Self::Button,
            "link" => Self::Link,
            "checkbox" | "switch" => Self::Checkbox,
            "radio" => Self::Radio,
            "textbox" | "searchbox" => Self::Textbox,
            "combobox" => Self::Combobox,
            "listbox" => Self::ListBox,
            "slider" => Self::Slider,
            "spinbutton" => Self::NumberField,
            "tab" => Self::Tab,
            "menuitem" | "menuitemcheckbox" | "menuitemradio" => Self::MenuItem,
            "option" => Self::Option,
            "heading" => Self::Heading,
            "img" | "image" => Self::Image,
            _ => Self::Control,
        }
    }

    /// Render the noun for a sentence.
    #[must_use]
    pub const fn noun(self) -> &'static str {
        match self {
            Self::Button => "button",
            Self::Link => "link",
            Self::Checkbox => "checkbox",
            Self::Radio => "radio button",
            Self::Textbox => "text field",
            Self::Combobox => "dropdown",
            Self::ListBox => "list box",
            Self::Slider => "slider",
            Self::NumberField => "number field",
            Self::FileField => "file field",
            Self::Tab => "tab control",
            Self::MenuItem => "menu item",
            Self::Option => "option",
            Self::Heading => "heading",
            Self::Image => "image",
            Self::Control => "control",
        }
    }
}

/// Maximum number of visible characters retained from one browser-observed action label.
const TARGET_LABEL_MAX_CHARS: usize = 80;

/// Maximum number of visible characters retained from one JavaScript dialog's message.
const DIALOG_MESSAGE_MAX_CHARS: usize = 500;

/// The bounded human identity of the element an action actually used.
///
/// The role is always narrowed to Ghostlight's closed vocabulary. The optional name is page
/// content retained only when the effective governance snapshot permits it. `rebound` says the
/// action reached the element through a handle that followed its control across a re-render the
/// page proved (ADR-0198 Decision 17).
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ActionSubject {
    role: TargetRole,
    label: Option<String>,
    rebound: bool,
}

impl ActionSubject {
    /// Narrow and normalize one browser-observed physical subject.
    #[must_use]
    pub fn from_page(role: &str, name: &str, preserve_name: bool) -> Self {
        Self::with_role(TargetRole::classify(role), name, preserve_name)
    }

    /// Construct the safe unnamed fallback for an already narrowed semantic target.
    #[must_use]
    pub const fn unnamed(role: TargetRole) -> Self {
        Self {
            role,
            label: None,
            rebound: false,
        }
    }

    /// Say whether the action reached this element by following its handle through a re-render.
    #[must_use]
    pub const fn rebound(mut self, rebound: bool) -> Self {
        self.rebound = rebound;
        self
    }

    /// Add that an earlier call of the same operation followed this element's handle. Never
    /// clears a fact the action already holds.
    #[must_use]
    pub const fn also_rebound(mut self, rebound: bool) -> Self {
        self.rebound = self.rebound || rebound;
        self
    }

    /// Name an already narrowed role. The name is kept only when the governed snapshot
    /// preserves target names.
    #[must_use]
    pub fn with_role(role: TargetRole, name: &str, preserve_name: bool) -> Self {
        Self {
            role,
            label: if preserve_name {
                one_line_bounded(name, TARGET_LABEL_MAX_CHARS)
            } else {
                None
            },
            rebound: false,
        }
    }

    /// The same element as the file input an upload attached its files to, whatever role the page
    /// reported for it.
    #[must_use]
    pub const fn file_field(mut self) -> Self {
        self.role = TargetRole::FileField;
        self
    }

    /// The closed role of the element.
    pub(super) const fn role(&self) -> TargetRole {
        self.role
    }

    /// The bounded name, when the snapshot lets it be kept.
    pub(super) fn label(&self) -> Option<&str> {
        self.label.as_deref()
    }

    /// Whether both name one control, by role and name. Whether a handle followed it to get
    /// there does not make it another control.
    fn names_same_control(&self, other: &Self) -> bool {
        self.role == other.role && self.label == other.label
    }

    fn noun_phrase(&self) -> String {
        match &self.label {
            Some(label) => format!("the \"{label}\" {}", self.role.noun()),
            None => format!("{} {}", article(self.role.noun()), self.role.noun()),
        }
    }
}

/// Where a saved replay ended up.
///
/// Two of these never leave the browser, which is why they are separate outcomes rather than a
/// detail inside one: the sentence a reader gets should say where their replay actually is.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SavedTo {
    /// Attached to a file input on a page Ghostlight controls.
    PageTarget,
    /// Written by the browser's own download mechanism.
    Download,
    /// Returned to the client that asked for it.
    Client,
}

/// The kind of JavaScript dialog a page has open, narrowed to the browser's own closed names.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DialogKind {
    /// `alert`: a message with one button.
    Alert,
    /// `confirm`: a question to accept or dismiss.
    Confirm,
    /// `prompt`: a question that takes typed text.
    Prompt,
    /// `beforeunload`: the leave-this-page question.
    BeforeUnload,
    /// A kind the browser reported that this build does not name.
    Other,
}

impl DialogKind {
    /// Narrow the kind the browser reported.
    #[must_use]
    pub fn classify(reported: &str) -> Self {
        match reported {
            "alert" => Self::Alert,
            "confirm" => Self::Confirm,
            "prompt" => Self::Prompt,
            "beforeunload" => Self::BeforeUnload,
            _ => Self::Other,
        }
    }

    /// The name the `dialog_opened` fact carries.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Alert => "alert",
            Self::Confirm => "confirm",
            Self::Prompt => "prompt",
            Self::BeforeUnload => "beforeunload",
            Self::Other => "other",
        }
    }

    /// The sentence that says this dialog is open.
    const fn sentence(self) -> &'static str {
        match self {
            Self::Alert => "An alert dialog is now open.",
            Self::Confirm => "A confirm dialog is now open.",
            Self::Prompt => "A prompt dialog is now open.",
            Self::BeforeUnload => "A leave-page dialog is now open.",
            Self::Other => "A JavaScript dialog is now open.",
        }
    }
}

/// The step that clears a dialog once its status has been read.
const HANDLE_DIALOG_FIRST: &str =
    "Call browser_dialog with action accept or dismiss (or respond with text for a prompt) before continuing.";

/// The step that answers a prompt once its status has been read. Every 2.0 extension answers an
/// accept with the text in the prompt's field, as OK does, whether or not it reports that text.
const ANSWER_PROMPT: &str = "Call browser_dialog with action accept to answer with the text in its field, as OK does, respond with your own text, or dismiss, before continuing.";

/// What the status of a prompt says about the text in its field.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PromptField {
    /// The text the field holds, empty when the field is empty, as the extension reported it.
    Holds(String),
    /// The extension did not say what the field holds: one older than 2.0.1 does not report it.
    Unreported,
}

/// The step for a dialog the agent has not read yet: its status first, because accept answers a
/// prompt with its default text, as OK does, and only the message says whether that is wanted.
pub(super) const READ_DIALOG_FIRST: &str = "Call browser_dialog with action status to read it, then accept, dismiss, or respond with text for a prompt.";

/// The step after a script whose value is `{}` and that was sent awaited. A promise has resolved
/// by then, so what remains is a value JSON cannot show.
const EMPTY_OBJECT_AWAITED: &str = "The value {} is also how a DOM node, a Map or a class instance reads as JSON. Return plain fields, such as el.textContent or Array.from(map), to read them.";

/// The step after a script whose value is `{}` and that was sent as written. A promise the script
/// ends in was not awaited, and says nothing in JSON.
const EMPTY_OBJECT_NOT_AWAITED: &str = "The value {} is also how an unawaited promise, a DOM node or a Map reads as JSON. To wait for a promise, end the script with return await <promise>.";

/// Whether a script's value was `{}`, which several different things read as.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum EmptyObject {
    /// The value was something else, or was cut.
    Absent,
    /// The value was exactly `{}` and the script was sent awaited.
    Awaited,
    /// The value was exactly `{}` and the script was sent as written.
    NotAwaited,
}

/// What one completed browser action did in Ghostlight's product language.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Outcome {
    /// The workspace's bound tabs were listed, read live from the browser.
    TabsListed { count: usize },
    /// The authority in force was explained to the model (ADR-0136).
    PolicyExplained { capabilities: usize, layers: usize },
    /// A semantic selector matched zero or several visible controls. `more` says the page held
    /// more matches than the listing kept, so `matched` is a lower bound.
    SelectorUnresolved { matched: usize, more: bool },
    /// One governed flow finished with an explicit progress account.
    CompositionRan(super::composition::CompositionProgress),
    /// Invalid child inputs prevented entering the ordinary executor.
    StepNotStarted,

    /// One bounded document tree was returned to the caller and recorded as a snapshot.
    ///
    /// `differences` is present only when the previous snapshot covered the same root and depth,
    /// because a tree of another scope differs without the page changing.
    DocumentInspected {
        nodes: usize,
        truncated: bool,
        differences: Option<usize>,
    },
    /// One controlled tab was brought into view.
    TabActivated { host: Option<String> },
    /// A requested page was opened.
    PageOpened { host: Option<String> },
    /// A same-host tab Ghostlight opened and a released session of the same client left open was
    /// reused for the requested page (ADR-0137, ADR-0196 Decision 9).
    PageReused { host: Option<String> },
    /// A manually closed page was restored in a new controlled tab.
    PageRecovered { host: Option<String> },
    /// A close named a handle this session does not hold. Its tab may have closed, or a service
    /// before this one held it and it may still be open, so nothing is said about the tab
    /// (W-D4).
    TabNotHeld,
    /// An existing controlled page was navigated.
    PageNavigated { host: Option<String> },
    /// Browser history was traversed.
    HistoryTraversed {
        direction: String,
        host: Option<String>,
    },
    /// A controlled page was reloaded.
    PageReloaded { host: Option<String> },
    /// A controlled tab was closed.
    TabClosed,
    /// Every controlled tab in this session was closed (or kept open by the browser's preserve-tabs
    /// choice).
    AllTabsClosed { closed: usize, kept: usize },
    /// The person handed an open browser tab to this session from the extension popup.
    SharedTabReceived { host: Option<String> },
    /// Bounded page text was read.
    TextRead {
        words: usize,
        truncated: bool,
        host: Option<String>,
    },
    /// Semantic targets were inspected or found.
    TargetsListed {
        noun: TargetNoun,
        count: usize,
        host: Option<String>,
        /// What the listing left out, by key (ADR-0198 Decision 20).
        left_out: LeftOut,
    },
    /// A screenshot was captured.
    Captured {
        scope: CaptureKind,
        width: u32,
        height: u32,
    },
    /// A semantic target was clicked.
    TargetClicked {
        host: Option<String>,
        subject: ActionSubject,
    },
    /// A current screenshot point was clicked.
    PointClicked {
        host: Option<String>,
        x: u32,
        y: u32,
        subject: Option<ActionSubject>,
    },
    /// A page scroll ran. `moved` is false when nothing moved: the page was already at its end in
    /// that direction, or does not scroll that way (ADR-0205 Decision 8).
    PageScrolled {
        host: Option<String>,
        direction: ScrollDirection,
        moved: bool,
    },
    /// A semantic target was revealed.
    TargetRevealed {
        host: Option<String>,
        subject: ActionSubject,
    },
    /// Visible tab zoom was set.
    ZoomSet { percent: u16, host: Option<String> },
    /// The browser window was resized.
    WindowResized { width: u32, height: u32 },
    /// A semantic target or current screenshot point was hovered.
    Hovered {
        host: Option<String>,
        subject: Option<ActionSubject>,
    },
    /// Ordinary form controls were filled.
    FormFilled {
        fields: usize,
        submitted: bool,
        host: Option<String>,
        /// What the page holds in the fields worth reading back. Audit never holds it.
        held: Vec<HeldField>,
        /// Whether a field or the submit control was reached by a handle that followed its
        /// control through a re-render (ADR-0198 Decision 17).
        rebound: bool,
    },
    /// Ordinary text was typed through browser input events.
    TextTyped {
        host: Option<String>,
        subject: ActionSubject,
        characters: usize,
    },
    /// An explicit keyboard action was sent.
    ///
    /// `key` is present only for a named key. A single literal character is the caller's own
    /// input and stays out of a sentence that is written to the audit.
    KeyboardSent {
        host: Option<String>,
        key: Option<String>,
        subject: Option<ActionSubject>,
    },
    /// A drag completed.
    Dragged {
        host: Option<String>,
        source: Option<ActionSubject>,
        destination: Option<ActionSubject>,
    },
    /// Explicitly named local files were uploaded.
    FilesUploaded {
        count: usize,
        host: Option<String>,
        subject: Option<ActionSubject>,
    },
    /// A bounded page script was evaluated.
    ScriptEvaluated {
        host: Option<String>,
        empty_object: EmptyObject,
    },
    /// An explicit observable condition was awaited.
    Waited {
        condition: WaitCondition,
        elapsed_ms: u64,
        finding: Finding,
        host: Option<String>,
    },
    /// A browser dialog was resolved.
    DialogHandled { accepted: bool },
    /// Current JavaScript-dialog state was observed, with the dialog's message when the browser
    /// reported one.
    DialogObserved {
        present: bool,
        message: Option<String>,
        /// `Some` for a prompt, with what its field holds when the extension reported it.
        prompt: Option<PromptField>,
    },
    /// Bounded console and network diagnostics were read.
    DiagnosticsRead {
        count: usize,
        capture_started: bool,
        problems_only: bool,
        host: Option<String>,
    },
    /// A memory-only recording began.
    RecordingStarted { host: Option<String> },
    /// Memory-only recording state was read. `active` is whether capture is still running; a
    /// recording that stopped keeps its frames for a save.
    RecordingObserved {
        frames: usize,
        duration_ms: u64,
        active: bool,
    },
    /// An active memory-only recording stopped.
    RecordingStopped { duration_ms: u64 },
    /// Recording ended when its admitted document scope could no longer be verified.
    ///
    /// The adapter stops for any frame, not only the top page: a navigation or reload in any
    /// frame, a frame added or removed, or a document set it cannot list. The sentence says
    /// exactly that much and never claims the tab itself moved.
    RecordingBoundary { duration_ms: u64 },
    /// A recording was encoded as an animated GIF and delivered.
    RecordingSaved {
        /// How long the replay plays.
        duration_ms: u64,
        delivery: SavedTo,
        /// Whether describing the page target the replay was attached to followed its handle
        /// through a re-render (ADR-0198 Decision 17). Only a page target has a handle.
        rebound: bool,
    },
    /// Captured recording bytes were erased.
    RecordingDiscarded,
    /// An action completed and left a JavaScript dialog open on its page.
    ///
    /// The action happened, so its own sentence stands; the dialog is the page's answer to it and
    /// blocks the page until it is handled.
    DialogOpened {
        /// The completed action, in its own words.
        action: Box<Outcome>,
        /// The kind of dialog it left open.
        dialog: DialogKind,
    },
}

/// A compact copy for text-only clients. The structured value and flow references
/// keep their separate operation budget. JSON quoting preserves string boundaries.
pub(crate) fn script_digest(value: &serde_json::Value, truncated: bool) -> String {
    const LIMIT: usize = 4096;
    let encoded = value.to_string();
    let mut chars = encoded.chars();
    let excerpt: String = chars.by_ref().take(LIMIT).collect();
    let suffix = if truncated || chars.next().is_some() {
        " (truncated)"
    } else {
        ""
    };
    format!("Result{suffix}: {excerpt}")
}

/// Language for sequences that stopped before a normal completion.
#[derive(Clone, Copy)]
pub(crate) enum MemberKind {
    Close,
    Key,
}

impl MemberKind {
    pub(crate) fn stopped(
        self,
        done: usize,
        kept: usize,
        total: usize,
        uncertain: bool,
        reason: &str,
    ) -> String {
        let progress = match self {
            Self::Close => format!("Closed {done} of {total} tabs and kept {kept}."),
            Self::Key => format!("Confirmed {done} of {total} keystrokes."),
        };
        let detail = if uncertain {
            "The last attempt could not be confirmed."
        } else {
            reason
        };
        format!("{progress} {detail}")
            .chars()
            .take(SUMMARY_MAX_CHARS)
            .collect()
    }
}

impl Outcome {
    /// Render the bounded Ghostlight-authored account of what happened.
    #[must_use]
    pub fn summary(&self) -> String {
        match self {
            Self::DocumentInspected {
                nodes,
                truncated: _,
                differences,
            } => {
                let returned = format!(
                    "Returned the document outline: {}",
                    counted(*nodes, "node", "nodes")
                );
                match differences {
                    None => format!("{returned}."),
                    Some(0) => format!("{returned}, matching the previous outline."),
                    Some(differences) => format!(
                        "{returned}, {} from the previous outline.",
                        counted(*differences, "difference", "differences")
                    ),
                }
            }
            Self::CompositionRan(progress) => progress.summary(),
            Self::StepNotStarted => "This step could not start.".into(),

            Self::SelectorUnresolved { matched, more } => {
                if *matched == 0 {
                    "No visible control matched the semantic selector in the inspected content."
                        .into()
                } else if *more {
                    format!(
                        "At least {matched} visible controls matched the semantic selector; none was chosen."
                    )
                } else {
                    format!(
                        "{matched} visible controls matched the semantic selector; none was chosen."
                    )
                }
            }
            Self::TabsListed { count } => {
                format!("Listed {} in this session.", counted(*count, "tab", "tabs"))
            }
            Self::PolicyExplained {
                capabilities,
                layers,
            } => format!(
                "Explained what agents may do: {}, {}.",
                counted(*capabilities, "capability area", "capability areas"),
                counted_or_none(*layers, "policy layer", "policy layers")
            ),
            Self::TabActivated { host } => {
                format!("Brought {} into view.", place(host, "the controlled tab"))
            }
            Self::PageOpened { host } => {
                format!("Opened {}.", place(host, "the requested page"))
            }
            Self::PageReused { host } => match host {
                Some(host) => format!("Reused the {host} tab."),
                None => "Reused the existing tab.".to_string(),
            },
            Self::PageRecovered { host } => page_recovered_summary(host.as_deref()),
            Self::TabNotHeld => tab_not_held_summary(),
            Self::PageNavigated { host } => {
                format!("Navigated to {}.", place(host, "the requested page"))
            }
            Self::HistoryTraversed { direction, host } => {
                format!("Went {direction} to {}.", place(host, "the previous page"))
            }
            Self::PageReloaded { host } => {
                format!("Reloaded {}.", on_page(host))
            }
            Self::TabClosed => "Closed the controlled tab.".into(),
            Self::AllTabsClosed { closed, kept: 0 } => {
                format!("Closed {} in this session.", counted(*closed, "tab", "tabs"))
            }
            Self::AllTabsClosed { closed, kept } => format!(
                "Closed {} in this session; the browser kept {} open.",
                counted(*closed, "tab", "tabs"),
                counted(*kept, "tab", "tabs")
            ),
            Self::SharedTabReceived { host } => {
                format!("Received {} from the user.", place(host, "a shared tab"))
            }
            Self::TextRead { words, host, .. } => format!(
                "Read {} from {}.",
                counted(*words, "word", "words"),
                on_page(host)
            ),
            Self::TargetsListed {
                noun: TargetNoun::Match,
                count,
                host,
                ..
            } => format!(
                "Found {} on {}.",
                counted(*count, "match", "matches"),
                on_page(host)
            ),
            Self::TargetsListed {
                noun: TargetNoun::Control,
                count,
                host,
                ..
            } => format!(
                "Found {} on {}.",
                counted(*count, "control", "controls"),
                on_page(host)
            ),
            Self::TargetsListed {
                noun: TargetNoun::Item,
                count,
                host,
                ..
            } => format!(
                "Found {} on {}.",
                counted(*count, "item", "items"),
                on_page(host)
            ),
            Self::Captured {
                scope,
                width,
                height,
            } => format!(
                "Captured the {} at {width}x{height}.",
                match scope {
                    CaptureKind::Viewport => "viewport",
                    CaptureKind::FullPage => "full page",
                    CaptureKind::Target => "target",
                    CaptureKind::Region => "magnified region",
                }
            ),
            Self::TargetClicked { host, subject } => {
                format!(
                    "Clicked {} on {}.",
                    subject.noun_phrase(),
                    on_page(host)
                )
            }
            Self::PointClicked {
                host,
                subject: Some(subject),
                ..
            } => {
                format!(
                    "Clicked {} on {}.",
                    subject.noun_phrase(),
                    on_page(host)
                )
            }
            Self::PointClicked {
                host,
                x,
                y,
                subject: None,
            } => {
                format!("Clicked at {x},{y} on {}.", on_page(host))
            }
            Self::PageScrolled {
                host,
                direction,
                moved: true,
            } => {
                format!("Scrolled {} on {}.", direction.as_str(), on_page(host))
            }
            Self::PageScrolled {
                host,
                direction,
                moved: false,
            } => format!(
                "Nothing moved: {} is already at its end going {}, or does not scroll that way.",
                on_page(host),
                direction.as_str()
            ),
            Self::TargetRevealed { host, subject } => format!(
                "Scrolled {} into view on {}.",
                subject.noun_phrase(),
                on_page(host)
            ),
            Self::ZoomSet { percent, host } => {
                format!("Set zoom to {percent}% on {}.", on_page(host))
            }
            Self::WindowResized { width, height } => {
                format!("Resized the browser window to {width}x{height}.")
            }
            Self::Hovered {
                host,
                subject: Some(subject),
            } => format!(
                "Hovered {} on {}.",
                subject.noun_phrase(),
                on_page(host)
            ),
            Self::Hovered {
                host,
                subject: None,
            } => format!("Hovered a point on {}.", on_page(host)),
            Self::FormFilled {
                fields,
                submitted,
                host,
                held,
                ..
            } => {
                let readings = field_echo::readings(held);
                let mut summary = format!(
                    "Filled {} on {}",
                    counted(*fields, "field", "fields"),
                    on_page(host)
                );
                if *submitted {
                    summary.push_str(" and submitted the form");
                }
                if let Some(after) = readings.after_clause() {
                    summary.push_str(": ");
                    summary.push_str(after);
                }
                summary.push('.');
                summary.push_str(&readings.trailing());
                summary
            }
            Self::TextTyped {
                host,
                subject,
                characters,
            } => format!(
                "Typed {} into {} on {}.",
                counted(*characters, "character", "characters"),
                subject.noun_phrase(),
                on_page(host)
            ),
            Self::KeyboardSent {
                host,
                key: Some(key),
                subject,
            } => match subject {
                Some(subject) => format!(
                    "Pressed {key} in {} on {}.",
                    subject.noun_phrase(),
                    on_page(host)
                ),
                None => format!("Pressed {key} on {}.", on_page(host)),
            },
            Self::KeyboardSent {
                host,
                key: None,
                subject,
            } => match subject {
                Some(subject) => format!(
                    "Pressed a key in {} on {}.",
                    subject.noun_phrase(),
                    on_page(host)
                ),
                None => format!("Pressed a key on {}.", on_page(host)),
            },
            // Both ends landing on one named control is a drag inside it, such as a slider or a
            // canvas, and "onto itself" would misdescribe it.
            Self::Dragged {
                host,
                source: Some(source),
                destination: Some(destination),
            } if source.names_same_control(destination) && source.label.is_some() => format!(
                "Dragged across {} on {}.",
                source.noun_phrase(),
                on_page(host)
            ),
            Self::Dragged {
                host,
                source: Some(source),
                destination: Some(destination),
            } => format!(
                "Dragged {} onto {} on {}.",
                source.noun_phrase(),
                destination.noun_phrase(),
                on_page(host)
            ),
            Self::Dragged { host, .. } => format!(
                "Dragged one point to another on {}.",
                on_page(host)
            ),
            Self::FilesUploaded {
                count,
                host,
                subject,
            } => match subject {
                Some(subject) => format!(
                    "Uploaded {} through {} on {}.",
                    counted(*count, "file", "files"),
                    subject.noun_phrase(),
                    on_page(host)
                ),
                None => format!(
                    "Uploaded {} to {}.",
                    counted(*count, "file", "files"),
                    on_page(host)
                ),
            },
            Self::ScriptEvaluated { host, .. } => {
                format!("Executed JavaScript on {}.", on_page(host))
            }
            Self::Waited {
                condition,
                elapsed_ms,
                finding,
                host,
            } => waited(*condition, *elapsed_ms, *finding, host),
            Self::DialogHandled { accepted: true } => "Accepted the browser dialog.".into(),
            Self::DialogHandled { accepted: false } => "Dismissed the browser dialog.".into(),
            Self::DialogObserved {
                present: true,
                message,
                prompt,
            } => dialog_observed(message.as_deref(), prompt.as_ref()),
            Self::DialogObserved { present: false, .. } => {
                "No JavaScript dialog is currently visible.".into()
            }
            Self::DiagnosticsRead {
                count,
                problems_only,
                host,
                ..
            } => format!(
                "Found {} on {}.",
                if *problems_only {
                    counted(*count, "problem", "problems")
                } else {
                    counted(*count, "observation", "observations")
                },
                on_page(host)
            ),
            Self::RecordingStarted { host } => {
                format!("Started recording {}.", on_page(host))
            }
            Self::RecordingObserved {
                frames,
                duration_ms,
                active: true,
            } => format!(
                "Recording for {}, {} so far.",
                spanned(*duration_ms),
                counted(*frames, "frame", "frames")
            ),
            Self::RecordingObserved {
                frames,
                duration_ms,
                active: false,
            } => format!(
                "A stopped recording of {} with {} is ready to save.",
                spanned(*duration_ms),
                counted(*frames, "frame", "frames")
            ),
            Self::RecordingStopped { duration_ms } => {
                format!("Stopped recording after {}.", spanned(*duration_ms))
            }
            Self::RecordingBoundary { duration_ms } => format!(
                "Recording stopped after {} because the page, or a frame inside it, loaded new content or went away. The captured portion is available.",
                spanned(*duration_ms)
            ),
            Self::RecordingSaved {
                duration_ms,
                delivery,
                ..
            } => {
                let replay = format!("a replay of {} of page changes", spanned(*duration_ms));
                match delivery {
                    SavedTo::Client => format!("Saved {replay}."),
                    SavedTo::PageTarget => format!("Attached {replay} to the page."),
                    SavedTo::Download => format!("Downloaded {replay}."),
                }
            }
            Self::RecordingDiscarded => "Erased the recording.".into(),
            Self::DialogOpened { action, dialog } => {
                format!("{} {}", action.summary(), dialog.sentence())
            }
        }
    }

    /// Whether this completed action can leave a dialog open on its page.
    ///
    /// Reading, listing, waiting and the dialog and recording tools never open one; the actions
    /// that drive the page do.
    #[must_use]
    pub const fn can_open_dialog(&self) -> bool {
        matches!(
            self,
            Self::TargetClicked { .. }
                | Self::PointClicked { .. }
                | Self::PageScrolled { .. }
                | Self::TargetRevealed { .. }
                | Self::Hovered { .. }
                | Self::FormFilled { .. }
                | Self::TextTyped { .. }
                | Self::KeyboardSent { .. }
                | Self::Dragged { .. }
                | Self::FilesUploaded { .. }
                | Self::ScriptEvaluated { .. }
                | Self::PageNavigated { .. }
                | Self::PageReloaded { .. }
                | Self::HistoryTraversed { .. }
        )
    }

    /// Say that this action left a dialog open.
    #[must_use]
    pub fn with_open_dialog(self, dialog: DialogKind) -> Self {
        Self::DialogOpened {
            action: Box::new(self),
            dialog,
        }
    }

    /// Render at most two safe contextual recovery actions for this outcome.
    #[must_use]
    pub fn next_steps(&self) -> Vec<String> {
        match self {
            Self::TabsListed { count: 0 } => vec![OPEN_FIRST_TAB.into()],
            Self::TabNotHeld => vec![
                "Call browser_tabs with action list to see this session's tabs.".into(),
            ],
            Self::TargetsListed { count: 0, .. } => vec![
                "Try a different search term, scroll to reveal content, or use browser_inspect to view available page controls.".into(),
            ],
            Self::TargetsListed {
                noun,
                count,
                left_out,
                ..
            } => left_out_step(*noun, *count, left_out).into_iter().collect(),
            Self::TextRead {
                words: 0,
                truncated: false,
                ..
            } => vec![
                "Wait for the page to finish rendering with browser_wait, or inspect controls with browser_inspect.".into(),
            ],
            Self::TextRead {
                truncated: true, ..
            } => vec![
                "Call browser_read with offset to continue reading, raise max_chars (up to 50000), or pass a section target.".into(),
            ],
            Self::DocumentInspected { nodes: 0, .. } => vec![
                "Wait for the page to finish loading with browser_wait, or inspect without a root selector.".into(),
            ],
            Self::DocumentInspected {
                truncated: true, ..
            } => vec!["Narrow the subtree root or depth to capture the rest.".into()],
            Self::SelectorUnresolved { .. } => vec![
                "Use browser_find with text visible on the page, inspect for fresh handles, or narrow the selector with role and exact.".into(),
            ],
            Self::CompositionRan(progress) => progress.next_steps(),
            Self::Waited {
                finding: Finding::Unmet,
                ..
            } => vec![
                "Read or inspect the page to see its current state before choosing another action."
                    .into(),
            ],
            // Reading again meets the same unread content; a capture shows it.
            Self::Waited {
                finding: Finding::Unproven,
                ..
            } => vec![
                "browser_screenshot shows the page as rendered, embedded documents included."
                    .into(),
            ],
            Self::DialogObserved {
                present: true,
                prompt: Some(_),
                ..
            } => vec![ANSWER_PROMPT.into()],
            Self::DialogObserved { present: true, .. } => vec![HANDLE_DIALOG_FIRST.into()],
            Self::ScriptEvaluated {
                empty_object: EmptyObject::Awaited,
                ..
            } => vec![EMPTY_OBJECT_AWAITED.into()],
            Self::ScriptEvaluated {
                empty_object: EmptyObject::NotAwaited,
                ..
            } => vec![EMPTY_OBJECT_NOT_AWAITED.into()],
            Self::DialogOpened { action, .. } => {
                let mut steps = vec![READ_DIALOG_FIRST.to_owned()];
                steps.extend(action.next_steps());
                steps.truncate(2);
                steps
            }
            Self::DiagnosticsRead {
                count: 0,
                capture_started: true,
                ..
            } => vec![
                "Reproduce the problem or reload the page, then call browser_diagnose again."
                    .into(),
            ],
            _ => vec![],
        }
    }

    /// Whether the action used a handle that followed its control through a re-render.
    ///
    /// Only the closed fact is kept. The handle, the row and the link stay in the page.
    #[must_use]
    pub fn rebound(&self) -> bool {
        match self {
            Self::TargetClicked { subject, .. }
            | Self::TargetRevealed { subject, .. }
            | Self::TextTyped { subject, .. } => subject.rebound,
            Self::FormFilled { rebound, .. } | Self::RecordingSaved { rebound, .. } => *rebound,
            Self::PointClicked { subject, .. }
            | Self::Hovered { subject, .. }
            | Self::KeyboardSent { subject, .. }
            | Self::FilesUploaded { subject, .. } => {
                subject.as_ref().is_some_and(|subject| subject.rebound)
            }
            Self::Dragged {
                source,
                destination,
                ..
            } => [source, destination]
                .into_iter()
                .flatten()
                .any(|subject| subject.rebound),
            Self::DialogOpened { action, .. } => action.rebound(),
            _ => false,
        }
    }

    /// Project the measurements named by the sentence, and whether a handle followed its control,
    /// into the audit vocabulary.
    #[must_use]
    pub fn observed(&self) -> Observed {
        Observed {
            rebound: self.rebound(),
            ..self.measurements()
        }
    }

    /// The measurements the sentence names.
    fn measurements(&self) -> Observed {
        match self {
            Self::TabsListed { count } | Self::AllTabsClosed { closed: count, .. } => Observed {
                count: measured(*count),
                ..Observed::default()
            },
            Self::PolicyExplained {
                capabilities: count,
                ..
            } => Observed {
                count: measured(*count),
                ..Observed::default()
            },
            Self::DocumentInspected { nodes, .. } => Observed {
                count: measured(*nodes),
                ..Observed::default()
            },
            Self::CompositionRan(progress) => Observed {
                count: measured(progress.counts.succeeded),
                ..Observed::default()
            },
            Self::SelectorUnresolved { matched: count, .. } => Observed {
                count: measured(*count),
                ..Observed::default()
            },
            // Both halves of the sentence, so the record says as much as the words beside it.
            Self::TextRead {
                words: count, host, ..
            }
            | Self::TargetsListed { count, host, .. }
            | Self::FilesUploaded { count, host, .. }
            | Self::DiagnosticsRead { count, host, .. }
            | Self::FormFilled {
                fields: count,
                host,
                ..
            } => Observed {
                count: measured(*count),
                host: host.clone(),
                ..Observed::default()
            },
            Self::TextTyped {
                characters: count,
                host,
                ..
            } => Observed {
                count: measured(*count),
                host: host.clone(),
                ..Observed::default()
            },
            Self::RecordingObserved { frames: count, .. } => Observed {
                count: measured(*count),
                ..Observed::default()
            },
            Self::Captured { width, height, .. } => Observed {
                width: Some(*width),
                height: Some(*height),
                ..Observed::default()
            },
            Self::WindowResized { width, height } => Observed {
                width: Some(*width),
                height: Some(*height),
                ..Observed::default()
            },
            // The audit line and its sentence must name the same number. The exact milliseconds
            // stay in the facts, where precision belongs.
            Self::Waited {
                elapsed_ms, host, ..
            } => Observed {
                count: measured(whole_seconds(*elapsed_ms)),
                host: host.clone(),
                ..Observed::default()
            },
            Self::RecordingStopped {
                duration_ms: measure,
            }
            | Self::RecordingBoundary {
                duration_ms: measure,
            }
            | Self::RecordingSaved {
                duration_ms: measure,
                ..
            } => Observed {
                count: measured(whole_seconds(*measure)),
                ..Observed::default()
            },
            Self::TabActivated { host }
            | Self::SharedTabReceived { host }
            | Self::PageOpened { host }
            | Self::PageReused { host }
            | Self::PageRecovered { host }
            | Self::PageNavigated { host }
            | Self::HistoryTraversed { host, .. }
            | Self::PageReloaded { host }
            | Self::TargetClicked { host, .. }
            | Self::PointClicked { host, .. }
            | Self::PageScrolled { host, .. }
            | Self::TargetRevealed { host, .. }
            | Self::ZoomSet { host, .. }
            | Self::Hovered { host, .. }
            | Self::KeyboardSent { host, .. }
            | Self::Dragged { host, .. }
            | Self::ScriptEvaluated { host, .. }
            | Self::RecordingStarted { host } => Observed {
                host: host.clone(),
                ..Observed::default()
            },
            Self::DialogOpened { action, .. } => action.measurements(),
            Self::TabClosed
            | Self::TabNotHeld
            | Self::DialogHandled { .. }
            | Self::DialogObserved { .. }
            | Self::StepNotStarted
            | Self::RecordingDiscarded => Observed::default(),
        }
    }
}

/// Human-only status for an admitted job still waiting for earlier work.
pub const WAITING_FOR_WORK: &str = "Waiting for earlier browser work";

/// The fact that carries the word of a stale target handle, beside the reason `stale_target`.
pub const STALE_FACT: &str = "stale";
/// The fact that carries the word of a document refusal's cause, beside the reason
/// `document_unavailable`.
pub const DOCUMENT_CAUSE_FACT: &str = "document_cause";
/// The fact that lists the controls a stale-target refusal offers, each with a fresh handle.
pub const RECOVERY_CANDIDATES_FACT: &str = "recovery_candidates";
/// The fact that names the one control the page proved is the stale handle's control.
pub const REPLACEMENT_FACT: &str = "replacement";
/// The fact that lists this session's tabs, each with its handle, title and URL, in an
/// `ambiguous_tab` refusal, so the caller can repeat the call naming its own tab.
pub const CANDIDATE_TABS_FACT: &str = "tabs";
/// The fact that names the tab a `handle_on_other_tab` refusal's handle belongs to.
pub const HANDLE_TAB_FACT: &str = "handle_tab";
/// The fact that gives the `width` and `height` of the image an `outside_image` refusal's view
/// shows.
pub const IMAGE_SIZE_FACT: &str = "image";
/// The fact that names, as the window does, the agent of the session an `ownership_mismatch`
/// refusal's handle belongs to, when an agent is named.
pub const OWNER_FACT: &str = "owner_workspace";
/// The fact that holds the page's own description of what a script threw, in a `script_threw`
/// refusal. It is page data: the sentence quotes it bounded to one line, and durable history
/// never keeps it.
pub const EXCEPTION_FACT: &str = "exception";

/// The label that introduces the safe next steps in a result's model-facing text.
const NEXT_STEPS_LABEL: &str = "Next:";

/// Render a result's model-facing text: the summary, then its safe next steps, if any.
#[must_use]
pub fn model_text<S: AsRef<str>>(summary: &str, next_steps: &[S]) -> String {
    let mut text = summary.to_owned();
    if !next_steps.is_empty() {
        text.push(' ');
        text.push_str(NEXT_STEPS_LABEL);
        for step in next_steps {
            text.push(' ');
            text.push_str(step.as_ref());
        }
    }
    text
}

/// Authored sentence for a navigation that recreated a dead tab binding.
#[must_use]
fn page_recovered_summary(host: Option<&str>) -> String {
    match host {
        Some(host) => format!("That tab was gone; opened {host} in a new tab."),
        None => "That tab was gone; opened the requested page in a new tab.".into(),
    }
}

/// Authored sentence for closing a handle this session does not hold.
fn tab_not_held_summary() -> String {
    "This session no longer holds that tab, so nothing was closed.".into()
}

fn place<'a>(host: &'a Option<String>, fallback: &'static str) -> &'a str {
    host.as_deref().unwrap_or(fallback)
}

/// The page's host, or "the page" when its address has none.
fn on_page(host: &Option<String>) -> &str {
    place(host, "the page")
}

/// Say what the page did, not which condition constant was evaluated.
///
/// "Wait condition text_present was satisfied after 1687 ms" describes the mechanism doing the
/// looking. A reader wants to know that the text showed up, and roughly when.
fn waited(
    condition: WaitCondition,
    elapsed_ms: u64,
    finding: Finding,
    host: &Option<String>,
) -> String {
    let location = on_page(host);
    let (subject, arrived, missing) = match condition {
        WaitCondition::LoadReady => (None, "finished loading", "never finished loading"),
        WaitCondition::TextPresent => (Some("Text"), "appeared", "never appeared"),
        WaitCondition::TextAbsent => (Some("Text"), "disappeared", "never disappeared"),
        WaitCondition::UrlContains => (Some("The address"), "matched", "never matched"),
        WaitCondition::TargetPresent => (Some("The target"), "appeared", "never appeared"),
        WaitCondition::TargetAbsent => (Some("The target"), "disappeared", "never disappeared"),
        WaitCondition::SelectorPresent => (
            Some("The selector"),
            "matched a control",
            "matched no control",
        ),
        WaitCondition::VisualSettle => (
            Some("The view"),
            "settled visually",
            "never settled visually",
        ),
        // A duration watches nothing on the page; it only lets time pass.
        WaitCondition::Duration => return format!("Waited {} on {location}.", spanned(elapsed_ms)),
    };
    let clause = |verb: &str| {
        subject.map_or_else(
            || format!("{location} {verb}"),
            |subject| format!("{subject} {verb} on {location}"),
        )
    };
    match finding {
        Finding::Met => format!("{} in {}.", clause(arrived), spanned(elapsed_ms)),
        Finding::Unmet => format!("{} within {}.", clause(missing), spanned(elapsed_ms)),
        // Only an absence can be unproven. The sentence says what was read and what was not,
        // never that the thing stayed.
        Finding::Unproven => format!(
            "{} was gone from everything Ghostlight could read on {location} after {}, but part of the page could not be read, so its absence could not be established.",
            subject.unwrap_or("It"),
            spanned(elapsed_ms)
        ),
    }
}

/// "30 seconds", the way someone watching would say it.
///
/// A replay is worth as much time as it plays for. How many frames survived encoding and how
/// many bytes they became are mechanism: real, worth keeping in the facts, and of no interest
/// to whoever asked for the recording.
fn spanned(duration_ms: u64) -> String {
    match whole_seconds(duration_ms) {
        0 => "under a second".into(),
        seconds => counted(seconds, "second", "seconds"),
    }
}

/// The rounded second count the summary says, so the measurement beside it agrees.
fn whole_seconds(duration_ms: u64) -> usize {
    if duration_ms < 500 {
        return 0;
    }
    usize::try_from(duration_ms.saturating_add(500) / 1_000).unwrap_or(usize::MAX)
}

/// The sentence for a dialog that is showing: its message when the browser reported one and, for
/// a prompt, what its field holds when the extension reported it.
fn dialog_observed(message: Option<&str>, prompt: Option<&PromptField>) -> String {
    let shown = if prompt.is_some() {
        "A prompt dialog is currently visible"
    } else {
        "A JavaScript dialog is currently visible"
    };
    let opening =
        match message.and_then(|message| one_line_bounded(message, DIALOG_MESSAGE_MAX_CHARS)) {
            Some(message) => format!("{shown}: \"{message}\"."),
            None => format!("{shown}."),
        };
    let field = match prompt {
        Some(PromptField::Holds(text)) => match one_line_bounded(text, DIALOG_MESSAGE_MAX_CHARS) {
            Some(text) => format!(" Its field holds \"{text}\"."),
            None if text.is_empty() => " Its field is empty.".to_owned(),
            None => " Its field holds only spaces.".to_owned(),
        },
        Some(PromptField::Unreported) | None => String::new(),
    };
    format!("{opening}{field}")
}

/// The step after a listing the cap cut: how many controls or matches were left out, and how to
/// reach them. It names the tier that matters most among those cut, because that is the one the
/// caller most likely wants. Hidden controls never get a step.
fn left_out_step(noun: TargetNoun, count: usize, left_out: &LeftOut) -> Option<String> {
    let (key, place) = [
        (LeftOutKey::Content, "page content"),
        (LeftOutKey::Aside, "aside"),
        (LeftOutKey::Chrome, "header, nav and footer"),
    ]
    .into_iter()
    .find(|(key, _)| left_out.count(*key) > 0)?;
    let amount = left_out.count(key);
    let verb = if amount == 1 { "was" } else { "were" };
    match noun {
        TargetNoun::Match => {
            let max_results = super::bounds::FIND_RESULTS.max;
            let what = counted(
                amount,
                &format!("{place} match"),
                &format!("{place} matches"),
            );
            if count < max_results {
                Some(format!(
                    "{what} {verb} left out to fit; raise max_results (up to {max_results}) or pass a root target or more specific text."
                ))
            } else {
                Some(format!(
                    "{what} {verb} left out to fit; pass a root target or more specific text."
                ))
            }
        }
        TargetNoun::Control | TargetNoun::Item => {
            let (singular, plural) = match noun {
                TargetNoun::Control => ("control", "controls"),
                TargetNoun::Item => ("item", "items"),
                TargetNoun::Match => unreachable!(),
            };
            let what = counted(
                amount,
                &format!("{place} {singular}"),
                &format!("{place} {plural}"),
            );
            if count < MAX_INSPECT_ITEMS {
                Some(format!(
                    "{what} {verb} left out to fit; raise max_items (up to {MAX_INSPECT_ITEMS}), pass root, or call browser_find to narrow by text."
                ))
            } else {
                Some(format!(
                    "{what} {verb} left out to fit; pass root, or call browser_find to narrow by text."
                ))
            }
        }
    }
}

fn measured<T: TryInto<u32>>(value: T) -> Option<u32> {
    Some(value.try_into().unwrap_or(u32::MAX))
}
