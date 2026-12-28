//! Page opening, released-tab adoption, navigation, stale-tab recovery, and arrival digest
//! collection for `browser_navigate`.

use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::json;

use crate::authority::{Capability, CapabilitySet, Decision};
use crate::chromium::{BrowserCommand, BrowserOutcome, PhysicalTab};
use crate::events::DomainEvent;
use crate::language::outcome::{Outcome, Refusal};
use crate::language::provenance::group_title;
use crate::language::{InspectScope, ReusePolicy};
use crate::session::{Opener, SelectedTab, WorkspaceError, WorkspaceLease};

use super::findings::FrameFindings;
use super::{
    into_facts, observed_host, readiness, ApplicationExecutor, ArrivalDigest, CloseCompensation,
    Effect, InvocationContext, Status, Terminal,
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

/// Typed facts for opening, adopting, or recovering a tab.
#[derive(Serialize)]
struct PageOpenedFacts<'a> {
    tab: &'a str,
    url: &'a str,
    title: &'a str,
    created: bool,
    reused: bool,
    document_generation: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    recovered: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    digest: Option<ArrivalDigest>,
}

/// Typed facts for navigating an existing tab.
#[derive(Serialize)]
struct PageNavigatedFacts<'a> {
    tab: &'a str,
    url: &'a str,
    title: &'a str,
    created: bool,
    document_generation: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    digest: Option<ArrivalDigest>,
}

/// Typed compensation-status fact when closing or failing to close a refused landing.
#[derive(Serialize)]
struct CompensatedFact {
    compensated: bool,
}

/// Typed facts when a refused landing could not be closed and stays held on the tab.
#[derive(Serialize)]
struct RetainedLandingFact<'a> {
    tab: &'a str,
    compensated: bool,
    retained: bool,
    held: bool,
}

impl ApplicationExecutor {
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
        tab: PhysicalTab,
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
                    into_facts(CompensatedFact { compensated: true }),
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
                        into_facts(RetainedLandingFact {
                            tab: controlled.handle.as_str(),
                            compensated: false,
                            retained: true,
                            held: true,
                        }),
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
                    into_facts(CompensatedFact { compensated: false }),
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
        let digest = if digest {
            self.collect_arrival_digest(context, lease, &governed, &governed.url)
        } else {
            None
        };
        let text = crate::language::controls_text::arrival(digest.as_ref());
        let facts = into_facts(PageOpenedFacts {
            tab: governed.handle.as_str(),
            url: &governed.url,
            title: &governed.title,
            created,
            reused,
            document_generation: governed.generation,
            recovered: (kind == OpenedTabKind::Recovered).then_some("new_tab"),
            digest,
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
        .with_digest(text)
        .selecting(super::Selection::Selected(governed.handle))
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
                let digest = if digest {
                    self.collect_arrival_digest(context, lease, &governed, &governed.url)
                } else {
                    None
                };
                let text = crate::language::controls_text::arrival(digest.as_ref());
                let facts = into_facts(PageNavigatedFacts {
                    tab: governed.handle.as_str(),
                    url: &governed.url,
                    title: &governed.title,
                    created: false,
                    document_generation: governed.generation,
                    digest,
                });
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
                .with_digest(text)
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }

    /// Best-effort non-mutating inspect of up to 15 primary controls after a page arrives (`ADR-0209`).
    ///
    /// Returns `None` when remaining budget is below 250 ms, `Read` is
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
        if context.cancellation.is_cancelled() {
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
}

/// Whether the workspace holds no tab yet, so the tab it opens should bring its window into view.
fn holds_no_tab(lease: &WorkspaceLease) -> bool {
    lease.tabs().is_ok_and(|tabs| tabs.is_empty())
}
