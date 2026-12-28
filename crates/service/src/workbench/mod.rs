//! The workbench the desktop window shows: the orchestrator's disposable read model of its own
//! work, and the one facade every screen, the tray and the loopback server reach it through.
//!
//! This module holds the projection, fed from the closed domain-event vocabulary and the audit
//! records, and the numbered changes it publishes; the facade over the orchestrator's owners,
//! which carries out a person's intents (runtime control, policy writes, client acts, setup
//! steps, native acts); and the records both answer with. Search is in `search`, the places the
//! workbench opens in `destination`, and the ports to the operating system and the screens, with
//! their failures, in `ports`.

mod address;
pub mod context;
mod controls;
mod destination;
mod history;
mod input;
mod live;
pub mod parts;
mod policy;
mod ports;
mod search;
pub mod setup;
#[cfg(test)]
mod surface_tests;
mod watching;
pub mod web;

pub use address::PageAddress;
#[cfg(test)]
use controls::SECURE_SCHEME;
pub use controls::{
    RuntimeSource, UpdateRefusal, UpdateView, WatchingError, WorkbenchIntentResult,
    WorkbenchRuntimeIntent,
};
pub use destination::WorkbenchDestination;
pub use history::{HistoryStep, StepHistoryState};
pub use input::{
    validate_policy_document, validate_search_query, POLICY_DOCUMENT_LIMIT, SEARCH_QUERY_LIMIT,
};
pub use live::Look;
pub use policy::{PolicyPreview, PolicyWriteError, PreviewRefusal};
pub use ports::{
    NativeActError, NotificationKind, WorkbenchError, WorkbenchEvent, WorkbenchEventSink,
    WorkbenchNativeActs, WorkbenchNotification, WorkbenchPresentationError,
    WorkbenchPresentationPort, WorkbenchQuitPort, WorkbenchTrayPort,
};
pub use search::{SearchHit, SearchKind};
pub use watching::Watching;

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::File;
use std::io::{self, BufReader};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::chromium::{PresentationActivity, RuntimeControlState};
use crate::intake::desktop::TrayModel;
use crate::intake::session::IntakeChannel;
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::agent::image::ServedImage;
use crate::audit::AuditRecord;
use crate::authority::{CapabilitySet, GovernanceFacade};
use crate::chromium::BrowserPort;
use crate::events::DomainEvent;
use crate::host::icons::IconCache;
use crate::host::{
    HarnessAction, HarnessActionResult, HarnessError, HarnessRegistry, HarnessSetupResult,
    HarnessSummary,
};
use crate::language::outcome::Observed;
use crate::language::readiness;
use crate::language::workbench::{self as words, ConnectionCounts};
use crate::session::approvals::{ApprovalBroker, ApprovalChoice, PendingApproval};
use crate::session::WorkspaceStore;
use crate::sync::lock;

const HISTORY_LIMIT: usize = 500;

/// What the projection calls after a change that can alter the live parts of the workbench.
type StatusHook = Arc<dyn Fn() + Send + Sync>;

/// Disposable workbench projection fed directly from the closed domain-event vocabulary.
#[derive(Clone, Default)]
pub struct WorkbenchProjection {
    inner: Arc<Mutex<ProjectionState>>,
    presentation: Arc<Mutex<Option<Arc<dyn WorkbenchPresentationPort>>>>,
    events: Arc<Mutex<Vec<Arc<dyn WorkbenchEventSink>>>>,
    status_hook: Arc<Mutex<Option<StatusHook>>>,
    setup: Arc<Mutex<Option<Arc<setup::SetupProgress>>>>,
    /// Held while a change takes its sequence number and reaches every sink, so every sink sees
    /// the changes in sequence order.
    delivery: Arc<Mutex<()>>,
    seq: Arc<AtomicU64>,
}

#[derive(Default)]
struct ProjectionState {
    audit_health: crate::language::audit_health::AuditHealth,
    document_coverage: VecDeque<crate::language::coverage::HumanCoverage>,
    operations: HashMap<String, OperationState>,
    history: VecDeque<HistoryItem>,
    notified: HashSet<(String, NotificationKind)>,
}

impl ProjectionState {
    /// Move one tracked operation to a new phase and describe the change for the workbench.
    fn set_phase(&mut self, invocation: &str, phase: OperationPhase) -> Option<WorkbenchChange> {
        let operation = self.operations.get_mut(invocation)?;
        operation.phase = phase;
        Some(WorkbenchChange::OperationChanged {
            operation: OperationSummary::from(&*operation),
        })
    }
}

struct OperationState {
    invocation: String,
    workspace: String,
    tool: String,
    activity: PresentationActivity,
    capabilities: CapabilitySet,
    /// When the service received the request; a row keeps it from waiting to running.
    started_at_ms: u64,
    phase: OperationPhase,
    provenance: crate::provenance::ConnectionDetails,
}

impl WorkbenchProjection {
    /// Read current persistence health independently of browser activity.
    #[must_use]
    pub fn audit_health(&self) -> crate::language::audit_health::AuditHealth {
        self.lock().audit_health.clone()
    }

