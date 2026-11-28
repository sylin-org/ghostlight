//! The model view of a result: the canonical envelope with cross-cutting defaults omitted.
//!
//! The service keeps the full envelope for audit, history, and flow references. Tool-specific
//! `Facts` structs in `crate::ops` omit their own default fields by type at construction; this
//! module projects only the cross-cutting envelope, coverage, and flow-composition defaults for
//! MCP `structuredContent` (ADR-0198 Decisions 21 and 22). It never adds a field, never changes a
//! value, and never inspects tool-specific fact keys.

use serde::Deserialize;
use serde_json::{Map, Value};

use crate::language::coverage::{Coverage, COVERAGE_FACT};

/// The value a cross-cutting field has when it carries no news.
enum Default {
    /// A string value, such as `"saved"`.
    Text(&'static str),
    /// An empty JSON array.
    EmptyList,
}

impl Default {
    fn matches(&self, value: &Value) -> bool {
        match self {
            Self::Text(text) => value.as_str() == Some(text),
            Self::EmptyList => value.as_array().is_some_and(Vec::is_empty),
        }
    }
}

/// One field and the value at which the model view omits it.
struct Omission {
    key: &'static str,
    default: Default,
}

/// Fields of a result envelope, and of each flow step result, omitted at their default.
const ENVELOPE_OMISSIONS: [Omission; 3] = [
    Omission {
        key: "history_storage",
        default: Default::Text("saved"),
    },
    Omission {
        key: "readiness",
        default: Default::Text("not_applicable"),
    },
    Omission {
        key: "next_steps",
        default: Default::EmptyList,
    },
];

/// Fields of a flow step row omitted at their default.
const ROW_OMISSIONS: [Omission; 1] = [Omission {
    key: "history_storage",
    default: Default::Text("saved"),
}];

/// The envelope key that holds a flow's or composition's step rows, inside `facts`.
const FACTS: &str = "facts";
const STEPS: &str = "steps";
/// The key inside a step row that holds that step's own envelope.
const STEP_RESULT: &str = "result";

/// Render the model view of `envelope`: the same envelope with cross-cutting defaults omitted.
///
/// The projection is idempotent and leaves a value that is not an object untouched.
pub(super) fn project(envelope: &Value) -> Value {
    let mut view = envelope.clone();
    lean_envelope(&mut view);
    view
}

fn lean_envelope(envelope: &mut Value) {
    let Some(fields) = envelope.as_object_mut() else {
        return;
    };
    omit(fields, &ENVELOPE_OMISSIONS);
    if let Some(facts) = fields.get_mut(FACTS).and_then(Value::as_object_mut) {
        if facts.get(COVERAGE_FACT).is_some_and(shows_no_limitation) {
            facts.remove(COVERAGE_FACT);
        }
        if facts
            .get("unconfirmed_history_steps")
            .and_then(Value::as_u64)
            == Some(0)
        {
            facts.remove("unconfirmed_history_steps");
        }
        if let Some(progress) = facts.get_mut("progress").and_then(Value::as_object_mut) {
            if progress.get("issue").is_some_and(Value::is_null) {
                progress.remove("issue");
            }
            for counter_key in ["counts", "effects"] {
                if let Some(counters) = progress.get_mut(counter_key).and_then(Value::as_object_mut)
                {
                    counters.retain(|_, value| value.as_u64() != Some(0));
                }
            }
        }
    }
    let rows = fields
        .get_mut(FACTS)
        .and_then(|facts| facts.get_mut(STEPS))
        .and_then(Value::as_array_mut);
    for row in rows.into_iter().flatten() {
        if let Some(row_fields) = row.as_object_mut() {
            omit(row_fields, &ROW_OMISSIONS);
            if row_fields.get("cause").is_some_and(Value::is_null) {
                row_fields.remove("cause");
            }
        }
        if let Some(result) = row.get_mut(STEP_RESULT) {
            lean_envelope(result);
        }
    }
}

/// Whether `coverage` is a coverage block that withholds nothing. Any other shape stays.
fn shows_no_limitation(coverage: &Value) -> bool {
    Coverage::deserialize(coverage).is_ok_and(|block| !block.withholds())
}

fn omit(fields: &mut Map<String, Value>, rules: &[Omission]) {
    for rule in rules {
        if fields
            .get(rule.key)
            .is_some_and(|value| rule.default.matches(value))
        {
            fields.remove(rule.key);
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::project;
    use crate::authority::audit_requirement::{AuditMode, AuditPolicy};
    use crate::authority::effective::BrowserStartupView;
    use crate::authority::manifest::BrowserStartup;
    use crate::chromium::TreeNodeKind;
    use crate::language::audit_health::AuditHealth;
    use crate::language::coverage::Coverage;
    use crate::ops::{ControlItem, OutlineNode, PolicyExplainFacts, ScreenshotFacts, WaitFacts};

    fn coverage(overrides: Value) -> Value {
        let mut block = json!({
            "targeted": false, "inspected_documents": 2, "excluded_documents": 0,
            "page_excluded_documents": 0, "unavailable_documents": 0,
            "limited_by_size": false,
        });
        for (key, value) in overrides.as_object().into_iter().flatten() {
            block[key] = value.clone();
        }
        block
    }

    /// ACCEPTANCE C21 and DB3: the model view keeps a coverage block exactly when it withholds
    /// something, at the top level and in each flow step result, so an absent block truthfully
    /// means nothing was withheld. Whether a block withholds is the coverage type's own answer,
    /// so a limitation the type learns reaches the model without a second list here (1b693758);
    /// a coverage value that is not a block, and a block on a step row rather than in its
    /// result, are left as they are.
    #[test]
    fn coverage_reaches_the_model_exactly_when_it_withholds() {
        for scope in [
            json!({}),
            json!({"targeted": true, "inspected_documents": 0}),
        ] {
            let view = project(&json!({"facts": {"tab": "t", "coverage": coverage(scope)}}));
            assert_eq!(view, json!({"facts": {"tab": "t"}}));
        }
        for limit in [
            json!({"excluded_documents": 1}),
            json!({"page_excluded_documents": 3}),
            json!({"unavailable_documents": 1}),
            json!({"limited_by_size": true}),
        ] {
            let envelope = json!({"facts": {"coverage": coverage(limit)}});
            assert_eq!(project(&envelope), envelope);
        }

        let shapes = [
            Coverage::default(),
            Coverage {
                targeted: true,
                inspected_documents: 3,
                ..Coverage::default()
            },
            Coverage {
                excluded_documents: 1,
                ..Coverage::default()
            },
            Coverage {
                page_excluded_documents: 2,
                ..Coverage::default()
            },
            Coverage {
                unavailable_documents: 1,
                ..Coverage::default()
            },
            Coverage {
                limited_by_size: true,
                ..Coverage::default()
            },
        ];
        for coverage in shapes {
            let envelope = json!({"facts": {"tab": "t", "coverage": coverage}});
            let kept = project(&envelope)["facts"].get("coverage").is_some();
            assert_eq!(kept, coverage.withholds(), "{coverage:?}");
        }

        let limited = coverage(json!({"excluded_documents": 1}));
        let envelope = json!({"facts": {"steps": [
            {"position": 1, "result": {"facts": {"coverage": coverage(json!({}))}}},
            {"position": 2, "result": {"facts": {"coverage": limited.clone()}}},
            {"position": 3, "omitted": true, "coverage": limited.clone()},
        ]}});
        assert_eq!(
            project(&envelope),
            json!({"facts": {"steps": [
                {"position": 1, "result": {"facts": {}}},
                {"position": 2, "result": {"facts": {"coverage": limited.clone()}}},
                {"position": 3, "omitted": true, "coverage": limited},
            ]}})
        );

        let envelope = json!({"facts": {"coverage": "none"}});
        assert_eq!(project(&envelope), envelope);

        let flow = json!({
            "history_storage": "saved",
            "readiness": "not_applicable",
            "next_steps": [],
            "facts": {
                "unconfirmed_history_steps": 0,
                "progress": {
                    "counts": {"total": 1, "succeeded": 1, "failed": 0, "blocked": 0},
                    "effects": {"none": 1, "applied": 0},
                    "stopped": false,
                    "issue": null
                },
                "steps": [{
                    "step": 1,
                    "history_storage": "saved",
                    "status": "succeeded",
                    "effect": "none",
                    "repeat_safe": true,
                    "cause": null,
                    "result": {
                        "history_storage": "saved",
                        "status": "succeeded",
                        "effect": "none",
                        "repeat_safe": true,
                        "readiness": "not_applicable",
                        "next_steps": [],
                        "facts": {
                            "tab": "t",
                            "coverage": coverage(json!({}))
                        }
                    }
                }]
            }
        });
        assert_eq!(
            project(&flow),
            json!({
                "facts": {
                    "progress": {
                        "counts": {"total": 1, "succeeded": 1},
                        "effects": {"none": 1},
                        "stopped": false
                    },
                    "steps": [{
                        "step": 1,
                        "status": "succeeded",
                        "effect": "none",
                        "repeat_safe": true,
                        "result": {
                            "status": "succeeded",
                            "effect": "none",
                            "repeat_safe": true,
                            "facts": {
                                "tab": "t"
                            }
                        }
                    }]
                }
            })
        );
    }

    /// Tool-specific `Facts` structs omit their own default fields at serialization time, so
    /// `lean.rs` leaves tool keys untouched while keeping the compact wire shape intact.
    #[test]
    fn typed_tool_facts_omit_defaults_without_lean_sniffing() {
        let screenshot = serde_json::to_value(ScreenshotFacts {
            tab: "tab_1",
            view: "view_1",
            mime_type: "image/jpeg",
            width: 800,
            height: 600,
            visual_settle: true,
            image: None,
        })
        .unwrap();
        assert_eq!(
            screenshot,
            json!({
                "tab": "tab_1",
                "view": "view_1",
                "mime_type": "image/jpeg",
                "width": 800,
                "height": 600
            })
        );

        let wait = serde_json::to_value(WaitFacts {
            tab: "tab_1",
            condition: "load_ready",
            satisfied: true,
            elapsed_ms: 42,
            visual_settle: false,
            visual_settled: None,
            target: None,
        })
        .unwrap();
        assert_eq!(
            wait,
            json!({
                "tab": "tab_1",
                "condition": "load_ready",
                "satisfied": true,
                "elapsed_ms": 42,
                "visual_settle": false
            })
        );

        let policy = serde_json::to_value(PolicyExplainFacts {
            situation: "All open".into(),
            organization: None,
            capabilities: Vec::new(),
            layers: Vec::new(),
            ceilings: Vec::new(),
            browser_startup: BrowserStartupView {
                value: BrowserStartup::OnDemand,
                decided_by: None,
                organization_ceiling: None,
            },
            audit: AuditPolicy {
                mode: AuditMode::KeepWorking,
                source: None,
                organization_mode: None,
            },
            audit_health: AuditHealth::default(),
        })
        .unwrap();
        assert!(policy.get("organization").is_none());

        let item = serde_json::to_value(ControlItem {
            target: "target_1".into(),
            role: "button".into(),
            name: "Save".into(),
            context: None,
            nth: None,
            area: None,
            form: None,
            state: Vec::new(),
            credential_class: false,
            value: None,
            value_chars: None,
            options: None,
            options_total: None,
            input_type: None,
            limits: None,
            hint: None,
            group: None,
            error: None,
        })
        .unwrap();
        assert_eq!(
            item,
            json!({"target": "target_1", "role": "button", "name": "Save"})
        );

        let node = serde_json::to_value(OutlineNode {
            kind: TreeNodeKind::Container,
            label: String::new(),
            children: vec![OutlineNode {
                kind: TreeNodeKind::Heading,
                label: "Title".into(),
                children: Vec::new(),
            }],
        })
        .unwrap();
        assert_eq!(
            node,
            json!({
                "kind": "container",
                "children": [{"kind": "heading", "label": "Title"}]
            })
        );

        // Even if a synthetic object carries legacy tool-default keys, `lean::project` does not
        // sniff tool keys and leaves them untouched.
        let synthetic_tool_facts = json!({
            "facts": {
                "view": "view_1",
                "mime_type": "image/jpeg",
                "visual_settle": true
            }
        });
        assert_eq!(project(&synthetic_tool_facts), synthetic_tool_facts);
    }

    /// Defect a199794e (the model view read any object with a string `target` under `facts` as
    /// an item, so a script result lost its `state`), and ACCEPTANCE C21: page data such as a
    /// script's `facts.value` is never rewritten, at the top level or inside a flow step result.
    #[test]
    fn page_data_that_looks_like_an_item_stays() {
        let page_data = json!([{"href": "/a", "target": "_blank", "state": [],
            "credential_class": false}]);
        let envelope = json!({"facts": {"tab": "t", "value": page_data,
            "other": {"target": "x", "state": []}}});
        assert_eq!(project(&envelope), envelope);
        let flow = json!({"facts": {"steps": [{"position": 1, "result": envelope}]}});
        assert_eq!(project(&flow), flow);
    }
}
