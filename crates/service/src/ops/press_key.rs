//! Execution of `browser_press_key`: single and repeated keystroke dispatch.

use serde::Serialize;

use crate::authority::Capability;
use crate::chromium::{BrowserCommand, BrowserError, BrowserOutcome, PhysicalPressKey};
use crate::language::{outcome::Outcome, split_stroke, PressKey};
use crate::session::WorkspaceLease;

use super::{
    action_subject, into_facts, named_key, observed_host, ApplicationExecutor, InvocationContext,
    Terminal,
};

/// Structured facts reported by a completed `browser_press_key` invocation.
#[derive(Serialize)]
struct PressKeyFacts<'a> {
    tab: &'a str,
    key: String,
    pressed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    strokes_completed: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_expected: Option<usize>,
}

impl ApplicationExecutor {
    pub(super) fn perform_key(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &PressKey,
    ) -> Terminal {
        self.with_authorized_optional_target(
            context,
            lease,
            value.tab.as_deref(),
            value.target.as_deref(),
            |selected, locator, focused_role, decision| {
                let strokes: Vec<String> = if value.strokes.is_empty() {
                    vec![value.key.clone()]
                } else {
                    value.strokes.clone()
                };
                let repetitions = usize::from(value.repeat.max(1));
                let total = strokes.len().saturating_mul(repetitions);
                let mut completed = 0usize;
                let mut last = None;
                for _ in 0..repetitions {
                    for stroke in &strokes {
                        if context.cancellation.is_cancelled() {
                            let error = if completed == 0 {
                                BrowserError::CancelledBeforeDispatch
                            } else {
                                BrowserError::CancelledAfterDispatch
                            };
                            return self.browser_failure(
                                context,
                                decision,
                                error,
                                Some(selected.physical_id),
                            );
                        }
                        let (chord_modifiers, key_name) = split_stroke(stroke);
                        let mut modifiers: Vec<String> =
                            chord_modifiers.into_iter().map(str::to_owned).collect();
                        for modifier in &value.modifiers {
                            if !modifiers.contains(modifier) {
                                modifiers.push(modifier.clone());
                            }
                        }
                        match self.dispatch(
                            context,
                            BrowserCommand::PressKey(PhysicalPressKey {
                                tab_id: selected.physical_id,
                                locator: locator.clone(),
                                key: key_name.to_owned(),
                                modifiers,
                            }),
                        ) {
                            Ok(receipt @ BrowserOutcome::KeyPressed { .. }) => {
                                last = Some(receipt);
                                completed += 1;
                            }
                            Ok(_) => {
                                return self.protocol_failure(
                                    context,
                                    decision,
                                    Some(selected.physical_id),
                                )
                            }
                            Err(error) => {
                                return self.browser_failure(
                                    context,
                                    decision,
                                    error,
                                    Some(selected.physical_id),
                                )
                            }
                        }
                    }
                }
                let BrowserOutcome::KeyPressed {
                    tab,
                    key,
                    subject,
                    committed_urls,
                } = last.expect("at least one stroke is dispatched")
                else {
                    unreachable!("the stroke loop produced a key receipt");
                };
                let outcome = Outcome::KeyboardSent {
                    host: observed_host(&tab.url),
                    key: named_key(&key),
                    subject: action_subject(context, subject, focused_role),
                };
                let facts = into_facts(PressKeyFacts {
                    tab: selected.handle.as_str(),
                    key,
                    pressed: true,
                    strokes_completed: (total > 1).then_some(completed),
                    total_expected: (total > 1).then_some(total),
                });
                self.finish_with_expectation(
                    context,
                    lease,
                    decision,
                    Capability::Action,
                    selected,
                    &tab,
                    &committed_urls,
                    outcome,
                    facts,
                    value.expect.as_ref(),
                )
            },
        )
    }
}
