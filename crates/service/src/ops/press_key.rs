//! Execution of `browser_press_key`: single and repeated keystroke dispatch.

use serde::Serialize;

use crate::authority::Capability;
use crate::chromium::{BrowserCommand, BrowserError, BrowserOutcome, PhysicalPressKey};
use crate::language::{
    outcome::{MemberKind, Outcome},
    split_stroke, PressKey,
};
use crate::session::WorkspaceLease;

use super::composition::{mismatched, stopped_members};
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
                let strokes = if value.strokes.is_empty() {
                    std::slice::from_ref(&value.key)
                } else {
                    &value.strokes
                };
                let total = strokes.len() * usize::from(value.repeat.max(1));
                let mut current = selected.clone();
                let mut completed = 0;
                let mut decision = decision;
                let stop = |failure: Terminal, completed: usize| {
                    if total == 1 {
                        return failure;
                    }
                    let mut stopped =
                        stopped_members(failure, MemberKind::Key, completed, 0, total);
                    stopped.result.facts["strokes_completed"] = serde_json::json!(completed);
                    stopped.result.facts["total_expected"] = serde_json::json!(total);
                    stopped.result.facts["tab"] = serde_json::json!(selected.handle.as_str());
                    stopped
                };
                for stroke in strokes.iter().cycle().take(total) {
                    let id = current.physical_id;
                    if context.cancellation.is_cancelled() {
                        return stop(
                            self.browser_failure(
                                context,
                                decision,
                                BrowserError::CancelledBeforeDispatch,
                                Some(id),
                            ),
                            completed,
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
                    let (tab, key, subject, commits) = match self.dispatch(
                        context,
                        BrowserCommand::PressKey(PhysicalPressKey {
                            tab_id: id,
                            locator: locator.clone(),
                            key: key_name.to_owned(),
                            modifiers,
                        }),
                    ) {
                        Ok(BrowserOutcome::KeyPressed {
                            tab,
                            key,
                            subject,
                            committed_urls,
                        }) if tab.tab_id == id && key == key_name => {
                            (tab, key, subject, committed_urls)
                        }
                        Ok(_) => {
                            return stop(
                                mismatched(self.protocol_failure(context, decision, Some(id))),
                                completed,
                            )
                        }
                        Err(error) => {
                            return stop(
                                self.browser_failure(context, decision, error, Some(id)),
                                completed,
                            )
                        }
                    };
                    completed += 1;
                    let outcome = Outcome::KeyboardSent {
                        host: observed_host(&tab.url),
                        key: named_key(&key),
                        subject: action_subject(context, subject, focused_role),
                    };
                    let facts = into_facts(PressKeyFacts {
                        tab: current.handle.as_str(),
                        key,
                        pressed: true,
                        strokes_completed: (total > 1).then_some(completed),
                        total_expected: (total > 1).then_some(total),
                    });
                    let mut settled = self.finish_with_expectation(
                        context,
                        lease,
                        decision,
                        Capability::Action,
                        &current,
                        &tab,
                        &commits,
                        outcome,
                        facts,
                        value.expect.as_ref().filter(|_| completed == total),
                    );
                    if settled.result.status != super::Status::Succeeded {
                        return stop(settled, completed);
                    }
                    if completed == total {
                        if total > 1 {
                            settled.observed.count = u32::try_from(completed).ok();
                        }
                        return settled;
                    }
                    // Re-read the same binding after settlement. A target cannot be
                    // carried into another document, even at the same URL.
                    let next = match lease.select_tab(Some(current.handle.as_str())) {
                        Ok(next)
                            if next.physical_id == id
                                && (locator.is_none() || next.generation == current.generation) =>
                        {
                            next
                        }
                        Ok(_) => {
                            return stop(
                                self.workspace_failure(
                                    context,
                                    crate::session::WorkspaceError::PageChanged,
                                ),
                                completed,
                            )
                        }
                        Err(error) => {
                            return stop(self.workspace_failure(context, error), completed)
                        }
                    };
                    if next.generation != current.generation || next.url != current.url {
                        decision = self.authorize(context, context.requirements, Some(&next.url));
                        if !decision.allowed {
                            return stop(
                                self.blocked(
                                    context,
                                    decision,
                                    Some(id),
                                    super::Effect::None,
                                    false,
                                    serde_json::json!({}),
                                ),
                                completed,
                            );
                        }
                    }
                    current = next;
                }
                unreachable!("decoding requires a nonempty sequence")
            },
        )
    }
}
