//! Tests for outcome, refusal, workspace-reason, and observed product language.

use serde_json::{json, Value};

use super::{
    ActionSubject, BlockedReason, BrowserRecoveryReason, BrowserUnavailableReason, CancelCause,
    CaptureKind, CheckFailure, DialogKind, EmptyObject, ExtensionAdvice, FileProblem, ImageSize,
    Observed, Outcome, PolicyAuthor, PrimitiveCause, QuitCause, Refusal, SavedTo, StaleHelp,
    TargetNoun, TargetRole, WorkspaceReason, HUMAN_PAUSE_DIRECTIVE, HUMAN_STOP_DIRECTIVE,
    REPEAT_IN_A_MOMENT, SCRIPT_EXCEPTION_MAX_CHARS, SCRIPT_THREW_CODE, TARGET_LABEL_MAX_CHARS,
};
use crate::governance::ReasonCode;
use crate::intake::session::IntakeChannel;
use crate::language::area::{LeftOut, LeftOutKey};
use crate::language::audit::AuditRefusal;
use crate::language::document_refusal::DocumentCause;
use crate::language::field_problem::ControlRef;
use crate::language::page_refusal::{PageGesture, PageRefusal};
use crate::language::wait::Finding;
use crate::language::WaitCondition;
use crate::workspace::StaleReason;

/// Contract with the collectors that read the audit file: every field an audit line's
/// `observed` can carry is documented in docs/guides/siem-integration.md, the guide a person
/// configures a collector from. The literal names every field, so a new one must be set here,
/// and fails until the guide documents it.
#[test]
fn every_observed_fact_is_documented_for_the_collectors_that_read_it() {
    let guide = include_str!("../../../../../docs/guides/siem-integration.md");
    let every_field = Observed {
        host: Some("example.com".into()),
        readiness: Some("complete".into()),
        count: Some(1240),
        width: Some(1280),
        height: Some(720),
        rebound: true,
    };
    let encoded = serde_json::to_value(every_field).expect("observations serialize");
    let fields = encoded.as_object().expect("an observation is an object");
    for field in fields.keys() {
        assert!(
            guide.contains(&format!("`{field}`")),
            "siem-integration.md documents no {field} field, so collectors cannot expect it"
        );
    }
}

/// ACCEPTANCE Governance 16 and 17: a page-authored role narrows to the closed vocabulary and
/// an unknown or hostile role reads `control`; a name is normalized to one line, bounded and
/// kept only when governance preserves names. Defects 40848de9 (a number input read as a
/// slider) and 7cdd4031 (an upload named its file input a text field).
#[test]
fn a_page_authored_subject_reaches_a_sentence_only_as_a_closed_noun_and_a_bounded_name() {
    for (page_role, role, noun) in [
        ("button", TargetRole::Button, "button"),
        ("SWITCH", TargetRole::Checkbox, "checkbox"),
        ("spinbutton", TargetRole::NumberField, "number field"),
        ("listbox", TargetRole::ListBox, "list box"),
        ("slider", TargetRole::Slider, "slider"),
        ("combobox", TargetRole::Combobox, "dropdown"),
        ("Save my document", TargetRole::Control, "control"),
        ("button onclick=steal", TargetRole::Control, "control"),
    ] {
        assert_eq!(TargetRole::classify(page_role), role, "{page_role}");
        assert_eq!(role.noun(), noun, "{page_role}");
    }
    let clicked = |subject| {
        Outcome::TargetClicked {
            host: Some("example.com".into()),
            subject,
        }
        .summary()
    };
    assert_eq!(
        clicked(ActionSubject::from_page(
            "button onclick=steal",
            "  Save\n\"patient\"\u{202e}   record  ",
            true,
        )),
        "Clicked the \"Save 'patient' record\" control on example.com."
    );
    assert_eq!(
        clicked(ActionSubject::from_page("img", "private image name", false)),
        "Clicked an image on example.com."
    );
    let long = "x".repeat(TARGET_LABEL_MAX_CHARS + 20);
    let bounded = clicked(ActionSubject::from_page("button", &long, true));
    assert!(bounded.contains(&format!("{}...", "x".repeat(TARGET_LABEL_MAX_CHARS - 3))));
    assert!(!bounded.contains(&"x".repeat(TARGET_LABEL_MAX_CHARS - 2)));
    let uploaded = Outcome::FilesUploaded {
        count: 1,
        host: Some("example.com".into()),
        subject: Some(ActionSubject::from_page("textbox", "Screenshot file", true).file_field()),
    }
    .summary();
    assert!(
        uploaded.contains(TargetRole::FileField.noun()),
        "{uploaded}"
    );
    assert!(!uploaded.contains(TargetRole::Textbox.noun()), "{uploaded}");
}

