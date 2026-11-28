//! One serialized audit writer, bounded recovery, and truthful live history projection.

pub mod diagnostics;

use std::io::{self, BufRead, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use ghostlight_relay::private;
use serde::{Deserialize, Serialize};

use crate::authority::{evidence, AuthoritySnapshot, CapabilitySet, Decision, ReasonCode};
use crate::intake::session::IntakeChannel;
use crate::language::audit::{AuditProjection, AuditRefusal};
use crate::language::audit_health::{AuditHealth, Storage, StorageFailure};
use crate::language::history::StepReceipt;
use crate::language::outcome::{Observed, Outcome};
use crate::provenance::Attribution;
use crate::sync::lock;
use crate::work::result::{Effect, UnexecutedStatus};
use crate::workbench::WorkbenchProjection;

/// A failed destination receives at most one recovery attempt per interval.
pub const RECOVERY_INTERVAL: Duration = Duration::from_secs(5);
/// The parser never allocates an unbounded buffer for a damaged historical line.
const MAX_ENTRY_BYTES: u64 = 1024 * 1024;

/// Content-free record of unconfirmed storage, never a replacement receipt.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct AuditGap {
    pub id: String,
    pub started_at_ms: u64,
    pub recovered_at_ms: u64,
    pub unconfirmed_receipts: u64,
}

#[derive(Serialize, Deserialize)]
struct GapEntry {
    audit_gap: AuditGap,
}

/// A content-minimized audit record produced after a terminal outcome.
///
/// The line is frozen at version 2. A reader ignores fields it does not know and never writes
/// them back. This is a persistence reader, never an authority or command input (ADR-0163).
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct AuditRecord {
    /// Child receipts whose storage could not be confirmed.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub unconfirmed_history_steps: u32,
    /// Closed document coverage facts, excluding human-only embedded host names.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coverage: Option<crate::language::coverage::Coverage>,
    /// Wall-clock time in Unix milliseconds.
    pub timestamp_ms: u64,
    /// Opaque invocation handle.
    pub invocation: String,
    /// Opaque workspace handle.
    pub workspace: String,
    /// Exact catalog tool name.
    pub tool: String,
    /// Complete independent RAWX requirement set.
    #[serde(default)]
    pub capabilities: CapabilitySet,
    /// Opaque immutable authority version.
    pub authority: String,
    /// Monotonic signed managed-policy publish sequence, when managed authority was active.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub policy_seq: Option<u64>,
    /// Whether final-boundary authority admitted the work.
    pub allowed: bool,
    /// Stable reason code.
    pub reason: ReasonCode,
    /// Stable authored rule when policy made this decision.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub policy_rule: Option<String>,
    /// Stable content-free correlation handle for an authored denial.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub denial_id: Option<String>,
    /// Tighten-only tier that supplied the deciding rule.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub policy_tier: Option<String>,
    /// Stable grant id that supplied the deciding rule.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grant_id: Option<String>,
    /// Terminal status vocabulary.
    pub status: String,
    /// Terminal effect class.
    pub effect: String,
    /// Ghostlight-authored sentence naming what happened, with an optional governed target name.
    #[serde(default)]
    pub summary: String,
    /// Closed language-authored failure metadata. Facts this release does not know are dropped on read.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::language::audit::read_refusal"
    )]
    pub refusal_facts: Option<AuditRefusal>,
    /// Payload-free counts and recovery cause for a flow or sequence.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub composition: Option<crate::language::composition::CompositionProgress>,
    /// Child correlation; absence identifies a direct operation or parent aggregate.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step: Option<crate::language::history::StepReceipt>,
    /// Canonical child tools, without caller-supplied labels or arguments.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub composition_tools: Vec<String>,
    /// Evidence from actual permission evaluations under this invocation's snapshot.
    #[serde(default)]
    pub permissions: evidence::PermissionTrace,
    /// How long the invocation took, from decode to terminal outcome.
    ///
    /// For a navigation this is the time to a governed, settled landing.
    #[serde(default)]
    pub duration_ms: u64,
    /// What the action did, merged from browser-seam landing facts and outcome measurements.
    #[serde(default)]
    pub observed: Observed,
    /// Which intake the work arrived on. Attribution, and the one fact a policy's channel switch
    /// decides by (ADR-0202 Decision 22a).
    ///
    /// Absent when the workspace was already gone by the time the record was written.
    #[serde(default)]
    pub channel: Option<IntakeChannel>,
    /// Bounded original-connection evidence. A client's claimed label never enters this durable
    /// type; only the catalog agent it names does ([`crate::provenance::Attribution::claimed_agent`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provenance: Option<crate::provenance::Attribution>,
    /// Product name, or family when it reports none, of the browser that received this work's
    /// commands. Absent when no browser received any: a call refused or finished before dispatch,
    /// or one that needed no browser.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser: Option<String>,
    /// The install-local, random id of the browser that received this work's commands, so two
    /// profiles of one browser are two browsers in the record (ADR-0203 Decision 4.6). Opaque and
    /// bounded, a declared fact, never authority. Absent when no browser received any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser_id: Option<String>,
}

