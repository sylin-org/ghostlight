//! Runtime control, watching, diagnostics, updates, and native acts on [`WorkbenchFacade`].

use std::io;
use std::path::Path;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use super::ports::native;
use super::{
    live, parts, words, NativeActError, NotificationKind, PageAddress, WorkbenchChange,
    WorkbenchDestination, WorkbenchError, WorkbenchFacade, WorkbenchNativeActs,
    WorkbenchNotification, WorkbenchQuitPort,
};
use crate::chromium::{RuntimeControlIntent, RuntimeControlState};
use crate::host::layout::Layout;
use crate::host::record::Channel;
use crate::host::update::{self, Finding, UpdateError, Version};
use crate::host::HarnessActionResult;
use crate::language::update as update_words;
use crate::sync::lock;

/// The start every address the service opens has.
pub(super) const SECURE_SCHEME: &str = "https://";

/// Why "Others can watch" was not changed.
#[derive(Debug, Error)]
pub enum WatchingError {
    /// No watch view is being served, so there is nothing to turn on or off.
    #[error("{}", words::WATCHING_NOT_SERVED)]
    NotServed,
    /// The setting could not be written to this computer.
    #[error("{}", words::WATCHING_NOT_SAVED)]
    NotSaved(#[source] io::Error),
}

/// What the About page shows once the person checked for updates (ADR-0206 Decision 4).
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct UpdateView {
    /// What was found: `current`, `newer`, `needs_extension` or `development`.
    pub state: &'static str,
    /// The installed version.
    pub installed: String,
    /// The latest release's version, when the check read one newer or a development build's.
    pub latest: Option<String>,
    /// The sentence that says what was found.
    pub sentence: String,
    /// The newer release's notes as plain text, bounded.
    pub notes: Option<String>,
    /// The install button's label, only when the release may be installed.
    pub install: Option<String>,
    /// What installing does to connected agents, only when the release may be installed.
    pub warning: Option<String>,
}

impl UpdateView {
    fn of(finding: &Finding, installed: Version, agents: usize) -> Self {
        let installed_text = installed.to_string();
        let mut view = Self {
            state: "current",
            installed: installed_text.clone(),
            latest: None,
            sentence: update_words::current(&installed_text),
            notes: None,
            install: None,
            warning: None,
        };
        match finding {
            Finding::Current { .. } => {}
            Finding::Development { latest } => {
                view.state = "development";
                view.latest = Some(latest.to_string());
                view.sentence = update_words::development(&latest.to_string());
            }
            Finding::NeedsExtension { release, .. } => {
                let latest = release.version.to_string();
                view.state = "needs_extension";
                view.sentence = update_words::needs_extension(&latest);
                view.notes = Some(release.notes.clone());
                view.latest = Some(latest);
            }
            Finding::Newer { release, .. } => {
                let latest = release.version.to_string();
                view.state = "newer";
                view.sentence = update_words::newer(&latest);
                view.notes = Some(release.notes.clone());
                view.install = Some(update_words::install_label(&latest));
                view.warning = Some(update_words::restart_warning(agents));
                view.latest = Some(latest);
            }
        }
        view
    }
}

/// Why the update check or install did not run.
#[derive(Debug, Error)]
pub enum UpdateRefusal {
    /// The authority turns the check off (`updates.check.enabled`).
    #[error("{}", update_words::TURNED_OFF)]
    TurnedOff,
    /// An install was asked for and no release can be installed; says what the check found.
    #[error("{0}")]
    NothingNewer(String),
    /// The check, the download or the start failed.
    #[error(transparent)]
    Failed(#[from] UpdateError),
}

/// This service's own version, as a release names it.
fn installed_version() -> Result<Version, UpdateRefusal> {
    Version::parse(env!("CARGO_PKG_VERSION"))
        .ok_or_else(|| UpdateError::Unexpected(env!("CARGO_PKG_VERSION").into()).into())
}

/// Where a runtime control came from, so every screen can say who paused the agents.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RuntimeSource {
    /// The Ghostlight window.
    Window,
    /// A loopback request without the window's key while watching is on: a watching page or any
    /// local program, since nothing proves which.
    Watcher,
    /// The tray menu.
    Tray,
    /// The browser toolbar.
    Browser,
}

impl RuntimeSource {
    /// The sentence that says a pause came from here.
    pub(super) const fn paused_note(self) -> &'static str {
        match self {
            Self::Window => words::PAUSED_IN_WINDOW,
            Self::Watcher => words::PAUSED_FROM_WATCHER,
            Self::Tray => words::PAUSED_FROM_TRAY,
            Self::Browser => words::PAUSED_FROM_BROWSER,
        }
    }
}