/// A flow of `total` steps that completed `completed` of them, the next one failing.
fn composition(completed: usize, total: usize) -> Outcome {
    use crate::language::composition::{CompositionProgress, StepCause, StepCounts, StepIssue};
    let incomplete = completed < total;
    Outcome::CompositionRan(CompositionProgress {
        counts: StepCounts {
            total,
            succeeded: completed,
            failed: usize::from(incomplete),
            not_run: total - completed - usize::from(incomplete),
            ..StepCounts::default()
        },
        stopped: incomplete,
        issue: incomplete.then_some(StepIssue {
            step: completed + 1,
            cause: StepCause::Failed,
        }),
        ..CompositionProgress::default()
    })
}

/// LANGUAGE result contract: a sentence that names a host, count or capture size carries the
/// same value in `Observed`, and a cut listing audits the count it said. Defect 259241ad,
/// ADR-0198 Decision 17: a followed handle sets only the closed `rebound` fact, never the
/// sentence, for every subject-bearing action including a drag's destination and a
/// page-target recording save, and no wrapper or later account erases it. Defect W-D4
/// (eac543ea): a close on a handle this session does not hold observes no tab and its one
/// step lists this session's tabs.
#[test]
fn the_observation_carries_what_the_sentence_names_and_whether_a_handle_followed() {
    let host = || Some("example.com".to_owned());
    let host_outcomes = [
        Outcome::TabActivated { host: host() },
        Outcome::PageOpened { host: host() },
        Outcome::PageNavigated { host: host() },
        Outcome::HistoryTraversed {
            direction: "back".into(),
            host: host(),
        },
        Outcome::PageReloaded { host: host() },
        Outcome::TargetClicked {
            host: host(),
            subject: ActionSubject::unnamed(TargetRole::Button),
        },
        Outcome::PointClicked {
            host: host(),
            x: 10,
            y: 20,
            subject: None,
        },
        Outcome::PageScrolled {
            host: host(),
            direction: crate::language::ScrollDirection::Down,
            moved: true,
        },
        Outcome::TargetRevealed {
            host: host(),
            subject: ActionSubject::unnamed(TargetRole::Checkbox),
        },
        Outcome::ZoomSet {
            percent: 100,
            host: host(),
        },
        Outcome::Hovered {
            host: host(),
            subject: Some(ActionSubject::unnamed(TargetRole::Button)),
        },
        Outcome::TextTyped {
            host: host(),
            subject: ActionSubject::unnamed(TargetRole::Textbox),
            characters: 3,
        },
        Outcome::KeyboardSent {
            host: host(),
            key: Some("Enter".into()),
            subject: None,
        },
        Outcome::Dragged {
            host: host(),
            source: Some(ActionSubject::unnamed(TargetRole::Button)),
            destination: Some(ActionSubject::unnamed(TargetRole::Link)),
        },
        Outcome::ScriptEvaluated {
            host: host(),
            empty_object: EmptyObject::Absent,
        },
    ];
    for outcome in host_outcomes {
        assert!(outcome.summary().contains("example.com"), "{outcome:?}");
        assert_eq!(outcome.observed().host.as_deref(), Some("example.com"));
    }

    let counted = [
        Outcome::TabsListed { count: 3 },
        Outcome::PolicyExplained {
            capabilities: 3,
            layers: 1,
        },
        Outcome::TextRead {
            words: 3,
            truncated: false,
            host: host(),
        },
        Outcome::TargetsListed {
            noun: TargetNoun::Match,
            count: 3,
            host: host(),
            left_out: LeftOut::default(),
        },
        Outcome::FormFilled {
            fields: 3,
            submitted: false,
            host: host(),
            held: Vec::new(),
            rebound: false,
        },
        Outcome::FilesUploaded {
            count: 3,
            host: host(),
            subject: None,
        },
        composition(3, 5),
    ];
    for outcome in counted {
        assert!(outcome.summary().contains('3'), "{outcome:?}");
        assert_eq!(outcome.observed().count, Some(3), "{outcome:?}");
    }
    let waited = |elapsed_ms| Outcome::Waited {
        condition: WaitCondition::LoadReady,
        elapsed_ms,
        finding: Finding::Met,
        host: host(),
    };
    assert!(waited(1_830).summary().contains("2 seconds"));
    assert_eq!(waited(1_830).observed().count, Some(2));
    assert!(waited(300).summary().contains("under a second"));
    assert_eq!(waited(300).observed().count, Some(0));
    // Promise (ADR-0158 Decision 4): an absence that held only in what was read says so,
    // and never says the text stayed.
    for condition in [WaitCondition::TextAbsent, WaitCondition::TargetAbsent] {
        let unproven = Outcome::Waited {
            condition,
            elapsed_ms: 1_830,
            finding: Finding::Unproven,
            host: host(),
        };
        let said = unproven.summary();
        assert!(said.contains("absence could not be established"), "{said}");
        assert!(said.contains("2 seconds"), "{said}");
        assert!(!said.contains("never disappeared"), "{said}");
        assert_eq!(unproven.observed().count, Some(2));
    }

    let capture = Outcome::Captured {
        scope: CaptureKind::Viewport,
        width: 1280,
        height: 720,
    };
    assert!(capture.summary().contains("1280x720"));
    assert_eq!(
        (capture.observed().width, capture.observed().height),
        (Some(1280), Some(720))
    );

    let listing = |left_out| Outcome::TargetsListed {
        noun: TargetNoun::Control,
        count: 80,
        host: Some("news.example".into()),
        left_out,
    };
    let mut cut = LeftOut::default();
    cut.add(LeftOutKey::Chrome, 96);
    assert_eq!(
        listing(cut).observed(),
        listing(LeftOut::default()).observed()
    );

    let followed = || ActionSubject::from_page("button", "Save", true).rebound(true);
    let plain = || ActionSubject::from_page("button", "Save", true);
    let pairs = [
        (
            Outcome::TargetClicked {
                host: host(),
                subject: followed(),
            },
            Outcome::TargetClicked {
                host: host(),
                subject: plain(),
            },
        ),
        (
            Outcome::Hovered {
                host: host(),
                subject: Some(followed()),
            },
            Outcome::Hovered {
                host: host(),
                subject: Some(plain()),
            },
        ),
        (
            Outcome::TextTyped {
                host: host(),
                subject: followed(),
                characters: 3,
            },
            Outcome::TextTyped {
                host: host(),
                subject: plain(),
                characters: 3,
            },
        ),
        (
            Outcome::Dragged {
                host: host(),
                source: Some(plain()),
                destination: Some(followed()),
            },
            Outcome::Dragged {
                host: host(),
                source: Some(plain()),
                destination: Some(plain()),
            },
        ),
    ];
    for (followed, plain) in pairs {
        assert_eq!(followed.summary(), plain.summary());
        assert_eq!(followed.next_steps(), plain.next_steps());
        assert_eq!(followed.audit().summary(), plain.audit().summary());
        assert!(followed.observed().rebound && !plain.observed().rebound);
        let opened = followed.with_open_dialog(DialogKind::Confirm);
        assert!(opened.observed().rebound, "a dialog keeps the fact");
    }
    assert!(!Outcome::TabsListed { count: 1 }.observed().rebound);
    let saved = |rebound| Outcome::RecordingSaved {
        duration_ms: 2_000,
        delivery: SavedTo::PageTarget,
        rebound,
    };
    assert_eq!(saved(true).summary(), saved(false).summary());
    assert!(saved(true).observed().rebound && !saved(false).observed().rebound);
    let merged = Observed {
        rebound: true,
        ..Observed::default()
    }
    .merged(Observed::default());
    assert!(merged.rebound, "a later account does not erase the fact");

    assert_eq!(Outcome::TabNotHeld.observed(), Observed::default());
    assert_eq!(
        Outcome::TabNotHeld.next_steps(),
        vec!["Call browser_tabs with action list to see this session's tabs."]
    );
    let read_cut = Outcome::TextRead {
        words: 120,
        truncated: true,
        host: host(),
    };
    assert_eq!(
        read_cut.next_steps(),
        vec!["Call browser_read with offset to continue reading, raise max_chars (up to 50000), or pass a section target."]
    );
    let stale_capture = Refusal::FilesUnreadable {
        problem: FileProblem::StaleCapture,
    };
    assert!(stale_capture.summary().contains("captured image"));
    assert!(stale_capture.next_steps()[0].contains("browser_screenshot"));
    let mut over = LeftOut::default();
    over.add(LeftOutKey::Content, 12);
    let at_cap = Outcome::TargetsListed {
        noun: TargetNoun::Control,
        count: super::MAX_INSPECT_ITEMS,
        host: host(),
        left_out: over.clone(),
    };
    assert!(!at_cap.next_steps()[0].contains("raise max_items"));
    assert!(at_cap.next_steps()[0].contains("browser_find"));
    let find_below_cap = Outcome::TargetsListed {
        noun: TargetNoun::Match,
        count: 20,
        host: host(),
        left_out: over,
    };
    assert!(find_below_cap.next_steps()[0].contains("raise max_results"));
}

