//! Execution for `browser_read`: reading bounded page or target text under landing governance.

use serde::Serialize;

use crate::authority::Capability;
use crate::chromium::{BrowserCommand, BrowserOutcome};
use crate::language::outcome::Outcome;
use crate::language::{ReadMode, ReadPage};
use crate::session::WorkspaceLease;

use super::{
    bounded, into_facts, observed_host, readiness, word_count, ApplicationExecutor, Effect,
    InvocationContext, Terminal,
};

#[derive(Serialize)]
struct ReadPageFacts<'a> {
    tab: &'a str,
    url: String,
    title: String,
    text: String,
    truncated: bool,
    document_generation: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    offset: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_chars: Option<usize>,
}

impl ApplicationExecutor {
    pub(super) fn read_page(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        request: &ReadPage,
    ) -> Terminal {
        let requested_tab = request.tab.as_deref();
        let target = request.target.as_deref();
        let mode = request.mode;
        let max_chars = request.max_chars;
        let offset = request.offset;
        self.with_authorized_optional_target(
            context,
            lease,
            requested_tab,
            target,
            |selected, locator, _, decision| {
                let command = if target.is_none() {
                    BrowserCommand::ReadDocument {
                        tab_id: selected.physical_id,
                        mode: mode.unwrap_or(ReadMode::Visible),
                        max_chars,
                        offset,
                    }
                } else {
                    BrowserCommand::ReadText {
                        tab_id: selected.physical_id,
                        locator,
                        max_chars,
                        offset,
                    }
                };
                match self.dispatch(context, command) {
                    Ok(BrowserOutcome::Text {
                        tab_id,
                        text,
                        truncated,
                        total_chars,
                        title,
                        url,
                    }) if tab_id == selected.physical_id => {
                        let landing = self.check_landing(context, Capability::Read, &url);
                        if !landing.allowed {
                            let hold = context.hold_of(landing, Capability::Read, &url);
                            return self.hold(context, lease, selected, hold, Effect::None);
                        }
                        let words = word_count(&text);
                        let is_truncated = truncated || text.chars().count() > max_chars;
                        let host = observed_host(&url);
                        let facts = ReadPageFacts {
                            tab: selected.handle.as_str(),
                            url,
                            title: bounded(&title, crate::session::TAB_TITLE_CHARS),
                            text: bounded(&text, max_chars),
                            truncated: is_truncated,
                            document_generation: selected.generation,
                            offset: (offset > 0).then_some(offset),
                            total_chars: total_chars.filter(|_| is_truncated || offset > 0),
                        };
                        let digest = crate::language::text::read(
                            &facts.text,
                            facts.offset,
                            facts.total_chars,
                        );
                        self.succeeded(
                            context,
                            landing,
                            Some(tab_id),
                            Effect::None,
                            readiness(selected.readiness),
                            true,
                            Outcome::TextRead {
                                words,
                                truncated: is_truncated,
                                host,
                            },
                            into_facts(facts),
                        )
                        .with_digest(digest)
                    }
                    Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
                    Err(error) => {
                        self.browser_failure(context, decision, error, Some(selected.physical_id))
                    }
                }
            },
        )
    }
}