/// Explicit user-facing runtime actions.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum WorkbenchRuntimeIntent {
    /// Hold later effects.
    Hold,
    /// Resume held work.
    Resume,
    /// End the current runtime session.
    EndSession,
    /// Start a fresh active runtime session.
    StartSession,
}

impl From<WorkbenchRuntimeIntent> for RuntimeControlIntent {
    fn from(value: WorkbenchRuntimeIntent) -> Self {
        match value {
            WorkbenchRuntimeIntent::Hold => Self::Hold,
            WorkbenchRuntimeIntent::Resume => Self::Resume,
            WorkbenchRuntimeIntent::EndSession => Self::EndSession,
            WorkbenchRuntimeIntent::StartSession => Self::StartSession,
        }
    }
}

/// Definite result of one local-human intent.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct WorkbenchIntentResult {
    /// Whether the orchestrator accepted the intent.
    pub accepted: bool,
    /// Resulting authoritative runtime state.
    pub runtime_state: RuntimeControlState,
    /// Fixed user-facing outcome.
    pub message: String,
}

impl WorkbenchFacade {
    /// Whether other screens may watch. Before a server is up, nothing is closed.
    #[must_use]
    pub fn watching(&self) -> bool {
        self.web.get().is_none_or(|facts| facts.watching.is_on())
    }

    /// The current process-diagnostics state for surfaces.
    #[must_use]
    pub fn diagnostics_report(&self) -> crate::audit::diagnostics::DiagnosticsReport {
        self.diagnostics.report()
    }

    /// Set process diagnostics on or off, then report the state.
    ///
    /// It flips only when the state differs, so two screens or a retry converge on the request.
    pub fn set_diagnostics(&self, on: bool) -> crate::audit::diagnostics::DiagnosticsReport {
        let _writing = lock(&self.diagnostics_writes);
        if self.diagnostics.directory().is_some() != on {
            self.diagnostics.toggle();
        }
        self.diagnostics_changed()
    }

    /// Tell every screen that process diagnostics may have changed, and report the state.
    fn diagnostics_changed(&self) -> crate::audit::diagnostics::DiagnosticsReport {
        let report = self.diagnostics.report();
        self.projection.publish(WorkbenchChange::PartChanged {
            part: parts::HintedPart::Diagnostics,
            etag: parts::json_etag(&report),
        });
        self.live.set_diagnostics_report(report.clone());
        report
    }

    /// Turn "Others can watch" on or off, and answer the Controls part as the window sees it.
    ///
    /// This is the only way watching changes. A request that arrives afterwards is in the context
    /// the new state gives it, and turning it off ends every open watching stream.
    pub fn set_watching(&self, on: bool) -> Result<parts::ControlsPart, WatchingError> {
        let facts = self.web.get().ok_or(WatchingError::NotServed)?;
        facts.watching.set(on).map_err(WatchingError::NotSaved)?;
        self.live.refresh();
        Ok(self.live.controls(&self.live.gather()))
    }

    /// Attach the adapter that opens links and folders and asks for files on this computer.
    pub fn attach_native_acts(&self, acts: Arc<dyn WorkbenchNativeActs>) {
        *lock(&self.native_acts) = Some(acts);
    }

    /// Attach what ends the service when the person asks for it.
    pub fn attach_quit(&self, port: Arc<dyn WorkbenchQuitPort>) {
        *lock(&self.quit) = Some(port);
    }

    /// Begin a person's Quit, exactly as the tray's Quit does. Returns at once: the service
    /// finishes what is in flight, says goodbye on every stream and then leaves.
    pub fn quit(&self) -> Result<(), WorkbenchError> {
        let port = lock(&self.quit)
            .clone()
            .ok_or(WorkbenchError::QuitUnavailable)?;
        port.quit();
        Ok(())
    }

