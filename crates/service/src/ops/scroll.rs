//! Execution of `browser_scroll`: viewport scrolling, target reveal, and wheel input.

use serde::Serialize;
use serde_json::json;

use crate::chromium::{
    BrowserCommand, BrowserOutcome, PhysicalPointWheel, PhysicalScroll, PhysicalViewPoint,
};
use crate::language::{
    outcome::{Outcome, TargetRole},
    ScrollDistance, ScrollPage, SCROLL_AMOUNT_DEFAULT, SCROLL_DIRECTION_DEFAULT,
};
use crate::session::WorkspaceLease;

use super::result::Effect;
use super::{
    action_subject, into_facts, observed_host, readiness, ApplicationExecutor, InvocationContext,
    ResolvedLocation, Terminal,
};

/// Structured facts reported by a completed page scroll or target reveal.
#[derive(Serialize)]
struct ScrollFacts<'a> {
    tab: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    target: Option<&'a str>,
    scrolled: bool,
    x: f64,
    y: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    direction: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    moved: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    at_end: Option<bool>,
}

/// Structured facts reported by a completed wheel scroll at a view point.
#[derive(Serialize)]
struct WheelScrollFacts<'a> {
    tab: &'a str,
    view: &'a str,
    wheel: bool,
    ticks: Option<u8>,
    scrolled: bool,
    x: f64,
    y: f64,
}

impl ApplicationExecutor {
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
                        let facts = into_facts(ScrollFacts {
                            tab: selected.handle.as_str(),
                            target: value.target.as_deref(),
                            scrolled: moved,
                            x,
                            y,
                            direction: page.map(|page| page.direction.as_str()),
                            moved: page.map(|page| page.moved),
                            at_end: page.map(|page| page.at_end),
                        });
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
                        .with_handle(value.target.clone().map(super::Handle::Target))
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
                let facts = into_facts(WheelScrollFacts {
                    tab: selected.handle.as_str(),
                    view: view.handle.as_str(),
                    wheel: true,
                    ticks: value.ticks,
                    scrolled: true,
                    x,
                    y,
                });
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
                    facts,
                )
                .with_handle(Some(super::Handle::View(view.handle.as_str().to_owned())))
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }
}
