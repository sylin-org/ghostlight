//! The bounded item the model sees for one observed control.
//!
//! The browser adapter already bounds what it sends; this module bounds it again, because the
//! service never trusts a size it did not check. An item always carries its handle, role, name,
//! state and credential flag. An item adds `context` and `nth` when its role and name repeat in
//! the answer, to tell the repeats apart (ADR-0198 rule 1); a credential-class control never
//! carries them. An item adds `area` when the page puts it in a landmark and `form` when a form
//! owns it (ADR-0198 decision 19); both are structure, so a credential-class control carries
//! them too. A control adds `value`, `options`, `type`, `limits`, `hint`,
//! `group` and `error` only when the page gave them (ADR-0198 decision 7). A credential-class
//! control carries its masked value and nothing else, whatever the adapter sent.

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::chromium::ObservedTarget;
use crate::language::area::PageArea;

use crate::language::field_problem::OfferedOption;

use super::bounded;

/// The longest role the item carries.
const ROLE_MAX: usize = 100;
/// The longest name the item carries.
const NAME_MAX: usize = 500;
/// The longest value, option text, option value or group label the item carries.
const VALUE_MAX: usize = 80;
/// The longest option text or option value.
const OPTION_TEXT_MAX: usize = 60;
/// The most options (not counting group headings) the item lists.
const OPTIONS_MAX: usize = 25;
/// The most chosen texts a multiple select reports.
const VALUE_LIST_MAX: usize = 25;
/// The longest input type word.
const TYPE_MAX: usize = 20;
/// The longest hint or error text.
const HINT_MAX: usize = 120;
/// The longest group name.
const GROUP_MAX: usize = 80;
/// The longest row or group label in `context`.
const CONTEXT_MAX: usize = 80;
/// The longest declared limit.
const LIMIT_MAX: usize = 120;
/// What a set credential-class value reads as.
pub(super) const MASKED_VALUE: &str = "[hidden]";
/// The constraint attributes a control can declare, as strings.
const LIMIT_ATTRIBUTES: [&str; 7] = [
    "min",
    "max",
    "step",
    "minlength",
    "maxlength",
    "pattern",
    "accept",
];
/// The limit that is a flag rather than a string.
const MULTIPLE_LIMIT: &str = "multiple";

/// The bounded item the model sees for one observed control.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(Default))]
pub(crate) struct ControlItem {
    pub target: String,
    pub role: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nth: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub area: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub form: Option<u32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub state: Vec<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub credential_class: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_chars: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<OfferedOption>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options_total: Option<usize>,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub input_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limits: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The item a stale-target refusal lists for one candidate control.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct CandidateItem {
    pub target: String,
    pub role: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nth: Option<u32>,
}

/// Build the model-facing item for one observed control under its handle.
pub(super) fn control_item(handle: &str, target: &ObservedTarget) -> ControlItem {
    let area = target
        .area
        .as_deref()
        .and_then(PageArea::classify)
        .map(PageArea::word);
    let state = target.state.clone();
    if target.credential_class {
        return ControlItem {
            target: handle.to_owned(),
            role: bounded(&target.role, ROLE_MAX),
            name: bounded(&target.name, NAME_MAX),
            context: None,
            nth: None,
            area,
            form: target.form,
            state,
            credential_class: true,
            value: masked(target.value.as_ref()).map(Value::from),
            value_chars: None,
            options: None,
            options_total: None,
            input_type: None,
            limits: None,
            hint: None,
            group: None,
            error: None,
        };
    }
    let context = target
        .context
        .as_deref()
        .map(one_line)
        .and_then(|text| bounded_non_empty(&text, CONTEXT_MAX));
    let value = target.value.as_ref().and_then(bounded_value);
    let value_chars = target
        .value_chars
        .filter(|_| value.as_ref().is_some_and(Value::is_string));
    let options = target.options.as_ref().and_then(bounded_options);
    let options_total = target.options_total.filter(|_| options.is_some());
    ControlItem {
        target: handle.to_owned(),
        role: bounded(&target.role, ROLE_MAX),
        name: bounded(&target.name, NAME_MAX),
        context,
        nth: target.nth,
        area,
        form: target.form,
        state,
        credential_class: false,
        value,
        value_chars,
        options,
        options_total,
        input_type: target
            .input_type
            .as_deref()
            .and_then(|text| bounded_non_empty(text, TYPE_MAX)),
        limits: target.limits.as_ref().and_then(bounded_limits),
        hint: target
            .hint
            .as_deref()
            .and_then(|text| bounded_non_empty(text, HINT_MAX)),
        group: target
            .group
            .as_deref()
            .and_then(|text| bounded_non_empty(text, GROUP_MAX)),
        error: target
            .error
            .as_deref()
            .and_then(|text| bounded_non_empty(text, HINT_MAX)),
    }
}

/// The item a stale-target refusal lists for one candidate control (ADR-0198 Decision 28): its
/// handle and role always, its place among repeats when it has one, and its name and row context
/// only when governance preserves target names. A credential-class control carries neither
/// context nor place. The page's verdict on whether the candidate is the same control never
/// appears here.
pub(super) fn candidate_item(
    handle: &str,
    target: &ObservedTarget,
    preserve_names: bool,
) -> CandidateItem {
    let name = preserve_names
        .then(|| bounded_non_empty(&target.name, NAME_MAX))
        .flatten();
    let context = (preserve_names && !target.credential_class)
        .then(|| {
            target
                .context
                .as_deref()
                .map(one_line)
                .and_then(|text| bounded_non_empty(&text, CONTEXT_MAX))
        })
        .flatten();
    CandidateItem {
        target: handle.to_owned(),
        role: bounded(&target.role, ROLE_MAX),
        name,
        context,
        nth: target.nth.filter(|_| !target.credential_class),
    }
}

/// The text on one line: every run of whitespace, line breaks included, becomes a single space.
fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Bound `text` to `maximum` characters when it is not empty.
fn bounded_non_empty(text: &str, maximum: usize) -> Option<String> {
    (!text.is_empty()).then(|| bounded(text, maximum))
}

/// The value a credential-class control may show: the marker when set, nothing when empty.
/// Absent when the adapter sent no value, which is every control that holds none.
fn masked(value: Option<&Value>) -> Option<&'static str> {
    let set = match value? {
        Value::String(text) => !text.is_empty(),
        Value::Array(texts) => !texts.is_empty(),
        _ => return None,
    };
    Some(if set { MASKED_VALUE } else { "" })
}

