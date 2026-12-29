//! Interactive step-up approval broker (`Verdict::Ask`, ADR-0209 Decision 6).
//!
//! Coordinates invocations that require human confirmation with interactive UI surfaces
//! (the desktop window and the extension popup). Maintains bounded pending approval entries,
//! a 15-minute per-session approval cache keyed by `(workspace, host, capability_mask,
//! is_credential)`, and fails closed immediately when no interactive listener is attached.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::authority::{Capability, CapabilitySet};
use crate::ops::CancellationToken;
use crate::sync::lock;

/// Duration for which an `AllowSession` decision remains valid in the broker cache.
pub const SESSION_APPROVAL_TTL: Duration = Duration::from_secs(15 * 60);

/// Wakeup slice while waiting on a pending interactive approval decision.
const APPROVAL_WAIT_SLICE: Duration = Duration::from_millis(100);

/// Opaque handle to one pending step-up approval request (`approval_<uuid>`).
#[derive(Clone, Debug, Eq, Hash, PartialEq, Serialize, Deserialize)]
pub struct ApprovalId(String);

impl ApprovalId {
    /// Generate a fresh approval identifier (`approval_<uuid>`).
    #[must_use]
    pub fn new() -> Self {
        Self(format!("approval_{}", Uuid::new_v4().simple()))
    }

    /// String form used across IPC, workbench, and extension boundaries.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl Default for ApprovalId {
    fn default() -> Self {
        Self::new()
    }
}

/// Human decision for one step-up approval prompt.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalChoice {
    /// Permit this single invocation only.
    AllowOnce,
    /// Permit matching requests in this workspace and host for [`SESSION_APPROVAL_TTL`].
    AllowSession,
    /// Persist an exact-host grant in the user's owned policy and permit matching requests.
    AlwaysAllow,
    /// Refuse the invocation.
    Deny,
}

impl ApprovalChoice {
    /// The choices that can cross the popup and workbench boundaries.
    pub const ALL: [Self; 4] = [
        Self::AllowOnce,
        Self::AllowSession,
        Self::AlwaysAllow,
        Self::Deny,
    ];
}

/// Input parameters describing an action paused for step-up confirmation.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ApprovalRequest {
    /// Admitted workspace requesting the action.
    pub workspace: String,
    /// Verified agent display name.
    pub agent: String,
    /// Target host (never path or query), or empty when hostless.
    pub host: String,
    /// Catalog tool name.
    pub tool: String,
    /// Short human-readable summary of the action.
    pub summary: String,
    /// Capabilities requiring interactive confirmation.
    pub capabilities: Vec<Capability>,
    /// Whether the target involves credential entry (`password`, OTP, autofill).
    pub is_credential: bool,
    /// Whether the user may persist an exact-host `Allow` rule for this request (`ADR-0210`).
    pub can_always_allow: bool,
}

/// Content-bounded pending approval surfaced to desktop and extension UI listeners.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct PendingApproval {
    /// Opaque approval identifier (`approval_<uuid>`).
    pub id: ApprovalId,
    /// Admitted workspace requesting the action.
    pub workspace: String,
    /// Verified agent display name.
    pub agent: String,
    /// Target host.
    pub host: String,
    /// Catalog tool name.
    pub tool: String,
    /// Short human-readable action summary.
    pub summary: String,
    /// Capabilities requiring approval.
    pub capabilities: Vec<Capability>,
    /// Whether the target involves credential entry.
    pub is_credential: bool,
    /// Whether the user may persist an exact-host `Allow` rule for this request (`ADR-0210`).
    #[serde(default)]
    pub can_always_allow: bool,
    /// When the request was created, in Unix milliseconds.
    pub created_at_ms: u64,
    /// When the request expires, in Unix milliseconds.
    pub expires_at_ms: u64,
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
struct SessionGrantKey {
    workspace: String,
    host: String,
    capability_mask: u8,
    is_credential: bool,
}

#[derive(Debug)]
struct PendingEntry {
    approval: PendingApproval,
    key: SessionGrantKey,
    choice: Option<ApprovalChoice>,
    reserved: bool,
    cancelled: CancellationToken,
    deadline: Instant,
}

/// One prompt may have one outstanding permanent decision. This guard carries only
/// a copy of the original request while the workbench persists it, never a lock.
pub(crate) struct PermanentDecision<'a> {
    broker: &'a ApprovalBroker,
    pub(crate) request: PendingApproval,
    settled: bool,
}

