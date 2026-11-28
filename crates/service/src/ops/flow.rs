//! Governed result-aware flow composition over ordinary decoded operations.

use std::collections::HashMap;

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::language::composition::StepCause;
use crate::language::history::{CompositionKind, StepReceipt};
use crate::language::{decode_flow_step, DecodedCall, OnError, Operation, RunFlow, PREV_STEP_REF};
use crate::session::{TabHandle, WorkspaceLease};

use super::composition::{terminal_row, unexecuted_row, Composition};
use super::result::{Readiness, UnexecutedStatus};
use super::{ApplicationExecutor, Effect, InvocationContext, Status, Terminal};

const FLOW_RESULT_BUDGET_BYTES: usize = 100_000;

#[derive(Serialize)]
struct FlowFacts {
    completed: usize,
    total: usize,
    stopped: bool,
    steps: Vec<Value>,
}

impl ApplicationExecutor {
    pub(super) fn flow(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &RunFlow,
    ) -> Terminal {
        let decision = self.authorize(context, context.requirements, None);
        if !decision.allowed {
            return self.blocked(context, decision, None, Effect::None, true, json!({}));
        }
        let total = value.steps.len();
        let mut envelopes: HashMap<String, Value> = HashMap::new();
        let mut rows = Vec::with_capacity(total);
        let mut progress = Composition::new(total, decision, Readiness::NotApplicable, None);
        let mut budget_used = 0usize;
        // A flow that names no tab gets one when a step opens a tab: the steps after that mean
        // the tab this flow opened last, however many other tabs the session holds.
        let mut flow_tab = value.tab.clone();
        let mut prev_id: Option<String> = None;
        for (index, step) in value.steps.iter().enumerate() {
            let position = index + 1;
            if progress.stop_at_boundary(context, position) {
                break;
            }
            let prepared = substitute_references(&step.arguments, &envelopes, prev_id.as_deref())
                .map_err(|error| (StepCause::MissingReference, error))
                .and_then(|arguments| {
                    decode_flow_step(&step.tool, arguments, flow_tab.as_deref())
                        .map_err(|error| (StepCause::InvalidArguments, error.to_string()))
                });
            prev_id = Some(step.id.clone());
            let DecodedCall {
                operation: decoded,
                reading,
            } = match prepared {
                Ok(call) => call,
                Err((cause, error)) => {
                    progress.not_started(position, cause);
                    let storage = self.record_preparation(
                        context,
                        &step.tool,
                        StepReceipt {
                            parent: CompositionKind::Flow,
                            position,
                            total,
                            preparation_failed: true,
                        },
                    );
                    progress.record_storage(storage);
                    let mut row = unexecuted_row(position, UnexecutedStatus::NotStarted);
                    row["history_storage"] = json!(storage);
                    row["id"] = json!(step.id);
                    row["cause"] = json!(cause);
                    row["error"] = json!(error);
                    rows.push(row);
                    if value.on_error == OnError::Stop {
                        progress.progress.stopped = true;
                        break;
                    }
                    continue;
                }
            };
            let before = opens_tab(&decoded).then(|| handles(lease));
            let mut terminal = self.run_child(
                context,
                lease,
                &decoded,
                StepReceipt {
                    parent: CompositionKind::Flow,
                    position,
                    total,
                    preparation_failed: false,
                },
            );
            reading.report(&mut terminal.result.facts);
            if let Some(before) = before {
                if let Some(opened) = handles(lease)
                    .into_iter()
                    .find(|handle| !before.contains(handle))
                {
                    flow_tab = Some(opened.as_str().to_owned());
                }
            }
            if terminal.result.status == Status::Succeeded {
                match &decoded {
                    Operation::ActivateTab(focus) => {
                        flow_tab = Some(focus.tab.clone());
                    }
                    Operation::CloseTab(close)
                        if flow_tab.as_deref() == Some(close.tab.as_str()) =>
                    {
                        flow_tab = None;
                    }
                    _ => {}
                }
            }
            let cause = progress.record(position, &terminal);
            let mut row = terminal_row(position, &terminal, cause);
            row["id"] = json!(step.id);
            let envelope = serde_json::to_value(&terminal.result).unwrap_or(Value::Null);
            budget_used = budget_used
                .saturating_add(serde_json::to_string(&envelope).unwrap_or_default().len());
            if budget_used > FLOW_RESULT_BUDGET_BYTES {
                row["omitted"] = json!(true);
            } else {
                row["result"] = envelope.clone();
            }
            rows.push(row);
            envelopes.insert(step.id.clone(), envelope);
            if cause.is_some_and(StepCause::stops_execution)
                || (terminal.result.status != Status::Succeeded && value.on_error == OnError::Stop)
            {
                progress.progress.stopped = true;
                break;
            }
        }
        for (index, step) in value.steps.iter().enumerate().skip(rows.len()) {
            let mut row = unexecuted_row(index + 1, UnexecutedStatus::NotRun);
            row["id"] = json!(step.id);
            rows.push(row);
        }
        let facts = super::into_facts(FlowFacts {
            completed: progress.progress.counts.succeeded,
            total,
            stopped: progress.progress.stopped,
            steps: rows,
        });
        let mut terminal = progress.finish(context, facts);
        terminal.audit = terminal
            .audit
            .with_tools(value.steps.iter().map(|step| &step.tool));
        terminal
    }
}

/// Whether a step may open a tab: a navigation that names no tab.
fn opens_tab(operation: &Operation) -> bool {
    match operation {
        Operation::OpenPage(_) => true,
        Operation::NavigatePage(navigate) => navigate.tab.is_none(),
        _ => false,
    }
}

/// The handles of the session's tabs right now.
fn handles(lease: &WorkspaceLease) -> Vec<TabHandle> {
    lease
        .tabs()
        .map(|tabs| tabs.into_iter().map(|tab| tab.handle).collect())
        .unwrap_or_default()
}

/// Substitute every embedded `{"flow_ref":{...}}` with the referenced value.
/// Missing referenced steps or pointers return an error before child decoding.
fn substitute_references(
    input: &Value,
    envelopes: &HashMap<String, Value>,
    prev_step: Option<&str>,
) -> Result<Value, String> {
    match input {
        Value::Object(object) => {
            if let Some(reference) = object.get("flow_ref") {
                let parsed: crate::language::ResultReference =
                    serde_json::from_value(reference.clone())
                        .map_err(|_| "invalid flow_ref".to_string())?;
                let step_key = if parsed.step == PREV_STEP_REF {
                    prev_step
                        .map(str::to_owned)
                        .ok_or_else(|| "reference to `$prev` before any earlier step".to_string())?
                } else {
                    parsed.step
                };
                let envelope = envelopes
                    .get(&step_key)
                    .ok_or_else(|| format!("reference to missing step `{step_key}`"))?;
                let resolved = envelope.pointer(&parsed.pointer).cloned().ok_or_else(|| {
                    format!(
                        "pointer `{}` did not resolve inside step `{step_key}`",
                        parsed.pointer
                    )
                })?;
                return Ok(resolved);
            }
            let mut replaced = Map::new();
            for (key, nested) in object {
                replaced.insert(
                    key.clone(),
                    substitute_references(nested, envelopes, prev_step)?,
                );
            }
            Ok(Value::Object(replaced))
        }
        Value::Array(items) => items
            .iter()
            .map(|item| substitute_references(item, envelopes, prev_step))
            .collect::<Result<Vec<_>, _>>()
            .map(Value::Array),
        other => Ok(other.clone()),
    }
}