/// ADR-0126 Decisions 4 and 5: a Pause and a Stop refusal say exactly the pinned directive and
/// suggest nothing. LANGUAGE refusal rules and ACCEPTANCE Executor 6: a refusal a policy can
/// lift points to policy_explain; Ghostlight's own control page, a required-history outage and
/// an unreadable policy keep no step. The directive literals stay because the ADR pins the
/// text, not the constant.
#[test]
fn an_authority_refusal_says_the_pinned_directive_or_points_to_policy_explain_only_when_policy_can_lift_it(
) {
    let blocked = |reason: BlockedReason| Refusal::AuthorityBlocked {
        code: reason.code(),
        host: Some("example.com".into()),
        origin: None,
    };
    for (reason, directive, pinned) in [
        (
            BlockedReason::Hold,
            HUMAN_PAUSE_DIRECTIVE,
            "The user paused Ghostlight. Wait for further instructions.",
        ),
        (
            BlockedReason::SessionEnded,
            HUMAN_STOP_DIRECTIVE,
            "The user asked to interrupt the process. Wait for further instructions.",
        ),
    ] {
        assert_eq!(directive, pinned);
        assert_eq!(blocked(reason).summary(), pinned);
    }
    for (reason, lifted) in [
        (BlockedReason::Host, true),
        (BlockedReason::ProtectedHost, true),
        (BlockedReason::Capability, true),
        (BlockedReason::TabClose, true),
        (BlockedReason::Screenshot, true),
        (BlockedReason::Unspecified, true),
        (BlockedReason::OwnWorkbench, false),
        (BlockedReason::AuditUnavailable, false),
        (BlockedReason::InvalidAuthority, false),
        (BlockedReason::Hold, false),
        (BlockedReason::SessionEnded, false),
    ] {
        let steps = blocked(reason).next_steps();
        if lifted {
            assert_eq!(steps.len(), 1, "{reason:?}");
            assert!(steps[0].starts_with("Call policy_explain"), "{reason:?}");
        } else {
            assert!(steps.is_empty(), "{reason:?}: {steps:?}");
        }
    }
}

