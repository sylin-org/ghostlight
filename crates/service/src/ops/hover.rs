//! Execution of `browser_hover`: semantic target and screenshot-point pointer hover.

use serde::Serialize;
use serde_json::json;

use crate::chromium::{BrowserCommand, BrowserOutcome, PhysicalViewPoint};
use crate::language::{outcome::Outcome, Hover};
use crate::session::WorkspaceLease;

use super::result::Effect;
use super::{
    action_subject, into_facts, observed_host, readiness, ApplicationExecutor, InvocationContext,
    ResolvedLocation, Terminal,
};

/// Structured facts reported by a completed `browser_hover` invocation.
#[derive(Serialize)]
struct HoverFacts<'a> {
    tab: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    target: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    view: Option<&'a str>,
    hovered: bool,
}

impl ApplicationExecutor {
    pub(super) fn perform_hover(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &Hover,
    ) -> Terminal {
        let location = match self.resolve_location(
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
        let hovered_role = match &location {
            ResolvedLocation::Target { target, .. } => Some(target.role),
            ResolvedLocation::Point { .. } => None,
        };
        let (command, facts) = match location {
            ResolvedLocation::Target { tab, target } => {
                self.indicate_target(context, tab.physical_id, &target.locator, None);
                let facts = into_facts(HoverFacts {
                    tab: tab.handle.as_str(),
                    target: Some(target.handle.as_str()),
                    view: None,
                    hovered: true,
                });
                (
                    BrowserCommand::Hover {
                        tab_id: tab.physical_id,
                        locator: target.locator,
                    },
                    facts,
                )
            }
            ResolvedLocation::Point { tab, view, point } => {
                let facts = into_facts(HoverFacts {
                    tab: tab.handle.as_str(),
                    target: None,
                    view: Some(view.handle.as_str()),
                    hovered: true,
                });
                (
                    BrowserCommand::HoverPoint(PhysicalViewPoint {
                        tab_id: tab.physical_id,
                        point,
                        expected_viewport: view.viewport,
                    }),
                    facts,
                )
            }
        };
        match self.dispatch(context, command) {
            Ok(BrowserOutcome::Hovered { tab_id, subject }) if tab_id == selected.physical_id => {
                self.succeeded(
                    context,
                    decision,
                    Some(tab_id),
                    Effect::Applied,
                    readiness(selected.readiness),
                    true,
                    Outcome::Hovered {
                        host: observed_host(&selected.url),
                        subject: action_subject(context, subject, hovered_role),
                    },
                    facts,
                )
                .with_handle(Some(handle))
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }
}
