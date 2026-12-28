use std::collections::BTreeMap;
use std::path::Path;

use crate::intake::session::{ServiceContent, ServiceRequest, ServiceResponse};
use crate::language::audit_health::Storage;
use crate::language::text;
use crate::ops::result::{Effect, Status};
use crate::ops::InvocationId;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use ghostlight_relay::protocol::{Failure, Templates};
use ghostlight_relay::RELAY;
use serde_json::{json, Value};

use super::{
    failure_templates, negotiate, McpSession, OwnedTab, ResumeState, Step, LATEST_REVISION,
    OLDEST_REVISION, RESUME_TOKEN_PREFIX, SUPPORTED_REVISIONS, TEXT_RESULT_LABEL,
};

fn initialize_line(id: Value, revision: &str) -> String {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "initialize",
        "params": {
            "protocolVersion": revision,
            "clientInfo": {"name": "test client", "version": "1"},
            "capabilities": {}
        }
    })
    .to_string()
}

fn replies(steps: Vec<Step>) -> Vec<Value> {
    steps
        .into_iter()
        .filter_map(|step| match step {
            Step::Reply(value) => Some(value),
            Step::Forward(_) => None,
        })
        .collect()
}

fn forwards(steps: &[Step]) -> Vec<ServiceRequest> {
    steps
        .iter()
        .filter_map(|step| match step {
            Step::Forward(request) => Some(request.clone()),
            Step::Reply(_) => None,
        })
        .collect()
}

fn invoke_id(steps: &[Step]) -> InvocationId {
    match forwards(steps).as_slice() {
        [ServiceRequest::Invoke { id, .. }] => id.clone(),
        other => panic!("expected one invoke, got {other:?}"),
    }
}

/// The failure templates as the JSON an edge of this build's relay revision receives.
fn templates_json() -> Value {
    serde_json::to_value(failure_templates(RELAY)).unwrap()
}

/// ACCEPTANCE C9: the service alone negotiates the MCP revision. `initialize` echoes every
/// revision this engine serves and counteroffers the latest for any other, as MCP requires, so a
/// client that asks for a revision this engine does not know still connects.
#[test]
fn initialize_echoes_a_served_revision_and_counteroffers_the_latest_otherwise() {
    for requested in SUPPORTED_REVISIONS {
        assert_eq!(negotiate(requested), requested);
        let mut session = McpSession::new();
        let reply = replies(session.accept(&initialize_line(json!(7), requested)));
        assert_eq!(reply[0]["result"]["protocolVersion"], requested);
    }
    let mut session = McpSession::new();
    let reply = replies(session.accept(&initialize_line(json!(1), "future-revision")));
    assert_eq!(reply[0]["result"]["protocolVersion"], LATEST_REVISION);
}

/// ACCEPTANCE C21 (ADR-0198 Decision 24, ADR-0209 Decision 4): a client of a revision before
/// 2025-06-18 cannot read `structuredContent`, so its text block also carries the same lean JSON
/// after the result label, while a client of 2025-06-18 or later gets the summary plus the compact
/// facts digest when `facts` carries model-essential data. An image stays its own block. The edge's
/// own answers are written before any revision is negotiated, so they carry the text copy for
/// every client (defect S-D6).
#[test]
fn older_revisions_get_the_lean_json_in_the_text_block() {
    for revision in SUPPORTED_REVISIONS {
        let mut session = McpSession::new();
        session.accept(&initialize_line(json!(1), revision));
        session.accept(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);
        let id = invoke_id(&session.accept(
            r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"browser_screenshot"}}"#,
        ));
        let lines = session.render(ServiceResponse::Result {
            id,
            text: "Captured the view.".into(),
            result: json!({"status": "succeeded", "readiness": "not_applicable", "facts": {"view": "view_1", "width": 400, "height": 300}}),
            is_error: false,
            content: vec![ServiceContent::Digest(text::screenshot("view_1", 400, 300, None)), ServiceContent::Image {
                mime_type: "image/jpeg".into(),
                data: "base64-image".into(),
            }],
        });
        let result = &lines[0]["result"];
        let text = result["content"][0]["text"].as_str().unwrap();
        let lean = &result["structuredContent"];
        assert_eq!(
            lean,
            &json!({"status": "succeeded", "facts": {"view": "view_1", "width": 400, "height": 300}})
        );
        if revision < "2025-06-18" {
            let expected = format!("Captured the view.{TEXT_RESULT_LABEL}{lean}");
            assert_eq!(text, expected, "{revision}");
        } else {
            assert_eq!(
                text, "Captured the view.\n\nView: view_1 (400x300)",
                "{revision}"
            );
        }
        assert_eq!(result["content"][1]["type"], "image");
    }
    let templates = failure_templates(RELAY);
    for failure in [Failure::CutOff, Failure::Expired, Failure::TooLarge] {
        let answer = templates
            .template(failure, "tools/call")
            .expect("a template");
        let result = &answer["result"];
        let text = result["content"][0]["text"].as_str().unwrap();
        let lean = &result["structuredContent"];
        assert!(
            text.ends_with(&format!("{TEXT_RESULT_LABEL}{lean}")),
            "{failure:?}: {text}"
        );
    }
}