fn is_zero(value: &u32) -> bool {
    *value == 0
}

impl AuditRecord {
    /// Construct a content-minimized audit record at the current time.
    #[expect(
        clippy::too_many_arguments,
        reason = "one argument per field every audit line must state; the optional fields are set after construction"
    )]
    #[must_use]
    pub fn now(
        invocation: &str,
        workspace: &str,
        tool: &'static str,
        capabilities: impl Into<CapabilitySet>,
        authority: &str,
        decision: Decision,
        status: &str,
        effect: &str,
        language: &AuditProjection,
        duration_ms: u64,
    ) -> Self {
        Self {
            unconfirmed_history_steps: language.unconfirmed_history_steps(),
            timestamp_ms: unix_ms(),
            invocation: invocation.into(),
            workspace: workspace.into(),
            tool: tool.into(),
            capabilities: capabilities.into(),
            authority: authority.into(),
            policy_seq: None,
            allowed: decision.allowed,
            reason: decision.reason,
            policy_rule: None,
            denial_id: None,
            policy_tier: None,
            grant_id: None,
            status: status.into(),
            effect: effect.into(),
            summary: language.summary().chars().take(500).collect(),
            refusal_facts: language.refusal().cloned(),
            composition: language.composition(),
            coverage: language.coverage().cloned(),
            step: None,
            composition_tools: language.tools().to_vec(),
            permissions: evidence::PermissionTrace::default(),
            duration_ms,
            observed: Observed::default(),
            channel: None,
            provenance: None,
            browser: None,
            browser_id: None,
        }
    }

    /// The record of a composition step whose input could not be prepared, so no operation
    /// started.
    ///
    /// It needs no capability and reached no browser. It is refused as an invalid request under
    /// the composition's snapshot, whose policy sequence it carries as every record does.
    #[must_use]
    pub fn not_started(
        invocation: &str,
        workspace: &str,
        tool: &'static str,
        snapshot: &AuthoritySnapshot,
        attribution: &Attribution,
        step: StepReceipt,
    ) -> Self {
        let decision = Decision::refused(ReasonCode::InvalidRequest);
        let mut record = Self::now(
            invocation,
            workspace,
            tool,
            CapabilitySet::EMPTY,
            snapshot.id(),
            decision,
            &UnexecutedStatus::NotStarted.stored_name(),
            &Effect::None.stored_name(),
            &Outcome::StepNotStarted.audit(),
            0,
        )
        .with_provenance(Some(attribution))
        .with_policy(snapshot, decision);
        record.step = Some(step);
        record
    }

    /// Attach the name of the browser that received the work's commands, if one did.
    #[must_use]
    pub fn with_browser(mut self, browser: Option<String>) -> Self {
        self.browser = browser;
        self
    }

    /// Attach the id of the browser that received the work's commands, if one did.
    #[must_use]
    pub fn with_browser_id(mut self, browser_id: Option<String>) -> Self {
        self.browser_id = browser_id;
        self
    }

    /// Attach the intake the work arrived on.
    #[cfg(test)]
    #[must_use]
    pub fn from_channel(mut self, channel: Option<IntakeChannel>) -> Self {
        self.channel = channel;
        self
    }

    /// Attach one immutable connection snapshot and align the channel.
    #[must_use]
    pub fn with_provenance(mut self, provenance: Option<&crate::provenance::Attribution>) -> Self {
        self.provenance = provenance.cloned();
        self.channel = provenance.map(|value| value.channel);
        self
    }

    /// Attach content-free policy attribution from the immutable snapshot that made the decision.
    #[must_use]
    pub fn with_policy(mut self, snapshot: &AuthoritySnapshot, decision: Decision) -> Self {
        self.policy_seq = snapshot.managed_sequence();
        self.policy_rule = decision.policy_rule().map(str::to_owned);
        self.denial_id = decision.denial_id();
        if let Some((tier, grant)) = snapshot.attribution(decision) {
            self.policy_tier = Some(tier.into());
            self.grant_id = grant.map(str::to_owned);
        }
        self
    }

    /// Attach the action's closed observation after completion.
    #[must_use]
    pub fn with_observation(mut self, observed: Observed) -> Self {
        self.observed = observed;
        self
    }
}

