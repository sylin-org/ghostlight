//! Execution of `browser_drag`: semantic target and screenshot-point drag gestures.

use serde::Serialize;
use serde_json::json;

use crate::authority::Capability;
use crate::chromium::{BrowserCommand, BrowserOutcome, PhysicalDrag, PhysicalPointDrag};
use crate::language::{outcome::Outcome, Drag};
use crate::session::WorkspaceLease;

use super::result::Effect;
use super::{
    action_subject, into_facts, observed_host, ApplicationExecutor, InvocationContext,
    ResolvedLocation, Terminal,
};

/// Structured facts reported by a completed `browser_drag` invocation.
#[derive(Serialize)]
struct DragFacts<'a> {
    tab: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_target: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    destination_target: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    view: Option<&'a str>,
    dragged: bool,
}

impl ApplicationExecutor {
    pub(super) fn perform_drag(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &Drag,
    ) -> Terminal {
        let mut dragged_from = None;
        let mut dragged_onto = None;
        let mut dragged_source = None;
        let (selected, command, facts) = if let (Some(source), Some(destination)) = (
            value.source_target.as_deref(),
            value.destination_target.as_deref(),
        ) {
            let (selected, source) =
                match self.resolve_target(context, lease, value.tab.as_deref(), source) {
                    Ok(value) => value,
                    Err(error) => return self.workspace_failure(context, error),
                };
            let (_, destination) = match self.resolve_target(
                context,
                lease,
                Some(selected.handle.as_str()),
                destination,
            ) {
                Ok(value) => value,
                Err(error) => return self.workspace_failure(context, error),
            };
            dragged_source = Some(source.locator.clone());
            dragged_from = Some(source.role);
            dragged_onto = Some(destination.role);
            let facts = into_facts(DragFacts {
                tab: selected.handle.as_str(),
                source_target: Some(source.handle.as_str()),
                destination_target: Some(destination.handle.as_str()),
                view: None,
                dragged: true,
            });
            let command = BrowserCommand::Drag(PhysicalDrag {
                tab_id: selected.physical_id,
                source_locator: source.locator,
                destination_locator: destination.locator,
            });
            (selected, command, super::ActionFacts::from(facts))
        } else {
            let view_handle = value.view.as_deref().expect("language validated view");
            let start_location = match self.resolve_location(
                context,
                lease,
                value.tab.as_deref(),
                None,
                Some(view_handle),
                value.start_x,
                value.start_y,
            ) {
                Ok(value) => value,
                Err(error) => return self.workspace_failure(context, error),
            };
            let ResolvedLocation::Point {
                tab: selected,
                view,
                point: start,
            } = start_location
            else {
                unreachable!("view input resolves to a point")
            };
            let (_, end) = match lease.resolve_view_point(
                view_handle,
                Some(&selected),
                value.end_x.expect("language validated end_x"),
                value.end_y.expect("language validated end_y"),
            ) {
                Ok(value) => value,
                Err(error) => return self.workspace_failure(context, error),
            };
            let facts = into_facts(DragFacts {
                tab: selected.handle.as_str(),
                source_target: None,
                destination_target: None,
                view: Some(view.handle.as_str()),
                dragged: true,
            });
            let command = BrowserCommand::DragPoints(PhysicalPointDrag {
                tab_id: selected.physical_id,
                start,
                end,
                expected_viewport: view.viewport,
            });
            (
                selected,
                command,
                super::ActionFacts {
                    facts,
                    handle: Some(super::Handle::View(view.handle.as_str().to_owned())),
                },
            )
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
        if let Some(locator) = &dragged_source {
            self.indicate_target(context, selected.physical_id, locator, None);
        }
        match self.dispatch(context, command) {
            Ok(BrowserOutcome::Dragged {
                tab,
                source_subject,
                destination_subject,
                committed_urls,
            }) => {
                let outcome = Outcome::Dragged {
                    host: observed_host(&tab.url),
                    source: action_subject(context, source_subject, dragged_from),
                    destination: action_subject(context, destination_subject, dragged_onto),
                };
                self.action_success(
                    context,
                    lease,
                    decision,
                    Capability::Action,
                    &selected,
                    &tab,
                    &committed_urls,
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