/// A string value cut to the cap, or an array of strings cut to the list cap.
fn bounded_value(value: &Value) -> Option<Value> {
    match value {
        Value::String(text) => Some(json!(bounded(text, VALUE_MAX))),
        Value::Array(texts) => Some(json!(texts
            .iter()
            .filter_map(Value::as_str)
            .take(VALUE_LIST_MAX)
            .map(|text| bounded(text, VALUE_MAX))
            .collect::<Vec<_>>())),
        _ => None,
    }
}

/// Rebuild a select's option list: bare texts, `{text,value,disabled}` entries and
/// `{group,options}` groups only, the option total capped, every string cut.
fn bounded_options(options: &Value) -> Option<Vec<OfferedOption>> {
    let mut remaining = OPTIONS_MAX;
    Some(option_entries(options.as_array()?, &mut remaining))
}

fn option_entries(entries: &[Value], remaining: &mut usize) -> Vec<OfferedOption> {
    let mut kept = Vec::new();
    for entry in entries {
        if *remaining == 0 {
            break;
        }
        if let Some(group) = entry.get("group").and_then(Value::as_str) {
            let inner = entry
                .get("options")
                .and_then(Value::as_array)
                .map(|inner| option_entries(inner, remaining))
                .unwrap_or_default();
            if !inner.is_empty() {
                kept.push(OfferedOption::Group {
                    group: bounded(group, OPTION_TEXT_MAX),
                    options: inner,
                });
            }
            continue;
        }
        if let Some(option) = option_entry(entry) {
            *remaining -= 1;
            kept.push(option);
        }
    }
    kept
}

fn option_entry(entry: &Value) -> Option<OfferedOption> {
    if let Some(text) = entry.as_str() {
        return Some(OfferedOption::Text(bounded(text, OPTION_TEXT_MAX)));
    }
    Some(OfferedOption::Entry {
        text: bounded(entry.get("text")?.as_str()?, OPTION_TEXT_MAX),
        value: entry
            .get("value")
            .and_then(Value::as_str)
            .map(|value| bounded(value, OPTION_TEXT_MAX)),
        disabled: entry.get("disabled") == Some(&Value::Bool(true)),
    })
}

/// Keep the declared constraint attributes, cut, and the multiple flag.
fn bounded_limits(limits: &Value) -> Option<Value> {
    let declared = limits.as_object()?;
    let mut kept = Map::new();
    for attribute in LIMIT_ATTRIBUTES {
        if let Some(text) = declared.get(attribute).and_then(Value::as_str) {
            kept.insert(attribute.into(), json!(bounded(text, LIMIT_MAX)));
        }
    }
    if declared.get(MULTIPLE_LIMIT) == Some(&Value::Bool(true)) {
        kept.insert(MULTIPLE_LIMIT.into(), Value::Bool(true));
    }
    (!kept.is_empty()).then_some(Value::Object(kept))
}
