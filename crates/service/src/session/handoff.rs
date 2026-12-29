//! Short-lived human handoff reservations. The workspace lock orders placement, loss and claim.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

use super::{
    AggregateState, ShareRecipient, UrlDigest, WorkspaceId, WorkspaceStore, MAX_SHARED_HANDOFFS,
};
use crate::chromium::{PhysicalTab, PopupResult};
use crate::language::provenance::group_title;

// Long enough to settle placement and one status query. No expiration timer is needed.
const OFFER_LIFETIME: Duration = Duration::from_secs(30);

#[derive(Debug)]
struct Offer {
    id: String,
    browser: String,
    generation: String,
    tab_id: u64,
    url: UrlDigest,
    recipient: Option<WorkspaceId>,
    expires: Instant,
    result: PopupResult,
}

#[derive(Debug, Default)]
pub(super) struct Offers(VecDeque<Offer>);

impl Offers {
    /// A fresh gesture for the same tab must not make an older receipt current again.
    pub(super) fn supersede_buffered(&mut self, browser: &str, tab: u64) {
        for offer in &mut self.0 {
            if offer.browser == browser
                && offer.tab_id == tab
                && matches!(offer.result, PopupResult::Buffered)
            {
                offer.result = PopupResult::Uncertain;
            }
        }
    }

    pub(super) fn forget(&mut self, browser: &str, tab: Option<u64>) {
        self.0
            .retain(|item| item.browser != browser || tab.is_some_and(|id| id != item.tab_id));
    }

    fn find(&mut self, browser: &str, generation: &str, id: &str) -> Option<&mut Offer> {
        let now = Instant::now();
        self.0.retain(|item| item.expires > now);
        self.0
            .iter_mut()
            .find(|o| o.browser == browser && o.generation == generation && o.id == id)
    }
}

impl WorkspaceStore {
    /// The URL and live control state are checked by service authority before each phase.
    pub(crate) fn reserve_share(
        &self,
        browser: &str,
        generation: &str,
        id: &str,
        tab: &PhysicalTab,
        workspace: Option<&str>,
    ) -> PopupResult {
        let mut state = self.lock();
        if let Some(offer) = state.offers.find(browser, generation, id) {
            return if offer.tab_id == tab.tab_id
                && offer.url == UrlDigest::of(&tab.url)
                && workspace
                    .is_none_or(|ws| offer.recipient.as_ref().is_some_and(|id| id.as_str() == ws))
            {
                state.current_share(browser, generation, id)
            } else {
                PopupResult::Rejected
            };
        }
        if state.offers.0.iter().any(|o| {
            o.browser == browser
                && o.tab_id == tab.tab_id
                && matches!(o.result, PopupResult::Reserved { .. })
        }) {
            return PopupResult::Rejected;
        }
        let recipient = match state.share_recipient(browser, tab, workspace) {
            ShareRecipient::Reject => return PopupResult::Rejected,
            ShareRecipient::Workspace(id) => Some(id),
            ShareRecipient::Buffer => None,
        };
        let result = PopupResult::Reserved {
            workspace: recipient.as_ref().map(|id| id.as_str().to_owned()),
            group_title: recipient
                .as_ref()
                .map(|id| group_title(&state.workspaces[id].named.agent)),
        };
        // Do not displace a live reservation. Retain recent outcomes for lost replies.
        if state.offers.0.len() >= MAX_SHARED_HANDOFFS * 2 {
            let Some(old) = state
                .offers
                .0
                .iter()
                .position(|o| !matches!(o.result, PopupResult::Reserved { .. }))
            else {
                return PopupResult::Rejected;
            };
            state.offers.0.remove(old);
        }
        state.offers.0.push_back(Offer {
            id: id.into(),
            browser: browser.into(),
            generation: generation.into(),
            tab_id: tab.tab_id,
            url: UrlDigest::of(&tab.url),
            recipient,
            expires: Instant::now() + OFFER_LIFETIME,
            result: result.clone(),
        });
        result
    }

    /// Only the original connection generation can commit a reservation. Repeated receipts read
    /// the current outcome without reviving preference or waking another waiter.
    pub(crate) fn settle_share(
        &self,
        browser: &str,
        generation: &str,
        id: &str,
        tab: Option<PhysicalTab>,
    ) -> PopupResult {
        let mut state = self.lock();
        let AggregateState { offers, .. } = &mut *state;
        let Some(offer) = offers.find(browser, generation, id) else {
            return PopupResult::Uncertain;
        };
        if !matches!(offer.result, PopupResult::Reserved { .. }) {
            return state.current_share(browser, generation, id);
        }
        let Some(tab) =
            tab.filter(|tab| offer.tab_id == tab.tab_id && offer.url == UrlDigest::of(&tab.url))
        else {
            offer.result = PopupResult::Rejected;
            return PopupResult::Rejected;
        };
        let recipient = offer.recipient.clone();
        let result = if let Some(owner) = recipient {
            if state.bind_shared_tab(&owner, browser, &tab).is_ok() {
                PopupResult::Accepted
            } else {
                PopupResult::Rejected
            }
        } else if matches!(
            state.share_recipient(browser, &tab, None),
            ShareRecipient::Buffer
        ) {
            state.buffer_share(browser, tab);
            PopupResult::Buffered
        } else {
            // The recipient changed while placement was in flight. Never silently retarget.
            PopupResult::Rejected
        };
        if let Some(offer) = state.offers.find(browser, generation, id) {
            offer.result = result.clone();
        }
        drop(state);
        self.shared.notify_all();
        result
    }

    pub(crate) fn share_status(&self, browser: &str, generation: &str, id: &str) -> PopupResult {
        self.lock().current_share(browser, generation, id)
    }
}

impl AggregateState {
    fn current_share(&mut self, browser: &str, generation: &str, id: &str) -> PopupResult {
        let Some(offer) = self.offers.find(browser, generation, id) else {
            return PopupResult::Uncertain;
        };
        let tab_id = offer.tab_id;
        let owner = offer.recipient.clone();
        match offer.result.clone() {
            PopupResult::Accepted
                if !owner
                    .as_ref()
                    .and_then(|owner| self.workspaces.get(owner))
                    .is_some_and(|ws| {
                        ws.tabs
                            .values()
                            .any(|tab| tab.is_confirmed_tab(browser, tab_id))
                    }) =>
            {
                PopupResult::Uncertain
            }
            PopupResult::Buffered
                if !self
                    .shared_handoffs
                    .iter()
                    .any(|(b, tab)| b == browser && tab.tab_id == tab_id) =>
            {
                PopupResult::Uncertain
            }
            result => result,
        }
    }
}
