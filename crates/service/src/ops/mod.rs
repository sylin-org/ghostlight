//! Typed operational output types for Action-Observation Fusion (`ADR-0209 Decision 5`).
//!
//! Navigation and page-changing clicks can attach a bounded arrival digest of primary page
//! controls with fresh `target_` handles so the model can act on the next turn without a
//! separate discovery round-trip.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::browser::adapter::ObservedTarget;
use crate::workspace::{bounded, TargetHandle};

/// Maximum number of primary controls included in an arrival digest.
pub const ARRIVAL_DIGEST_LIMIT: usize = 15;

const ROLE_MAX: usize = 100;
const NAME_MAX: usize = 500;
const VALUE_MAX: usize = 80;
const VALUE_LIST_MAX: usize = 25;
const MASKED_VALUE: &str = "[hidden]";

/// One primary control surfaced in an arrival digest with a fresh workspace `target_` handle.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ArrivalControl {
    /// Workspace-minted `target_` handle usable immediately on the next call.
    pub target: String,
    /// Bounded semantic or accessibility role.
    pub role: String,
    /// Bounded accessible name, omitted when empty.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    /// Bounded current value (masked when credential-class), omitted when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<Value>,
}

impl ArrivalControl {
    /// Convert a registered `(TargetHandle, ObservedTarget)` pair into a bounded digest entry.
    #[must_use]
    pub fn from_observed(handle: &TargetHandle, target: &ObservedTarget) -> Self {
        let value = if target.credential_class {
            masked_value(target.value.as_ref()).map(|text| Value::String(text.to_owned()))
        } else {
            target.value.as_ref().and_then(bounded_value)
        };
        Self {
            target: handle.as_str().to_owned(),
            role: bounded(&target.role, ROLE_MAX),
            name: bounded(&target.name, NAME_MAX),
            value,
        }
    }
}

/// Bounded digest of primary controls observed immediately after a page arrives.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ArrivalDigest {
    /// Up to [`ARRIVAL_DIGEST_LIMIT`] primary controls with fresh `target_` handles.
    pub controls: Vec<ArrivalControl>,
    /// True when more controls exist on the page than the digest kept.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
}

impl ArrivalDigest {
    /// Build a bounded [`ArrivalDigest`] from registered `(TargetHandle, ObservedTarget)` pairs.
    #[must_use]
    pub fn from_registered(registered: &[(TargetHandle, ObservedTarget)], truncated: bool) -> Self {
        let controls = registered
            .iter()
            .take(ARRIVAL_DIGEST_LIMIT)
            .map(|(handle, target)| ArrivalControl::from_observed(handle, target))
            .collect();
        Self {
            controls,
            truncated: truncated || registered.len() > ARRIVAL_DIGEST_LIMIT,
        }
    }
}

fn masked_value(value: Option<&Value>) -> Option<&'static str> {
    let set = match value? {
        Value::String(text) => !text.is_empty(),
        Value::Array(texts) => !texts.is_empty(),
        _ => return None,
    };
    Some(if set { MASKED_VALUE } else { "" })
}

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
