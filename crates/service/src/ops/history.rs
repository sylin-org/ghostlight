//! History traversal and page reload execution for `browser_history`.

use serde::Serialize;
use serde_json::json;

use crate::authority::{Capability, Decision};
use crate::chromium::{BrowserCommand, BrowserError, BrowserOutcome};
use crate::events::DomainEvent;
use crate::language::outcome::{Outcome, Refusal};
use crate::language::HistoryDirection;
use crate::session::{SelectedTab, WorkspaceLease};

use super::{
    into_facts, observed_host, readiness, ApplicationExecutor, Effect, InvocationContext, Terminal,
};

/// Typed facts for history traversal and page reload completion.
#[derive(Serialize)]
struct HistoryNavigatedFacts<'a> {
    action: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    bypass_cache: Option<bool>,
    tab: &'a str,
    url: &'a str,
    title: &'a str,
    document_generation: u64,
}

impl ApplicationExecutor {
    pub(super) fn navigate_history(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        requested_tab: Option<&str>,
        direction: HistoryDirection,
    ) -> Terminal {
        self.with_authorized_tab(context, lease, requested_tab, |selected, decision| {
            let outcome = self.dispatch(
                context,
                BrowserCommand::TraverseHistory {
                    tab_id: selected.physical_id,
                    direction,
                },
            );
            // The browser looked and sent nothing, so the refusal can say which way was empty.
            if let Err(BrowserError::NoHistoryEntry) = &outcome {
                return self.failed(
                    context,
                    decision,
                    Some(selected.physical_id),
                    Refusal::NoHistoryEntry {
                        forward: direction == HistoryDirection::Forward,
                    },
                    json!({}),
                );
            }
            self.complete_navigation(
                context,
                lease,
                selected,
                decision,
                outcome,
                direction.as_str(),
                None,
                |host| Outcome::HistoryTraversed {
                    direction: direction.as_str().into(),
                    host,
                },
            )
        })
    }

    pub(super) fn reload_page(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        requested_tab: Option<&str>,
        bypass_cache: bool,
    ) -> Terminal {
        self.with_authorized_tab(context, lease, requested_tab, |selected, decision| {
            let outcome = self.dispatch(
                context,
                BrowserCommand::Reload {
                    tab_id: selected.physical_id,
                    bypass_cache,
                },
            );
            self.complete_navigation(
                context,
                lease,
                selected,
                decision,
                outcome,
                "reload",
                Some(bypass_cache),
                |host| Outcome::PageReloaded { host },
            )
        })
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "the landing check needs the lease and the tab, and the result needs the browser answer, action details, and outcome builder"
    )]
    fn complete_navigation<F>(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        selected: &SelectedTab,
        decision: Decision,
        outcome: Result<BrowserOutcome, BrowserError>,
        action: &'static str,
        bypass_cache: Option<bool>,
        make_outcome: F,
    ) -> Terminal
    where
        F: FnOnce(Option<String>) -> Outcome,
    {
        match outcome {
            Ok(BrowserOutcome::Navigated {
                tab,
                committed_urls,
            }) => {
                let landing =
                    self.authorize_commits(context, Capability::Action, &tab, &committed_urls);
                if !landing.allowed {
                    let hold = context.hold_of(landing, Capability::Action, &tab.url);
                    return self.hold(context, lease, selected, hold, Effect::Applied);
                }
                let governed = match lease.apply_landing(&selected.handle, &tab) {
                    Ok(tab) => tab,
                    Err(error) => {
                        return self.workspace_failure_after_effect(
                            context,
                            error,
                            selected.physical_id,
                        )
                    }
                };
                let outcome = make_outcome(observed_host(&governed.url));
                let facts = into_facts(HistoryNavigatedFacts {
                    action,
                    bypass_cache,
                    tab: governed.handle.as_str(),
                    url: &governed.url,
                    title: &governed.title,
                    document_generation: governed.generation,
                });
                self.emit(DomainEvent::DocumentCommitted {
                    invocation: context.invocation.into(),
                    workspace: context.workspace.as_str().into(),
                    tab: governed.handle.clone(),
                    physical_id: governed.physical_id,
                });
                self.succeeded(
                    context,
                    landing,
                    Some(governed.physical_id),
                    Effect::Applied,
                    readiness(governed.readiness),
                    false,
                    outcome,
                    facts,
                )
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }
}