    /// Publish only changed health, without notifications or changes to human runtime controls.
    pub fn audit_health_changed(&self, health: crate::language::audit_health::AuditHealth) {
        {
            let mut state = self.lock();
            if state.audit_health == health {
                return;
            }
            state.audit_health = health.clone();
        }
        self.publish(WorkbenchChange::AuditHealthChanged { health });
    }
    /// Retain bounded volatile document details exclusively for the local human surface.
    pub fn document_coverage(&self, mut details: crate::language::coverage::HumanCoverage) {
        {
            let mut state = self.lock();
            if let Some(previous) = state
                .document_coverage
                .iter()
                .find(|item| item.invocation == details.invocation)
            {
                details.coverage.include(&previous.coverage);
                details.summary = crate::language::coverage::human_summary(&details.coverage);
                details.proactive |= previous.proactive;
                for host in &previous.excluded_hosts {
                    if details.excluded_hosts.len() < 256 && !details.excluded_hosts.contains(host)
                    {
                        details.excluded_hosts.push(host.clone());
                    }
                }
            }
            state
                .document_coverage
                .retain(|item| item.invocation != details.invocation);
            state.document_coverage.push_front(details.clone());
            state.document_coverage.truncate(HISTORY_LIMIT);
        }
        self.publish(WorkbenchChange::DocumentCoverageChanged { details });
    }
    /// Restore bounded content-minimized history from the orchestrator-owned audit file.
    pub fn load_history(&self, path: &Path) -> io::Result<()> {
        let mut restored = VecDeque::new();
        let mut health = crate::language::audit_health::AuditHealth::default();
        let result = (|| {
            let file = match File::open(path) {
                Ok(file) => file,
                Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
                Err(error) => return Err(error),
            };
            let mut reader = BufReader::new(file);
            let mut last_gap = String::new();
            while let Some(line) = crate::audit::read_line(&mut reader)? {
                match line {
                    crate::audit::AuditLine::Receipt(record) => {
                        history::merge(&mut restored, &record, false);
                    }
                    crate::audit::AuditLine::Gap(gap) => {
                        // A failed sync may have written the marker before a retry wrote it again.
                        if last_gap != gap.id {
                            health.unconfirmed_receipts = health
                                .unconfirmed_receipts
                                .saturating_add(gap.unconfirmed_receipts);
                            last_gap = gap.id;
                        }
                    }
                    crate::audit::AuditLine::Unreadable => {
                        health.unreadable_entries = health.unreadable_entries.saturating_add(1);
                    }
                    crate::audit::AuditLine::Empty => {}
                }
            }
            Ok(())
        })();
        health.history_unavailable = result.is_err();
        self.lock().history = restored;
        self.audit_health_changed(health);
        result
    }

    /// Attach or replace the best-effort operating-system presentation adapter.
    pub fn attach_presentation(&self, port: Arc<dyn WorkbenchPresentationPort>) {
        *lock(&self.presentation) = Some(port);
    }

    /// Add a best-effort sequenced change-event sink. Every attached sink receives every event,
    /// in sequence order.
    pub fn attach_events(&self, sink: Arc<dyn WorkbenchEventSink>) {
        lock(&self.events).push(sink);
    }

    /// Attach the progress that every non-child audit record is shown to.
    pub fn attach_setup(&self, progress: Arc<setup::SetupProgress>) {
        *lock(&self.setup) = Some(progress);
    }

    /// The attached setup progress, when one was attached.
    #[must_use]
    pub fn setup(&self) -> Option<Arc<setup::SetupProgress>> {
        lock(&self.setup).clone()
    }

    /// Register what runs after a change that can alter the status or connections parts.
    fn set_status_hook(&self, hook: StatusHook) {
        *lock(&self.status_hook) = Some(hook);
    }

    /// Sequence number of the most recently published change.
    #[must_use]
    pub fn current_seq(&self) -> u64 {
        self.seq.load(Ordering::Acquire)
    }

    /// Number one change and deliver it to every attached sink.
    ///
    /// The sequence advances whether or not anyone listens, so a surface that attaches later can
    /// tell what it missed. A sink must not publish from inside its own delivery. Never call this
    /// while holding the projection state lock: presentation adapters are outbound boundaries and
    /// must not be reached across a domain lock.
    fn publish(&self, change: WorkbenchChange) {
        let refreshes = change.refreshes_live_parts();
        {
            let _ordered = lock(&self.delivery);
            let seq = self.seq.fetch_add(1, Ordering::AcqRel) + 1;
            let sinks = lock(&self.events).clone();
            let event = WorkbenchEvent { seq, change };
            for sink in &sinks {
                sink.publish(event.clone());
            }
        }
        if refreshes {
            let hook = lock(&self.status_hook).clone();
            if let Some(hook) = hook {
                hook();
            }
        }
    }

