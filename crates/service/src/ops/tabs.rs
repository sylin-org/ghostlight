//! Controlled-tab listing, activation, and closure execution for `browser_tabs`.

use serde::Serialize;
use serde_json::json;

use crate::authority::{Capability, CapabilitySet};
use crate::chromium::{BrowserCommand, BrowserError, BrowserOutcome};
use crate::language::outcome::{Outcome, Refusal};
use crate::session::{WorkspaceError, WorkspaceLease};

use super::composition::{mismatched, stopped_members};
use super::{
    into_facts, observed_host, readiness, ApplicationExecutor, ArrivalDigest, Effect,
    InvocationContext, Readiness, Shape, Status, Terminal,
};

/// Typed facts for `browser_tabs` list completion.
#[derive(Serialize)]
struct TabsListedFacts {
    tabs: Vec<ListedTabFact>,
    browsers: Vec<BrowserChoiceFact>,
}

/// One bound tab entry reported by `browser_tabs` list.
#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum ListedTabFact {
    Readable {
        tab: String,
        title: String,
        url: String,
        active: bool,
        readiness: Readiness,
    },
    Withheld {
        tab: String,
        host: Option<String>,
        reason: &'static str,
        active: bool,
        readiness: Readiness,
    },
}

/// One available browser choice reported alongside listed tabs.
#[derive(Serialize)]
pub(crate) struct BrowserChoiceFact {
    pub(crate) browser: String,
    pub(crate) name: String,
    pub(crate) attended: bool,
}

/// Typed facts for `browser_tabs` activation.
#[derive(Serialize)]
struct TabActivatedFacts<'a> {
    tab: &'a str,
    active: bool,
    window_focused: bool,
}

/// Typed facts for `browser_tabs` closure and not-held completion.
#[derive(Serialize)]
struct TabClosedFacts<'a> {
    tab: &'a str,
    closed: bool,
}

/// Typed tab-handle fact for blocked or refused `browser_tabs` closure paths.
#[derive(Serialize)]
struct TabRefFact<'a> {
    tab: &'a str,
}

/// Typed facts for `browser_tabs` `close_all`.
#[derive(Serialize)]
struct TabsClosedAllFacts {
    closed_tabs: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    kept_tabs: Vec<String>,
}

/// Typed facts when `browser_tabs` `await_shared` receives a human-shared tab.
#[derive(Serialize)]
#[serde(untagged)]
enum SharedTabFacts {
    Readable {
        tab: String,
        url: String,
        title: String,
        readiness: Readiness,
        #[serde(skip_serializing_if = "Option::is_none")]
        digest: Option<ArrivalDigest>,
    },
    Withheld {
        tab: String,
        host: Option<String>,
        reason: &'static str,
        readiness: Readiness,
    },
}