    /// Check GitHub for a newer release, because the person asked (ADR-0206). Nothing else ever
    /// calls this.
    ///
    /// # Errors
    ///
    /// [`UpdateRefusal::TurnedOff`] when the authority turns the check off, and the check's own
    /// failure.
    pub fn check_update(&self) -> Result<UpdateView, UpdateRefusal> {
        let gathered = self.live.gather();
        let installed = installed_version()?;
        let finding = self.find_update(&gathered, installed)?;
        let view = UpdateView::of(&finding, installed, gathered.counts().agents);
        self.note_update(
            crate::audit::diagnostics::sink::event::UPDATE_CHECKED,
            &format!(
                "installed {installed}; found {}; latest {}",
                view.state,
                view.latest.as_deref().unwrap_or("-")
            ),
        );
        Ok(view)
    }

    /// Install the newer release a check finds, because the person asked (ADR-0206 Decision 5).
    ///
    /// The release is looked up again here rather than taken from the page, its images are
    /// downloaded and checked against its checksums, staged in the home, and its own
    /// `deployment install` is started detached, which stops this service. Returns the sentence
    /// the page shows while Ghostlight restarts.
    ///
    /// # Errors
    ///
    /// [`UpdateRefusal::TurnedOff`], [`UpdateRefusal::NothingNewer`] when no release can be
    /// installed, and the download's, check's or start's failure. Nothing is replaced on any of
    /// them.
    pub fn install_update(&self) -> Result<String, UpdateRefusal> {
        let gathered = self.live.gather();
        let installed = installed_version()?;
        let finding = self.find_update(&gathered, installed)?;
        let Finding::Newer { release, .. } = finding else {
            return Err(UpdateRefusal::NothingNewer(
                UpdateView::of(&finding, installed, 0).sentence,
            ));
        };
        let target = update::this_target().ok_or(UpdateError::NoImages)?;
        let layout = Layout::current().map_err(UpdateError::from)?;
        let started = update::stage(
            &update::Https::new(),
            &release,
            target,
            cfg!(windows),
            &layout.home().join(update::STAGING_DIRECTORY),
        )
        .and_then(|staged| update::start(&staged).map_err(UpdateError::from));
        self.note_update(
            crate::audit::diagnostics::sink::event::UPDATE_STARTED,
            &format!(
                "installed {installed}; release {}; {}",
                release.version,
                if started.is_ok() { "started" } else { "failed" }
            ),
        );
        started?;
        Ok(update_words::installing(&release.version.to_string()))
    }

    /// What a check finds for this installation, under the published authority.
    fn find_update(
        &self,
        gathered: &live::Gathered,
        installed: Version,
    ) -> Result<Finding, UpdateRefusal> {
        if !self.governance.snapshot().allows_update_check() {
            return Err(UpdateRefusal::TurnedOff);
        }
        let adapters: Vec<String> = gathered
            .browsers
            .iter()
            .filter_map(|browser| browser.adapter_version.clone())
            .collect();
        let channel = Layout::current().map_or(Channel::Development, |layout| {
            update::installed_channel(&layout)
        });
        Ok(update::check(
            &update::Https::new(),
            installed,
            channel,
            &adapters,
        )?)
    }

    /// One diagnostics line for a check or an install: versions and an outcome, nothing else.
    fn note_update(&self, event: &str, detail: &str) {
        self.diagnostics.sink().emit(
            event,
            crate::audit::diagnostics::sink::Level::Info,
            None,
            detail,
        );
    }

    /// The attached native acts, or the failure every native act ends in without them.
    fn native_acts(&self) -> Result<Arc<dyn WorkbenchNativeActs>, NativeActError> {
        lock(&self.native_acts)
            .clone()
            .ok_or_else(|| WorkbenchError::PresentationUnavailable.into())
    }

    /// Open one of the destinations Ghostlight is willing to point at.
    ///
    /// The surface names a destination from a closed vocabulary, never an address, so this cannot
    /// be talked into opening something the product did not choose.
    pub fn open_destination(
        &self,
        destination: WorkbenchDestination,
    ) -> Result<(), NativeActError> {
        self.open_secure_link(&*self.native_acts()?, destination.url())
    }