/// ACCEPTANCE C10 and E4, and AH1 (ADR-0159): the answers the edge gives in the service's place
/// when it cannot reach it, or cannot forward a call too large for the relay (S-D9), tell the
/// truth, already in the model's lean view. A call cut off by a restart may have taken effect, so
/// its status and effect are unknown and repeating it is not safe; a call the service never
/// started, or never received, had no effect and is safe to repeat; and none says its history was
/// saved.
#[test]
fn a_cut_off_call_may_have_happened_and_an_expired_or_too_large_one_did_not() {
    let templates = templates_json();
    for failure in ["cut_off", "expired", "too_large"] {
        let result = &templates[failure]["tools/call"]["result"];
        assert_eq!(result["isError"], true, "{failure}");
        let envelope = &result["structuredContent"];
        assert_eq!(
            envelope["history_storage"],
            json!(Storage::Unconfirmed),
            "{failure}"
        );
        assert_eq!(
            &super::lean::project(envelope),
            envelope,
            "{failure}: the edge hands it on as it is, so it is already lean"
        );
    }
    let cut_off = &templates["cut_off"]["tools/call"]["result"]["structuredContent"];
    assert_eq!(cut_off["status"], json!(Status::Unknown));
    assert_eq!(cut_off["effect"], json!(Effect::Unknown));
    assert_eq!(cut_off["repeat_safe"], false);
    for failure in ["expired", "too_large"] {
        let never_sent = &templates[failure]["tools/call"]["result"]["structuredContent"];
        assert_eq!(never_sent["effect"], json!(Effect::None), "{failure}");
        assert_eq!(never_sent["repeat_safe"], true, "{failure}");
    }
}

/// Contract: the failure templates the service hands an `mcp` stream have the shape of its relay
/// revision's accepted-reply golden (`reply.accepted.json` in tests/golden/relay4 and relay5), the
/// templates the edge's own tests answer with (crates/edge/src/forward/tests.rs): a result for
/// `tools/call`, an error with the golden's code for any other method, and the same kinds and
/// keys. A revision 4 edge is handed no `too_large`, so its reply keeps revision 4's bytes.
#[test]
fn failure_templates_have_the_relay_fixture_shape() {
    let shape = |templates: &Value| -> Vec<(String, Vec<String>)> {
        let kinds = templates.as_object().unwrap();
        let keys = |table: &Value| table.as_object().unwrap().keys().cloned().collect();
        kinds
            .iter()
            .map(|(kind, table)| (kind.clone(), keys(table)))
            .collect()
    };
    for (relay, revision) in [(4, "relay4"), (5, "relay5")] {
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/golden")
            .join(revision)
            .join("reply.accepted.json");
        let text = std::fs::read_to_string(fixture).expect("accepted reply fixture");
        let fixture: Value = serde_json::from_str(&text).unwrap();
        let pinned: Templates = serde_json::from_value(fixture["templates"].clone()).unwrap();
        let ours = failure_templates(relay);
        assert_eq!(
            shape(&serde_json::to_value(&ours).unwrap()),
            shape(&fixture["templates"]),
            "{revision}"
        );
        for failure in [Failure::CutOff, Failure::Expired, Failure::TooLarge] {
            for method in ["tools/call", "tools/list"] {
                match (
                    ours.template(failure, method),
                    pinned.template(failure, method),
                ) {
                    (Some(ours), Some(pinned)) => {
                        assert_eq!(ours.get("result").is_some(), pinned.get("result").is_some());
                        assert_eq!(ours["error"]["code"], pinned["error"]["code"]);
                    }
                    (None, None) => {}
                    other => panic!("{revision} {failure:?} {method}: {other:?}"),
                }
            }
        }
    }
}

