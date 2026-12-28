//! Governed wait execution for duration, selector, and page-condition waits.

use std::time::{Duration, Instant};

use serde::Serialize;

use crate::authority::Decision;
use crate::chromium::{
    BrowserCommand, BrowserError, BrowserOutcome, BrowserReadiness, PhysicalSemantic, PhysicalWait,
};
use crate::language::outcome::Outcome;
use crate::language::{PageCondition, Wait, WaitCondition};
use crate::session::{SelectedTab, WorkspaceLease};

use super::{
    adapter_budget_ms, observed_host, readiness, ApplicationExecutor, Effect, InvocationContext,
    Shape, Status, Terminal, SELECTOR_MATCH_MAX,
};

/// How often a duration wait looks for a cancellation while it sleeps.
const DURATION_POLL: Duration = Duration::from_millis(20);

/// How often a selector wait asks the page again.
const SELECTOR_POLL: Duration = Duration::from_millis(100);

/// What a wait's branch measured before its one finish.
struct Measured {
    satisfied: bool,
    elapsed_ms: u64,
    /// The page's readiness when the wait ended.
    readiness: BrowserReadiness,
    /// Matched target handle for a satisfied selector wait.
    target: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct WaitFacts<'a> {
    pub(crate) tab: &'a str,
    pub(crate) condition: &'static str,
    pub(crate) satisfied: bool,
    pub(crate) elapsed_ms: u64,
    pub(crate) visual_settle: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) visual_settled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) target: Option<&'a str>,
}

impl ApplicationExecutor {
    pub(super) fn perform_wait(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &Wait,
    ) -> Terminal {
        self.with_authorized_optional_target(
            context,
            lease,
            value.tab.as_deref(),
            value.target.as_deref(),
            |selected, locator, _target_role, decision| {
                if value.condition == WaitCondition::Duration {
                    // A sleep sends nothing, so the deadline can never leave its effect in doubt.
                    // One that would end after the deadline is refused before it starts, and one
                    // that fits always finishes before it.
                    let milliseconds: u64 = value
                        .value
                        .as_deref()
                        .and_then(|raw| raw.parse().ok())
                        .unwrap_or(0);
                    let started = Instant::now();
                    let Some(end) = started
                        .checked_add(Duration::from_millis(milliseconds))
                        .filter(|end| *end <= context.deadline)
                    else {
                        return self.browser_failure(
                            context,
                            decision,
                            BrowserError::DeadlineBeforeDispatch,
                            Some(selected.physical_id),
                        );
                    };
                    loop {
                        if context.cancellation.is_cancelled() {
                            return self.browser_failure(
                                context,
                                decision,
                                BrowserError::CancelledBeforeDispatch,
                                Some(selected.physical_id),
                            );
                        }
                        let left = end.saturating_duration_since(Instant::now());
                        if left.is_zero() {
                            break;
                        }
                        std::thread::sleep(std::cmp::min(DURATION_POLL, left));
                    }
                    let elapsed_ms =
                        u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
                    return self.finish_wait(
                        context,
                        lease,
                        selected,
                        locator,
                        value,
                        decision,
                        Measured {
                            satisfied: true,
                            elapsed_ms,
                            readiness: selected.readiness,
                            target: None,
                        },
                    );
                }
                // Waiting on what the page calls a control: polled executor-side through the same
                // semantic query every selector-based action uses, so no handle pre-resolution is
                // needed and a stale handle can never be required to wait.
                if value.condition == WaitCondition::SelectorPresent {
                    let selector = value
                        .selector
                        .as_ref()
                        .expect("language validated the selector a selector_present wait needs");
                    let started = Instant::now();
                    let budget_end = started
                        + std::cmp::min(
                            Duration::from_millis(value.timeout_ms),
                            context.deadline.saturating_duration_since(started),
                        );
                    let mut satisfied = false;
                    let mut matched_target: Option<String> = None;
                    loop {
                        if context.cancellation.is_cancelled() {
                            return self.browser_failure(
                                context,
                                decision,
                                BrowserError::CancelledBeforeDispatch,
                                Some(selected.physical_id),
                            );
                        }
                        // The last poll may have slept through the remaining budget.
                        // Finish with the measured miss before asking the writer again.
                        if Instant::now() >= budget_end {
                            break;
                        }
                        match self.dispatch(
                            context,
                            BrowserCommand::QuerySemantic(PhysicalSemantic {
                                tab_id: selected.physical_id,
                                name: selector.name.clone(),
                                role: selector.role.clone(),
                                exact: selector.exact,
                                form_scope: false,
                                max_results: SELECTOR_MATCH_MAX,
                            }),
                        ) {
                            Ok(BrowserOutcome::Targets { targets, .. }) if !targets.is_empty() => {
                                match lease.register_targets(selected, &targets[..1]) {
                                    Ok(mapped) => {
                                        matched_target = mapped
                                            .into_iter()
                                            .next()
                                            .map(|(handle, _)| handle.as_str().to_owned());
                                    }
                                    Err(error) => return self.workspace_failure(context, error),
                                }
                                satisfied = true;
                                break;
                            }
                            Ok(_) => {}
                            Err(error) => {
                                return self.browser_failure(
                                    context,
                                    decision,
                                    error,
                                    Some(selected.physical_id),
                                )
                            }
                        }
                        let left = budget_end.saturating_duration_since(Instant::now());
                        if left.is_zero() {
                            break;
                        }
                        std::thread::sleep(std::cmp::min(SELECTOR_POLL, left));
                    }
                    let elapsed_ms =
                        u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
                    return self.finish_wait(
                        context,
                        lease,
                        selected,
                        locator,
                        value,
                        decision,
                        Measured {
                            satisfied,
                            elapsed_ms,
                            readiness: selected.readiness,
                            target: matched_target,
                        },
                    );
                }
                let Some(condition) = value.condition.page() else {
                    unreachable!("duration and selector_present waits return above")
                };
                match self.dispatch(
                    context,
                    BrowserCommand::Observe(PhysicalWait {
                        tab_id: selected.physical_id,
                        condition,
                        value: value.value.clone(),
                        locator: locator.clone(),
                        timeout_ms: adapter_budget_ms(
                            value.timeout_ms,
                            context.deadline.saturating_duration_since(Instant::now()),
                        ),
                    }),
                ) {
                    Ok(BrowserOutcome::Observed {
                        tab_id,
                        satisfied,
                        elapsed_ms,
                        readiness: browser_readiness,
                    }) if tab_id == selected.physical_id => {
                        let _ = lease.update_readiness(&selected.handle, browser_readiness);
                        self.finish_wait(
                            context,
                            lease,
                            selected,
                            locator,
                            value,
                            decision,
                            Measured {
                                satisfied,
                                elapsed_ms,
                                readiness: browser_readiness,
                                target: None,
                            },
                        )
                    }
                    Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
                    Err(error) => {
                        self.browser_failure(context, decision, error, Some(selected.physical_id))
                    }
                }
            },
        )
    }

