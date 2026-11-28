//! Pointer, viewport, zoom, and window-geometry execution.

use crate::browser::adapter::{BrowserCommand, BrowserOutcome, ClickShape};
use serde_json::json;

use crate::governance::Capability;
use crate::language::{
    outcome::{Outcome, TargetRole},
    Click, Drag, Hover, ScrollDistance, ScrollPage, SCROLL_AMOUNT_DEFAULT,
    SCROLL_DIRECTION_DEFAULT,
};
use crate::workspace::WorkspaceLease;

use super::{
    action_subject, observed_host, readiness, ApplicationExecutor, Clicked, Effect,
    InvocationContext, ResolvedLocation, Status, Terminal,
};
use crate::browser::adapter::{
    PhysicalClick, PhysicalDrag, PhysicalPointClick, PhysicalPointDrag, PhysicalPointWheel,
    PhysicalScroll, PhysicalViewPoint,
};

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
                let command = BrowserCommand::Activate(PhysicalClick {
                    tab_id: tab.physical_id,
                    locator: target.locator,
                    button: value.button,
                    click_count: value.click_count,
                    modifiers: value.modifiers.clone(),
                });
                (
                    command,
                    json!({"tab":tab.handle.as_str(),"target":target.handle.as_str(),"activated":true}),
                    clicked,
                )
            }
            ResolvedLocation::Point { tab, view, point } => {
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
                (
                    command,
                    json!({"tab":tab.handle.as_str(),"view":view.handle.as_str(),"activated":true}),
                    Clicked::Point(point),
                )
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
                    facts,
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

    pub(super) fn perform_scroll(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &ScrollPage,
    ) -> Terminal {
        if let Some(view_handle) = value.view.as_deref() {
            return self.perform_wheel(context, lease, value, view_handle);
        }
        self.with_authorized_optional_target(
            context,
            lease,
            value.tab.as_deref(),
            value.target.as_deref(),
            |selected, locator, revealed_role, decision| {
                // A scroll to a target cues the target once the page has scrolled to it, so its
                // own start draws no chevrons at the viewport centre first.
                let revealed = locator.clone();
                if revealed.is_some() {
                    self.presentation
                        .bind_for_target(context.invocation.as_str(), selected.physical_id);
                }
                match self.dispatch(
                    context,
                    BrowserCommand::Scroll(PhysicalScroll {
                        tab_id: selected.physical_id,
                        locator,
                        // A page scroll with no direction lets the page go forward on the
                        // axis it scrolls on (ADR-0205 Decision 3).
                        direction: value.target.is_none().then_some(value.direction).flatten(),
                        amount: value.target.is_none().then(|| {
                            value
                                .amount
                                .unwrap_or(ScrollDistance::Step(SCROLL_AMOUNT_DEFAULT))
                        }),
                    }),
                ) {
                    Ok(BrowserOutcome::Scrolled {
                        tab_id,
                        x,
                        y,
                        subject,
                        page,
                    }) if tab_id == selected.physical_id => {
                        // A page scroll says what moved; nothing moving changed nothing, and
                        // a view taken before it still matches the page.
                        let moved = page.is_none_or(|page| page.moved > 0);
                        if moved {
                            if let Err(error) = lease.invalidate_views(&selected.handle) {
                                return self.workspace_failure(context, error);
                            }
                        }
                        if let Some(locator) = &revealed {
                            self.indicate_target(context, tab_id, locator, None);
                        }
                        let direction = page.map_or_else(
                            || value.direction.unwrap_or(SCROLL_DIRECTION_DEFAULT),
                            |page| page.direction,
                        );
                        let mut facts = json!({"tab":selected.handle.as_str(),"target":value.target,"scrolled":moved,"x":x,"y":y});
                        if let Some(page) = page {
                            facts["direction"] = json!(page.direction.as_str());
                            facts["moved"] = json!(page.moved);
                            facts["at_end"] = json!(page.at_end);
                        }
                        self.succeeded(
                            context,
                            decision,
                            Some(tab_id),
                            if moved { Effect::Applied } else { Effect::None },
                            readiness(selected.readiness),
                            value.target.is_some() || !moved,
                            if value.target.is_some() {
                                Outcome::TargetRevealed {
                                    host: observed_host(&selected.url),
                                    subject: action_subject(
                                        context,
                                        subject,
                                        Some(revealed_role.unwrap_or(TargetRole::Control)),
                                    )
                                    .expect("a semantic reveal has a fallback subject"),
                                }
                            } else {
                                Outcome::PageScrolled {
                                    host: observed_host(&selected.url),
                                    direction,
                                    moved,
                                }
                            },
                            facts,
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

    fn perform_wheel(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &ScrollPage,
        view_handle: &str,
    ) -> Terminal {
        let location = match self.resolve_location(
            context,
            lease,
            value.tab.as_deref(),
            None,
            Some(view_handle),
            value.x,
            value.y,
        ) {
            Ok(value) => value,
            Err(error) => return self.workspace_failure(context, error),
        };
        let ResolvedLocation::Point {
            tab: selected,
            view,
            point,
        } = location
        else {
            unreachable!("a view input resolves to a point")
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
            BrowserCommand::WheelAt(PhysicalPointWheel {
                at: PhysicalViewPoint {
                    tab_id: selected.physical_id,
                    point,
                    expected_viewport: view.viewport,
                },
                direction: value
                    .direction
                    .expect("language fills a wheel scroll's direction"),
                ticks: value.ticks.expect("language validated ticks"),
            }),
        ) {
            Ok(BrowserOutcome::Scrolled {
                tab_id,
                x,
                y,
                subject: _,
                page: _,
            }) if tab_id == selected.physical_id => {
                if let Err(error) = lease.invalidate_views(&selected.handle) {
                    return self.workspace_failure(context, error);
                }
                self.succeeded(
                    context,
                    decision,
                    Some(tab_id),
                    Effect::Applied,
                    readiness(selected.readiness),
                    false,
                    Outcome::PageScrolled {
                        host: observed_host(&selected.url),
                        direction: value
                            .direction
                            .expect("language fills a wheel scroll's direction"),
                        moved: true,
                    },
                    json!({"tab":selected.handle.as_str(),"view":view.handle.as_str(),"wheel":true,"ticks":value.ticks,"scrolled":true,"x":x,"y":y}),
                )
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }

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
            |selected, decision| {
                match self.dispatch(
                    context,
                    BrowserCommand::SetZoom {
                        tab_id: selected.physical_id,
                        zoom: f64::from(percent) / 100.0,
                    },
                ) {
                    Ok(BrowserOutcome::Zoomed { tab_id, zoom })
                        if tab_id == selected.physical_id =>
                    {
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
                            json!({"tab":selected.handle.as_str(),"action":"zoom","requested_percent":percent,"percent":actual_percent,"zoomed":true}),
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
            |selected, decision| {
                match self.dispatch(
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
                            json!({"tab":selected.handle.as_str(),"action":"resize","requested_width":width,"requested_height":height,"width":observed_width,"height":observed_height,"resized":true}),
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
        let hovered_role = match &location {
            ResolvedLocation::Target { target, .. } => Some(target.role),
            ResolvedLocation::Point { .. } => None,
        };
        let (command, facts) = match location {
            ResolvedLocation::Target { tab, target } => {
                self.indicate_target(context, tab.physical_id, &target.locator, None);
                (
                    BrowserCommand::Hover {
                        tab_id: tab.physical_id,
                        locator: target.locator,
                    },
                    json!({"tab":tab.handle.as_str(),"target":target.handle.as_str(),"hovered":true}),
                )
            }
            ResolvedLocation::Point { tab, view, point } => (
                BrowserCommand::HoverPoint(PhysicalViewPoint {
                    tab_id: tab.physical_id,
                    point,
                    expected_viewport: view.viewport,
                }),
                json!({"tab":tab.handle.as_str(),"view":view.handle.as_str(),"hovered":true}),
            ),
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
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }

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
            let facts = json!({"tab":selected.handle.as_str(),"source_target":source.handle.as_str(),"destination_target":destination.handle.as_str(),"dragged":true});
            let command = BrowserCommand::Drag(PhysicalDrag {
                tab_id: selected.physical_id,
                source_locator: source.locator,
                destination_locator: destination.locator,
            });
            (selected, command, facts)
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
            let facts =
                json!({"tab":selected.handle.as_str(),"view":view.handle.as_str(),"dragged":true});
            let command = BrowserCommand::DragPoints(PhysicalPointDrag {
                tab_id: selected.physical_id,
                start,
                end,
                expected_viewport: view.viewport,
            });
            (selected, command, facts)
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