    /// React to one completed domain transition without affecting its authority or truth.
    pub fn react(&self, event: &DomainEvent) {
        let (notification, change) = {
            let mut state = self.lock();
            match event {
                DomainEvent::WorkWaiting {
                    invocation,
                    workspace,
                    tool,
                    activity,
                    capabilities,
                    provenance,
                    received_at_ms,
                }
                | DomainEvent::WorkStarted {
                    invocation,
                    workspace,
                    tool,
                    activity,
                    capabilities,
                    provenance,
                    received_at_ms,
                } => {
                    let operation = OperationState {
                        invocation: invocation.clone(),
                        workspace: workspace.clone(),
                        tool: tool.clone(),
                        activity: *activity,
                        capabilities: *capabilities,
                        provenance: provenance.clone(),
                        started_at_ms: *received_at_ms,
                        phase: if matches!(event, DomainEvent::WorkWaiting { .. }) {
                            OperationPhase::Waiting
                        } else {
                            OperationPhase::Running
                        },
                    };
                    let started = WorkbenchChange::OperationStarted {
                        operation: OperationSummary::from(&operation),
                    };
                    state.operations.insert(invocation.clone(), operation);
                    (None, Some(started))
                }
                DomainEvent::WorkPhaseStarted {
                    invocation,
                    activity,
                    ..
                } => {
                    let change = state.operations.get_mut(invocation).map(|operation| {
                        operation.activity = *activity;
                        WorkbenchChange::OperationChanged {
                            operation: OperationSummary::from(&*operation),
                        }
                    });
                    (None, change)
                }
                DomainEvent::HoldEntered { invocation, .. } => {
                    (None, state.set_phase(invocation, OperationPhase::Held))
                }
                DomainEvent::WorkBlocked {
                    invocation,
                    presentation,
                    ..
                } => {
                    let change = state.set_phase(invocation, OperationPhase::Blocked);
                    let notification = state
                        .notified
                        .insert((invocation.clone(), NotificationKind::Blocked))
                        .then(|| {
                            let (title, body) = words::blocked_notice(*presentation);
                            WorkbenchNotification {
                                kind: NotificationKind::Blocked,
                                title: title.into(),
                                body: body.into(),
                            }
                        });
                    (notification, change)
                }
                DomainEvent::WorkCompleted { invocation, .. } => {
                    (None, state.set_phase(invocation, OperationPhase::Completed))
                }
                DomainEvent::TabCreated { .. }
                | DomainEvent::DocumentCommitted { .. }
                | DomainEvent::TargetIndicated { .. } => (None, None),
            }
        };
        if let Some(notification) = notification {
            if let Some(port) = lock(&self.presentation).clone() {
                let _ = port.notify(notification);
            }
        }
        if let Some(change) = change {
            self.publish(change);
        }
    }

    #[cfg(test)]
    pub(crate) fn record(
        &self,
        record: &AuditRecord,
        storage: crate::language::audit_health::Storage,
    ) {
        self.record_with_provenance(record, storage, None);
    }

    pub(crate) fn record_with_provenance(
        &self,
        record: &AuditRecord,
        storage: crate::language::audit_health::Storage,
        provenance: Option<crate::provenance::ConnectionDetails>,
    ) {
        let child = record.step.is_some();
        let item = {
            let mut state = self.lock();
            let live = state.operations.contains_key(&record.invocation);
            if !child {
                state.operations.remove(&record.invocation);
                state
                    .notified
                    .retain(|(invocation, _)| invocation != &record.invocation);
            }
            history::merge_stored(&mut state.history, record, live, storage, provenance)
        };
        self.publish(if child {
            WorkbenchChange::CompositionChanged {
                record: Box::new(item),
            }
        } else {
            WorkbenchChange::OperationSettled {
                record: Box::new(item),
            }
        });
        if !child {
            let progress = lock(&self.setup).clone();
            if let Some(progress) = progress {
                progress.observe(record);
            }
        }
    }

    fn operations(&self) -> Vec<OperationSummary> {
        let state = self.lock();
        let mut operations: Vec<_> = state
            .operations
            .values()
            .map(OperationSummary::from)
            .collect();
        operations.sort_by_key(|operation| std::cmp::Reverse(operation.started_at_ms));
        operations
    }

    fn history(&self) -> Vec<HistoryItem> {
        self.lock().history.iter().rev().cloned().collect()
    }

    /// The document coverage retained for the window, newest first.
    fn coverage(&self) -> Vec<crate::language::coverage::HumanCoverage> {
        self.lock().document_coverage.iter().cloned().collect()
    }

    fn lock(&self) -> MutexGuard<'_, ProjectionState> {
        lock(&self.inner)
    }
}

/// One answer for HTTP and popup callers. Saving a rule and resuming a call are distinct.
#[derive(Clone, Copy, Debug, Default, serde::Serialize)]
pub(crate) struct ApprovalDecision {
    pub(crate) decided: bool,
    pub(crate) saved: bool,
    pub(crate) stopped: bool,
}

/// Narrow application boundary consumed by the loopback server.
#[derive(Clone)]
pub struct WorkbenchFacade {
    projection: WorkbenchProjection,
    governance: GovernanceFacade,
    diagnostics: Arc<crate::audit::diagnostics::DiagnosticsHub>,
    harnesses: HarnessRegistry,
    /// The agents' own icons, once the service attaches its cache.
    icons: Arc<OnceLock<IconCache>>,
    live: Arc<live::Live>,
    approvals: ApprovalBroker,
    web: Arc<OnceLock<WebFacts>>,
    native_acts: Arc<Mutex<Option<Arc<dyn WorkbenchNativeActs>>>>,
    quit: Arc<Mutex<Option<Arc<dyn WorkbenchQuitPort>>>>,
    policy_writes: Arc<Mutex<()>>,
    diagnostics_writes: Arc<Mutex<()>>,
}

/// What the facade knows of the loopback server that serves it.
///
/// The server never hands the facade its bearer: a surface in the service process needs the
/// address and who can watch, not the key.
#[derive(Clone, Debug)]
pub struct WebFacts {
    /// Where the workbench is served.
    pub address: web::WorkbenchAddress,
    /// The value that changes on every start of this service.
    pub instance: String,
    /// Whether other screens may watch.
    pub watching: Arc<Watching>,
}