/// A resume token an earlier build handed out. A published token keeps reading.
const EARLIER_RESUME_TOKEN: &str = "rs1.eyJyZXZpc2lvbiI6IjIwMjUtMDYtMTgifQ";

/// Defect ADR-0203 C13 (c78d4bd3, "the opener is named once"): a client that sends no name, or
/// only blank and direction text, claims nothing before and after a resume, so it is the unknown
/// agent and reuses no kept tab; a token's empty name is no name either, and a token written again
/// names no client.
#[test]
fn an_empty_name_and_no_name_stay_the_same_unknown_agent_after_a_resume() {
    use crate::agent::Agent;
    use crate::intake::session::IntakeChannel;
    use crate::provenance::{Attribution, ConnectionEvidence};

    let unnamed = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {"protocolVersion": LATEST_REVISION, "capabilities": {}}
    });
    let mut empty = unnamed.clone();
    empty["params"]["clientInfo"] = json!({"name": " \u{200f} ", "version": "1"});
    for line in [unnamed, empty] {
        let mut session = McpSession::new();
        replies(session.accept(&line.to_string()));
        let token = session
            .resume_state(Vec::new(), BTreeMap::new())
            .unwrap()
            .encode();
        let resumed = McpSession::resumed(ResumeState::decode(&token).unwrap());
        for claim in [session.claim(), resumed.claim()] {
            assert_eq!(claim, None, "{line}");
            let evidence =
                ConnectionEvidence::new(Attribution::accepted(IntakeChannel::Mcp), claim);
            assert_eq!(evidence.details().agent, Agent::unknown(), "{line}");
            assert_eq!(evidence.reuse_key(), None, "{line}");
        }
    }
    let written = json!({"revision": "2025-06-18", "client_label": ""});
    let token = format!(
        "{RESUME_TOKEN_PREFIX}{}",
        URL_SAFE_NO_PAD.encode(written.to_string())
    );
    let resumed = McpSession::resumed(ResumeState::decode(&token).unwrap());
    assert_eq!(resumed.claim(), None, "a token's empty name is no name");
    let rewritten = resumed
        .resume_state(Vec::new(), BTreeMap::new())
        .unwrap()
        .encode();
    let body = URL_SAFE_NO_PAD
        .decode(rewritten.strip_prefix(RESUME_TOKEN_PREFIX).unwrap())
        .unwrap();
    let rewritten: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        rewritten,
        json!({"revision": "2025-06-18", "owned_tabs": []})
    );
}