/// Defect C11 (8c216920), ACCEPTANCE Executor 3 and 4: a cancellation says who cancelled and
/// never that the browser disconnected; before dispatch it suggests nothing, except that after
/// a quit, a replacement, an idle exit or an unknown reason the call can be repeated in a
/// moment; after dispatch it gives no replay advice. `service/tests/quit.rs`
/// `a_call_ended_before_it_starts_is_cancelled_with_one_audit_line_worded_for_its_cause`
/// reads its expected steps from this rule.
#[test]
fn a_cancellation_says_who_cancelled_and_suggests_a_repeat_only_when_one_is_served() {
    let causes = [
        CancelCause::Client,
        CancelCause::SessionEnded,
        CancelCause::Quit(QuitCause::Quit),
    ];
    let phases: [fn(CancelCause) -> Refusal; 3] = [
        |by| Refusal::CancelledBeforeStart { by },
        |by| Refusal::CancelledBeforeDispatch { by: Some(by) },
        |by| Refusal::CancelledAfterDispatch { by: Some(by) },
    ];
    for phase in phases {
        let said: std::collections::BTreeSet<String> =
            causes.iter().map(|by| phase(*by).summary()).collect();
        assert_eq!(said.len(), causes.len(), "who cancelled is said: {said:?}");
        for summary in &said {
            assert!(!summary.contains("disconnect"), "{summary}");
        }
    }
    for by in [None].into_iter().chain(causes.map(Some)) {
        assert!(
            Refusal::CancelledBeforeDispatch { by }
                .next_steps()
                .is_empty(),
            "{by:?}"
        );
        let after = Refusal::CancelledAfterDispatch { by }.next_steps();
        assert!(!after.is_empty(), "{by:?}");
        for step in after {
            assert!(
                !step.contains("Repeat") && !step.contains("again"),
                "{step}"
            );
        }
    }
    for by in [CancelCause::Client, CancelCause::SessionEnded] {
        assert!(Refusal::CancelledBeforeStart { by }.next_steps().is_empty());
    }
    for quit in QuitCause::ALL {
        let steps = Refusal::CancelledBeforeStart {
            by: CancelCause::Quit(quit),
        }
        .next_steps();
        if matches!(quit, QuitCause::Uninstall | QuitCause::SignOut) {
            assert!(steps.is_empty(), "{quit:?}");
        } else {
            assert_eq!(steps, vec![REPEAT_IN_A_MOMENT], "{quit:?}");
        }
    }
}