impl PermanentDecision<'_> {
    /// The user edit is durable. Separately tell the caller whether the original invocation
    /// can still receive that decision. Never convert a saved rule into a 15-minute grant.
    pub(crate) fn committed(mut self) -> bool {
        self.settled = true;
        self.broker
            .complete(self.request.id.as_str(), ApprovalChoice::AlwaysAllow, true)
    }
}

impl Drop for PermanentDecision<'_> {
    fn drop(&mut self) {
        if !self.settled {
            self.broker
                .complete(self.request.id.as_str(), ApprovalChoice::Deny, true);
        }
    }
}

impl PendingEntry {
    fn waiting(&self) -> bool {
        self.choice.is_none() && !self.reserved && self.live()
    }

    fn live(&self) -> bool {
        Instant::now() < self.deadline && !self.cancelled.is_cancelled()
    }
}

#[derive(Debug, Default)]
struct BrokerState {
    pending: Vec<PendingEntry>,
    session_grants: HashMap<SessionGrantKey, Instant>,
}

type UiProbe = Arc<dyn Fn() -> bool + Send + Sync>;
type ChangeHook = Arc<dyn Fn() + Send + Sync>;

#[derive(Default)]
struct BrokerInner {
    state: Mutex<BrokerState>,
    changed: Condvar,
    ui_attached: AtomicBool,
    listeners: AtomicUsize,
    ui_probe: Mutex<Option<UiProbe>>,
    on_change: Mutex<Option<ChangeHook>>,
}

impl std::fmt::Debug for BrokerInner {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("BrokerInner")
            .field("ui_attached", &self.ui_attached.load(Ordering::Relaxed))
            .field("listeners", &self.listeners.load(Ordering::Relaxed))
            .finish_non_exhaustive()
    }
}

/// Thread-safe broker coordinating interactive step-up approvals across callers and UI surfaces.
#[derive(Clone, Debug, Default)]
pub struct ApprovalBroker {
    inner: Arc<BrokerInner>,
}

impl ApprovalBroker {
    /// Construct an empty broker with no interactive listeners attached.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Record whether the primary desktop/workbench UI surface is attached.
    ///
    /// When zero interactive listeners remain attached, waiting or newly arriving approval requests
    /// fail closed with [`ApprovalChoice::Deny`].
    pub fn set_ui_attached(&self, attached: bool) {
        self.inner.ui_attached.store(attached, Ordering::Release);
        self.inner.changed.notify_all();
    }

    /// Attach a dynamic probe reporting whether an interactive UI surface is attached.
    pub fn attach_ui_probe(&self, probe: UiProbe) {
        *lock(&self.inner.ui_probe) = Some(probe);
        self.inner.changed.notify_all();
    }

    /// Register a callback notified whenever the set of pending approvals changes.
    pub fn on_change(&self, hook: ChangeHook) {
        *lock(&self.inner.on_change) = Some(hook);
    }

    /// Whether a desktop/workbench UI surface is currently attached (statically or via probe).
    #[must_use]
    pub fn is_ui_attached(&self) -> bool {
        if self.inner.ui_attached.load(Ordering::Acquire) {
            return true;
        }
        let probe = lock(&self.inner.ui_probe).clone();
        probe.is_some_and(|probe| probe())
    }

    /// Register an additional interactive listener (such as an active extension popup).
    pub fn register_listener(&self) {
        self.inner.listeners.fetch_add(1, Ordering::AcqRel);
        self.inner.changed.notify_all();
    }

    /// Unregister a previously registered interactive listener.
    pub fn unregister_listener(&self) {
        let _ = self
            .inner
            .listeners
            .fetch_update(Ordering::AcqRel, Ordering::Acquire, |count| {
                Some(count.saturating_sub(1))
            });
        self.inner.changed.notify_all();
    }

    /// Whether at least one interactive UI or popup listener is currently attached.
    #[must_use]
    pub fn has_interactive_listener(&self) -> bool {
        self.is_ui_attached() || self.inner.listeners.load(Ordering::Acquire) > 0
    }

    fn notify_change(&self) {
        let hook = lock(&self.inner.on_change).clone();
        if let Some(hook) = hook {
            hook();
        }
    }

