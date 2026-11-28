//! Policy authoring, preview, and optimistic-tag writes on [`WorkbenchFacade`].

use serde::Serialize;
use thiserror::Error;

use super::{history, parts, WorkbenchFacade, WorkbenchIntentResult};
use crate::governance::effective::EffectiveAuthority;
use crate::governance::AuthoringError;
use crate::sync::lock;

const PREVIEW_DETAIL_LIMIT: usize = 8;

/// What a candidate policy would have done to work this machine already did.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct PolicyPreview {
    /// How many recorded actions were checked.
    pub considered: usize,
    /// How many of them the candidate would have refused.
    pub refused_total: usize,
    /// The most frequent refusals, grouped by what was done and where.
    pub refused: Vec<PreviewRefusal>,
    /// One authored sentence stating the result.
    pub summary: String,
}

/// One kind of work a candidate policy would have refused.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct PreviewRefusal {
    /// Catalog tool name.
    pub tool: String,
    /// Where it happened, when a host was recorded.
    pub host: Option<String>,
    /// How many recorded actions this covers.
    pub count: usize,
}

/// Why a precondition-guarded policy write did not happen.
#[derive(Debug, Error, Eq, PartialEq)]
pub enum PolicyWriteError {
    /// The rules on disk are not the ones the caller saw.
    #[error("the rules changed since the caller read them")]
    Stale,
    /// The authority refused the write.
    #[error(transparent)]
    Authoring(#[from] AuthoringError),
}

impl WorkbenchFacade {
    /// The compiled policy, for the destination that shows a person what applies to them.
    #[must_use]
    pub fn policy(&self) -> EffectiveAuthority {
        self.governance.effective_authority()
    }

    /// Say what a candidate policy would have changed, before anyone applies it.
    ///
    /// Recorded work only. This states what would have happened to actions this machine already
    /// took; it is deliberately worded as history rather than as a promise about work that has not
    /// happened yet (ADR-0122 Decision 7). Each action is replayed the way `ghostlight policy
    /// simulate` replays an audit line ([`crate::governance::AuthoritySnapshot::replay_operation`]):
    /// the channel it arrived on first, tool-specific screenshot/tab-close settings, then what it
    /// needed on the host it observed.
    pub fn preview_user_policy(&self, document: &str) -> Result<PolicyPreview, String> {
        let candidate = self
            .governance
            .candidate_snapshot(document)
            .map_err(|error| error.to_string())?;
        let snapshot = &candidate.snapshot;
        let history = self.projection.history();
        let history = history::operations(&history);
        let considered = history.iter().filter(|item| item.allowed).count();
        let mut refused: Vec<PreviewRefusal> = Vec::new();
        for item in history.iter().filter(|item| item.allowed) {
            let decision = snapshot.replay_operation(
                item.channel,
                &item.tool,
                item.requirements,
                item.observed.host.as_deref(),
            );
            if decision.allowed {
                continue;
            }
            let host = item.observed.host.clone();
            if let Some(existing) = refused
                .iter_mut()
                .find(|entry| entry.tool == item.tool && entry.host == host)
            {
                existing.count += 1;
            } else {
                refused.push(PreviewRefusal {
                    tool: item.tool.clone(),
                    host,
                    count: 1,
                });
            }
        }
        refused.sort_by_key(|entry| std::cmp::Reverse(entry.count));
        let refused_total: usize = refused.iter().map(|entry| entry.count).sum();
        let summary = crate::language::policy::preview(candidate.rules, considered, refused_total);
        refused.truncate(PREVIEW_DETAIL_LIMIT);
        // An empty draft refuses everything by definition. Listing what it would refuse turns one
        // explainable sentence into a wall of alarming detail about work that was never at risk.
        if candidate.rules == 0 {
            refused.clear();
        }
        Ok(PolicyPreview {
            considered,
            refused_total,
            refused,
            summary,
        })
    }

    /// Apply a user policy only if the rules on disk still have the tag the caller read.
    ///
    /// The check and the write happen under one lock.
    pub fn apply_user_policy_if(
        &self,
        document: &str,
        expected_etag: &str,
    ) -> Result<WorkbenchIntentResult, PolicyWriteError> {
        let _writing = lock(&self.policy_writes);
        self.require_policy_tag(expected_etag)?;
        Ok(self.apply_policy_unguarded(document)?)
    }

    fn apply_policy_unguarded(
        &self,
        document: &str,
    ) -> Result<WorkbenchIntentResult, AuthoringError> {
        self.governance.apply_user_policy(document)?;
        self.live.policy_changed();
        Ok(self.policy_result(crate::language::policy::RULES_APPLIED.to_owned()))
    }

    /// Remove the user policy only if the rules on disk still have the tag the caller read.
    pub fn remove_user_policy_if(
        &self,
        expected_etag: &str,
    ) -> Result<WorkbenchIntentResult, PolicyWriteError> {
        let _writing = lock(&self.policy_writes);
        self.require_policy_tag(expected_etag)?;
        Ok(self.remove_policy_unguarded()?)
    }

    fn remove_policy_unguarded(&self) -> Result<WorkbenchIntentResult, AuthoringError> {
        self.governance.remove_user_policy()?;
        self.live.policy_changed();
        Ok(self.policy_result(crate::language::policy::RULES_REMOVED.to_owned()))
    }

    fn require_policy_tag(&self, expected_etag: &str) -> Result<(), PolicyWriteError> {
        if parts::policy_etag(&self.governance.effective_authority()) == expected_etag {
            Ok(())
        } else {
            Err(PolicyWriteError::Stale)
        }
    }

    /// Report one applied policy change the same way every other workbench mutation is reported.
    fn policy_result(&self, message: String) -> WorkbenchIntentResult {
        let state = self.governance.runtime_state();
        WorkbenchIntentResult {
            accepted: true,
            runtime_state: state,
            message,
        }
    }
}