/// Why a state-guarded client act did not happen.
#[derive(Debug, Error)]
pub enum HarnessActError {
    /// The client is not in the state the caller saw.
    #[error("the client changed since the caller saw it")]
    Stale,
    /// The registry refused the act.
    #[error(transparent)]
    Failed(#[from] HarnessError),
}

impl WorkbenchFacade {
    /// Construct the facade over existing orchestrator owners.
    #[must_use]
    pub fn new(
        projection: WorkbenchProjection,
        workspaces: WorkspaceStore,
        governance: GovernanceFacade,
        browser: Arc<dyn BrowserPort>,
        diagnostics: Arc<crate::audit::diagnostics::DiagnosticsHub>,
    ) -> Self {
        let web: Arc<OnceLock<WebFacts>> = Arc::default();
        let harnesses = HarnessRegistry::discover();
        let approvals = workspaces.approvals().clone();
        let live = live::Live::new(
            &projection,
            workspaces,
            governance.clone(),
            browser,
            Arc::clone(&diagnostics),
            Arc::clone(&web),
            harnesses.clone(),
        );
        Self {
            projection,
            governance,
            diagnostics,
            harnesses,
            icons: Arc::default(),
            live,
            approvals,
            web,
            native_acts: Arc::default(),
            quit: Arc::default(),
            policy_writes: Arc::default(),
            diagnostics_writes: Arc::default(),
        }
    }

    /// The same facade over a client registry that never touches this user's clients.
    #[cfg(test)]
    pub(crate) fn with_harnesses(mut self, harnesses: HarnessRegistry) -> Self {
        self.live.use_harnesses(harnesses.clone());
        self.harnesses = harnesses;
        self
    }

    /// The same facade over installed browsers the no-browser line reads from a fake, for tests
    /// that must not read this computer's.
    #[cfg(test)]
    pub(crate) fn with_installed_browsers(
        self,
        candidates: Vec<crate::chromium::recovery::RecoveryCandidate>,
    ) -> Self {
        self.live.use_installed_browsers(candidates);
        self
    }

    /// The same facade over a computer the setup part reads from a fake, for tests that must not
    /// read this one.
    #[cfg(test)]
    pub(crate) fn with_setup_machine(self, machine: Arc<dyn setup::SetupMachine>) -> Self {
        self.live.use_machine(machine);
        self
    }

    /// Record where the loopback server serves this workbench. The first call wins.
    pub fn attach_web(&self, facts: WebFacts) {
        let _ = self.web.set(facts);
    }

    /// The address the workbench is served at, once a server is up.
    #[must_use]
    #[cfg(test)]
    pub fn web_address(&self) -> Option<web::WorkbenchAddress> {
        self.web.get().map(|facts| facts.address.clone())
    }

    /// The body of GET /api/context for the given context, built from what the server reported.
    #[must_use]
    pub fn context_document(&self, context: context::WebContext) -> serde_json::Value {
        let instance = self.web.get().map_or("", |facts| facts.instance.as_str());
        context::context_document(context, self.watching(), instance)
    }

    /// What is connected to the service right now, counted the light way.
    #[must_use]
    pub fn connection_counts(&self) -> ConnectionCounts {
        self.live.connection_counts()
    }

    /// Attach the best-effort operating-system presentation adapter.
    pub fn attach_presentation(&self, port: Arc<dyn WorkbenchPresentationPort>) {
        self.projection.attach_presentation(port);
    }

    /// Attach the setup progress that watches the service's audit records for the first agent
    /// request that reaches a browser. When setup completes, every screen is told over the stream.
    pub fn attach_setup(&self, progress: Arc<setup::SetupProgress>) {
        let live = Arc::downgrade(&self.live);
        progress.on_complete(move || {
            if let Some(live) = live.upgrade() {
                live.setup_changed();
            }
        });
        self.projection.attach_setup(progress);
    }

    /// The attached setup progress, when one was attached.
    #[must_use]
    pub fn setup(&self) -> Option<Arc<setup::SetupProgress>> {
        self.projection.setup()
    }

    /// Where a request to show Ghostlight opens the window: at the setup view while setup is
    /// incomplete, and otherwise where the window last was.
    #[must_use]
    pub fn show_address(&self) -> Option<PageAddress> {
        self.setup()
            .filter(|progress| !progress.is_complete())
            .map(|_| PageAddress::Setup)
    }

    /// Attach the cache of the agents' own icons, which the window serves, and look for them in
    /// the background. The first call wins.
    ///
    /// The copies the cache already holds are shown at once; each look that changes an icon tells
    /// every screen, so the agents' symbols follow without a reload.
    pub fn attach_icons(&self, cache: IconCache) {
        if self.icons.set(cache).is_ok() {
            self.icons_changed();
            self.refresh_icons();
        }
    }

    /// The image the window serves for the catalog agent `agent_id` now: its app's own icon when
    /// the attached cache holds one, else its monogram ([`crate::agent::image::served`]); none for
    /// an id outside the catalog.
    #[must_use]
    pub fn agent_image(&self, agent_id: &str) -> Option<ServedImage> {
        crate::agent::image::served(agent_id, self.icons.get())
    }

    /// Look for the agents' icons again in the background, off every request.
    fn refresh_icons(&self) {
        if let Some(cache) = self.icons.get() {
            let facade = self.clone();
            cache.refresh_in_background(move || facade.icons_changed());
        }
    }

    /// Tell every screen that an agent's icon changed: each cached roster row is given its
    /// agent's symbol again, without reading any client's configuration, and the look at the
    /// service that follows carries the sessions' agents.
    fn icons_changed(&self) {
        self.integrations_changed(&self.harnesses.resymbol());
    }

    /// Attach what is told of the tray each time a look at the service finds it changed.
    pub fn attach_tray(&self, port: Arc<dyn WorkbenchTrayPort>) {
        self.live.attach_tray(port);
    }

    /// The tray as the service describes it right now.
    #[must_use]
    pub fn tray_model(&self) -> TrayModel {
        self.live.tray_model()
    }