/// Defect L-D6 (28ea74b3): a script the page threw on names what it threw, quoted on one line
/// bounded to `SCRIPT_EXCEPTION_MAX_CHARS`, and that it may already have acted; its one step
/// checks the page and none speaks of dialogs. The sentence is the defect's own.
#[test]
fn a_script_that_threw_says_what_it_threw_on_one_bounded_line() {
    let threw = |exception: &str| Refusal::ScriptThrew {
        exception: exception.into(),
    };
    let refusal = threw("ReferenceError: missing is not defined\n    at <anonymous>:1:1");
    assert_eq!(refusal.reason(), SCRIPT_THREW_CODE);
    assert_eq!(
        refusal.summary(),
        "The script threw \"ReferenceError: missing is not defined at <anonymous>:1:1\". It may have changed the page before it threw."
    );
    let steps = refusal.next_steps();
    assert_eq!(steps.len(), 1);
    assert!(steps[0].contains("browser_read"));
    assert!(!steps[0].contains("dialog"));

    let long = threw(&format!("Error: {}", "x".repeat(2_000))).summary();
    let quoted = long.split('"').nth(1).expect("the exception is quoted");
    assert_eq!(quoted.chars().count(), SCRIPT_EXCEPTION_MAX_CHARS);
    assert!(quoted.ends_with("..."), "{quoted}");
    assert!(threw("Error: say \"hi\"")
        .summary()
        .starts_with("The script threw \"Error: say 'hi'\"."));
    assert_eq!(
        threw(" \n\t ").summary(),
        "The script threw. It may have changed the page before it threw."
    );
}

/// Names every variant of `Refusal` and lists the names, from one list. The match has no
/// wildcard, so a new variant fails to compile until it is listed, and the test below then
/// fails until it has a row.
macro_rules! refusal_variants {
    ($($variant:ident),+ $(,)?) => {
        const fn variant_name(refusal: &Refusal) -> &'static str {
            match refusal {
                $(Refusal::$variant { .. } => stringify!($variant)),+
            }
        }

        const REFUSAL_VARIANTS: &[&str] = &[$(stringify!($variant)),+];
    };
}

refusal_variants!(
    Capacity,
    InvalidRequest,
    CancelledBeforeStart,
    DeadlineBeforeStart,
    AuthorityBlocked,
    ChannelOff,
    LocalInterlock,
    CredentialAuthorization,
    IncompatibleReceipt,
    BrowserAdapterOutdated,
    DeadlineExpired,
    BrowserPrimitive,
    PageRefused,
    FieldsReverted,
    FieldValuesRejected,
    DocumentUnavailable,
    CancelledBeforeDispatch,
    BrowserUnavailable,
    BrowserContract,
    BrowserAmbiguous,
    BrowserUnknown,
    BrowserPinned,
    BrowserStartupManual,
    BrowserRecoveryFailed,
    ConnectionLost,
    CancelledAfterDispatch,
    EffectUnknown,
    ScriptThrew,
    LandingDeniedUnknown,
    WorkspaceUnusable,
    TabHeld,
    FilesUnreadable,
    CaptureTooLarge,
    TabNotShowing,
    NoDialogVisible,
    DialogOpen,
    NoHistoryEntry,
    RecordingUnavailable,
    RecordingHeld,
    RecordingExportFailed,
    RecordingNotAttached,
    ActionUnconfirmed,
);

