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

    /// Request interactive step-up confirmation, blocking until resolved, cancelled, or timed out.
    ///
    /// Returns [`ApprovalChoice::AllowSession`] immediately without blocking if an unexpired
    /// session grant matches `(workspace, host, capability_mask, is_credential)`. Fails closed with
    /// [`ApprovalChoice::Deny`] immediately when no interactive listener is attached.
    pub fn request_approval(
        &self,
        req: ApprovalRequest,
        timeout: Duration,
        cancelled: &dyn Fn() -> bool,
    ) -> ApprovalChoice {
        if cancelled() {
            return ApprovalChoice::Deny;
        }

        let capability_mask = capability_mask(&req.capabilities);
        let key = SessionGrantKey {
            workspace: req.workspace.clone(),
            host: req.host.clone(),
            capability_mask,
            is_credential: req.is_credential,
        };

        let mut state = lock(&self.inner.state);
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

        if !self.has_interactive_listener() || timeout.is_zero() {
            return ApprovalChoice::Deny;
        }

        let id = ApprovalId::new();
        let created_at_ms = unix_now_ms();
        let timeout_ms = u64::try_from(timeout.as_millis()).unwrap_or(u64::MAX);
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
        });
        drop(state);
        self.notify_change();

        let deadline = now_instant + timeout;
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
                    return choice;
                }
                if !self.has_interactive_listener() || cancelled() {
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

    /// Resolve a pending approval by id. Returns `false` if no matching pending request exists.
    pub fn resolve(&self, id: &str, choice: ApprovalChoice) -> bool {
        let mut state = lock(&self.inner.state);
        let Some(pos) = state
            .pending
            .iter()
            .position(|entry| entry.approval.id.as_str() == id && entry.choice.is_none())
        else {
            return false;
        };
        if choice == ApprovalChoice::AlwaysAllow
            && (!state.pending[pos].approval.can_always_allow
                || state.pending[pos].approval.is_credential)
        {
            return false;
        }
        let key = state.pending[pos].key.clone();
        state.pending[pos].choice = Some(choice);
        if matches!(
            choice,
            ApprovalChoice::AllowSession | ApprovalChoice::AlwaysAllow
        ) {
            state
                .session_grants
                .insert(key, Instant::now() + SESSION_APPROVAL_TTL);
        }
        self.inner.changed.notify_all();
        drop(state);
        self.notify_change();
        true
    }

    /// Look up one currently waiting, unexpired approval request by id.
    #[must_use]
    pub fn pending_by_id(&self, id: &str) -> Option<PendingApproval> {
        let now_ms = unix_now_ms();
        let state = lock(&self.inner.state);
        state
            .pending
            .iter()
            .find(|entry| {
                entry.approval.id.as_str() == id
                    && entry.choice.is_none()
                    && entry.approval.expires_at_ms > now_ms
            })
            .map(|entry| entry.approval.clone())
    }

    /// Alias for [`Self::resolve`] used by workbench and IPC callers.
    pub fn decide(&self, id: &str, choice: ApprovalChoice) -> bool {
        self.resolve(id, choice)
    }

    /// Return all currently waiting, unexpired approval requests.
    #[must_use]
    pub fn pending(&self) -> Vec<PendingApproval> {
        let now_ms = unix_now_ms();
        let state = lock(&self.inner.state);
        state
            .pending
            .iter()
            .filter(|entry| entry.choice.is_none() && entry.approval.expires_at_ms > now_ms)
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
            broker.request_approval(sample_request(false), Duration::from_secs(5), &|| false),
            ApprovalChoice::Deny
        );
        assert!(broker.pending().is_empty());

        // 2. AllowOnce permits once without caching.
        broker.set_ui_attached(true);
        let worker_broker = broker.clone();
        let waiter = std::thread::spawn(move || {
            worker_broker.request_approval(sample_request(false), Duration::from_secs(5), &|| false)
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
            worker_broker.request_approval(sample_request(false), Duration::from_secs(5), &|| false)
        });
        let item = wait_for_pending(&broker);
        assert!(broker.resolve(item.id.as_str(), ApprovalChoice::AllowSession));
        assert_eq!(waiter.join().unwrap(), ApprovalChoice::AllowSession);
        assert!(broker.pending().is_empty());

        // Cached AllowSession returns immediately without blocking even with UI detached.
        broker.set_ui_attached(false);
        assert_eq!(
            broker.request_approval(sample_request(false), Duration::from_secs(5), &|| false),
            ApprovalChoice::AllowSession
        );
        // Credential request has a distinct key and still fails closed when unattended.
        assert_eq!(
            broker.request_approval(sample_request(true), Duration::from_secs(5), &|| false),
            ApprovalChoice::Deny
        );

        // 4. Timeout denies and cleans up pending entry.
        broker.set_ui_attached(true);
        assert_eq!(
            broker.request_approval(sample_request(true), Duration::from_millis(25), &|| false),
            ApprovalChoice::Deny
        );
        assert!(broker.pending().is_empty());

        // 5. Cancellation wakes and denies cleanly, removing the pending entry.
        let cancelled = Arc::new(AtomicBool::new(false));
        let worker_cancelled = Arc::clone(&cancelled);
        let worker_broker = broker.clone();
        let waiter = std::thread::spawn(move || {
            worker_broker.request_approval(sample_request(true), Duration::from_secs(5), &|| {
                worker_cancelled.load(Ordering::Acquire)
            })
        });
        let _ = wait_for_pending(&broker);
        cancelled.store(true, Ordering::Release);
        assert_eq!(waiter.join().unwrap(), ApprovalChoice::Deny);
        assert!(broker.pending().is_empty());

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
                    worker.request_approval(req, Duration::from_secs(5), &|| false)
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
                broker.request_approval(req, Duration::ZERO, &|| false)
            };
            assert_eq!(cached(&workspace), ApprovalChoice::Deny);
            assert_eq!(
                cached(&sibling) == ApprovalChoice::AllowSession,
                end != "reset"
            );
        }
    }
}
