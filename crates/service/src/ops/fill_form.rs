//! Execution of `browser_fill_form`: grouped form filling, credential preflight, and field
//! verification.

use std::time::Instant;

use serde::Serialize;
use serde_json::{json, Value};

use crate::authority::Decision;
use crate::chromium::{
    BrowserCommand, BrowserError, BrowserOutcome, FieldNow, ObservedTarget, PhysicalField,
    PhysicalFill, PhysicalValue,
};
use crate::language::{
    field_echo::{self, HeldField},
    field_problem::{self, FieldProblem, RejectedControl, RejectedField},
    outcome::{Outcome, Refusal, TargetRole},
    FillForm, FormFieldValue,
};
use crate::session::{SelectedTab, WorkspaceError, WorkspaceLease};

use super::result::{Effect, Readiness, Status};
use super::{
    adapter_budget_ms, into_facts, observed_host, ApplicationExecutor, InvocationContext, Shape,
    Terminal,
};

/// Structured facts reported by a completed `browser_fill_form` invocation.
#[derive(Serialize)]
struct FillFormFacts<'a> {
    tab: &'a str,
    filled_count: usize,
    submitted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    fields: Option<Value>,
}

impl ApplicationExecutor {
    pub(super) fn perform_fill(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &FillForm,
    ) -> Terminal {
        let mut resolved = Vec::with_capacity(value.fields.len());
        let mut selected: Option<SelectedTab> = None;
        if value.fields.iter().any(|field| field.selector.is_some()) {
            let established = match lease.select_tab(value.tab.as_deref()) {
                Ok(tab) => tab,
                Err(error) => return self.workspace_failure(context, error),
            };
            let pre = self.authorize(
                context,
                context.requirements,
                Some(established.url.as_str()),
            );
            if !pre.allowed {
                return self.blocked(
                    context,
                    pre,
                    Some(established.physical_id),
                    Effect::None,
                    true,
                    json!({}),
                );
            }
            selected = Some(established);
        }
        for field in &value.fields {
            let (tab, target) = if let Some(selector) = &field.selector {
                match self.resolve_semantic(
                    context,
                    lease,
                    value
                        .tab
                        .as_deref()
                        .or_else(|| selected.as_ref().map(|tab| tab.handle.as_str())),
                    selector,
                ) {
                    Ok(value) => value,
                    Err(terminal) => return *terminal,
                }
            } else {
                // A target is resolved in the tab the call named, or in its own tab, so a field on
                // another tab than the fill's first is told apart from a handle on the wrong tab.
                match self.resolve_target(
                    context,
                    lease,
                    value.tab.as_deref(),
                    field
                        .target
                        .as_deref()
                        .expect("validated target or selector"),
                ) {
                    Ok(value) => value,
                    Err(error) => return self.workspace_failure(context, error),
                }
            };
            if let Some(current) = &selected {
                if current.handle != tab.handle {
                    return self.workspace_failure(context, WorkspaceError::FieldsOnSeveralTabs);
                }
            } else {
                selected = Some(tab);
            }
            resolved.push((target, form_field_wire(&field.value)));
        }
        let given: Vec<(String, PhysicalValue)> = resolved
            .iter()
            .map(|(target, value)| (target.handle.as_str().to_owned(), value.clone()))
            .collect();
        let selected = selected.expect("validated non-empty fields");
        let submit = if let Some(handle) = value.submit_target.as_deref() {
            match self.resolve_target(context, lease, value.tab.as_deref(), handle) {
                Ok((tab, _)) if tab.handle != selected.handle => {
                    return self.workspace_failure(context, WorkspaceError::FieldsOnSeveralTabs)
                }
                Ok((_, target)) => Some(target),
                Err(error) => return self.workspace_failure(context, error),
            }
        } else if let Some(selector) = &value.submit_selector {
            match self.resolve_semantic(context, lease, Some(selected.handle.as_str()), selector) {
                Ok((tab, target)) => {
                    if tab.handle != selected.handle {
                        return self
                            .workspace_failure(context, WorkspaceError::FieldsOnSeveralTabs);
                    }
                    Some(target)
                }
                Err(terminal) => return *terminal,
            }
        } else {
            None
        };
        let decision = self.authorize(context, context.requirements, Some(selected.url.as_str()));
        if !decision.allowed {
            return self.blocked(
                context,
                decision,
                Some(selected.physical_id),
                Effect::None,
                true,
                json!({}),
            );
        }
        let mut locators: Vec<_> = resolved
            .iter()
            .map(|(target, _)| target.locator.clone())
            .collect();
        if let Some(target) = &submit {
            locators.push(target.locator.clone());
        }
        let (described, described_rebound) =
            match self.describe_targets(context, &selected, decision, locators.clone()) {
                Ok(described) => described,
                Err(terminal) => return *terminal,
            };
        let (edit, decision) = match self.admit_input(
            context,
            &selected,
            &described,
            value.user_authorized_credentials,
            |index| given.get(index).map(|(handle, _)| handle.as_str()),
            Some(&locators),
        ) {
            Ok(admitted) => admitted,
            Err(terminal) => return *terminal,
        };
        let context = &edit;
        let fields = resolved
            .into_iter()
            .zip(&described)
            .map(|((target, value), observed)| PhysicalField {
                locator: target.locator,
                value,
                credential_class: (edit.input == crate::authority::InputSubject::Credential)
                    .then_some(observed.credential_class),
            })
            .collect();
        match self.dispatch(
            context,
            BrowserCommand::Fill(PhysicalFill {
                tab_id: selected.physical_id,
                fields,
                allow_credentials: edit.input == crate::authority::InputSubject::Credential,
                submit_locator: submit.map(|target| target.locator),
                timeout_ms: adapter_budget_ms(
                    value.timeout_ms,
                    context.deadline.saturating_duration_since(Instant::now()),
                ),
            }),
        ) {
            Ok(BrowserOutcome::Filled {
                tab,
                filled_count,
                held,
                submitted,
                rebound,
                committed_urls,
            }) => {
                let Some(held) = held_fields(context, &held, &given, &described) else {
                    return self.protocol_failure(context, decision, Some(selected.physical_id));
                };
                for locator in &locators[..given.len()] {
                    self.indicate_target(context, selected.physical_id, locator, None);
                }
                let facts = into_facts(FillFormFacts {
                    tab: selected.handle.as_str(),
                    filled_count,
                    submitted,
                    fields: field_echo::facts(&held),
                });
                self.finish_with_expectation(
                    context,
                    lease,
                    decision,
                    context.requirements,
                    &selected,
                    &tab,
                    &committed_urls,
                    Outcome::FormFilled {
                        fields: filled_count,
                        submitted,
                        host: observed_host(&tab.url),
                        held,
                        rebound: rebound || described_rebound,
                    },
                    facts,
                    value.expect.as_ref(),
                )
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(BrowserError::FieldsRejected { problems }) => self.fields_rejected(
                context,
                decision,
                selected.physical_id,
                problems,
                &given,
                &described,
            ),
            Err(BrowserError::FieldsReverted { set, problems }) => self.fields_reverted(
                context,
                decision,
                selected.physical_id,
                set,
                problems,
                &given,
                &described,
            ),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }

    /// The refusal of a fill that the page declined before any edit, with what would succeed.
    ///
    /// Each problem names the field by its position in the call; the service pairs it with that
    /// field's handle, given value and last observed role and name. A position the call does
    /// not have is a page that disagrees with the contract.
    fn fields_rejected(
        &self,
        context: &InvocationContext<'_>,
        decision: Decision,
        physical_id: u64,
        problems: Vec<FieldProblem>,
        given: &[(String, PhysicalValue)],
        described: &[ObservedTarget],
    ) -> Terminal {
        let Some(rejected) = rejected_fields(context, problems, given, described) else {
            return self.protocol_failure(context, decision, Some(physical_id));
        };
        let digest = crate::language::text_view::field_problems(&rejected);
        let facts = field_problem::rejected_facts(&rejected);
        self.failed(
            context,
            decision,
            Some(physical_id),
            Refusal::FieldValuesRejected {
                fields: rejected,
                total: given.len(),
            },
            facts,
        )
        .with_digest(digest)
    }

    /// The result of a fill the page partly undid: some fields hold their values and the named
    /// ones went back after the page reacted. The effect is partial and repeating is not safe,
    /// because the fields that held would be filled again.
    #[expect(
        clippy::too_many_arguments,
        reason = "naming each reverted field needs the values sent, the problems the page reported and the targets described, beside the call scope and decision"
    )]
    fn fields_reverted(
        &self,
        context: &InvocationContext<'_>,
        decision: Decision,
        physical_id: u64,
        set: usize,
        problems: Vec<FieldProblem>,
        given: &[(String, PhysicalValue)],
        described: &[ObservedTarget],
    ) -> Terminal {
        let Some(reverted) = rejected_fields(context, problems, given, described) else {
            return self.protocol_failure(context, decision, Some(physical_id));
        };
        let digest = crate::language::text_view::field_problems(&reverted);
        let facts = field_problem::reverted_facts(set, &reverted);
        Terminal::refused(
            context.invocation,
            Shape {
                status: Status::Failed,
                effect: Effect::Partial,
                readiness: Readiness::Unknown,
                repeat_safe: false,
            },
            &Refusal::FieldsReverted { set, reverted },
            facts,
            decision,
            Some(physical_id),
        )
        .with_digest(digest)
    }
}