/// One refusal of every variant and of every closed cause that changes its model code or
/// what history keeps, with its model code and the closed facts its audit line persists.
fn every_refusal() -> Vec<(Refusal, &'static str, Value)> {
    let unusable = |reason| Refusal::WorkspaceUnusable { reason };
    let workspace = |cause: Value| json!({"reason":"workspace_unusable","cause":cause});
    let mut all = vec![
        (Refusal::Capacity, "capacity", json!({"reason":"capacity"})),
        (
            Refusal::InvalidRequest,
            "invalid_input",
            json!({"reason":"invalid_request"}),
        ),
        (
            Refusal::CancelledBeforeStart {
                by: CancelCause::Client,
            },
            "cancelled",
            json!({"reason":"cancelled_before_start"}),
        ),
        (
            Refusal::DeadlineBeforeStart,
            "deadline",
            json!({"reason":"deadline_before_start"}),
        ),
        (
            Refusal::AuthorityBlocked {
                code: ReasonCode::HostDenied,
                host: None,
                origin: None,
            },
            "host_denied",
            json!({"reason":"authority_blocked","cause":"host"}),
        ),
        (
            Refusal::AuthorityBlocked {
                code: ReasonCode::ChannelDenied,
                host: None,
                origin: None,
            },
            "channel_denied",
            json!({"reason":"authority_blocked","cause":"unspecified"}),
        ),
        (
            Refusal::ChannelOff {
                channel: IntakeChannel::Mcp,
                author: PolicyAuthor::User,
            },
            "channel_denied",
            json!({"reason":"channel_off","channel":"mcp"}),
        ),
        (
            Refusal::ChannelOff {
                channel: IntakeChannel::Cli,
                author: PolicyAuthor::Organization,
            },
            "channel_denied",
            json!({"reason":"channel_off","channel":"cli"}),
        ),
        (
            Refusal::LocalInterlock,
            "browser_local_interlock",
            json!({"reason":"local_interlock"}),
        ),
        (
            Refusal::CredentialAuthorization {
                control: ControlRef::new(TargetRole::Textbox, "Password", None, true),
            },
            "credential_authorization_required",
            json!({"reason":"credential_authorization"}),
        ),
        (
            Refusal::IncompatibleReceipt,
            "incompatible_browser_receipt",
            json!({"reason":"incompatible_receipt"}),
        ),
        (
            Refusal::BrowserAdapterOutdated,
            "browser_contract_failed",
            json!({"reason":"browser_adapter_outdated"}),
        ),
        (
            Refusal::DeadlineExpired {
                before_dispatch: true,
                timeout_adjustable: false,
            },
            "deadline",
            json!({"reason":"deadline_expired","before_dispatch":true}),
        ),
        (
            Refusal::FieldsReverted {
                set: 1,
                reverted: vec![],
            },
            "fields_reverted",
            json!({"reason":"fields_reverted"}),
        ),
        (
            Refusal::FieldValuesRejected {
                fields: vec![],
                total: 1,
            },
            "field_value_rejected",
            json!({"reason":"field_values_rejected"}),
        ),
        (
            Refusal::CancelledBeforeDispatch { by: None },
            "cancelled",
            json!({"reason":"cancelled_before_dispatch"}),
        ),
        (
            Refusal::BrowserContract,
            "browser_contract_failed",
            json!({"reason":"browser_contract"}),
        ),
        (
            Refusal::BrowserAmbiguous,
            "browser_ambiguous",
            json!({"reason":"browser_ambiguous"}),
        ),
        (
            Refusal::BrowserUnknown,
            "browser_unknown",
            json!({"reason":"browser_unknown"}),
        ),
        (
            Refusal::BrowserPinned,
            "browser_pinned",
            json!({"reason":"browser_pinned"}),
        ),
        (
            Refusal::BrowserStartupManual {
                browsers: vec![],
                extension: ExtensionAdvice::Plain,
            },
            "browser_startup_manual",
            json!({"reason":"browser_startup_manual"}),
        ),
        (
            Refusal::ConnectionLost,
            "browser_effect_unknown",
            json!({"reason":"connection_lost"}),
        ),
        (
            Refusal::CancelledAfterDispatch { by: None },
            "browser_effect_unknown",
            json!({"reason":"cancelled_after_dispatch"}),
        ),
        (
            Refusal::EffectUnknown,
            "browser_effect_unknown",
            json!({"reason":"effect_unknown"}),
        ),
        (
            Refusal::ScriptThrew {
                exception: "ReferenceError: missing is not defined".into(),
            },
            "script_threw",
            json!({"reason":"effect_unknown"}),
        ),
        (
            Refusal::LandingDeniedUnknown {
                code: ReasonCode::HostDenied,
            },
            "host_denied",
            json!({"reason":"landing_denied_unknown"}),
        ),
        (
            Refusal::TabHeld {
                host: Some("elsewhere.test".into()),
            },
            "tab_held",
            workspace(json!("tab_held")),
        ),
        (
            Refusal::TabHeld { host: None },
            "tab_held",
            workspace(json!("tab_held")),
        ),
        (
            Refusal::CaptureTooLarge,
            "screenshot_too_large",
            json!({"reason":"capture_too_large"}),
        ),
        (
            Refusal::TabNotShowing,
            "tab_not_showing",
            json!({"reason":"tab_not_showing"}),
        ),
        (
            Refusal::NoDialogVisible,
            "no_dialog_visible",
            json!({"reason":"no_dialog_visible"}),
        ),
        (
            Refusal::DialogOpen,
            "dialog_open",
            json!({"reason":"dialog_open"}),
        ),
        (
            Refusal::NoHistoryEntry { forward: false },
            "no_history_entry",
            json!({"reason":"no_history_entry"}),
        ),
        (
            Refusal::RecordingUnavailable,
            "not_found",
            json!({"reason":"recording_unavailable"}),
        ),
        (
            Refusal::RecordingHeld,
            "held",
            json!({"reason":"recording_held"}),
        ),
        (
            Refusal::RecordingExportFailed,
            "recording_export_failed",
            json!({"reason":"recording_export_failed"}),
        ),
        (
            Refusal::RecordingNotAttached,
            "recording_not_attached",
            json!({"reason":"recording_not_attached"}),
        ),
    ];
    for (refusal, word) in [
        (PageRefusal::NotVisible, "not_visible"),
        (PageRefusal::Disabled, "disabled"),
        (PageRefusal::ReadOnly, "read_only"),
        (PageRefusal::NotEditable, "not_editable"),
    ] {
        all.push((
            Refusal::PageRefused {
                refusal,
                gesture: PageGesture::Click,
            },
            word,
            json!({"reason":"page_refused","cause":word}),
        ));
    }
    for (reason, code) in [
        (WorkspaceReason::NoTab, "no_tab"),
        (WorkspaceReason::AmbiguousTab, "ambiguous_tab"),
        (WorkspaceReason::TabUnavailable, "tab_unavailable"),
        (
            WorkspaceReason::HandleOnOtherTab(Some("tab_7k2nb5xe".into())),
            "handle_on_other_tab",
        ),
        (
            WorkspaceReason::FieldsOnSeveralTabs,
            "fields_on_several_tabs",
        ),
        (
            WorkspaceReason::OutsideImage(Some(ImageSize {
                width: 400,
                height: 300,
            })),
            "outside_image",
        ),
    ] {
        all.push((unusable(reason), code, workspace(json!(code))));
    }
    all.push((
        unusable(WorkspaceReason::OwnershipMismatch {
            owner: Some("PRIVATE_CLIENT".into()),
        }),
        "ownership_mismatch",
        workspace(json!({"ownership_mismatch":{"owner":null}})),
    ));
    for (reason, word) in [
        (StaleReason::Removed, "removed"),
        (StaleReason::Navigated, "navigated"),
        (StaleReason::TabClosed, "tab_closed"),
        (StaleReason::Unknown, "unknown"),
    ] {
        for help in [
            StaleHelp::None,
            StaleHelp::Candidates { named: true },
            StaleHelp::Candidates { named: false },
            StaleHelp::Replacement {
                tool: "browser_click",
                target: "target_7k2nb5xe".into(),
            },
        ] {
            all.push((
                unusable(WorkspaceReason::StaleTarget { reason, help }),
                "stale_target",
                workspace(json!({"stale_target":{"reason":word}})),
            ));
        }
    }
    for (cause, code) in [
        (PrimitiveCause::Refused, "browser_primitive_failed"),
        (PrimitiveCause::DebuggerUnavailable, "debugger_unavailable"),
        (PrimitiveCause::SessionLost, "session_lost"),
        (PrimitiveCause::AnswerTooLarge, "answer_too_large"),
    ] {
        all.push((
            Refusal::BrowserPrimitive {
                detail: "Frame gone".into(),
                cause,
            },
            code,
            json!({"reason":"browser_primitive_failed"}),
        ));
    }
    for (reason, code, cause) in [
        (
            BrowserUnavailableReason::NotAnswering,
            "browser_not_answering",
            "not_answering",
        ),
        (
            BrowserUnavailableReason::NotConnected,
            "browser_disconnected",
            "not_connected",
        ),
        (
            BrowserUnavailableReason::WrongProfile,
            "browser_wrong_profile",
            "wrong_profile",
        ),
        (BrowserUnavailableReason::Busy, "browser_busy", "busy"),
    ] {
        all.push((
            Refusal::BrowserUnavailable { reason },
            code,
            json!({"reason":"browser_unavailable","cause":cause}),
        ));
    }
    for (reason, code, cause) in [
        (
            BrowserRecoveryReason::BrowserAbsent,
            "browser_absent",
            "browser_absent",
        ),
        (
            BrowserRecoveryReason::LaunchFailed,
            "browser_launch_failed",
            "launch_failed",
        ),
        (
            BrowserRecoveryReason::SandboxedPackage,
            "browser_sandboxed",
            "sandboxed_package",
        ),
        (
            BrowserRecoveryReason::ExtensionAbsent,
            "browser_extension_absent",
            "extension_absent",
        ),
        (
            BrowserRecoveryReason::NativeHostUnavailable,
            "native_host_unavailable",
            "native_host_unavailable",
        ),
        (
            BrowserRecoveryReason::OwnedElsewhere,
            "native_host_owned_elsewhere",
            "owned_elsewhere",
        ),
        (
            BrowserRecoveryReason::HandshakeTimeout,
            "browser_handshake_timeout",
            "handshake_timeout",
        ),
    ] {
        all.push((
            Refusal::BrowserRecoveryFailed {
                reason,
                extension: ExtensionAdvice::Plain,
            },
            code,
            json!({"reason":"browser_recovery_failed","cause":cause}),
        ));
    }
    for (problem, code) in [
        (FileProblem::Unavailable, "file_unavailable"),
        (FileProblem::NotAFile, "not_a_file"),
        (FileProblem::FileTooLarge, "file_too_large"),
        (FileProblem::UploadTooLarge, "upload_too_large"),
        (FileProblem::ReadFailed, "file_read_failed"),
        (FileProblem::Changed, "file_changed"),
        (FileProblem::InvalidName, "invalid_file_name"),
        (FileProblem::NotBase64, "inline_file_not_base64"),
        (FileProblem::StaleCapture, "capture_stale"),
    ] {
        all.push((
            Refusal::FilesUnreadable { problem },
            code,
            json!({"reason":"files_unreadable"}),
        ));
    }
    for (cause, code, kept) in [
        (CheckFailure::Unmet, "expectation_unmet", json!("unmet")),
        (
            CheckFailure::Blocked(BlockedReason::Capability),
            "capability_denied",
            json!({"blocked":"capability"}),
        ),
        (
            CheckFailure::Blocked(BlockedReason::Hold),
            "runtime_hold",
            json!({"blocked":"hold"}),
        ),
        (CheckFailure::Cancelled, "cancelled", json!("cancelled")),
        (
            CheckFailure::DeadlineExpired,
            "deadline",
            json!("deadline_expired"),
        ),
        (
            CheckFailure::Disconnected,
            "browser_disconnected",
            json!("disconnected"),
        ),
        (
            CheckFailure::BrowserUnavailable,
            "browser_unavailable",
            json!("browser_unavailable"),
        ),
        (
            CheckFailure::DocumentUnavailable,
            "document_unavailable",
            json!("document_unavailable"),
        ),
        (
            CheckFailure::BrowserRefused,
            "browser_refused",
            json!("browser_refused"),
        ),
    ] {
        all.push((
            Refusal::ActionUnconfirmed {
                action: Box::new(Outcome::DialogHandled { accepted: true }),
                cause,
                code: cause.decision_code(),
            },
            code,
            json!({"reason":"action_unconfirmed","cause":kept}),
        ));
    }
    // Every document cause keeps the one code and the one audit shape.
    all.extend(DocumentCause::ALL.map(|cause| {
        (
            Refusal::DocumentUnavailable { cause },
            "document_unavailable",
            json!({"reason":"document_unavailable"}),
        )
    }));
    all
}