impl ApplicationExecutor {
    pub(super) fn list_tabs(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
    ) -> Terminal {
        let decision = self.authorize(context, context.requirements, None);
        if !decision.allowed {
            return self.blocked(context, decision, None, Effect::None, true, json!({}));
        }
        // Listing is a current read of real state: the tabs come from the live browser through
        // a dispatching query, and only this workspace's bound tabs are named -- the person's
        // unbound tabs stay private. A bound tab on a page the policy refuses Read on is named by
        // its host alone: its title and address are withheld, as the held-tab refusal does. A
        // browser on its way back, such as an idle MV3 worker that suspended its relay, gets the
        // same bounded wait at the browser seam that every other crossing gets, before the same
        // policy-owned recovery. A session that holds no tab already knows its answer, so it asks
        // no browser: it never waits, starts one or binds one, and the browser it names can still
        // be chosen for its first tab.
        let empty = lease.tabs().is_ok_and(|tabs| tabs.is_empty());
        let live = if empty {
            Vec::new()
        } else {
            match self.dispatch(context, BrowserCommand::ListTabs) {
                Ok(BrowserOutcome::Tabs { tabs }) => tabs,
                Ok(_) => return self.protocol_failure(context, decision, None),
                Err(error) => return self.browser_failure(context, decision, error, None),
            }
        };
        match lease.tabs() {
            Ok(bindings) => {
                let tabs: Vec<ListedTabFact> = bindings
                    .into_iter()
                    .filter_map(|tab| {
                        let current = live
                            .iter()
                            .find(|physical| physical.tab_id == tab.physical_id)?;
                        let shown = context
                            .snapshot
                            .authorize_landing(Capability::Read, &current.url);
                        Some(if shown.allowed {
                            ListedTabFact::Readable {
                                tab: tab.handle.as_str().to_owned(),
                                title: current.title.clone(),
                                url: current.url.clone(),
                                active: current.active,
                                readiness: readiness(current.readiness),
                            }
                        } else {
                            ListedTabFact::Withheld {
                                tab: tab.handle.as_str().to_owned(),
                                host: observed_host(&current.url),
                                reason: shown.reason.as_str(),
                                active: current.active,
                                readiness: readiness(current.readiness),
                            }
                        })
                    })
                    .collect();
                let outcome = Outcome::TabsListed { count: tabs.len() };
                // Listing tabs is also how a caller discovers where tabs can be opened. A model
                // asked to choose a browser needs the choices in front of it, and this is the one
                // read that already answers "what is there".
                let browsers: Vec<BrowserChoiceFact> = self
                    .browser
                    .browsers()
                    .into_iter()
                    .map(|browser| BrowserChoiceFact {
                        browser: browser.id,
                        name: browser.name,
                        attended: browser.attended,
                    })
                    .collect();
                let digest = crate::language::text::tabs(&tabs, &browsers);
                self.succeeded(
                    context,
                    decision,
                    None,
                    Effect::None,
                    Readiness::NotApplicable,
                    true,
                    outcome,
                    into_facts(TabsListedFacts { tabs, browsers }),
                )
                .with_digest(digest)
            }
            Err(error) => self.workspace_failure(context, error),
        }
    }

