//! Execution of `browser_click`: semantic target and screenshot-point activation.

use serde::Serialize;
use serde_json::json;

use crate::authority::Capability;
use crate::chromium::{
    BrowserCommand, BrowserOutcome, ClickShape, PhysicalClick, PhysicalPointClick,
    PhysicalViewPoint,
};
use crate::language::{outcome::Outcome, Click};
use crate::session::WorkspaceLease;

use super::result::{Effect, Status};
use super::{
    action_subject, into_facts, observed_host, ApplicationExecutor, Clicked, InvocationContext,
    ResolvedLocation, Terminal,
};

/// Structured facts reported by a completed `browser_click` invocation.
#[derive(Serialize)]
struct ClickFacts<'a> {
    tab: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    target: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    view: Option<&'a str>,
    activated: bool,
}

impl ApplicationExecutor {
    pub(super) fn perform_click(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &Click,
    ) -> Terminal {
        let location = if let Some(selector) = &value.selector {
            match self.resolve_semantic(context, lease, value.tab.as_deref(), selector) {
                Ok((tab, target)) => ResolvedLocation::Target { tab, target },
                Err(terminal) => return *terminal,
            }
        } else {
            match self.resolve_location(
                context,
                lease,
                value.tab.as_deref(),
                value.target.as_deref(),
                value.view.as_deref(),
                value.x,
                value.y,
            ) {
                Ok(value) => value,
                Err(error) => return self.workspace_failure(context, error),
            }
        };
        let selected = location.tab();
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
        let handle = location.handle();
        let (command, facts, clicked) = match location {
            ResolvedLocation::Target { tab, target } => {
                let clicked = Clicked::Target(target.role);
                self.indicate_target(
                    context,
                    tab.physical_id,
                    &target.locator,
                    Some(ClickShape {
                        clicks: value.click_count,
                        button: value.button.as_str().into(),
                    }),
                );
                let facts = into_facts(ClickFacts {
                    tab: tab.handle.as_str(),
                    target: Some(target.handle.as_str()),
                    view: None,
                    activated: true,
                });
                let command = BrowserCommand::Activate(PhysicalClick {
                    tab_id: tab.physical_id,
                    locator: target.locator,
                    button: value.button,
                    click_count: value.click_count,
                    modifiers: value.modifiers.clone(),
                });
                (command, facts, clicked)
            }
            ResolvedLocation::Point { tab, view, point } => {
                let facts = into_facts(ClickFacts {
                    tab: tab.handle.as_str(),
                    target: None,
                    view: Some(view.handle.as_str()),
                    activated: true,
                });
                let command = BrowserCommand::ActivatePoint(PhysicalPointClick {
                    at: PhysicalViewPoint {
                        tab_id: tab.physical_id,
                        point,
                        expected_viewport: view.viewport,
                    },
                    button: value.button,
                    click_count: value.click_count,
                    modifiers: value.modifiers.clone(),
                });
                (command, facts, Clicked::Point(point))
            }
        };
        match self.dispatch(context, command) {
            Ok(BrowserOutcome::Activated {
                tab,
                subject,
                committed_urls,
            }) => {
                let host = observed_host(&tab.url);
                let outcome = match clicked {
                    Clicked::Target(role) => Outcome::TargetClicked {
                        host,
                        subject: action_subject(context, subject, Some(role))
                            .expect("a semantic click has a fallback subject"),
                    },
                    Clicked::Point(point) => Outcome::PointClicked {
                        host,
                        x: point.x.round().max(0.0) as u32,
                        y: point.y.round().max(0.0) as u32,
                        subject: action_subject(context, subject, None),
                    },
                };
                let mut terminal = self.finish_with_expectation(
                    context,
                    lease,
                    decision,
                    Capability::Action,
                    &selected,
                    &tab,
                    &committed_urls,
                    outcome,
                    super::ActionFacts {
                        facts,
                        handle: Some(handle),
                    },
                    value.expect.as_ref(),
                );
                if terminal.result.status == Status::Succeeded
                    && value.digest
                    && !committed_urls.is_empty()
                {
                    if let Ok(landed) = lease.select_tab(Some(selected.handle.as_str())) {
                        if let Some(arrival) =
                            self.collect_arrival_digest(context, lease, &landed, &landed.url)
                        {
                            terminal = terminal.with_digest(
                                crate::language::controls_text::arrival(Some(&arrival)),
                            );
                            terminal.result.facts["digest"] = json!(arrival);
                        }
                    }
                }
                terminal
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }
}