/// Pair each problem the page reported with the field it names: that field's handle, given
/// value, and last observed role and name. A position the call does not have is a page that
/// disagrees with the contract, and gives none.
fn rejected_fields(
    context: &InvocationContext<'_>,
    problems: Vec<FieldProblem>,
    given: &[(String, PhysicalValue)],
    described: &[ObservedTarget],
) -> Option<Vec<RejectedField>> {
    let preserve = context.snapshot.preserves_target_names();
    let mut rejected = Vec::with_capacity(problems.len());
    for problem in problems {
        let ((target, value), observed) =
            (given.get(problem.field)?, described.get(problem.field)?);
        let follows_choice = described[..problem.field]
            .iter()
            .any(|earlier| is_choice(TargetRole::classify(&earlier.role)));
        let control = RejectedControl {
            target: target.clone(),
            role: TargetRole::classify(&observed.role),
            name: observed.name.clone(),
            given: value.quoted(problem.value_index),
            credential: observed.credential_class,
            follows_choice,
        };
        rejected.push(RejectedField::new(problem, control, preserve));
    }
    Some(rejected)
}

/// Pair each field the page read back with the handle and the last observed role and name of
/// the field it belongs to. A credential-class field is never read back, and a position the call
/// does not have is a page that disagrees with the contract, and gives none.
fn held_fields(
    context: &InvocationContext<'_>,
    held: &[FieldNow],
    given: &[(String, PhysicalValue)],
    described: &[ObservedTarget],
) -> Option<Vec<HeldField>> {
    let preserve = context.snapshot.preserves_target_names();
    let mut fields = Vec::with_capacity(held.len());
    for reading in held {
        let ((target, value), observed) =
            (given.get(reading.field)?, described.get(reading.field)?);
        if observed.credential_class {
            continue;
        }
        let held = HeldField::new(
            target,
            TargetRole::classify(&observed.role),
            &observed.name,
            &reading.now,
            reading.tolerated,
            preserve,
        );
        let held = match reading.matched {
            Some(how) => held.matched(how, &value.quoted(None)),
            None => held,
        };
        fields.push(match &reading.picked {
            Some(label) => held.picked(label, reading.group.as_deref()),
            None => held,
        });
    }
    Some(fields)
}

/// Whether answering this control can change the options another control offers.
const fn is_choice(role: TargetRole) -> bool {
    matches!(
        role,
        TargetRole::Combobox | TargetRole::ListBox | TargetRole::Radio
    )
}

/// What a field's value is on the wire: a boolean stays a boolean, a list stays a list, and a
/// number is written out as text.
fn form_field_wire(value: &FormFieldValue) -> PhysicalValue {
    match value {
        FormFieldValue::Text(text) => PhysicalValue::Text(text.clone()),
        FormFieldValue::Flag(flag) => PhysicalValue::Flag(*flag),
        FormFieldValue::Choices(choices) => PhysicalValue::Choices(choices.clone()),
        FormFieldValue::Number(number) => {
            PhysicalValue::Text(if number.fract() == 0.0 && number.abs() < 1.0e15 {
                format!("{}", *number as i64)
            } else {
                number.to_string()
            })
        }
    }
}