    /// Add a best-effort sequenced change-event sink used by a live presentation surface. Every
    /// attached sink receives every event, in order.
    pub fn attach_events(&self, sink: Arc<dyn WorkbenchEventSink>) {
        self.projection.attach_events(sink);
    }

    pub(super) fn attach_sse_probe(&self, probe: live::SseProbe) {
        self.live.attach_sse_probe(probe);
    }

    pub(super) fn attach_control_sse_probe(&self, probe: live::SseProbe) {
        self.live.attach_control_sse_probe(probe);
    }

    /// The broker must not keep its own workbench graph alive through the listener probe.
    pub fn control_ui_probe(&self) -> impl Fn() -> bool + Send + Sync + 'static {
        let live = Arc::downgrade(&self.live);
        move || live.upgrade().is_some_and(|live| live.has_control_ui())
    }

    /// Pending step-up approvals currently waiting on a human choice.
    #[must_use]
    pub fn pending_approvals(&self) -> Vec<PendingApproval> {
        self.approvals.pending()
    }

    /// Record a human decision for a pending step-up approval prompt, persisting an exact-host
    /// user policy grant first when `choice` is [`ApprovalChoice::AlwaysAllow`].
    pub fn decide_approval(&self, id: &str, choice: ApprovalChoice) -> bool {
        self.decide_approval_checked(id, choice)
            .is_ok_and(|outcome| outcome.decided)
    }

    pub(crate) fn can_lend(&self, url: &str) -> bool {
        self.governance.can_lend(url)
    }

    /// Record a human decision for a pending step-up approval prompt, returning a human-plain
    /// refusal reason when an `AlwaysAllow` policy write cannot be completed.
    pub(crate) fn decide_approval_checked(
        &self,
        id: &str,
        choice: ApprovalChoice,
    ) -> Result<ApprovalDecision, String> {
        if choice != ApprovalChoice::AlwaysAllow {
            return Ok(ApprovalDecision {
                decided: self.approvals.resolve(id, choice),
                ..ApprovalDecision::default()
            });
        }
        let Some(reservation) = self.approvals.reserve(id)? else {
            return Ok(ApprovalDecision::default());
        };
        {
            let _writing = lock(&self.policy_writes);
            let request = &reservation.request;
            let caps: CapabilitySet = request.capabilities.iter().copied().collect();
            self.governance
                .grant_user_host_capabilities(&request.host, caps)
                .map_err(|error| error.to_string())?;
        }
        let resumed = reservation.committed();
        self.live.policy_changed();
        Ok(ApprovalDecision {
            decided: true,
            saved: true,
            stopped: !resumed,
        })
    }

    /// Sequence number of the most recently published change.
    #[must_use]
    pub fn current_seq(&self) -> u64 {
        self.projection.current_seq()
    }

    /// Publish the status and connections parts if they differ from the ones last published.
    ///
    /// Call it after anything that may have changed who is connected or what is working. It never
    /// waits and is safe from any thread.
    pub fn refresh_live_parts(&self) {
        self.live.refresh();
    }

    /// Call it after the authority has been checked again: publish the live parts, and a policy
    /// hint when the published authority is not the one last announced.
    pub fn authority_refreshed(&self) {
        self.live.refresh();
        self.live.authority_refreshed();
    }

    /// The one aggregate answer alone, without the rest of a look: no history is read and an
    /// unfinished setup does not read this computer.
    #[must_use]
    pub fn readiness(&self) -> ReadinessSummary {
        self.live.gather().readiness
    }

    /// One read of the workbench: the sequence it reflects and one gather, from which each part a
    /// screen asks for is built when asked ([`Look`]).
    #[must_use]
    pub fn look(&self) -> Look<'_> {
        self.live.look()
    }

    /// The setup part, as the window sees it.
    ///
    /// An unfinished setup reads this computer (the native-host report and the browser profiles),
    /// so only a request for this part pays for those reads.
    #[must_use]
    pub fn setup_view(&self) -> crate::language::setup::SetupView {
        self.live.setup(&self.live.gather())
    }

    /// Carry out one step of the setup view that starts a browser, and answer the setup part as it
    /// is now.
    ///
    /// The step is checked against what this computer shows now, not against what the window drew:
    /// the browser must be installed and a profile must be one the profile scan returns. Nothing is
    /// started while the session is ending. The service keeps no pending state; the page words what
    /// it is waiting for.
    pub fn setup_act(
        &self,
        action: &crate::language::setup::SetupAction,
    ) -> Result<crate::language::setup::SetupView, WorkbenchError> {
        self.live.perform_setup_act(action)?;
        Ok(self.setup_view())
    }

    /// Re-check supported development harnesses without changing their configuration, and look
    /// for the agents' icons again in the background.
    pub fn refresh_harnesses(&self) -> Result<Vec<HarnessSummary>, HarnessError> {
        let summaries = self.harnesses.refresh()?;
        self.integrations_changed(&summaries);
        self.refresh_icons();
        Ok(summaries)
    }

    /// Tell every screen that the roster of clients was looked at again, with its tag. The setup
    /// part lists the same clients, so it is looked at again too.
    fn integrations_changed(&self, summaries: &[HarnessSummary]) {
        self.projection.publish(WorkbenchChange::PartChanged {
            part: parts::HintedPart::Integrations,
            etag: parts::json_etag(&summaries),
        });
        self.live.setup_changed();
    }

    /// Tell every screen that an act changed the roster of clients.
    fn roster_changed(&self) {
        self.integrations_changed(&self.harnesses.summaries());
    }

    /// The last complete check of the supported clients, without scanning again.
    #[must_use]
    pub fn cached_harnesses(&self) -> Vec<HarnessSummary> {
        self.harnesses.summaries()
    }

    /// Apply one client act only if the client is still in the state the caller drew.
    ///
    /// The expected state is its wire token, for example installed.
    pub fn manage_harness_expecting(
        &self,
        id: &str,
        action: HarnessAction,
        expected_state: &str,
    ) -> Result<HarnessActionResult, HarnessActError> {
        let current = self
            .harnesses
            .summaries()
            .into_iter()
            .find(|summary| summary.id == id)
            .map(|summary| serde_json::to_value(summary.state));
        if !matches!(current, Some(Ok(state)) if state == expected_state) {
            return Err(HarnessActError::Stale);
        }
        let result = self.harnesses.apply(id, action)?;
        self.roster_changed();
        Ok(result)
    }

    /// Set up and update every detected harness target Ghostlight can change safely.
    pub fn setup_detected_harnesses(&self) -> Result<HarnessSetupResult, HarnessError> {
        let result = self.harnesses.setup_detected()?;
        self.roster_changed();
        Ok(result)
    }

    /// Validate and remember one user-located harness executable or configuration.
    pub fn locate_harness(
        &self,
        id: &str,
        path: &Path,
    ) -> Result<HarnessActionResult, HarnessError> {
        let result = self.harnesses.locate(id, path)?;
        self.roster_changed();
        Ok(result)
    }
}