/// Contract (a replace hands the next service the tokens the last one wrote, ACCEPTANCE B27) and
/// ADR-0203 C11 (8c216920): every token another build wrote continues an initialized session,
/// since its client will not initialize again. A token an earlier build handed out reads; one
/// with fields this build retired keeps its claim and its tabs and is written back without them;
/// one at a revision this engine does not serve keeps its claim and tabs and continues at the
/// oldest served revision; and one this build cannot read at all continues there with no tab.
#[test]
fn a_token_another_build_wrote_continues_an_initialized_session() {
    let serves = |session: &mut McpSession, case: &str| {
        assert!(session.is_initialized(), "{case}");
        let steps = session.accept(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#);
        assert_eq!(forwards(&steps), vec![ServiceRequest::Catalog], "{case}");
    };

    let earlier = ResumeState::decode(EARLIER_RESUME_TOKEN).expect("the token decodes");
    assert_eq!(earlier.revision, "2025-06-18");
    let mut session = McpSession::resumed(earlier);
    assert_eq!(session.claim(), None, "the token names no client");
    serves(&mut session, "an earlier build's token");

    let retired = json!({
        "revision": "2025-06-18",
        "client_label": "returning client",
        "channel": "cli",
        "session_key": "workspace_earlier",
        "owned_tabs": [{"browser_id": "browser_a", "tab_id": 42, "handle": "tab_1"}],
        "recording": "recording_1"
    });
    let token = format!(
        "{RESUME_TOKEN_PREFIX}{}",
        URL_SAFE_NO_PAD.encode(retired.to_string())
    );
    let state = ResumeState::decode(&token).expect("the token decodes");
    assert_eq!(
        state.owned_tabs,
        vec![OwnedTab {
            browser_id: "browser_a".into(),
            tab_id: 42,
            handle: "tab_1".into(),
            url_digest: None,
        }]
    );
    let mut session = McpSession::resumed(state);
    assert_eq!(session.claim(), Some("returning client"));
    serves(&mut session, "a token with retired fields");
    let rewritten = session
        .resume_state(Vec::new(), BTreeMap::new())
        .unwrap()
        .encode();
    let body = URL_SAFE_NO_PAD
        .decode(rewritten.strip_prefix(RESUME_TOKEN_PREFIX).unwrap())
        .unwrap();
    let rewritten: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        rewritten,
        json!({"revision": "2025-06-18", "client_label": "returning client", "owned_tabs": []})
    );

    let unknown = ResumeState {
        revision: "1999-01-01".into(),
        claim: Some("returning client".into()),
        owned_tabs: vec![OwnedTab {
            browser_id: "browser_a".into(),
            tab_id: 42,
            handle: "tab_1".into(),
            url_digest: Some("digest".into()),
        }],
        lives: BTreeMap::new(),
        standby: false,
    };
    let decoded = ResumeState::decode(&unknown.encode()).expect("the token decodes");
    assert_eq!(decoded, unknown, "the claim and the tabs are kept");
    let mut session = McpSession::resumed(decoded);
    assert_eq!(session.claim(), Some("returning client"));
    assert_eq!(
        session
            .resume_state(Vec::new(), BTreeMap::new())
            .unwrap()
            .revision,
        OLDEST_REVISION
    );
    serves(&mut session, "a revision this engine does not serve");

    // What the service resumes for a token it cannot read (service/mcp_stream.rs).
    let too_long = format!("{RESUME_TOKEN_PREFIX}{}", "A".repeat(70_000));
    for unreadable in ["nope", "rs1.***", "rs1.W10", too_long.as_str()] {
        assert!(ResumeState::decode(unreadable).is_err(), "{unreadable:.20}");
        let mut session = McpSession::resumed(
            ResumeState::decode(unreadable).unwrap_or_else(|_| ResumeState::unreadable()),
        );
        assert_eq!(session.claim(), None);
        let state = session.resume_state(Vec::new(), BTreeMap::new()).unwrap();
        assert_eq!(state.revision, OLDEST_REVISION);
        assert!(state.owned_tabs.is_empty());
        serves(&mut session, "a token this build cannot read");
    }
}

/// Defect S-D5: a client that batches gets JSON-RPC's answer, every response in the batch's one
/// array, its tool results included, written once the last of them is answered. A tool result
/// sent outside the array can be dropped by a strict client, whose agent then waits for it.
#[test]
fn a_batch_is_answered_as_one_array_with_its_tool_results_in_it() {
    let mut session = McpSession::new();
    session.accept(&initialize_line(json!(0), "2025-03-26"));
    session.accept(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);
    let steps = session.accept(
        r#"[{"jsonrpc":"2.0","id":1,"method":"tools/list"},{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"browser_tabs","arguments":{"action":"list"}}},{"jsonrpc":"2.0","id":3,"method":"ping"}]"#,
    );
    assert!(
        steps.iter().all(|step| matches!(step, Step::Forward(_))),
        "nothing is answered before the batch is"
    );
    let invocation = forwards(&steps)
        .into_iter()
        .find_map(|request| match request {
            ServiceRequest::Invoke { id, .. } => Some(id),
            _ => None,
        })
        .expect("the call is forwarded");
    assert!(
        session
            .render(ServiceResponse::Catalog { tools: Vec::new() })
            .is_empty(),
        "the batch waits for its call"
    );
    let lines = session.render(ServiceResponse::Result {
        id: invocation,
        text: "Listed 0 tabs.".into(),
        result: json!({"status": "succeeded"}),
        is_error: false,
        content: Vec::new(),
    });
    assert_eq!(lines.len(), 1, "one line answers the batch");
    let answers = lines[0].as_array().expect("the batch's one array");
    let mut ids: Vec<i64> = answers
        .iter()
        .map(|answer| answer["id"].as_i64().unwrap())
        .collect();
    ids.sort_unstable();
    assert_eq!(ids, [1, 2, 3]);
    assert!(answers
        .iter()
        .any(|answer| answer["id"] == 2 && answer["result"]["content"].is_array()));
}

