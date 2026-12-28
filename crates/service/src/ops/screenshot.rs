//! Execution for `browser_screenshot`: viewport, full-page, target, and view-region captures.

use serde::Serialize;
use serde_json::json;

use crate::chromium::{BrowserCommand, BrowserOutcome};
use crate::intake::session::ServiceContent;
use crate::language::outcome::{CaptureKind, Outcome, Refusal};
use crate::language::TakeScreenshot;
use crate::session::WorkspaceLease;

use super::{into_facts, readiness, ApplicationExecutor, Effect, InvocationContext, Terminal};

const fn is_true(value: &bool) -> bool {
    *value
}

#[derive(Serialize)]
pub(crate) struct ScreenshotFacts<'a> {
    pub(crate) tab: &'a str,
    pub(crate) view: &'a str,
    pub(crate) mime_type: &'a str,
    pub(crate) width: u32,
    pub(crate) height: u32,
    #[serde(skip_serializing_if = "is_true")]
    pub(crate) visual_settle: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) image: Option<&'a str>,
}

impl ApplicationExecutor {
    pub(super) fn screenshot(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &TakeScreenshot,
    ) -> Terminal {
        let (selected, command, scope) = if let Some(view_handle) = value.view.as_deref() {
            let resolved = if let Some(requested) = value.tab.as_deref() {
                let selected = match lease.select_tab(Some(requested)) {
                    Ok(selected) => selected,
                    Err(error) => return self.workspace_failure(context, error),
                };
                match lease.resolve_view_region(
                    view_handle,
                    Some(&selected),
                    value.x.expect("language validated x"),
                    value.y.expect("language validated y"),
                    value.width.expect("language validated width"),
                    value.height.expect("language validated height"),
                ) {
                    Ok((view, region)) => (selected, view, region),
                    Err(error) => return self.workspace_failure(context, error),
                }
            } else {
                let (view, region) = match lease.resolve_view_region(
                    view_handle,
                    None,
                    value.x.expect("language validated x"),
                    value.y.expect("language validated y"),
                    value.width.expect("language validated width"),
                    value.height.expect("language validated height"),
                ) {
                    Ok(resolved) => resolved,
                    Err(error) => return self.workspace_failure(context, error),
                };
                let selected = match lease.select_tab(Some(view.tab.as_str())) {
                    Ok(selected) => selected,
                    Err(error) => return self.workspace_failure(context, error),
                };
                (selected, view, region)
            };
            let (selected, view, region) = resolved;
            let command = BrowserCommand::ScreenshotRegion {
                tab_id: selected.physical_id,
                region,
                expected_viewport: view.viewport,
                // The dispatch spends the invocation's preparation budget here.
                settle_ms: 0,
            };
            (selected, command, CaptureKind::Region)
        } else {
            let (selected, locator, _) = match self.resolve_optional_target(
                context,
                lease,
                value.tab.as_deref(),
                value.target.as_deref(),
            ) {
                Ok(value) => value,
                Err(error) => return self.workspace_failure(context, error),
            };
            let scope = if value.full_page {
                CaptureKind::FullPage
            } else if value.target.is_some() {
                CaptureKind::Target
            } else {
                CaptureKind::Viewport
            };
            let command = BrowserCommand::Screenshot {
                tab_id: selected.physical_id,
                locator,
                full_page: value.full_page,
                // The dispatch spends the invocation's preparation budget here.
                settle_ms: 0,
            };
            (selected, command, scope)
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
        match self.dispatch(context, command) {
            Ok(BrowserOutcome::Screenshot {
                tab_id,
                mime_type,
                data,
                width,
                height,
                viewport,
            }) if tab_id == selected.physical_id => {
                if data.len() > crate::chromium::protocol4::geometry::MAX_BASE64_CHARS {
                    return self.failed(
                        context,
                        decision,
                        Some(tab_id),
                        Refusal::CaptureTooLarge,
                        json!({}),
                    );
                }
                let view = match lease.register_view(&selected, viewport, width, height) {
                    Ok(view) => view,
                    Err(error) => return self.workspace_failure(context, error),
                };
                // One volatile reuse asset beside the view; superseded by the
                // next capture and refused above the upload ceiling.
                let decoded_bytes = data.len() / 4 * 3;
                let image_handle = lease
                    .register_image(&selected, &mime_type, &data, decoded_bytes)
                    .ok()
                    .flatten();
                let outcome = Outcome::Captured {
                    scope,
                    width,
                    height,
                };
                let facts = ScreenshotFacts {
                    tab: selected.handle.as_str(),
                    view: view.as_str(),
                    mime_type: &mime_type,
                    width,
                    height,
                    visual_settle: value.visual_settle.unwrap_or(true),
                    image: image_handle.as_ref().map(|image| image.as_str()),
                };
                let digest =
                    crate::language::text::screenshot(facts.view, width, height, facts.image);
                let mut terminal = self
                    .succeeded(
                        context,
                        decision,
                        Some(tab_id),
                        Effect::None,
                        readiness(selected.readiness),
                        true,
                        outcome,
                        into_facts(facts),
                    )
                    .with_digest(digest);
                terminal.result = terminal
                    .result
                    .with_content(ServiceContent::Image { mime_type, data });
                terminal
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }
}