/// Closed vocabulary of workbench changes worth rendering without a full snapshot.
///
/// Operation lifetime is per-item because it drives live presentation. Collections that change
/// rarely stay snapshot-owned rather than growing a second authority here.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WorkbenchChange {
    /// Saving health changed independently of browser execution.
    AuditHealthChanged {
        health: crate::language::audit_health::AuditHealth,
    },
    /// Volatile document details available only to the local human.
    DocumentCoverageChanged {
        details: crate::language::coverage::HumanCoverage,
    },
    /// One operation entered the live set.
    OperationStarted {
        /// The newly tracked operation.
        operation: OperationSummary,
    },
    /// One live operation changed activity or phase.
    OperationChanged {
        /// The operation in its current state.
        operation: OperationSummary,
    },
    /// One operation reached its terminal record and left the live set.
    OperationSettled {
        /// The content-minimized completion record.
        ///
        /// Boxed because a settled record carries far more than a live one, and every other
        /// variant would otherwise be padded to its size for the whole life of the channel. The
        /// published JSON is unchanged: a box serializes as the value it holds.
        record: Box<HistoryItem>,
    },
    /// A child receipt updated an existing composition without settling its parent.
    CompositionChanged { record: Box<HistoryItem> },
    /// Authoritative runtime control state changed.
    RuntimeChanged {
        /// The new runtime control state.
        runtime_state: RuntimeControlState,
    },
    /// The status part differs from the one last published.
    StatusChanged {
        /// The whole part, which replaces the one a surface holds.
        status: parts::StatusPart,
    },
    /// The connections part differs from the one last published.
    ConnectionsChanged {
        /// The whole part, which replaces the one a surface holds.
        connections: parts::ConnectionsPart,
    },
    /// The controls part differs from the one last published.
    ControlsChanged {
        /// The whole part as the window sees it, which replaces the one a surface holds. Each
        /// context is shown its own form when the change is projected. Boxed because the part is
        /// far larger than most changes, and the published JSON is unchanged.
        controls: Box<parts::ControlsPart>,
    },
    /// A part that is read on demand changed: read it again if you show it.
    ///
    /// The tag lets a surface skip a change it has already read.
    PartChanged {
        /// Which part changed.
        part: parts::HintedPart,
        /// The tag of the part now.
        etag: String,
    },
}

impl WorkbenchChange {
    /// Whether this change can alter what the status and connections parts say.
    ///
    /// The two changes that carry those parts are not among them: a refresh never causes one.
    const fn refreshes_live_parts(&self) -> bool {
        matches!(
            self,
            Self::AuditHealthChanged { .. }
                | Self::OperationStarted { .. }
                | Self::OperationChanged { .. }
                | Self::OperationSettled { .. }
        )
    }
}

/// Current service facts.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct ServiceSummary {
    /// Product version.
    pub version: String,
    /// Process-local service start time.
    pub started_at_ms: u64,
    /// Authoritative runtime control state.
    pub runtime_state: RuntimeControlState,
}

/// The aggregate answer plus the words for it, authored once by the orchestrator.
///
/// The surface renders these fields. It does not decide which state holds, and it does not author
/// the word: a window that invents its own readiness vocabulary is a second source of truth about
/// the one thing that must have exactly one.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ReadinessSummary {
    /// The closed state.
    pub state: readiness::Readiness,
    /// The word to show.
    pub word: String,
    /// One sentence explaining the word.
    pub detail: String,
    /// Presentation tone, so the surface styles without classifying.
    pub tone: String,
    /// Whether the front door should offer runtime control here.
    ///
    /// Runtime control is this authority's own state, so a reachable authority always offers it,
    /// with or without a connected browser.
    pub invites_control: bool,
}

impl ReadinessSummary {
    /// Resolve the answer and carry its words.
    #[must_use]
    pub fn resolve(facts: &readiness::ReadinessFacts<'_>) -> Self {
        let state = readiness::resolve(facts);
        Self {
            state,
            word: state.word().to_owned(),
            detail: readiness::explain(state, facts),
            tone: state.tone().to_owned(),
            invites_control: state.invites_control(),
        }
    }
}