    /// Open the official download page of one host, named by its harness id.
    ///
    /// An id outside the roster or a host with no download page is refused and opens nothing.
    pub fn open_harness_download(&self, id: &str) -> Result<(), NativeActError> {
        let acts = self.native_acts()?;
        let url = self.harnesses.download_url(id)?;
        self.open_secure_link(&*acts, url)
    }

    /// Open the diagnostics folder in the operating system's file manager.
    pub fn reveal_diagnostics(&self) -> Result<(), NativeActError> {
        let acts = self.native_acts()?;
        let directory = self
            .diagnostics_report()
            .directory
            .ok_or(NativeActError::DiagnosticsOff)?;
        acts.open_folder(Path::new(&directory)).map_err(native)
    }

    /// Ask the person for a client's application or settings file, and remember the one chosen.
    ///
    /// Answers `None` when the person closes the dialog without choosing.
    pub fn locate_harness_by_picking(
        &self,
        id: &str,
    ) -> Result<Option<HarnessActionResult>, NativeActError> {
        let acts = self.native_acts()?;
        let Some(path) = acts.pick_file(words::LOCATE_DIALOG_TITLE).map_err(native)? else {
            return Ok(None);
        };
        Ok(Some(self.locate_harness(id, &path)?))
    }

    /// Open `url` through `acts`, which only ever gets a secure address.
    pub(super) fn open_secure_link(
        &self,
        acts: &dyn WorkbenchNativeActs,
        url: &str,
    ) -> Result<(), NativeActError> {
        if !url.starts_with(SECURE_SCHEME) {
            return Err(NativeActError::LinkNotSecure);
        }
        acts.open_url(url).map_err(native)
    }

    /// Apply an explicit local-human runtime control through the authoritative owners.
    ///
    /// The authority's state is the whole effect: it is checked before every browser effect, with
    /// or without a connected browser. Telling adapters is a best-effort notice the authority sends
    /// itself when the state changes, so it never changes what the person is told.
    pub fn apply_runtime_intent(&self, intent: WorkbenchRuntimeIntent) -> WorkbenchIntentResult {
        self.apply_runtime_control(intent.into(), RuntimeSource::Window)
    }

    /// The state of browser work now: active, paused or ended.
    #[must_use]
    pub fn runtime_state(&self) -> RuntimeControlState {
        self.governance.runtime_state()
    }

    /// Apply one runtime control from `source`, the one path every screen takes.
    ///
    /// The window, a watching screen, the tray and the browser toolbar all end here. The state is
    /// applied through the authority, remembered with where it came from, announced, and then the
    /// live parts are refreshed so every screen can say which of them paused the agents.
    pub fn apply_runtime_control(
        &self,
        intent: RuntimeControlIntent,
        source: RuntimeSource,
    ) -> WorkbenchIntentResult {
        let before = self.governance.runtime_state();
        let state = self.governance.apply_runtime_intent(intent);
        // A control that changes neither the state nor where a pause came from changes nothing a
        // screen shows, so it publishes nothing (U-D4).
        if self.live.record_runtime(state, source) || state != before {
            self.projection.publish(WorkbenchChange::RuntimeChanged {
                runtime_state: state,
            });
            self.live.refresh();
        }
        WorkbenchIntentResult {
            accepted: true,
            runtime_state: state,
            message: crate::language::control::confirmation(state).to_owned(),
        }
    }

    /// Exercise the same best-effort notification port used for important domain facts.
    pub fn test_notification(&self) -> Result<(), WorkbenchError> {
        let port = lock(&self.projection.presentation)
            .clone()
            .ok_or(WorkbenchError::PresentationUnavailable)?;
        port.notify(WorkbenchNotification {
            kind: NotificationKind::Checkup,
            title: words::NOTICE_CHECKUP_TITLE.into(),
            body: words::NOTICE_CHECKUP_BODY.into(),
        })?;
        Ok(())
    }

    /// Ask the attached native presentation adapter to reveal the existing workbench, at
    /// `address` when one is given and where the window last was when it is not.
    pub fn reveal(&self, address: Option<PageAddress>) -> Result<(), WorkbenchError> {
        let port = lock(&self.projection.presentation)
            .clone()
            .ok_or(WorkbenchError::PresentationUnavailable)?;
        port.reveal(address)?;
        Ok(())
    }
}