/// Separate content-minimized persistence port. Success acknowledges storage, not a browser effect.
pub trait AuditSink: Send + Sync {
    /// Append and synchronize one terminal receipt.
    fn record(&self, record: &AuditRecord) -> io::Result<()>;
    /// Prove that new writes can be synchronized, persisting an optional recovery marker.
    /// In-memory fixtures need no physical probe.
    fn probe(&self, _gap: Option<&AuditGap>) -> io::Result<()> {
        Ok(())
    }
}

/// A path-bound JSONL destination, reopened on every attempt so replacement and repair take effect.
#[derive(Debug)]
pub struct JsonlAuditSink {
    path: PathBuf,
    writer: Mutex<bool>,
}

impl JsonlAuditSink {
    /// Construct a destination even when storage is temporarily unavailable.
    #[must_use]
    pub fn new(path: &Path) -> Self {
        Self {
            path: path.into(),
            writer: Mutex::new(true),
        }
    }

    /// Open and verify a local destination for callers that explicitly require immediate success.
    pub fn open(path: &Path) -> io::Result<Self> {
        let sink = Self::new(path);
        sink.probe(None)?;
        Ok(sink)
    }

    fn append(&self, value: Option<&impl Serialize>) -> io::Result<()> {
        let mut needs_separator = lock(&self.writer);
        if let Some(parent) = self.path.parent().filter(|p| !p.as_os_str().is_empty()) {
            private::create_dir_all(parent)?;
        }
        let mut bytes = Vec::new();
        if let Some(value) = value {
            // Serialize before touching the file.
            serde_json::to_writer(&mut bytes, value).map_err(io::Error::other)?;
            bytes.push(b'\n');
        } else {
            bytes.push(b'\n');
        }
        // A successful probe or append establishes a complete line boundary. After any failed
        // attempt, a separator isolates potentially torn bytes. This never requires read access
        // to a destination provisioned for append-only writing.
        if *needs_separator {
            bytes.insert(0, b'\n');
        }
        let result = (|| {
            let mut file = match private::file_options().append(true).open(&self.path) {
                // A log that does not exist yet is created owner-only, as every private record is.
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    match crate::host::record::create_private(&self.path) {
                        Err(raced) if raced.kind() == io::ErrorKind::AlreadyExists => {
                            private::file_options().append(true).open(&self.path)?
                        }
                        created => created?,
                    }
                }
                opened => opened?,
            };
            file.write_all(&bytes)?;
            file.sync_all()
        })();
        *needs_separator = result.is_err();
        result
    }
}

impl AuditSink for JsonlAuditSink {
    fn record(&self, record: &AuditRecord) -> io::Result<()> {
        self.append(Some(record))
    }
    fn probe(&self, gap: Option<&AuditGap>) -> io::Result<()> {
        self.append(
            gap.map(|gap| GapEntry {
                audit_gap: gap.clone(),
            })
            .as_ref(),
        )
    }
}

struct RecorderState {
    health: AuditHealth,
    gap: Option<AuditGap>,
    next_probe: Instant,
}