/// One admitted MCP session.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct SessionSummary {
    /// Opaque workspace identity.
    pub id: String,
    /// The agent of the connection that opened the session, wherever the window names the
    /// session. A later connection renames nothing.
    pub agent: crate::agent::Agent,
    /// Each current connection has its own observations and reported application.
    pub connections: Vec<crate::provenance::ConnectionDetails>,
    /// The intake of the connection that opened the session, so live work can be attributed
    /// before it settles.
    pub channel: IntakeChannel,
    /// Controlled tab count.
    pub tab_count: usize,
    /// How many of the session's operations are running now. Work waiting its turn or held by a
    /// pause is not counted: only running work is shown as working.
    pub running_operations: usize,
    /// Persistent browser family or product name this session's workspace is pinned to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser: Option<String>,
}

/// One current orchestrator operation.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct OperationSummary {
    /// Opaque invocation identity.
    pub invocation: String,
    /// Owning workspace identity.
    pub workspace: String,
    /// Catalog tool name.
    pub tool: String,
    /// What the work is doing, in the words the page caption shows for its activity
    /// ([`crate::language::presentation::activity_label`]), or that it waits for earlier browser
    /// work ([`crate::language::outcome::WAITING_FOR_WORK`]).
    pub activity: String,
    /// The closed activity code, the key for what the window draws for the work. Unlike
    /// [`Self::activity`] it stays the activity's own through a reworded label and while the
    /// work waits, so a glyph keyed on it follows the activity.
    pub activity_code: PresentationActivity,
    /// Compact label for the complete governed requirement set.
    pub capability: String,
    /// Local start time.
    pub started_at_ms: Option<u64>,
    /// Current semantic phase.
    pub phase: OperationPhase,
    /// Evidence captured for this operation at intake.
    pub provenance: Option<crate::provenance::ConnectionDetails>,
    /// The operation's agent, as its connection details name it
    /// ([`crate::provenance::ConnectionDetails::agent`]); the unknown agent when it kept none.
    pub agent: crate::agent::Agent,
}

impl From<&OperationState> for OperationSummary {
    fn from(value: &OperationState) -> Self {
        Self {
            invocation: value.invocation.clone(),
            workspace: value.workspace.clone(),
            tool: value.tool.clone(),
            activity: if value.phase == OperationPhase::Waiting {
                crate::language::outcome::WAITING_FOR_WORK.into()
            } else {
                crate::language::presentation::activity_label(value.activity).into()
            },
            activity_code: value.activity,
            capability: value.capabilities.label(),
            started_at_ms: Some(value.started_at_ms),
            phase: value.phase,
            agent: value.provenance.agent.clone(),
            provenance: Some(value.provenance.clone()),
        }
    }
}

/// Closed current-operation phases.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OperationPhase {
    /// Admitted work is waiting within its original deadline.
    Waiting,
    /// Work is active.
    Running,
    /// Runtime governance held work.
    Held,
    /// Work terminated as blocked before its audit projection arrived.
    Blocked,
    /// Work completed before its audit projection arrived.
    Completed,
}

impl OperationPhase {
    /// The word the search palette says for where the work stands.
    const fn word(self) -> &'static str {
        match self {
            Self::Waiting => words::SEARCH_WAITING,
            Self::Running => words::SEARCH_RUNNING,
            Self::Held => words::SEARCH_HELD,
            Self::Blocked => words::SEARCH_BLOCKED,
            Self::Completed => words::SEARCH_FINISHED,
        }
    }
}

/// One connected browser adapter.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct BrowserInstanceSummary {
    /// Persistent opaque adapter installation identity.
    pub id: String,
    /// User-facing browser family supported by the current adapter contract.
    pub family: String,
    /// Adapter version if supplied by the connection.
    pub adapter_version: Option<String>,
    /// Current connection state.
    pub connected: bool,
    /// The tabs the sessions working in this browser control, together.
    pub tab_count: usize,
}

/// One content-minimized terminal history record.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct HistoryItem {
    /// Storage confirmation is separate from execution and receipt presence.
    pub storage: crate::language::audit_health::Storage,
    /// Authored human explanation for unconfirmed storage.
    pub storage_detail: String,
    /// Completion time.
    pub timestamp_ms: u64,
    /// Opaque invocation identity.
    pub invocation: String,
    /// Opaque workspace identity.
    pub workspace: String,
    /// Catalog tool name.
    pub tool: String,
    /// Requested capability.
    pub capability: String,
    /// The exact independent requirement set, kept so a policy preview can decide this record
    /// again offline rather than parsing its own label back.
    #[serde(skip)]
    pub requirements: CapabilitySet,
    /// Whether authority admitted the final boundary.
    pub allowed: bool,
    /// Stable reason code.
    pub reason: String,
    /// Tighten-only tier that supplied the deciding rule, when policy decided this.
    pub policy_tier: Option<String>,
    /// Authored rule that supplied the decision, when policy decided this.
    pub grant_id: Option<String>,
    /// Deterministic denial handle, so a refusal in the window and a line in audit are the same
    /// event to whoever has to ask about it.
    pub denial_id: Option<String>,
    /// Terminal status.
    pub status: String,
    /// What the call came to, decided once from the typed record
    /// ([`crate::language::history::OutcomeClass::recorded`]). The window draws the row from it
    /// and never from `allowed` and `status`.
    pub outcome: crate::language::history::OutcomeClass,
    /// Effect class.
    pub effect: String,
    /// Ghostlight-authored sentence naming what happened, as a person reads it: the record's
    /// summary, or the person's words for one that speaks to the model
    /// ([`crate::language::history::for_the_person`]).
    pub summary: String,
    /// How long the work took, in milliseconds.
    pub duration_ms: u64,
    /// What the action did, as stated by the orchestrator's outcome language.
    pub observed: Observed,
    /// Which intake the work arrived on, when the workspace was still known.
    pub channel: Option<IntakeChannel>,
    /// Original connection evidence; claimed names are retained only in bounded live history.
    pub provenance: Option<crate::provenance::ConnectionDetails>,
    /// The work's agent, as its connection details name it
    /// ([`crate::provenance::ConnectionDetails::agent`]); the unknown agent when it kept none.
    pub agent: crate::agent::Agent,
    /// Persistent browser family or product name that performed this work.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser: Option<String>,
    /// Whether a terminal parent/direct receipt was recorded.
    pub complete: bool,
    /// The same safe composition account retained in audit.
    pub composition: Option<crate::language::composition::CompositionProgress>,
    /// One bounded level of step detail; missing records stay explicit.
    pub steps: Vec<HistoryStep>,
    /// Actual authority evidence, never reconstructed using current policy.
    pub permissions: crate::authority::evidence::PermissionTrace,
    /// Language-owned explanations for the captured checks.
    pub permission_explanations: Vec<String>,
}