/// ADR-0209 Decision 4: on 2025-11-25, `content[0].text` pairs the outcome summary with a
/// compact pure-ASCII facts digest whenever `facts` carries handles, page text, rules, or refusal
/// details, while `structuredContent` still carries the lean JSON envelope and summary-only
/// results gain no trailing digest.
#[test]
fn latest_revision_surfaces_facts_digest_in_text_content() {
    use crate::authority::{
        effective::{CapabilityLine, CapabilityState},
        Capability,
    };
    use crate::chromium::DiagnosticEntry;
    use crate::language::field_problem::{
        FieldProblem, OfferedOption, RejectedControl, RejectedField,
    };
    use crate::language::outcome::TargetRole;
    use crate::language::text_view::{append_candidates, field_problems, FlowStep, Handle};
    use crate::ops::{
        result::{Readiness, UnexecutedStatus},
        BrowserChoiceFact, CandidateItem, ListedTabFact,
    };

    let mut session = McpSession::new();
    session.accept(&initialize_line(json!(1), LATEST_REVISION));
    session.accept(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);

    let mut render = |req_id: i64,
                      tool: &str,
                      summary: &str,
                      envelope: Value,
                      digest: String|
     -> (String, Value) {
        let call = json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "tools/call",
            "params": {"name": tool, "arguments": {}}
        })
        .to_string();
        let id = invoke_id(&session.accept(&call));
        let lines = session.render(ServiceResponse::Result {
            id,
            text: summary.into(),
            result: envelope,
            is_error: false,
            content: if digest.is_empty() {
                Vec::new()
            } else {
                vec![ServiceContent::Digest(digest)]
            },
        });
        let result = &lines[0]["result"];
        let text = result["content"][0]["text"].as_str().unwrap().to_owned();
        let structured = result["structuredContent"].clone();
        (text, structured)
    };

    // 1. browser_tabs: tabs list + empty tabs with browsers fallback.
    let tabs = [ListedTabFact::Readable {
        tab: "tab_1".into(),
        title: "Example".into(),
        url: "https://example.com/".into(),
        active: true,
        readiness: Readiness::Complete,
    }];
    let browsers = [BrowserChoiceFact {
        browser: "browser_1".into(),
        name: "Chrome".into(),
        attended: true,
    }];
    let (text, structured) = render(
        2,
        "browser_tabs",
        "Listed 1 tab in this session.",
        json!({
            "status": "succeeded",
            "summary": "Listed 1 tab in this session.",
            "facts": {
                "tabs": tabs,
                "browsers": browsers
            }
        }),
        text::tabs(&tabs, &browsers),
    );
    assert_eq!(
        text,
        "Listed 1 tab in this session.\n\n- [tab_1] Example (https://example.com/)"
    );
    assert!(structured["facts"]["tabs"].is_array());

    let (text, _) = render(
        3,
        "browser_tabs",
        "Listed 0 tabs in this session.",
        json!({
            "status": "succeeded",
            "summary": "Listed 0 tabs in this session.",
            "facts": {
                "tabs": [],
                "browsers": browsers
            }
        }),
        text::tabs(&[], &browsers),
    );
    assert_eq!(
        text,
        "Listed 0 tabs in this session.\n\n- [browser_1] Chrome (attended)"
    );

    // 2. browser_read: offset/total_chars header + page text.
    let (text, _) = render(
        4,
        "browser_read",
        "Read 2 words on example.com.",
        json!({
            "status": "succeeded",
            "summary": "Read 2 words on example.com.",
            "facts": {
                "tab": "tab_1",
                "offset": 100,
                "total_chars": 500,
                "text": "Hello world"
            }
        }),
        text::read("Hello world", Some(100), Some(500)),
    );
    assert_eq!(
        text,
        "Read 2 words on example.com.\n\n[chars 100..111 of 500]\nHello world"
    );

    let withheld = ListedTabFact::Withheld {
        tab: "tab_2".into(),
        host: Some("example.com".into()),
        reason: "held",
        active: false,
        readiness: Readiness::Unknown,
    };
    assert_eq!(
        text::tabs(&[withheld], &browsers),
        "- [tab_2] (example.com)"
    );
    assert!(text::tabs(&[], &[]).is_empty());
    assert!(text::read("", None, None).is_empty());
    assert_eq!(text::read("", Some(10), None), "[chars 10..10]");
    let large = "\u{1f4c4}".repeat(50_000);
    assert_eq!(
        text::read(&large, None, Some(50_001)),
        format!("[chars 0..50000 of 50001]\n{large}")
    );

    // 3. Exercise the same typed controls used by inspect and find.
    use crate::language::controls_text;
    use crate::ops::{ControlItem, OutlineNode};
    let items = [
        ControlItem {
            target: "target_k1".into(),
            role: "textbox".into(),
            name: "Email".into(),
            value: Some(json!("")),
            input_type: Some("email".into()),
            state: vec!["required".into()],
            group: Some("Account".into()),
            ..ControlItem::default()
        },
        ControlItem {
            target: "target_k2".into(),
            role: "combobox".into(),
            name: "Plan".into(),
            value: Some(json!("Free")),
            options: Some(vec![
                OfferedOption::Text("Free".into()),
                OfferedOption::Entry {
                    text: "Pro".into(),
                    value: None,
                    disabled: true,
                },
            ]),
            options_total: Some(3),
            ..ControlItem::default()
        },
    ];
    let (text, _) = render(
        5,
        "browser_inspect",
        "Inspected 2 controls on example.com.",
        json!({"status":"succeeded", "facts":{"tab":"tab_1", "items":items}}),
        controls_text::controls(&items),
    );
    assert_eq!(text, "Inspected 2 controls on example.com.\n\n- [target_k1] textbox \"Email\" = \"\" (type: email, state: required, group: Account)\n- [target_k2] combobox \"Plan\" = \"Free\" (options: \"Free\", \"Pro\" [disabled], ... (3 total))");

    // 4. policy_explain: capabilities + ceilings.
    let line = |capability, state, detail: &str| CapabilityLine {
        capability,
        label: "",
        covers: "",
        state,
        detail: detail.into(),
        decided_by: vec![],
    };
    let capabilities = [
        line(
            Capability::Read,
            CapabilityState::Available,
            "Allowed everywhere.",
        ),
        line(
            Capability::Write,
            CapabilityState::SomeAllowed,
            "Allowed on example.com.",
        ),
    ];
    let ceilings = ["Never reads credential values.".to_owned()];
    let (text, _) = render(
        6,
        "policy_explain",
        "Explained policy: 2 capabilities across 1 layer.",
        json!({
            "status": "succeeded",
            "summary": "Explained policy: 2 capabilities across 1 layer.",
            "facts": {
                "capabilities": capabilities,
                "ceilings": ceilings,
                "layers": []
            }
        }),
        text::policy(&capabilities, &ceilings),
    );
    assert_eq!(
        text,
        "Explained policy: 2 capabilities across 1 layer.\n\n\
         - read (available): Allowed everywhere.\n\
         - write (some_allowed): Allowed on example.com.\n\
         - ceiling: Never reads credential values."
    );

    // 5. Additional shapes: tree (bounded to 120 lines), diagnose, flow, target, screenshot, refusals, empty digest.
    use crate::chromium::TreeNodeKind;
    let tree = OutlineNode {
        kind: TreeNodeKind::Container,
        label: "Root".into(),
        children: (0..130)
            .map(|i| OutlineNode {
                kind: TreeNodeKind::Control,
                label: format!("Item {i}"),
                children: vec![],
            })
            .collect(),
    };
    let (text, _) = render(
        7,
        "browser_inspect",
        "Inspected document.",
        json!({"status":"succeeded","facts":{"tree":tree}}),
        controls_text::outline(Some(&tree)),
    );
    let digest_lines: Vec<&str> = text.split("\n\n").nth(1).unwrap().lines().collect();
    assert_eq!(digest_lines.len(), 120);
    assert_eq!(digest_lines[0], "container \"Root\"");
    assert_eq!(digest_lines[1], "  control \"Item 0\"");

    let entries = [
        DiagnosticEntry::Console {
            cursor: "c".into(),
            timestamp_ms: 0,
            level: "error".into(),
            text: "Boom".into(),
            url: "https://example.com/app.js".into(),
        },
        DiagnosticEntry::Network {
            cursor: "n".into(),
            timestamp_ms: 0,
            method: "GET".into(),
            url: "https://example.com/api".into(),
            resource_type: "fetch".into(),
            status: Some(500),
            failure: None,
            body_preview: None,
        },
    ];
    let (text, _) = render(
        8,
        "browser_diagnose",
        "Read 2 diagnostics.",
        json!({
            "status": "succeeded",
            "summary": "Read 2 diagnostics.",
            "facts": {
                "entries": entries
            }
        }),
        text::diagnostics(&entries),
    );
    assert_eq!(
        text,
        "Read 2 diagnostics.\n\n\
         - [console/error] Boom (https://example.com/app.js)\n\
         - [network/500] GET https://example.com/api"
    );

    let (text, _) = render(
        9,
        "browser_flow",
        "Ran 1 step.",
        json!({
            "status": "succeeded",
            "summary": "Ran 1 step.",
            "facts": {
                "steps": [{
                    "id": "open",
                    "status": "succeeded",
                    "effect": "applied",
                    "result": {"summary": "Navigated to example.com."}
                }]
            }
        }),
        FlowStep::Completed(
            Status::Succeeded,
            Effect::Applied,
            Some("Navigated to example.com."),
        )
        .render("open"),
    );
    assert_eq!(
        text,
        "Ran 1 step.\n\n- [open] succeeded (applied) -- Navigated to example.com."
    );
    assert_eq!(
        FlowStep::Completed(Status::Succeeded, Effect::None, None).render("oversized"),
        "- [oversized] succeeded (none)"
    );
    assert_eq!(
        FlowStep::Unexecuted(UnexecutedStatus::NotStarted, Some("bad\nreference")).render("err"),
        "- [err] not_started (none) -- bad reference"
    );
    assert_eq!(
        FlowStep::Unexecuted(UnexecutedStatus::NotRun, None).render("skip"),
        "- [skip] not_run (none)"
    );

    let (text, _) = render(
        10,
        "browser_wait",
        "Condition satisfied.",
        json!({
            "status": "succeeded",
            "summary": "Condition satisfied.",
            "facts": {"target": "target_w1"}
        }),
        Handle::Target("target_w1".into()).render("Condition satisfied."),
    );
    assert_eq!(text, "Condition satisfied.\n\nTarget: target_w1");
    assert!(Handle::Target("target_w1".into())
        .render("Matched target_w1.")
        .is_empty());
    assert_eq!(
        Handle::View("view_1".into()).render("Scrolled."),
        "View: view_1"
    );

    let (text, _) = render(
        11,
        "browser_screenshot",
        "Captured viewport.",
        json!({
            "status": "succeeded",
            "summary": "Captured viewport.",
            "facts": {"view": "view_2", "width": 1280, "height": 720, "image": "img_1"}
        }),
        text::screenshot("view_2", 1280, 720, Some("img_1")),
    );
    assert_eq!(
        text,
        "Captured viewport.\n\nView: view_2 (1280x720), Image: img_1"
    );

    let problem: FieldProblem = serde_json::from_value(json!({
        "field":0, "problem":"option_missing", "options":["A","B"]
    }))
    .unwrap();
    let control = RejectedControl {
        target: "target_f1".into(),
        role: TargetRole::Combobox,
        name: "Plan".into(),
        given: "hidden-value".into(),
        credential: false,
        follows_choice: false,
    };
    let fields = [RejectedField::new(problem.clone(), control.clone(), true)];
    let candidates = [CandidateItem {
        target: "target_c1".into(),
        role: "button".into(),
        name: Some("Save".into()),
        context: None,
        nth: None,
    }];
    let mut recovery = field_problems(&fields);
    append_candidates(&mut recovery, &candidates);
    let (text, _) = render(
        12,
        "browser_fill_form",
        "Refused fill.",
        json!({
            "status": "failed",
            "summary": "Refused fill.",
            "facts": {
                "problems": [fields[0].fact()],
                "recovery_candidates": candidates
            }
        }),
        recovery,
    );
    assert_eq!(
        text,
        "Refused fill.\n\n\
         - [target_f1] option_missing (options: \"A\", \"B\")\n\
         - [target_c1] button \"Save\""
    );

    let credential = RejectedField::new(
        problem,
        RejectedControl {
            credential: true,
            ..control
        },
        true,
    );
    assert_eq!(
        field_problems(&[credential]),
        "- [target_f1] option_missing"
    );

    let (text, _) = render(
        13,
        "browser_tabs",
        "Closed tab.",
        json!({
            "status": "succeeded",
            "summary": "Closed tab.",
            "facts": {"reason": "closed"}
        }),
        String::new(),
    );
    assert_eq!(text, "Closed tab.");
}
