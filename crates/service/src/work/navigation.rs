//! Controlled-tab listing, activation, navigation, and closure execution.

use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

use crate::browser::adapter::{BrowserCommand, BrowserOutcome};
use serde_json::{json, Value};

use crate::browser::BrowserError;
use crate::events::DomainEvent;
use crate::governance::{Capability, CapabilitySet, Decision};
use crate::language::outcome::{Outcome, Refusal};
use crate::language::provenance::group_title;
use crate::language::{HistoryDirection, InspectScope, ReusePolicy};
use crate::workspace::{Opener, SelectedTab, WorkspaceError, WorkspaceLease};

use super::findings::FrameFindings;
use super::{
    observed_host, readiness, ApplicationExecutor, CloseCompensation, Effect, InvocationContext,
    Readiness, Status, Terminal,
};

/// How the governed tab came to exist, which the receipt reports truthfully (ADR-0137).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum OpenedTabKind {
    /// Created fresh by this open.
    Created,
    /// Reused: a same-host tab Ghostlight opened and a released session of the same agent left
    /// open (ADR-0196 Decision 9).
    Adopted,
    /// Recreated fresh under a recovered stale handle.
    Recovered,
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
        // policy-owned recovery. A session that holds no tab
        // already knows its answer, so it asks no browser: it never waits, starts one or binds
        // one, and the browser it names can still be chosen for its first tab.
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
                let facts: Vec<_> = bindings
                    .into_iter()
                    .filter_map(|tab| {
                        let current = live
                            .iter()
                            .find(|physical| physical.tab_id == tab.physical_id)?;
                        let shown = context
                            .snapshot
                            .authorize_landing(Capability::Read, &current.url);
                        Some(if shown.allowed {
                            json!({
                                "tab":tab.handle.as_str(),
                                "title":current.title,
                                "url":current.url,
                                "active":current.active,
                                "readiness":readiness(current.readiness),
                            })
                        } else {
                            json!({
                                "tab":tab.handle.as_str(),
                                "host":observed_host(&current.url),
                                "reason":shown.reason.as_str(),
                                "active":current.active,
                                "readiness":readiness(current.readiness),
                            })
                        })
                    })
                    .collect();
                let outcome = Outcome::TabsListed { count: facts.len() };
                // Listing tabs is also how a caller discovers where tabs can be opened. A model
                // asked to choose a browser needs the choices in front of it, and this is the one
                // read that already answers "what is there".
                let browsers: Vec<_> = self
                    .browser
                    .browsers()
                    .into_iter()
                    .map(|browser| {
                        json!({"browser":browser.id,"name":browser.name,"attended":browser.attended})
                    })
                    .collect();
                self.succeeded(
                    context,
                    decision,
                    None,
                    Effect::None,
                    Readiness::NotApplicable,
                    true,
                    outcome,
                    json!({"tabs":facts,"browsers":browsers}),
                )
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
                    json!({"tab":selected.handle.as_str(),"active":active,"window_focused":window_focused}),
                )
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }

    pub(super) fn open_page(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        url: &str,
        reuse: ReusePolicy,
        digest: bool,
    ) -> Terminal {
        let decision = self.authorize(context, context.requirements, Some(url));
        if !decision.allowed {
            return self.blocked_at(
                context,
                decision,
                None,
                Effect::None,
                true,
                json!({}),
                Some(url),
            );
        }
        let opener = match self.workspaces.opener(context.workspace) {
            Ok(opener) => opener,
            Err(error) => return self.workspace_failure(context, error),
        };
        // The open chooses its browser before it opens, so the tab it opens binds the session to
        // the browser that holds it.
        let browser = match self.admitted_browser(context) {
            Ok(browser) => browser,
            Err(error) => return self.browser_failure(context, decision, error, None),
        };
        if reuse == ReusePolicy::Domain {
            if let Some(terminal) =
                self.reuse_released_tab(context, lease, decision, &browser, &opener, url, digest)
            {
                return terminal;
            }
        }
        let (tab, commits) = match self.dispatch(
            context,
            // The service alone chooses which tab to reuse (ADR-0196 Decision 9), so the
            // adapter always creates.
            BrowserCommand::OpenTab {
                url: url.into(),
                group_title: group_title(&opener.agent),
                focus_window: holds_no_tab(lease),
            },
        ) {
            Ok(BrowserOutcome::TabOpened {
                tab,
                committed_urls,
            }) => (tab, committed_urls),
            Ok(_) => return self.protocol_failure(context, decision, None),
            Err(error) => return self.browser_failure(context, decision, error, None),
        };
        let controlled = match lease.add_tab(&browser, &tab) {
            Ok(tab) => tab,
            // The browser already opened the page, so the refusal must not claim nothing happened.
            Err(error) => return self.workspace_failure_after_effect(context, error, tab.tab_id),
        };
        self.settle_opened_tab(
            context,
            lease,
            tab,
            controlled,
            commits,
            OpenedTabKind::Created,
            digest,
        )
    }

    /// Reuse a tab Ghostlight opened and a released session of the same agent left open, when
    /// one fits this open.
    ///
    /// The service makes the whole choice and sends the adapter an exact tab id (ADR-0196
    /// Decision 9). Candidates come only from the released pool, in `browser`, the one this open
    /// chose, on the requested host, so a tab the person opened is never one. They were also
    /// released by a session with this session's reuse key, so a client reuses only the tabs its
    /// own sessions kept (ADR-0201 Decision 2), and a session whose `opener` has no key reuses
    /// nothing. The kept tab left its group when its session ended (ADR-0201), so `AdoptTab` puts
    /// it back in the group of this session's opener as it loads the page. A candidate is used
    /// only while the live browser still shows it at its release address, the URL rule a
    /// remembered tab follows, so a restarted browser that handed its id to another tab never
    /// gives that tab away. One that closed or moved on is dropped and the next is tried. Returns
    /// None when nothing fits, and the open then creates a fresh tab.
    #[expect(
        clippy::too_many_arguments,
        reason = "reusing a tab forwards the caller's digest preference beside the opener and lease"
    )]
    fn reuse_released_tab(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        decision: Decision,
        browser: &str,
        opener: &Opener,
        url: &str,
        digest: bool,
    ) -> Option<Terminal> {
        let reuse_key = opener.reuse_key.as_deref()?;
        let mut candidate = self.workspaces.claim_released(browser, reuse_key, url)?;
        let live = match self.dispatch(context, BrowserCommand::ListTabs) {
            Ok(BrowserOutcome::Tabs { tabs }) => tabs,
            Ok(_) => return Some(self.protocol_failure(context, decision, None)),
            Err(error) => return Some(self.browser_failure(context, decision, error, None)),
        };
        let released = loop {
            if let Some(tab) = candidate.confirmed_in(&live) {
                break tab.clone();
            }
            candidate = self.workspaces.claim_released(browser, reuse_key, url)?;
        };
        let focus_window = holds_no_tab(lease);
        let controlled = match lease.add_tab(browser, &released) {
            Ok(controlled) => controlled,
            // Another session already took this tab; nothing happened yet, so open a fresh one.
            Err(WorkspaceError::PhysicalTabOwned) => return None,
            Err(error) => return Some(self.workspace_failure(context, error)),
        };
        Some(
            match self.dispatch(
                context,
                BrowserCommand::AdoptTab {
                    tab_id: released.tab_id,
                    url: url.into(),
                    group_title: group_title(&opener.agent),
                    focus_window,
                },
            ) {
                Ok(BrowserOutcome::TabOpened {
                    tab,
                    committed_urls,
                }) if tab.tab_id == released.tab_id => self.settle_opened_tab(
                    context,
                    lease,
                    tab,
                    controlled,
                    committed_urls,
                    OpenedTabKind::Adopted,
                    digest,
                ),
                Ok(_) => self.protocol_failure(context, decision, Some(released.tab_id)),
                Err(error) => self.browser_failure(context, decision, error, Some(released.tab_id)),
            },
        )
    }

    /// Govern the just-opened tab: landing authorization with close compensation, governed
    /// landing, and the opened-page receipt. Shared by first opens and dead-tab recovery so
    /// both ride exactly the same governance.
    #[expect(
        clippy::too_many_arguments,
        reason = "settling an opened tab forwards the caller's digest preference beside the commits and kind"
    )]
    fn settle_opened_tab(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        tab: crate::browser::adapter::PhysicalTab,
        controlled: SelectedTab,
        commits: Vec<String>,
        kind: OpenedTabKind,
        digest: bool,
    ) -> Terminal {
        self.emit(DomainEvent::TabCreated {
            invocation: context.invocation.into(),
            workspace: context.workspace.as_str().into(),
            tab: controlled.handle.clone(),
            physical_id: controlled.physical_id,
        });
        let landing = self.authorize_commits(context, Capability::Read, &tab, &commits);
        if !landing.allowed {
            return match self.compensate_close(context, lease, &controlled) {
                CloseCompensation::Closed => self.blocked_at(
                    context,
                    landing,
                    Some(controlled.physical_id),
                    Effect::None,
                    true,
                    json!({"compensated":true}),
                    Some(&controlled.url),
                ),
                // The refused page stays open, so the tab is held on it: its close then undoes
                // this landing under the tab-close setting alone (ADR-0203 Decision 7.6).
                CloseCompensation::Retained => {
                    let hold = context.hold_of(landing, Capability::Read, &tab.url);
                    self.enter_hold(context, lease, &controlled, hold);
                    self.blocked_at(
                        context,
                        landing,
                        Some(controlled.physical_id),
                        Effect::Applied,
                        false,
                        json!({"tab":controlled.handle.as_str(),"compensated":false,"retained":true,"held":true}),
                        Some(&tab.url),
                    )
                }
                CloseCompensation::Unknown => self.unknown(
                    context,
                    landing,
                    Some(controlled.physical_id),
                    Refusal::LandingDeniedUnknown {
                        code: landing.reason,
                    },
                    json!({"compensated":false}),
                ),
            };
        }
        let governed = match lease.apply_landing(&controlled.handle, &tab) {
            Ok(tab) => tab,
            Err(error) => {
                return self.workspace_failure_after_effect(context, error, controlled.physical_id)
            }
        };
        self.emit(DomainEvent::DocumentCommitted {
            invocation: context.invocation.into(),
            workspace: context.workspace.as_str().into(),
            tab: governed.handle.clone(),
            physical_id: governed.physical_id,
        });
        let reused = kind == OpenedTabKind::Adopted;
        let created = kind != OpenedTabKind::Adopted;
        let outcome = if reused {
            Outcome::PageReused {
                host: observed_host(&governed.url),
            }
        } else {
            Outcome::PageOpened {
                host: observed_host(&governed.url),
            }
        };
        let mut facts = json!({"tab":governed.handle.as_str(),"url":governed.url,"title":governed.title,"created":created,"reused":reused,"document_generation":governed.generation});
        if digest {
            if let Some(arrival) =
                self.collect_arrival_digest(context, lease, &governed, &governed.url)
            {
                facts["digest"] = json!(arrival);
            }
        }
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

    #[expect(
        clippy::too_many_arguments,
        reason = "navigation takes the caller's tab, URL, beforeunload, reuse, and digest choices"
    )]
    pub(super) fn navigate_page(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        requested_tab: Option<&str>,
        url: &str,
        discard_beforeunload: bool,
        reuse: ReusePolicy,
        digest: bool,
    ) -> Terminal {
        let decision = self.authorize(context, context.requirements, Some(url));
        if !decision.allowed {
            return self.blocked_at(
                context,
                decision,
                None,
                Effect::None,
                true,
                json!({}),
                Some(url),
            );
        }
        // A held tab may be navigated away from its refused page: the destination was authorized
        // above, and a governed landing clears the hold.
        let selected = match lease.select_tab_to_leave(requested_tab) {
            Ok(tab) => tab,
            Err(WorkspaceError::NoTab) if requested_tab.is_none() => {
                return self.open_page(context, lease, url, reuse, digest)
            }
            // The caller's durable tab handle points at a tab that is gone. Recreate it
            // through the governed open path under the same handle, and say so plainly.
            Err(WorkspaceError::StaleTab) if requested_tab.is_some() => {
                let handle = requested_tab.expect("guarded above");
                let opener = match self.workspaces.opener(context.workspace) {
                    Ok(opener) => opener,
                    Err(error) => return self.workspace_failure(context, error),
                };
                // A handle can be the first this session names, so the recovery chooses its
                // browser before it opens, as every open does.
                let browser = match self.admitted_browser(context) {
                    Ok(browser) => browser,
                    Err(error) => return self.browser_failure(context, decision, error, None),
                };
                let (tab, commits) = match self.dispatch(
                    context,
                    BrowserCommand::OpenTab {
                        url: url.into(),
                        group_title: group_title(&opener.agent),
                        focus_window: holds_no_tab(lease),
                    },
                ) {
                    Ok(BrowserOutcome::TabOpened {
                        tab,
                        committed_urls,
                        ..
                    }) => (tab, committed_urls),
                    Ok(_) => return self.protocol_failure(context, decision, None),
                    Err(error) => return self.browser_failure(context, decision, error, None),
                };
                let controlled = match lease.restore_tab(handle, &browser, &tab) {
                    Ok(controlled) => controlled,
                    Err(error) => {
                        return self.workspace_failure_after_effect(context, error, tab.tab_id)
                    }
                };
                let mut terminal = self.settle_opened_tab(
                    context,
                    lease,
                    tab,
                    controlled,
                    commits,
                    OpenedTabKind::Recovered,
                    digest,
                );
                if terminal.result.status == Status::Succeeded {
                    terminal.result.repeat_safe = false;
                    let outcome = Outcome::PageRecovered {
                        host: terminal.observed.host.clone(),
                    };
                    terminal.result.summary = outcome.summary();
                    terminal.audit = outcome.audit();
                    if let Some(facts) = terminal.result.facts.as_object_mut() {
                        facts.insert("recovered".into(), json!("new_tab"));
                    }
                }
                return terminal;
            }
            Err(error) => return self.workspace_failure(context, error),
        };
        let command = if discard_beforeunload {
            BrowserCommand::NavigateDiscardingBeforeUnload {
                tab_id: selected.physical_id,
                url: url.into(),
            }
        } else {
            BrowserCommand::Navigate {
                tab_id: selected.physical_id,
                url: url.into(),
            }
        };
        match self.dispatch(context, command) {
            Ok(BrowserOutcome::Navigated {
                tab,
                committed_urls,
            }) => {
                let landing =
                    self.authorize_commits(context, Capability::Read, &tab, &committed_urls);
                if !landing.allowed {
                    let hold = context.hold_of(landing, Capability::Read, &tab.url);
                    return self.hold(context, lease, &selected, hold, Effect::Applied);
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
                self.emit(DomainEvent::DocumentCommitted {
                    invocation: context.invocation.into(),
                    workspace: context.workspace.as_str().into(),
                    tab: governed.handle.clone(),
                    physical_id: governed.physical_id,
                });
                let mut facts = json!({"tab":governed.handle.as_str(),"url":governed.url,"title":governed.title,"created":false,"document_generation":governed.generation});
                if digest {
                    if let Some(arrival) =
                        self.collect_arrival_digest(context, lease, &governed, &governed.url)
                    {
                        facts["digest"] = json!(arrival);
                    }
                }
                self.succeeded(
                    context,
                    landing,
                    Some(governed.physical_id),
                    Effect::Applied,
                    readiness(governed.readiness),
                    false,
                    Outcome::PageNavigated {
                        host: observed_host(&governed.url),
                    },
                    facts,
                )
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }

    /// Best-effort non-mutating inspect of up to 15 primary controls after a page arrives (`ADR-0209`).
    ///
    /// Returns `None` when the port disables digests, remaining budget is below 250 ms, `Read` is
    /// not allowed without prompting on `url`, or the inspect errors/returns no controls. Uses an
    /// isolated `FrameFindings` so an error (such as `Unsupported` on a synthetic browser) never
    /// pollutes the primary invocation's audit or findings.
    pub(super) fn collect_arrival_digest(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        tab: &SelectedTab,
        url: &str,
    ) -> Option<crate::ops::ArrivalDigest> {
        if !self.browser.supports_arrival_digest() || context.cancellation.is_cancelled() {
            return None;
        }
        let now = Instant::now();
        if now + Duration::from_millis(250) >= context.deadline {
            return None;
        }
        if !context
            .snapshot
            .authorize_landing(Capability::Read, url)
            .allowed
        {
            return None;
        }
        let remaining = context.deadline.saturating_duration_since(now);
        let sub_deadline = now + remaining.min(Duration::from_millis(1200));
        let digest_findings = FrameFindings::default();
        let settlement_pending = AtomicBool::new(false);
        let digest_context = InvocationContext {
            settlement_pending: &settlement_pending,
            settlement_requested: false,
            requirements: CapabilitySet::READ,
            deadline: sub_deadline,
            findings: &digest_findings,
            ..*context
        };
        let Ok(BrowserOutcome::Targets {
            tab_id,
            targets,
            listing,
        }) = self.dispatch_documents(
            &digest_context,
            BrowserCommand::Inspect {
                tab_id: tab.physical_id,
                locator: None,
                kind: InspectScope::Controls,
                max_items: crate::ops::ARRIVAL_DIGEST_LIMIT,
            },
        )
        else {
            return None;
        };
        if tab_id != tab.physical_id || targets.is_empty() {
            return None;
        }
        let registered = lease.register_targets(tab, &targets).ok()?;
        let digest = crate::ops::ArrivalDigest::from_registered(&registered, listing.truncated);
        (!digest.controls.is_empty()).then_some(digest)
    }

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
                |host| Outcome::HistoryTraversed {
                    direction: direction.as_str().into(),
                    host,
                },
                json!({"action":direction.as_str()}),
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
                |host| Outcome::PageReloaded { host },
                json!({"action":"reload","bypass_cache":bypass_cache}),
            )
        })
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "the landing check needs the lease and the tab, and the result needs the browser answer, the outcome builder and the facts"
    )]
    fn complete_navigation<F>(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        selected: &SelectedTab,
        decision: Decision,
        outcome: Result<BrowserOutcome, BrowserError>,
        make_outcome: F,
        mut facts: Value,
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
                if let Some(object) = facts.as_object_mut() {
                    object.insert("tab".into(), json!(governed.handle.as_str()));
                    object.insert("url".into(), json!(governed.url));
                    object.insert("title".into(), json!(governed.title));
                    object.insert("document_generation".into(), json!(governed.generation));
                }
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
                        json!({"tab":requested}),
                    );
                }
                return self.succeeded(
                    context,
                    decision,
                    None,
                    Effect::None,
                    Readiness::NotApplicable,
                    true,
                    Outcome::TabNotHeld,
                    json!({"tab":requested,"closed":false}),
                );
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
                json!({"tab":selected.handle.as_str()}),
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
                    json!({"tab":selected.handle.as_str(),"closed":true}),
                )
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }
}

/// Whether the workspace holds no tab yet, so the tab it opens should bring its window into view.
fn holds_no_tab(lease: &WorkspaceLease) -> bool {
    lease.tabs().is_ok_and(|tabs| tabs.is_empty())
}
