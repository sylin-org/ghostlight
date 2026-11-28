//! Tab zoom and window-geometry execution for `browser_window`.

use serde::Serialize;

use crate::chromium::{BrowserCommand, BrowserOutcome};
use crate::language::outcome::Outcome;
use crate::session::WorkspaceLease;

use super::{
    into_facts, observed_host, readiness, ApplicationExecutor, Effect, InvocationContext, Terminal,
};

/// Typed facts for `browser_window` zoom completion.
#[derive(Serialize)]
struct ZoomSetFacts<'a> {
    tab: &'a str,
    action: &'static str,
    requested_percent: u16,
    percent: u16,
    zoomed: bool,
}

/// Typed facts for `browser_window` resize completion.
#[derive(Serialize)]
struct WindowResizedFacts<'a> {
    tab: &'a str,
    action: &'static str,
    requested_width: u32,
    requested_height: u32,
    width: u32,
    height: u32,
    resized: bool,
}

impl ApplicationExecutor {
    pub(super) fn set_zoom(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        requested_tab: Option<&str>,
        percent: u16,
    ) -> Terminal {
        self.with_authorized_tab(
            context,
            lease,
            requested_tab,
            |selected, decision| match self.dispatch(
                context,
                BrowserCommand::SetZoom {
                    tab_id: selected.physical_id,
                    zoom: f64::from(percent) / 100.0,
                },
            ) {
                Ok(BrowserOutcome::Zoomed { tab_id, zoom }) if tab_id == selected.physical_id => {
                    if let Err(error) = lease.invalidate_views(&selected.handle) {
                        return self.workspace_failure(context, error);
                    }
                    let actual_percent = (zoom * 100.0).round() as u16;
                    self.succeeded(
                        context,
                        decision,
                        Some(tab_id),
                        Effect::Applied,
                        readiness(selected.readiness),
                        true,
                        Outcome::ZoomSet {
                            percent: actual_percent,
                            host: observed_host(&selected.url),
                        },
                        into_facts(ZoomSetFacts {
                            tab: selected.handle.as_str(),
                            action: "zoom",
                            requested_percent: percent,
                            percent: actual_percent,
                            zoomed: true,
                        }),
                    )
                }
                Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
                Err(error) => {
                    self.browser_failure(context, decision, error, Some(selected.physical_id))
                }
            },
        )
    }

    pub(super) fn resize_window(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        requested_tab: Option<&str>,
        width: u32,
        height: u32,
    ) -> Terminal {
        self.with_authorized_tab(
            context,
            lease,
            requested_tab,
            |selected, decision| match self.dispatch(
                context,
                BrowserCommand::ResizeWindow {
                    tab_id: selected.physical_id,
                    width,
                    height,
                },
            ) {
                Ok(BrowserOutcome::WindowResized {
                    tab_id,
                    width: observed_width,
                    height: observed_height,
                    affected_tab_ids,
                }) if tab_id == selected.physical_id => {
                    if let Err(error) = lease.invalidate_views_for_physical(&affected_tab_ids) {
                        return self.workspace_failure(context, error);
                    }
                    self.succeeded(
                        context,
                        decision,
                        Some(tab_id),
                        Effect::Applied,
                        readiness(selected.readiness),
                        true,
                        Outcome::WindowResized {
                            width: observed_width,
                            height: observed_height,
                        },
                        into_facts(WindowResizedFacts {
                            tab: selected.handle.as_str(),
                            action: "resize",
                            requested_width: width,
                            requested_height: height,
                            width: observed_width,
                            height: observed_height,
                            resized: true,
                        }),
                    )
                }
                Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
                Err(error) => {
                    self.browser_failure(context, decision, error, Some(selected.physical_id))
                }
            },
        )
    }
}