/// The shared recorder used by completions and asynchronous browser events.
/// No failed receipt queue is kept; only bounded counters survive until recovery.
pub struct AuditRecorder {
    sink: Arc<dyn AuditSink>,
    projection: WorkbenchProjection,
    state: Mutex<RecorderState>,
    notify: Condvar,
}

impl AuditRecorder {
    /// Establish initial health without making history-storage failure a service-startup failure.
    #[must_use]
    pub fn new(sink: Arc<dyn AuditSink>, projection: WorkbenchProjection) -> Self {
        let mut state = RecorderState {
            health: projection.audit_health(),
            gap: None,
            next_probe: Instant::now() + RECOVERY_INTERVAL,
        };
        if let Err(error) = sink.probe(None) {
            fail(&mut state, &error);
        }
        projection.audit_health_changed(state.health.clone());
        Self {
            sink,
            projection,
            state: Mutex::new(state),
            notify: Condvar::new(),
        }
    }

    /// Append once, retain the actual outcome in the live view, and report storage independently.
    pub fn record(&self, record: &AuditRecord) -> Storage {
        self.record_with_provenance(record, None)
    }

    /// Save only bounded audit evidence; keep the original claimed name in the live view alone.
    pub fn record_with_provenance(
        &self,
        record: &AuditRecord,
        provenance: Option<&crate::provenance::ConnectionEvidence>,
    ) -> Storage {
        let mut state = lock(&self.state);
        let storage = if state.health.unavailable() {
            Storage::Unconfirmed
        } else if let Err(error) = self.sink.record(record) {
            fail(&mut state, &error);
            self.notify.notify_all();
            Storage::Unconfirmed
        } else {
            Storage::Saved
        };
        if storage == Storage::Unconfirmed {
            state.health.unconfirmed_receipts = state.health.unconfirmed_receipts.saturating_add(1);
            if let Some(gap) = &mut state.gap {
                gap.unconfirmed_receipts = gap.unconfirmed_receipts.saturating_add(1);
            }
        }
        // Publish under the writer lock so concurrent completions cannot reorder health or receipts.
        self.projection.audit_health_changed(state.health.clone());
        self.projection.record_with_provenance(
            record,
            storage,
            provenance.map(|value| value.details()),
        );
        storage
    }

    /// Read the same current health used for strict dispatch admission.
    #[must_use]
    pub fn health(&self) -> AuditHealth {
        lock(&self.state).health.clone()
    }

    /// Make one due recovery attempt. No caller operation is retained or replayed.
    pub fn recover_if_due(&self) {
        self.recover_at(Instant::now());
    }

    fn recover_at(&self, now: Instant) {
        let mut state = lock(&self.state);
        if !state.health.unavailable() || now < state.next_probe {
            return;
        }
        state.next_probe = now + RECOVERY_INTERVAL;
        if let Some(gap) = &mut state.gap {
            gap.recovered_at_ms = unix_ms();
        }
        match self.sink.probe(state.gap.as_ref()) {
            Ok(()) => {
                state.health.failure = None;
                state.gap = None;
            }
            Err(error) => {
                state.health.failure = Some(category(&error));
            }
        }
        self.projection.audit_health_changed(state.health.clone());
    }

    /// Wait until recovery is due or stop is requested.
    pub fn wait_for_recovery(&self, stop: &AtomicBool) {
        let mut state = lock(&self.state);
        loop {
            if stop.load(Ordering::SeqCst) {
                return;
            }
            if !state.health.unavailable() {
                let (next, _) = self
                    .notify
                    .wait_timeout(state, RECOVERY_INTERVAL)
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                state = next;
                continue;
            }
            let now = Instant::now();
            if now < state.next_probe {
                let wait = state.next_probe.saturating_duration_since(now);
                let (next, _) = self
                    .notify
                    .wait_timeout(state, wait)
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                state = next;
                continue;
            }
            drop(state);
            self.recover_if_due();
            return;
        }
    }

    /// Wake any thread waiting for recovery.
    pub fn wake(&self) {
        self.notify.notify_all();
    }
}

