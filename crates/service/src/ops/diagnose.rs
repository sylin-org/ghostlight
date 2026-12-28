//! Governed browser console and network diagnostics reading.

use serde::Serialize;

use crate::authority::Capability;
use crate::chromium::{
    BrowserCommand, BrowserOutcome, DiagnosticDetail, DiagnosticEntry, DiagnosticSource,
    PhysicalDiagnosticsRead,
};
use crate::language::outcome::Outcome;
use crate::language::{self, Diagnose};
use crate::session::WorkspaceLease;

use super::result::Effect;
use super::{observed_host, readiness, ApplicationExecutor, InvocationContext, Terminal};

#[derive(Serialize)]
struct DiagnoseFacts<'a> {
    tab: &'a str,
    source: &'static str,
    detail: &'static str,
    entries: Vec<DiagnosticEntry>,
    cursor: Option<String>,
    truncated: bool,
    evicted: bool,
    capture_started: bool,
    omitted_count: usize,
}

impl ApplicationExecutor {
    pub(super) fn diagnose(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &Diagnose,
    ) -> Terminal {
        self.with_authorized_tab(
            context,
            lease,
            value.tab.as_deref(),
            |selected, decision| {
                let source = match value.source {
                    language::DiagnosticSource::Console => DiagnosticSource::Console,
                    language::DiagnosticSource::Network => DiagnosticSource::Network,
                    language::DiagnosticSource::Both => DiagnosticSource::Both,
                };
                let detail = match value.detail {
                    language::DiagnosticDetail::All => DiagnosticDetail::All,
                    language::DiagnosticDetail::Problems => DiagnosticDetail::Problems,
                };
                match self.dispatch(
                    context,
                    BrowserCommand::ReadDiagnostics(PhysicalDiagnosticsRead {
                        tab_id: selected.physical_id,
                        source,
                        detail,
                        match_text: value.r#match.clone(),
                        after: value.after.clone(),
                        limit: u16::try_from(value.limit).expect("validated diagnostic limit"),
                    }),
                ) {
                    Ok(BrowserOutcome::DiagnosticsRead {
                        tab_id,
                        entries,
                        cursor,
                        truncated,
                        evicted,
                        capture_started,
                        omitted_count,
                    }) if tab_id == selected.physical_id => {
                        let mut authority_omitted = 0_usize;
                        let entries: Vec<_> = entries
                            .into_iter()
                            .filter(|entry| match entry {
                                DiagnosticEntry::Console { url, .. }
                                | DiagnosticEntry::Network { url, .. } => {
                                    let allowed = context
                                        .snapshot
                                        .authorize_landing(Capability::Read, url)
                                        .allowed;
                                    if !allowed {
                                        authority_omitted += 1;
                                    }
                                    allowed
                                }
                            })
                            .collect();
                        let count = entries.len();
                        let digest = language::text::diagnostics(&entries);
                        let omitted_count = omitted_count.saturating_add(authority_omitted);
                        self.succeeded(
                            context,
                            decision,
                            Some(tab_id),
                            Effect::None,
                            readiness(selected.readiness),
                            true,
                            Outcome::DiagnosticsRead {
                                count,
                                capture_started,
                                problems_only: value.detail == language::DiagnosticDetail::Problems,
                                host: observed_host(&selected.url),
                            },
                            super::into_facts(DiagnoseFacts {
                                tab: selected.handle.as_str(),
                                source: value.source.as_str(),
                                detail: value.detail.as_str(),
                                entries,
                                cursor,
                                truncated,
                                evicted,
                                capture_started,
                                omitted_count,
                            }),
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