    /// Finish any wait from what its branch measured: settle the view when the wait was met and
    /// its condition settles, then build the one `Outcome::Waited` result. The condition joins
    /// the sentence that reaches the audit; its value, which is not a closed vocabulary, does not.
    #[expect(
        clippy::too_many_arguments,
        reason = "the wait, its frame, its tab and what its branch measured"
    )]
    fn finish_wait(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        selected: &SelectedTab,
        locator: Option<String>,
        value: &Wait,
        decision: Decision,
        measured: Measured,
    ) -> Terminal {
        let should_settle = value.condition.settles(value.visual_settle);
        let settlement = if measured.satisfied && should_settle {
            match self.settle_wait(
                context,
                lease,
                selected,
                locator,
                value.timeout_ms.saturating_sub(measured.elapsed_ms),
            ) {
                Ok(observation) => observation,
                Err(error) => {
                    return self.browser_failure(
                        context,
                        decision,
                        error,
                        Some(selected.physical_id),
                    )
                }
            }
        } else {
            None
        };
        let elapsed_ms = measured
            .elapsed_ms
            .saturating_add(settlement.map_or(0, |(_, elapsed)| elapsed));
        // Absence waits succeed with coverage qualification when readable documents hold the
        // condition (ADR-0208 Decision 3).
        let finding = crate::language::wait::Finding::of(measured.satisfied, false);
        let outcome = Outcome::Waited {
            condition: value.condition,
            elapsed_ms,
            finding,
            host: observed_host(&selected.url),
        };
        let facts = super::into_facts(WaitFacts {
            tab: selected.handle.as_str(),
            condition: value.condition.as_str(),
            satisfied: measured.satisfied,
            elapsed_ms,
            visual_settle: should_settle,
            visual_settled: settlement.map(|(settled, _)| settled),
            target: measured.target.as_deref(),
        });
        Terminal::completed(
            context.invocation,
            Shape {
                status: if measured.satisfied {
                    Status::Succeeded
                } else {
                    Status::Failed
                },
                effect: Effect::None,
                readiness: readiness(measured.readiness),
                repeat_safe: true,
            },
            &outcome,
            facts,
            decision,
            Some(selected.physical_id),
        )
        .with_handle(measured.target.map(super::Handle::Target))
    }

    /// Best-effort visual preparation never changes a satisfied primary wait condition.
    fn settle_wait(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        selected: &SelectedTab,
        locator: Option<String>,
        budget_ms: u64,
    ) -> Result<Option<(bool, u64)>, BrowserError> {
        let budget = budget_ms.min(crate::language::settlement::MAX_WAIT_MS);
        let timeout_ms = adapter_budget_ms(
            budget,
            context.deadline.saturating_duration_since(Instant::now()),
        );
        if timeout_ms == 0 {
            return Ok(None);
        }
        match self.dispatch(
            context,
            BrowserCommand::Observe(PhysicalWait {
                tab_id: selected.physical_id,
                condition: PageCondition::VisualSettle,
                value: None,
                locator,
                timeout_ms,
            }),
        )? {
            BrowserOutcome::Observed {
                tab_id,
                satisfied,
                elapsed_ms,
                readiness,
            } if tab_id == selected.physical_id => {
                let _ = lease.update_readiness(&selected.handle, readiness);
                Ok(Some((satisfied, elapsed_ms)))
            }
            _ => Err(BrowserError::Protocol(
                "expected visual settlement observation".into(),
            )),
        }
    }
}
