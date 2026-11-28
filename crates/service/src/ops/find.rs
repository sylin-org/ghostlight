//! Execution for `browser_find`: semantic target search under governed listing.

use serde::Serialize;
use serde_json::Value;

use crate::language::Find;
use crate::session::WorkspaceLease;

use super::inspect::TargetListingQuery;
use super::item::ControlItem;
use super::{into_facts, ApplicationExecutor, InvocationContext, Terminal};

#[derive(Serialize)]
struct FindMatchesFacts<'a> {
    tab: &'a str,
    document_generation: u64,
    matches: Vec<ControlItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    left_out: Option<Value>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    modal_open: bool,
}

impl ApplicationExecutor {
    pub(super) fn find(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        request: &Find,
    ) -> Terminal {
        self.execute_target_listing(
            context,
            lease,
            request.tab.as_deref(),
            request.root.as_deref(),
            TargetListingQuery::Find {
                text: request.text.clone(),
                kind: request.scope,
                max_results: request.max_results,
            },
            |tab, document_generation, matches, left_out, modal_open| {
                into_facts(FindMatchesFacts {
                    tab,
                    document_generation,
                    matches,
                    left_out,
                    modal_open,
                })
            },
        )
    }
}