fn fail(state: &mut RecorderState, error: &io::Error) {
    state.health.failure = Some(category(error));
    state.next_probe = Instant::now() + RECOVERY_INTERVAL;
    state.gap.get_or_insert_with(|| AuditGap {
        id: format!("gap_{}", uuid::Uuid::new_v4().simple()),
        started_at_ms: unix_ms(),
        recovered_at_ms: 0,
        unconfirmed_receipts: 0,
    });
}

fn category(error: &io::Error) -> StorageFailure {
    match error.kind() {
        io::ErrorKind::PermissionDenied => StorageFailure::Access,
        io::ErrorKind::NotFound | io::ErrorKind::NotADirectory | io::ErrorKind::IsADirectory => {
            StorageFailure::Unavailable
        }
        _ => StorageFailure::Write,
    }
}

/// Wall-clock time now, in Unix milliseconds.
pub(crate) fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .try_into()
        .unwrap_or(u64::MAX)
}

/// One bounded historical line; corruption does not erase readable adjacent receipts.
pub enum AuditLine {
    Receipt(Box<AuditRecord>),
    Gap(AuditGap),
    Unreadable,
    Empty,
}

/// Read at most one entry into memory, draining oversized lines without retaining their payload.
pub fn read_line(reader: &mut impl BufRead) -> io::Result<Option<AuditLine>> {
    let mut bytes = Vec::new();
    let read = reader
        .take(MAX_ENTRY_BYTES + 1)
        .read_until(b'\n', &mut bytes)?;
    if read == 0 {
        return Ok(None);
    }
    if read as u64 > MAX_ENTRY_BYTES {
        if bytes.last() != Some(&b'\n') {
            loop {
                let buffer = reader.fill_buf()?;
                if buffer.is_empty() {
                    break;
                }
                let newline = buffer.iter().position(|b| *b == b'\n');
                let consumed = newline.map_or(buffer.len(), |n| n + 1);
                reader.consume(consumed);
                if newline.is_some() {
                    break;
                }
            }
        }
        return Ok(Some(AuditLine::Unreadable));
    }
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return Ok(Some(AuditLine::Empty));
    }
    Ok(Some(
        if let Ok(record) = serde_json::from_slice::<AuditRecord>(&bytes) {
            AuditLine::Receipt(Box::new(record))
        } else if let Ok(entry) = serde_json::from_slice::<GapEntry>(&bytes) {
            AuditLine::Gap(entry.audit_gap)
        } else {
            AuditLine::Unreadable
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::authority::{CapabilitySet, Decision};
    use crate::language::outcome::Outcome;
    use crate::scratch::Scratch;
    use std::fs;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    #[derive(Default)]
    struct SwitchSink {
        fails: AtomicBool,
        writes: AtomicUsize,
        probes: AtomicUsize,
        records: Mutex<Vec<AuditRecord>>,
        gaps: Mutex<Vec<AuditGap>>,
    }
    impl AuditSink for SwitchSink {
        fn record(&self, record: &AuditRecord) -> io::Result<()> {
            self.writes.fetch_add(1, Ordering::SeqCst);
            if self.fails.load(Ordering::SeqCst) {
                return Err(io::Error::other("PRIVATE_DISK_DETAIL"));
            }
            self.records.lock().unwrap().push(record.clone());
            Ok(())
        }
        fn probe(&self, gap: Option<&AuditGap>) -> io::Result<()> {
            self.probes.fetch_add(1, Ordering::SeqCst);
            if self.fails.load(Ordering::SeqCst) {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "PRIVATE_PATH",
                ));
            }
            if let Some(gap) = gap {
                self.gaps.lock().unwrap().push(gap.clone());
            }
            Ok(())
        }
    }
    fn record(invocation: &str) -> AuditRecord {
        AuditRecord::now(
            invocation,
            "workspace",
            "browser_read",
            CapabilitySet::READ,
            "authority",
            Decision::permitted(),
            "succeeded",
            "none",
            &Outcome::TextRead {
                words: 3,
                truncated: false,
                host: Some("example.com".into()),
            }
            .audit(),
            1,
        )
    }

    /// ACCEPTANCE AH1, AH3 and AH4 (ADR-0159): a receipt whose storage fails is unconfirmed and
    /// the outcome stands; recovery probes at most once per interval, never in a hot loop, writes
    /// one content-free gap marker that counts what went unconfirmed, and never replays a failed
    /// receipt. That holds when storage fails after a good start, and when it is unavailable from
    /// the start while receipts arrive at once.
    #[test]
    fn failed_receipts_stay_unconfirmed_after_bounded_recovery_without_backfill() {
        let sink = Arc::new(SwitchSink::default());
        let projection = WorkbenchProjection::default();
        let recorder = AuditRecorder::new(sink.clone(), projection.clone());
        assert_eq!(recorder.record(&record("saved")), Storage::Saved);
        sink.fails.store(true, Ordering::SeqCst);
        assert_eq!(recorder.record(&record("missing")), Storage::Unconfirmed);
        for n in 0..100 {
            recorder.record(&record(&format!("missing_{n}")));
            recorder.recover_if_due();
        }
        assert_eq!(
            sink.writes.load(Ordering::SeqCst),
            2,
            "no hot retry loop while storage is down"
        );
        assert_eq!(sink.probes.load(Ordering::SeqCst), 1);
        assert_eq!(recorder.health().unconfirmed_receipts, 101);
        sink.fails.store(false, Ordering::SeqCst);
        recorder.recover_at(Instant::now() + RECOVERY_INTERVAL);
        assert!(!recorder.health().unavailable());
        assert_eq!(
            sink.records.lock().unwrap().len(),
            1,
            "failed records are never replayed"
        );
        assert_eq!(sink.gaps.lock().unwrap()[0].unconfirmed_receipts, 101);
        assert_eq!(recorder.record(&record("after")), Storage::Saved);
        assert_eq!(projection.audit_health().unconfirmed_receipts, 101);
        assert!(!serde_json::to_string(&recorder.health())
            .unwrap()
            .contains("PRIVATE"));

        let sink = Arc::new(SwitchSink::default());
        sink.fails.store(true, Ordering::SeqCst);
        let recorder = Arc::new(AuditRecorder::new(
            sink.clone(),
            WorkbenchProjection::default(),
        ));
        assert!(recorder.health().unavailable());
        let threads: Vec<_> = (0..20)
            .map(|n| {
                let recorder = recorder.clone();
                std::thread::spawn(move || recorder.record(&record(&format!("invocation_{n}"))))
            })
            .collect();
        for thread in threads {
            assert_eq!(thread.join().unwrap(), Storage::Unconfirmed);
        }
        assert_eq!(recorder.health().unconfirmed_receipts, 20);
        assert_eq!(sink.writes.load(Ordering::SeqCst), 0);
        recorder.recover_at(Instant::now() + RECOVERY_INTERVAL);
        assert!(recorder.health().unavailable());
        sink.fails.store(false, Ordering::SeqCst);
        recorder.recover_at(Instant::now() + 2 * RECOVERY_INTERVAL);
        assert!(!recorder.health().unavailable());
        assert_eq!(sink.gaps.lock().unwrap().len(), 1);
    }

    /// ACCEPTANCE AH1 and AH3 (ADR-0159): a saved composition parent does not upgrade a child
    /// whose storage was unconfirmed, live and after a restart. Recovery does not retry the
    /// failed child, and history read back from the file shows that child as unconfirmed, with
    /// no receipt made up for it, beside the gap marker that counts it.
    #[test]
    fn recovered_composition_parent_preserves_child_storage_gaps_live_and_after_restart() {
        use crate::language::composition::{CompositionProgress, EffectCounts, StepCounts};
        use crate::language::history::{CompositionKind, StepReceipt};
        use crate::workbench::{StepHistoryState, WorkbenchFacade};

        let history = |projection| {
            WorkbenchFacade::new(
                projection,
                crate::session::WorkspaceStore::default(),
                crate::authority::GovernanceFacade::new(None),
                Arc::new(crate::chromium::RelayBrowserPort::new(
                    "audit-recovery-test".into(),
                    crate::chromium::protocol4::assets::page_assets(),
                )),
                crate::audit::diagnostics::DiagnosticsHub::for_tests(),
            )
            .look()
            .activity()
            .history
        };

        let kind = CompositionKind::Flow;
        let sink = Arc::new(SwitchSink::default());
        let projection = WorkbenchProjection::default();
        let recorder = AuditRecorder::new(sink.clone(), projection.clone());
        let mut child = AuditRecord::now(
            "composition",
            "workspace",
            "browser_fill_form",
            CapabilitySet::READ.union(CapabilitySet::WRITE),
            "authority",
            Decision::permitted(),
            "succeeded",
            "applied",
            &Outcome::FormFilled {
                fields: 1,
                submitted: false,
                host: Some("example.com".into()),
                held: Vec::new(),
                rebound: false,
            }
            .audit(),
            1,
        );
        child.step = Some(StepReceipt {
            parent: kind,
            position: 1,
            total: 2,
            preparation_failed: false,
        });
        sink.fails.store(true, Ordering::SeqCst);
        assert_eq!(recorder.record(&child), Storage::Unconfirmed);
        sink.fails.store(false, Ordering::SeqCst);
        recorder.recover_at(Instant::now() + RECOVERY_INTERVAL);
        assert!(!recorder.health().unavailable());

        let mut second = record("composition");
        second.step = Some(StepReceipt {
            parent: kind,
            position: 2,
            total: 2,
            preparation_failed: false,
        });
        assert_eq!(recorder.record(&second), Storage::Saved);
        let progress = CompositionProgress {
            counts: StepCounts {
                total: 2,
                succeeded: 2,
                ..Default::default()
            },
            effects: EffectCounts {
                applied: 1,
                none: 1,
                ..Default::default()
            },
            ..Default::default()
        };
        let parent = AuditRecord::now(
            "composition",
            "workspace",
            kind.tool(),
            CapabilitySet::EMPTY,
            "authority",
            Decision::permitted(),
            "succeeded",
            "applied",
            &Outcome::CompositionRan(progress)
                .audit()
                .with_unconfirmed_history(1),
            2,
        );
        assert_eq!(recorder.record(&parent), Storage::Saved);
        let live = history(projection.clone());
        assert_eq!(live.len(), 1);
        assert_eq!(live[0].status, "succeeded");
        assert_eq!(live[0].effect, "applied");
        assert_eq!(live[0].storage, Storage::Saved);
        assert!(live[0].storage_detail.contains("Some step history"));
        let first = live[0].steps[0].record.as_ref().unwrap();
        assert_eq!(first.storage, Storage::Unconfirmed);
        assert_eq!(first.status, "succeeded");
        assert_eq!(first.effect, "applied");
        assert_eq!(
            sink.writes.load(Ordering::SeqCst),
            3,
            "recovery does not retry the failed receipt"
        );

        // Reload only what the destination confirmed, including its explicit gap marker.
        let path = Scratch::file("composition-recovery.jsonl");
        let mut persisted = Vec::new();
        for gap in sink.gaps.lock().unwrap().iter() {
            assert_eq!(gap.unconfirmed_receipts, 1);
            serde_json::to_writer(
                &mut persisted,
                &GapEntry {
                    audit_gap: gap.clone(),
                },
            )
            .unwrap();
            persisted.push(b'\n');
        }
        for record in sink.records.lock().unwrap().iter() {
            serde_json::to_writer(&mut persisted, record).unwrap();
            persisted.push(b'\n');
        }
        assert!(!String::from_utf8_lossy(&persisted).contains("PRIVATE_"));
        fs::write(&path, persisted).unwrap();
        let restored = WorkbenchProjection::default();
        restored.load_history(&path).unwrap();
        drop(path);
        let history = history(restored.clone());
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].status, "succeeded");
        assert_eq!(history[0].effect, "applied");
        assert_eq!(history[0].storage, Storage::Saved);
        assert_eq!(history[0].steps[0].state, StepHistoryState::Unconfirmed);
        assert!(
            history[0].steps[0].record.is_none(),
            "restart must not fabricate the missing child's receipt"
        );
        assert_eq!(
            history[0].steps[1].record.as_ref().unwrap().storage,
            Storage::Saved
        );
        assert_eq!(restored.audit_health().unconfirmed_receipts, 1);
    }

    /// ACCEPTANCE AH3 and AH4 (ADR-0159): with a real file, a torn historical entry is counted
    /// as unreadable without erasing the good receipt before it; a destination that goes away
    /// leaves a receipt unconfirmed; and once the destination is repaired, recovery reopens it,
    /// new receipts are saved after the gap marker, and the missing receipt is never written.
    /// Promise (ADR-0203 C19b, I1): a log that does not exist yet is created owner-only, as every
    /// private record is, and later lines append to it.
    #[test]
    fn a_new_audit_log_is_owner_only() {
        let root = Scratch::named("audit-private");
        let path = root.join("audit.jsonl");
        let sink = JsonlAuditSink::new(&path);
        sink.record(&record("first")).unwrap();
        sink.record(&record("second")).unwrap();
        crate::host::record::assert_owner_only(&path);
        let text = fs::read_to_string(&path).unwrap();
        assert_eq!(text.lines().filter(|line| !line.is_empty()).count(), 2);
    }

    #[test]
    fn actual_file_repair_keeps_good_history_and_reports_torn_and_missing_entries() {
        let root = Scratch::named("audit-repair");
        let path = root.join("audit.jsonl");
        fs::write(
            &path,
            format!(
                "{}\n{{\"torn\":",
                serde_json::to_string(&record("old")).unwrap()
            ),
        )
        .unwrap();
        let projection = WorkbenchProjection::default();
        projection.load_history(&path).unwrap();
        assert_eq!(projection.audit_health().unreadable_entries, 1);
        let recorder = AuditRecorder::new(Arc::new(JsonlAuditSink::new(&path)), projection);
        assert_eq!(recorder.record(&record("before")), Storage::Saved);
        fs::rename(&path, root.join("old.jsonl")).unwrap();
        fs::create_dir(&path).unwrap();
        assert_eq!(recorder.record(&record("missing")), Storage::Unconfirmed);
        fs::remove_dir(&path).unwrap();
        fs::rename(root.join("old.jsonl"), &path).unwrap();
        recorder.recover_at(Instant::now() + RECOVERY_INTERVAL);
        assert_eq!(recorder.record(&record("after")), Storage::Saved);
        let restored = WorkbenchProjection::default();
        restored.load_history(&path).unwrap();
        assert_eq!(restored.audit_health().unreadable_entries, 1);
        assert_eq!(restored.audit_health().unconfirmed_receipts, 1);
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("before") && text.contains("after"));
        assert!(!text.contains("\"missing\""));
    }

    /// ACCEPTANCE AH4 (ADR-0159): a damaged history line never hides the receipt after it. A
    /// line too long to hold is drained without being kept in memory, and a line whose required
    /// meaning this build does not know, such as a reason it has no word for, reads as unreadable
    /// rather than as a guess; the next receipt reads either way.
    #[test]
    fn a_damaged_line_never_hides_the_receipt_after_it() {
        let mut bytes = vec![b'x'; MAX_ENTRY_BYTES as usize + 100];
        bytes.extend_from_slice(b"\n");
        serde_json::to_writer(&mut bytes, &record("after")).unwrap();
        let mut reader = io::Cursor::new(bytes);
        assert!(matches!(
            read_line(&mut reader).unwrap(),
            Some(AuditLine::Unreadable)
        ));
        let Some(AuditLine::Receipt(receipt)) = read_line(&mut reader).unwrap() else {
            panic!("receipt lost")
        };
        assert_eq!(receipt.invocation, "after");
        assert!(read_line(&mut reader).unwrap().is_none());

        let mut unknown = serde_json::to_value(record("unknown")).unwrap();
        unknown["reason"] = serde_json::json!("future_decision");
        let mut bytes = serde_json::to_vec(&unknown).unwrap();
        bytes.push(b'\n');
        serde_json::to_writer(&mut bytes, &record("after")).unwrap();
        let mut reader = io::Cursor::new(bytes);
        assert!(matches!(
            read_line(&mut reader).unwrap(),
            Some(AuditLine::Unreadable)
        ));
        let Some(AuditLine::Receipt(receipt)) = read_line(&mut reader).unwrap() else {
            panic!("a line of an unknown meaning hid the receipt after it")
        };
        assert_eq!(receipt.invocation, "after");
    }
}

#[cfg(test)]
mod record_tests;