    #[cfg(test)]
    pub fn request_approval(
        &self,
        req: ApprovalRequest,
        timeout: Duration,
        cancelled: &CancellationToken,
    ) -> ApprovalChoice {
        self.request_approval_while(req, timeout, cancelled, || true)
    }

    /// Request interactive step-up confirmation, blocking until resolved, cancelled, or timed out.
    ///
    /// Returns [`ApprovalChoice::AllowSession`] immediately without blocking if an unexpired
    /// session grant matches `(workspace, host, capability_mask, is_credential)`. Fails closed with
    /// [`ApprovalChoice::Deny`] immediately when no interactive listener is attached.
    pub(crate) fn request_approval_while(
        &self,
        req: ApprovalRequest,
        timeout: Duration,
        cancelled: &CancellationToken,
        active: impl FnOnce() -> bool,
    ) -> ApprovalChoice {
        if cancelled.is_cancelled() {
            return ApprovalChoice::Deny;
        }

        let deadline = Instant::now() + timeout;
        let capability_mask = capability_mask(&req.capabilities);
        let key = SessionGrantKey {
            workspace: req.workspace.clone(),
            host: req.host.clone(),
            capability_mask,
            is_credential: req.is_credential,
        };

        let mut state = lock(&self.inner.state);
        // Check the atomic runtime state under the same lock as End's clear_all.
        // An Ask racing End must either be removed by it or never enter the queue.
        if !active() {
            return ApprovalChoice::Deny;
        }
        let now_instant = Instant::now();
        state
            .session_grants
            .retain(|_, expires| *expires > now_instant);
        if state
            .session_grants
            .get(&key)
            .is_some_and(|expires| *expires > now_instant)
        {
            return ApprovalChoice::AllowSession;
        }

        if !self.has_interactive_listener() || now_instant >= deadline {
            return ApprovalChoice::Deny;
        }

        let id = ApprovalId::new();
        let created_at_ms = unix_now_ms();
        let timeout_ms = u64::try_from(deadline.saturating_duration_since(now_instant).as_millis())
            .unwrap_or(u64::MAX);
        let expires_at_ms = created_at_ms.saturating_add(timeout_ms);
        state.pending.push(PendingEntry {
            approval: PendingApproval {
                id: id.clone(),
                workspace: req.workspace,
                agent: req.agent,
                host: req.host,
                tool: req.tool,
                summary: req.summary,
                capabilities: req.capabilities,
                is_credential: req.is_credential,
                can_always_allow: req.can_always_allow && !req.is_credential,
                created_at_ms,
                expires_at_ms,
            },
            key,
            choice: None,
            reserved: false,
            cancelled: cancelled.clone(),
            deadline,
        });
        drop(state);
        self.notify_change();

        let mut state = lock(&self.inner.state);
        loop {
            if let Some(pos) = state
                .pending
                .iter()
                .position(|entry| entry.approval.id == id)
            {
                if let Some(choice) = state.pending[pos].choice {
                    state.pending.remove(pos);
                    drop(state);
                    self.notify_change();
                    return if cancelled.is_cancelled() || Instant::now() >= deadline {
                        ApprovalChoice::Deny
                    } else {
                        choice
                    };
                }
                if !self.has_interactive_listener() || cancelled.is_cancelled() {
                    state.pending.remove(pos);
                    drop(state);
                    self.notify_change();
                    return ApprovalChoice::Deny;
                }
                let now = Instant::now();
                if now >= deadline {
                    state.pending.remove(pos);
                    drop(state);
                    self.notify_change();
                    return ApprovalChoice::Deny;
                }
                let wait = deadline
                    .saturating_duration_since(now)
                    .min(APPROVAL_WAIT_SLICE);
                let (next_state, _) = self
                    .inner
                    .changed
                    .wait_timeout(state, wait)
                    .unwrap_or_else(PoisonError::into_inner);
                state = next_state;
            } else {
                return ApprovalChoice::Deny;
            }
        }
    }

    /// Reserve a still-live permanent decision under the same lock as every competing choice.
    /// The independent edit survives later cancellation or release of the originating operation.
    pub(crate) fn reserve(&self, id: &str) -> Result<Option<PermanentDecision<'_>>, &'static str> {
        let mut state = lock(&self.inner.state);
        let Some(entry) = state
            .pending
            .iter_mut()
            .find(|item| item.approval.id.as_str() == id && item.waiting())
        else {
            return Ok(None);
        };
        if !entry.approval.can_always_allow || entry.approval.is_credential {
            return Err("This request cannot be saved as a permanent rule in your local policy.");
        }
        entry.reserved = true;
        Ok(Some(PermanentDecision {
            broker: self,
            request: entry.approval.clone(),
            settled: false,
        }))
    }