    pub(super) fn activate_tab(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        requested_tab: &str,
    ) -> Terminal {
        let selected = match lease.select_tab(Some(requested_tab)) {
            Ok(tab) => tab,
            Err(error) => return self.workspace_failure(context, error),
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
        match self.dispatch(
            context,
            BrowserCommand::FocusTab {
                tab_id: selected.physical_id,
            },
        ) {
            Ok(BrowserOutcome::TabFocused {
                tab_id,
                active,
                window_focused,
            }) if tab_id == selected.physical_id => {
                if let Err(error) = lease.confirm_focus(&selected) {
                    return self.workspace_failure_after_effect(context, error, tab_id);
                }
                self.succeeded(
                    context,
                    decision,
                    Some(tab_id),
                    Effect::Applied,
                    readiness(selected.readiness),
                    true,
                    Outcome::TabActivated {
                        host: observed_host(&selected.url),
                    },
                    into_facts(TabActivatedFacts {
                        tab: selected.handle.as_str(),
                        active,
                        window_focused,
                    }),
                )
                .selecting(super::Selection::Selected(selected.handle))
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }

    pub(super) fn close_tab(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        requested: &str,
    ) -> Terminal {
        // A held tab may be closed: closing takes it away from the page that held it.
        let selected = match lease.select_tab_to_leave(Some(requested)) {
            Ok(tab) => tab,
            // This session does not hold the handle: its tab closed, or a service before this one
            // held it and the tab may still be open (W-D4). Nothing is sent and nothing is
            // claimed about the tab.
            Err(WorkspaceError::StaleTab) => {
                let decision = self.check_tab_close(context, None);
                if !decision.allowed {
                    return self.blocked(
                        context,
                        decision,
                        None,
                        Effect::None,
                        true,
                        into_facts(TabRefFact { tab: requested }),
                    );
                }
                return self
                    .succeeded(
                        context,
                        decision,
                        None,
                        Effect::None,
                        Readiness::NotApplicable,
                        true,
                        Outcome::TabNotHeld,
                        into_facts(TabClosedFacts {
                            tab: requested,
                            closed: false,
                        }),
                    )
                    .selecting(super::Selection::Closed(vec![requested.to_owned()]));
            }
            Err(error) => return self.workspace_failure(context, error),
        };
        // A held tab's page was refused, so its close is decided by the tab-close setting alone.
        let page = selected.hold.is_none().then_some(selected.url.as_str());
        let decision = self.check_tab_close(context, page);
        if !decision.allowed {
            return self.blocked_at(
                context,
                decision,
                Some(selected.physical_id),
                Effect::None,
                true,
                into_facts(TabRefFact {
                    tab: selected.handle.as_str(),
                }),
                page,
            );
        }
        match self.dispatch(
            context,
            BrowserCommand::CloseTab {
                tab_id: selected.physical_id,
                released: false,
            },
        ) {
            Ok(BrowserOutcome::TabClosed { tab_id }) if tab_id == selected.physical_id => {
                if let Err(error) = lease.forget_closed_tab(&selected.handle) {
                    return self.workspace_failure_after_effect(context, error, tab_id);
                }
                self.succeeded(
                    context,
                    decision,
                    Some(tab_id),
                    Effect::Applied,
                    Readiness::NotApplicable,
                    false,
                    Outcome::TabClosed,
                    into_facts(TabClosedFacts {
                        tab: selected.handle.as_str(),
                        closed: true,
                    }),
                )
                .selecting(super::Selection::Closed(vec![requested.to_owned()]))
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }

    pub(super) fn close_all_tabs(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
    ) -> Terminal {
        let bindings = match lease.tabs() {
            Ok(tabs) => tabs,
            Err(error) => return self.workspace_failure(context, error),
        };
        if bindings.is_empty() {
            let decision = self.check_tab_close(context, None);
            if !decision.allowed {
                return self.blocked(context, decision, None, Effect::None, true, json!({}));
            }
            return self.succeeded(
                context,
                decision,
                None,
                Effect::None,
                Readiness::NotApplicable,
                true,
                Outcome::AllTabsClosed { closed: 0, kept: 0 },
                into_facts(TabsClosedAllFacts {
                    closed_tabs: Vec::new(),
                    kept_tabs: Vec::new(),
                }),
            );
        }
        let mut last_decision = None;
        for tab in &bindings {
            let page = tab.hold.is_none().then_some(tab.url.as_str());
            let decision = self.check_tab_close(context, page);
            if !decision.allowed {
                return self.blocked_at(
                    context,
                    decision,
                    Some(tab.physical_id),
                    Effect::None,
                    true,
                    into_facts(TabRefFact {
                        tab: tab.handle.as_str(),
                    }),
                    page,
                );
            }
            last_decision = Some(decision);
        }
        let decision = last_decision.expect("non-empty bindings checked");
        let mut closed_tabs = Vec::new();
        let mut kept_tabs = Vec::new();
        let mut last_physical = None;
        for tab in &bindings {
            let id = tab.physical_id;
            let member = match lease.select_tab_to_leave(Some(tab.handle.as_str())) {
                Ok(current)
                    if current.physical_id == id
                        && current.generation == tab.generation
                        && current.url == tab.url
                        && current.hold == tab.hold =>
                {
                    match self.dispatch(
                        context,
                        BrowserCommand::CloseTab {
                            tab_id: id,
                            released: false,
                        },
                    ) {
                        Ok(BrowserOutcome::TabClosed { tab_id }) if tab_id == id => {
                            last_physical = Some(id);
                            closed_tabs.push(tab.handle.as_str().to_owned());
                            if let Err(error) = lease.forget_closed_tab(&tab.handle) {
                                self.workspace_failure_after_effect(context, error, id)
                            } else {
                                continue;
                            }
                        }
                        Err(BrowserError::LocalInterlock(_)) => {
                            kept_tabs.push(tab.handle.as_str().to_owned());
                            continue;
                        }
                        Ok(_) => mismatched(self.protocol_failure(context, decision, Some(id))),
                        Err(error) => self.browser_failure(context, decision, error, Some(id)),
                    }
                }
                Ok(_) => self.workspace_failure(context, WorkspaceError::PageChanged),
                Err(error) => self.workspace_failure(context, error),
            };
            let mut terminal = stopped_members(
                member,
                crate::language::outcome::MemberKind::Close,
                closed_tabs.len(),
                kept_tabs.len(),
                bindings.len(),
            );
            terminal.result.facts["closed_tabs"] = json!(closed_tabs);
            terminal.result.facts["kept_tabs"] = json!(kept_tabs);
            terminal.result.facts["stopped_tab"] = json!(tab.handle.as_str());
            return terminal.selecting(super::Selection::Closed(closed_tabs));
        }
        let effect = if closed_tabs.is_empty() {
            Effect::None
        } else {
            Effect::Applied
        };
        self.succeeded(
            context,
            decision,
            last_physical,
            effect,
            Readiness::NotApplicable,
            closed_tabs.is_empty(),
            Outcome::AllTabsClosed {
                closed: closed_tabs.len(),
                kept: kept_tabs.len(),
            },
            into_facts(TabsClosedAllFacts {
                closed_tabs: closed_tabs.clone(),
                kept_tabs,
            }),
        )
        .selecting(super::Selection::Closed(closed_tabs))
    }

    pub(super) fn await_shared_tab(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        digest: bool,
    ) -> Terminal {
        let decision = self.authorize(context, CapabilitySet::EMPTY, None);
        if !decision.allowed {
            return self.blocked(context, decision, None, Effect::None, true, json!({}));
        }
        let waited = lease.await_shared_tab(context.deadline, context.cancellation);
        let selected = match waited {
            Ok(Some(tab)) => tab,
            Ok(None) if context.cancellation.is_cancelled() => {
                return Terminal::refused(
                    context.invocation,
                    Shape {
                        status: Status::Cancelled,
                        effect: Effect::None,
                        readiness: Readiness::NotApplicable,
                        repeat_safe: true,
                    },
                    &Refusal::CancelledBeforeDispatch {
                        by: context.cancellation.cause(),
                    },
                    json!({}),
                    decision,
                    None,
                );
            }
            Ok(None) => {
                return Terminal::refused(
                    context.invocation,
                    Shape {
                        status: Status::Failed,
                        effect: Effect::None,
                        readiness: Readiness::NotApplicable,
                        repeat_safe: true,
                    },
                    &Refusal::DeadlineExpired {
                        before_dispatch: true,
                        timeout_adjustable: context.deadline_adjustable,
                    },
                    json!({}),
                    decision,
                    None,
                );
            }
            Err(error) => return self.workspace_failure(context, error),
        };
        let shown = context
            .snapshot
            .authorize_landing(Capability::Read, &selected.url);
        let tab_readiness = readiness(selected.readiness);
        let host = observed_host(&selected.url);
        let mut text = String::new();
        let facts = if shown.allowed {
            let arrival_digest = if digest {
                self.collect_arrival_digest(context, lease, &selected, &selected.url)
            } else {
                None
            };
            text = crate::language::controls_text::arrival(arrival_digest.as_ref());
            into_facts(SharedTabFacts::Readable {
                tab: selected.handle.as_str().to_owned(),
                url: selected.url,
                title: selected.title,
                readiness: tab_readiness,
                digest: arrival_digest,
            })
        } else {
            into_facts(SharedTabFacts::Withheld {
                tab: selected.handle.as_str().to_owned(),
                host: host.clone(),
                reason: shown.reason.as_str(),
                readiness: tab_readiness,
            })
        };
        self.succeeded(
            context,
            decision,
            Some(selected.physical_id),
            Effect::None,
            tab_readiness,
            true,
            Outcome::SharedTabReceived { host },
            facts,
        )
        .with_digest(text)
        .selecting(super::Selection::Selected(selected.handle))
    }
}