/// Contract between the model, durable history and the window (ADR-0203 Decision 5.1): each
/// refusal has one closed model code, the `reason` fact its result carries, and persists
/// closed facts that history reads back as written. The two vocabularies spell some refusals
/// differently; aligning them is a separate, visible choice. Defect 5b462889: a held tab keeps
/// the `tab_held` cause. LANGUAGE pins `{"reason":"page_refused","cause":"<code>"}`.
#[test]
fn every_refusal_has_one_model_code_and_persists_closed_facts_that_read_back() {
    let refusals = every_refusal();
    for (refusal, code, facts) in &refusals {
        let variant = variant_name(refusal);
        assert_eq!(refusal.reason(), *code, "{variant}");
        let audit = refusal.audit();
        let kept = audit.refusal().expect("a refusal keeps closed facts");
        assert_eq!(&serde_json::to_value(kept).unwrap(), facts, "{variant}");
        let read: AuditRefusal = serde_json::from_value(facts.clone())
            .unwrap_or_else(|error| panic!("{variant}: {facts} reads back: {error}"));
        assert_eq!(&serde_json::to_value(read).unwrap(), facts, "{variant}");
    }
    let named: std::collections::BTreeSet<&str> = refusals
        .iter()
        .map(|(refusal, ..)| variant_name(refusal))
        .collect();
    let every: std::collections::BTreeSet<&str> = REFUSAL_VARIANTS.iter().copied().collect();
    assert_eq!(named, every, "every variant has a row");
    // Contract (ADR-0158, amendment of 2026-11-13): behind the one code each document cause
    // is its own word and its own sentence, with one or two steps, and the sentence leaves
    // room for the coverage notes a result appends.
    let mut words = std::collections::BTreeSet::new();
    let mut sentences = std::collections::BTreeSet::new();
    for cause in DocumentCause::ALL {
        let refusal = Refusal::DocumentUnavailable { cause };
        assert!(words.insert(cause.word()), "{cause:?}");
        assert!(sentences.insert(refusal.summary()), "{cause:?}");
        assert!(refusal.summary().len() <= 300, "{cause:?}");
        assert!((1..=2).contains(&refusal.next_steps().len()), "{cause:?}");
    }
}