    /// Only a committed reservation may resolve an AlwaysAllow decision.
    pub fn resolve(&self, id: &str, choice: ApprovalChoice) -> bool {
        choice != ApprovalChoice::AlwaysAllow && self.complete(id, choice, false)
    }

    fn complete(&self, id: &str, choice: ApprovalChoice, reserved: bool) -> bool {
        let mut state = lock(&self.inner.state);
        let Some(entry) = state.pending.iter_mut().find(|entry| {
            entry.approval.id.as_str() == id && entry.choice.is_none() && entry.reserved == reserved
        }) else {
            return false;
        };
        let live = entry.live();
        entry.choice = Some(if live { choice } else { ApprovalChoice::Deny });
        if live && choice == ApprovalChoice::AllowSession {
            let key = entry.key.clone();
            state
                .session_grants
                .insert(key, Instant::now() + SESSION_APPROVAL_TTL);
        }
        drop(state);
        self.inner.changed.notify_all();
        self.notify_change();
        live
    }

    /// Return all currently waiting, unexpired approval requests.
    #[must_use]
    pub fn pending(&self) -> Vec<PendingApproval> {
        lock(&self.inner.state)
            .pending
            .iter()
            .filter(|entry| entry.waiting())
            .map(|entry| entry.approval.clone())
            .collect()
    }

    /// End waiting requests as well as cached grants. Refresh only outside both owner locks.
    pub fn clear_workspace(&self, workspace: &str) {
        self.clear_where(|key| key.workspace == workspace);
    }

    pub fn clear_all(&self) {
        self.clear_where(|_| true);
    }

    fn clear_where(&self, released: impl Fn(&SessionGrantKey) -> bool) {
        let mut state = lock(&self.inner.state);
        state.session_grants.retain(|key, _| !released(key));
        let before = state.pending.len();
        state.pending.retain(|entry| !released(&entry.key));
        if state.pending.len() != before {
            drop(state);
            self.inner.changed.notify_all();
            self.notify_change();
        }
    }
}

fn capability_mask(capabilities: &[Capability]) -> u8 {
    capabilities
        .iter()
        .copied()
        .collect::<CapabilitySet>()
        .bits()
}