impl From<AuditRecord> for HistoryItem {
    fn from(value: AuditRecord) -> Self {
        let outcome = crate::language::history::OutcomeClass::recorded(&value);
        let provenance = value
            .provenance
            .as_ref()
            .map(|evidence| evidence.details())
            .or_else(|| {
                value
                    .channel
                    .map(|channel| crate::provenance::Attribution::legacy(channel).details())
            });
        let requirements = value.capabilities;
        let capability = requirements.label();
        // A record that kept no channel arrived on the default one: an undeclared channel is MCP.
        let channel = value
            .channel
            .or_else(|| provenance.as_ref().map(|details| details.channel))
            .unwrap_or_default();
        let tier = value.policy_tier.as_deref();
        let permission_explanations = value
            .permissions
            .checks
            .iter()
            .map(|check| crate::language::history::permission(check, channel, tier))
            .collect();
        let summary = crate::language::history::for_the_person(
            &value.summary,
            value.reason,
            value.refusal_facts.as_ref(),
            channel,
            tier,
        )
        .unwrap_or(value.summary);
        Self {
            storage: crate::language::audit_health::Storage::Saved,
            storage_detail: if value.unconfirmed_history_steps > 0 {
                crate::language::audit_health::CHILDREN_UNSAVED.into()
            } else {
                String::new()
            },
            complete: true,
            composition: value.composition,
            steps: vec![],
            permissions: value.permissions,
            permission_explanations,
            requirements,
            timestamp_ms: value.timestamp_ms,
            invocation: value.invocation,
            workspace: value.workspace,
            tool: value.tool,
            capability,
            allowed: value.allowed,
            reason: value.reason.as_str().into(),
            policy_tier: value.policy_tier,
            grant_id: value.grant_id,
            denial_id: value.denial_id,
            status: value.status,
            outcome,
            effect: value.effect,
            summary,
            duration_ms: value.duration_ms,
            observed: value.observed,
            channel: value.channel,
            agent: provenance
                .as_ref()
                .map_or_else(crate::agent::Agent::unknown, |details| {
                    details.agent.clone()
                }),
            provenance,
            browser: value.browser,
        }
    }
}

/// One local checkup result.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct DiagnosticItem {
    /// Stable diagnostic identity.
    pub id: DiagnosticId,
    /// Fixed label.
    pub label: String,
    /// Current severity.
    pub severity: DiagnosticSeverity,
    /// Fixed content-free explanation.
    pub detail: String,
}

impl DiagnosticItem {
    fn passing(id: DiagnosticId, label: &str, detail: &str) -> Self {
        Self::new(id, label, DiagnosticSeverity::Passing, detail)
    }

    fn warning(id: DiagnosticId, label: &str, detail: &str) -> Self {
        Self::new(id, label, DiagnosticSeverity::Warning, detail)
    }

    fn failing(id: DiagnosticId, label: &str, detail: &str) -> Self {
        Self::new(id, label, DiagnosticSeverity::Failing, detail)
    }

    fn new(id: DiagnosticId, label: &str, severity: DiagnosticSeverity, detail: &str) -> Self {
        Self {
            id,
            label: label.into(),
            severity,
            detail: detail.into(),
        }
    }
}

/// The Status page's checks, by the id the page and a search hit carry. [`Self::as_str`] is the
/// one spelling of each, so the snapshot and a search hit name a check the same way.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DiagnosticId {
    /// The service itself.
    Service,
    /// The browser connection, or how a browser starts when asked.
    Browser,
    /// The rules in force.
    Authority,
    /// The history's saving.
    Audit,
}

impl DiagnosticId {
    /// The id as it crosses to the page.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Service => "service",
            Self::Browser => "browser",
            Self::Authority => "authority",
            Self::Audit => "audit",
        }
    }
}

impl Serialize for DiagnosticId {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

/// Closed diagnostic severities.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticSeverity {
    /// Healthy.
    Passing,
    /// Usable with something awaiting attention.
    Warning,
    /// Fail-closed or unavailable.
    Failing,
}

fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| {
            u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
        })
}

#[cfg(test)]
mod tests;