fn unix_now_ms() -> u64 {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    u64::try_from(millis).unwrap_or(u64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_request(is_credential: bool) -> ApprovalRequest {
        ApprovalRequest {
            workspace: "workspace_test".into(),
            agent: "Claude Code".into(),
            host: "bank.example".into(),
            tool: "browser_fill_form".into(),
            summary: "Fill login form".into(),
            capabilities: vec![Capability::Write],
            is_credential,
            can_always_allow: !is_credential,
        }
    }

    fn wait_for_pending(broker: &ApprovalBroker) -> PendingApproval {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            if let Some(first) = broker.pending().into_iter().next() {
                return first;
            }
            assert!(
                Instant::now() < deadline,
                "timed out waiting for pending approval entry"
            );
            std::thread::yield_now();
        }
    }

    /// ADR-0209 Decision 6: unattended requests fail closed immediately; `AllowOnce` does not
    /// cache; `AllowSession` caches for 15 minutes keyed by `(workspace, host, capability_mask,
    /// is_credential)`; timeouts and cancellations clean up pending entries and deny.
    #[test]
    fn approval_broker_handles_unattended_once_session_cache_timeout_and_cancel() {
        assert_eq!(SESSION_APPROVAL_TTL, Duration::from_secs(15 * 60));
        let broker = ApprovalBroker::default();

        // 1. Unattended fails closed immediately without inserting a pending entry.
        assert!(!broker.has_interactive_listener());
        assert_eq!(
            broker.request_approval(
                sample_request(false),
                Duration::from_secs(5),
                &CancellationToken::default()
            ),
            ApprovalChoice::Deny
        );
        assert!(broker.pending().is_empty());

        // 2. AllowOnce permits once without caching.
        broker.set_ui_attached(true);
        let worker_broker = broker.clone();
        let waiter = std::thread::spawn(move || {
            worker_broker.request_approval(
                sample_request(false),
                Duration::from_secs(5),
                &CancellationToken::default(),
            )
        });
        let item = wait_for_pending(&broker);
        assert!(item.id.as_str().starts_with("approval_"));
        assert_eq!(item.workspace, "workspace_test");
        assert_eq!(item.host, "bank.example");
        assert_eq!(item.tool, "browser_fill_form");
        assert_eq!(item.capabilities, vec![Capability::Write]);
        assert!(!item.is_credential);
        assert!(broker.resolve(item.id.as_str(), ApprovalChoice::AllowOnce));
        assert!(!broker.resolve(item.id.as_str(), ApprovalChoice::Deny));
        assert_eq!(waiter.join().unwrap(), ApprovalChoice::AllowOnce);
        assert!(broker.pending().is_empty());

        // 3. AllowSession caches for the non-credential key, not for credential requests.
        let worker_broker = broker.clone();
        let waiter = std::thread::spawn(move || {
            worker_broker.request_approval(
                sample_request(false),
                Duration::from_secs(5),
                &CancellationToken::default(),
            )
        });
        let item = wait_for_pending(&broker);
        assert!(broker.resolve(item.id.as_str(), ApprovalChoice::AllowSession));
        assert_eq!(waiter.join().unwrap(), ApprovalChoice::AllowSession);
        assert!(broker.pending().is_empty());

        // Cached AllowSession returns immediately without blocking even with UI detached.
        broker.set_ui_attached(false);
        assert_eq!(
            broker.request_approval(
                sample_request(false),
                Duration::from_secs(5),
                &CancellationToken::default()
            ),
            ApprovalChoice::AllowSession
        );
        // Credential request has a distinct key and still fails closed when unattended.
        assert_eq!(
            broker.request_approval(
                sample_request(true),
                Duration::from_secs(5),
                &CancellationToken::default()
            ),
            ApprovalChoice::Deny
        );

        // 4. Timeout denies and cleans up pending entry.
        broker.set_ui_attached(true);
        assert_eq!(
            broker.request_approval(
                sample_request(true),
                Duration::from_millis(25),
                &CancellationToken::default()
            ),
            ApprovalChoice::Deny
        );
        assert!(broker.pending().is_empty());

        // 5. Cancellation wakes and denies cleanly, removing the pending entry.
        let cancelled = CancellationToken::default();
        let worker_cancelled = cancelled.clone();
        let worker_broker = broker.clone();
        let waiter = std::thread::spawn(move || {
            worker_broker.request_approval(
                sample_request(true),
                Duration::from_secs(5),
                &worker_cancelled,
            )
        });
        let _ = wait_for_pending(&broker);
        cancelled.cancel(crate::language::outcome::CancelCause::Client);
        assert_eq!(waiter.join().unwrap(), ApprovalChoice::Deny);
        assert!(broker.pending().is_empty());

        // A still-listed but expired prompt cannot win a decision before its waiter runs.
        let worker = broker.clone();
        let waiter = std::thread::spawn(move || {
            worker.request_approval(
                sample_request(true),
                Duration::from_secs(5),
                &CancellationToken::default(),
            )
        });
        let expiring = wait_for_pending(&broker);
        lock(&broker.inner.state).pending[0].deadline = Instant::now();
        assert!(broker.reserve(expiring.id.as_str()).unwrap().is_none());
        assert!(!broker.resolve(expiring.id.as_str(), ApprovalChoice::AllowSession));
        assert_eq!(waiter.join().unwrap(), ApprovalChoice::Deny);

        // A permanent decision can reserve before the deadline but finish
        // after it. Committing cannot resume the call or leave a short grant.
        let worker = broker.clone();
        let mut request = sample_request(false);
        request.host = "reserved.example".into();
        let waiter = std::thread::spawn(move || {
            worker.request_approval(
                request,
                Duration::from_secs(5),
                &CancellationToken::default(),
            )
        });
        let pending = wait_for_pending(&broker);
        let reservation = broker.reserve(pending.id.as_str()).unwrap().unwrap();
        lock(&broker.inner.state).pending[0].deadline = Instant::now();
        assert!(!reservation.committed());
        assert_eq!(waiter.join().unwrap(), ApprovalChoice::Deny);
        assert!(!lock(&broker.inner.state)
            .session_grants
            .keys()
            .any(|key| key.host == "reserved.example"));

        // A credential grant is scoped independently of ordinary permission.
        // Advance just its expiration boundary without waiting fifteen minutes.
        let scoped = ApprovalBroker::default();
        scoped.set_ui_attached(true);
        let worker = scoped.clone();
        let waiter = std::thread::spawn(move || {
            worker.request_approval(
                sample_request(true),
                Duration::from_secs(5),
                &CancellationToken::default(),
            )
        });
        let prompt = wait_for_pending(&scoped);
        let start = Instant::now();
        assert!(scoped.resolve(prompt.id.as_str(), ApprovalChoice::AllowSession));
        assert_eq!(waiter.join().unwrap(), ApprovalChoice::AllowSession);
        scoped.set_ui_attached(false);
        let cached = |request| {
            scoped.request_approval(
                request,
                Duration::from_secs(1),
                &CancellationToken::default(),
            )
        };
        let credential = sample_request(true);
        assert_eq!(cached(credential.clone()), ApprovalChoice::AllowSession);
        // A request arriving behind End cannot consume a still-cached grant.
        assert_eq!(
            scoped.request_approval_while(
                credential.clone(),
                Duration::from_secs(1),
                &CancellationToken::default(),
                || false
            ),
            ApprovalChoice::Deny
        );
        for other in [
            sample_request(false),
            ApprovalRequest {
                workspace: "sibling".into(),
                ..credential.clone()
            },
            ApprovalRequest {
                host: "another.example".into(),
                ..credential.clone()
            },
            ApprovalRequest {
                capabilities: vec![Capability::Write, Capability::Action],
                ..credential.clone()
            },
        ] {
            assert_eq!(cached(other), ApprovalChoice::Deny);
        }
        {
            let mut state = lock(&scoped.inner.state);
            let expires = state.session_grants.values_mut().next().unwrap();
            assert!(
                (start + SESSION_APPROVAL_TTL..=Instant::now() + SESSION_APPROVAL_TTL)
                    .contains(expires)
            );
            *expires = Instant::now();
        }
        assert_eq!(cached(credential), ApprovalChoice::Deny);
        assert!(lock(&scoped.inner.state).session_grants.is_empty());

        for end in ["release", "reap", "reset"] {
            use crate::intake::session::{IntakeChannel, SessionMarker};
            let store = crate::session::WorkspaceStore::default();
            let workspace = store.resume_or_admit(
                "owner".into(),
                IntakeChannel::Cli,
                SessionMarker::Declared {
                    key: "first".into(),
                },
            );
            let sibling = store.admit("second".into(), IntakeChannel::Mcp);
            let broker = store.approvals();
            broker.set_ui_attached(true);
            let request = |workspace: &crate::session::WorkspaceId, sensitive| {
                let worker = broker.clone();
                let mut req = sample_request(sensitive);
                req.workspace = workspace.as_str().to_owned();
                let waiter = std::thread::spawn(move || {
                    worker.request_approval(
                        req,
                        Duration::from_secs(5),
                        &CancellationToken::default(),
                    )
                });
                (wait_for_pending(broker), waiter)
            };
            for id in [&workspace, &sibling] {
                let (item, waiter) = request(id, false);
                assert!(broker.resolve(item.id.as_str(), ApprovalChoice::AllowSession));
                assert_eq!(waiter.join().unwrap(), ApprovalChoice::AllowSession);
            }
            let (item, waiter) = request(&workspace, true);
            match end {
                "release" => {
                    store.release(&workspace);
                }
                "reap" => {
                    store.reap(&|_| false);
                }
                _ => store.forget_all(),
            }
            assert!(!broker.resolve(item.id.as_str(), ApprovalChoice::AllowSession));
            assert_eq!(waiter.join().unwrap(), ApprovalChoice::Deny);
            assert!(broker.pending().is_empty());
            let cached = |workspace: &crate::session::WorkspaceId| {
                let mut req = sample_request(false);
                req.workspace = workspace.as_str().to_owned();
                broker.request_approval(req, Duration::ZERO, &CancellationToken::default())
            };
            assert_eq!(cached(&workspace), ApprovalChoice::Deny);
            assert_eq!(
                cached(&sibling) == ApprovalChoice::AllowSession,
                end != "reset"
            );
        }
    }
}
