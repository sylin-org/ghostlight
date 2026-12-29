//! Registrations the installer reconciles after every install.
//!
//! Every registration names an executable in `home/bin` (ADR-0197 Decisions 13 and 14, ADR-0199
//! Decision 1): the browsers' native-host manifests name the edge `bin/ghostlight`, owned MCP
//! client entries start it with `mcp`, the command link names it, and the other platform entries
//! (the Linux desktop entry; the Windows Start-menu shortcut and Uninstall key) name the service
//! image `bin/ghostlight-service`. Reconciling is idempotent: what is current is left alone. A native-host
//! manifest that names another path is reclaimed. A client entry Ghostlight does not own, and one
//! that starts Ghostlight's npm launcher, is reported and left as it is; only Fix changes it.
//!
//! Inside a Windows app container the registry and `AppData` writes reach only that app, so the
//! reconcile writes the manifest (below the home, which is shared) and leaves every registration
//! that would need a redirected write, naming each one in [`ReconcileReport::kept_private`].

use std::env;
use std::io;
use std::sync::OnceLock;

use ghostlight_relay::home::TEST_HOME_VARIABLE;
use serde::Serialize;

use super::command_path::{
    CommandPath, CommandPathActionResult, CommandPathError, CommandPathState,
    PATH_ENTRY_REGISTRATION,
};
use super::container::{AppContainer, Residence};
use super::desktop_entry::{
    DesktopIntegration, DesktopIntegrationActionResult, DesktopIntegrationError,
    DesktopIntegrationState,
};
use super::layout::Layout;
use super::macos_entry::{
    MacOsLaunchAgent, MacOsLaunchAgentActionResult, MacOsLaunchAgentError, MacOsLaunchAgentState,
};
use super::native_host::{NativeHostRegistry, NativeHostState, NATIVE_HOST_DIR_VARIABLE};
use super::user_assets::{UserAssetActionResult, UserAssetError, UserAssetState, UserAssets};
#[cfg(windows)]
use super::windows_entry::{EntryFate, WindowsEntryChange, WindowsEntryRemoval};
use super::{Attention, HarnessRegistry, HarnessState};
use crate::language::deployment as words;
#[cfg(windows)]
use crate::language::deployment::{
    INSTALLED_APPS_ENTRY, INSTALLED_APPS_ENTRY_REPLACING_OTHER, START_MENU_SHORTCUT,
};

/// Which registration surface a pending rewrite belongs to.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RegistrationKind {
    /// A Chromium browser native-host registration.
    NativeHost,
    /// An MCP client configuration entry.
    McpClient,
    /// A per-user shell or login resource.
    Platform,
}

/// A single installation preview. Keep changes, deliberate skips and failed checks
/// distinct so the caller can tell a clean installation from one it could not inspect.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
pub struct RegistrationPlan {
    pub registrations_to_rewrite: Vec<PendingRegistration>,
    pub registrations_skipped: Vec<PendingRegistration>,
    pub registration_failures: Vec<String>,
    /// Compare resolved locations internally. Never publish client paths in deployment output.
    #[serde(skip)]
    targets: std::collections::BTreeMap<String, String>,
}

impl RegistrationPlan {
    fn platform(&mut self, id: &str, inspection: Result<(&str, bool), impl std::fmt::Display>) {
        match inspection {
            Ok((state, write)) => self.record(RegistrationKind::Platform, id.into(), state, write),
            Err(error) => self.registration_failures.push(format!("{id}: {error}")),
        }
    }

    fn record(&mut self, kind: RegistrationKind, id: String, state: &str, write: bool) {
        let entry = PendingRegistration {
            kind,
            id,
            state: state.to_owned(),
        };
        if write {
            self.registrations_to_rewrite.push(entry);
        } else {
            self.registrations_skipped.push(entry);
        }
    }
}

/// One observed registration and the reason for its disposition.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct PendingRegistration {
    /// What kind of registration this is.
    pub kind: RegistrationKind,
    /// The browser or client identifier.
    pub id: String,
    /// The registration's state now, in plain words.
    pub state: String,
}

/// A client entry under Ghostlight's name that the reconcile did not change: one Ghostlight does
/// not own, or one that starts Ghostlight's npm launcher.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct UnchangedEntry {
    /// The client's name.
    pub client: String,
    /// The entry found, bounded, when there is one to show.
    pub found: Option<String>,
}

/// What one reconcile changed and what it left for a person.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
pub struct ReconcileReport {
    /// A fresh inspection under the installation lock changed the proposed work.
    pub replanned: bool,
    /// Browsers whose native-host registration was written.
    pub browsers: Vec<String>,
    /// Clients whose Ghostlight entry was rewritten to start the installed edge.
    pub clients_rewritten: Vec<String>,
    /// Client entries under Ghostlight's name that the reconcile leaves to a person.
    pub clients_unchanged: Vec<UnchangedEntry>,
    /// Platform entries that were written, in plain words.
    pub platform: Vec<String>,
    /// Whether a terminal that is already open lacks a change made to the command line; a new
    /// terminal has it.
    pub needs_new_terminal: bool,
    /// Registrations that could not be reconciled, each with its reason.
    pub failures: Vec<String>,
    /// The app container the reconcile ran in, when it had to leave registrations unwritten.
    pub container: Option<AppContainer>,
    /// Registrations left unwritten because the container keeps their registry or `AppData`
    /// location private; a regular terminal finishes them.
    pub kept_private: Vec<String>,
}

/// The Windows entries a reconcile would write, as a dry run reports them.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
pub struct PendingWindowsEntries {
    /// Entries a reconcile would write, in the words the reconcile reports them.
    pub would_update: Vec<String>,
    /// Entries inside an app container that a reconcile would leave unwritten, because the
    /// container keeps them private.
    pub kept_private: Vec<String>,
    /// The container `kept_private` is private to.
    pub container: Option<AppContainer>,
}

/// What removing the Windows entries did, or, for a dry run, would do.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct WindowsRemoval {
    /// Entries that were this installation's and were removed.
    pub removed: Vec<String>,
    /// Entries that do not name this installation and were left as they are.
    pub kept: Vec<String>,
    /// Entries that could not be read or removed, each with its reason.
    pub failures: Vec<String>,
}

/// The same per-user resources serve doctor, setup, removal and deployment.
/// Each native adapter checks ownership again at mutation and returns the observed result.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum PlatformIntent {
    Inspect,
    Install,
    Remove,
}

pub(crate) struct PlatformReport {
    pub command: Result<CommandPathActionResult, CommandPathError>,
    pub assets: Result<UserAssetActionResult, UserAssetError>,
    pub desktop: Result<DesktopIntegrationActionResult, DesktopIntegrationError>,
    pub login: Result<MacOsLaunchAgentActionResult, MacOsLaunchAgentError>,
}

impl PlatformIntent {
    pub(crate) fn run(self, residence: &Residence) -> PlatformReport {
        let command = CommandPath::in_residence(residence);
        let assets = UserAssets::discover();
        let desktop = DesktopIntegration::discover();
        PlatformReport {
            command: match self {
                Self::Inspect => command.check().map(|report| CommandPathActionResult {
                    report,
                    changed: false,
                    needs_new_terminal: false,
                    off_path: None,
                }),
                Self::Install => command.install(),
                Self::Remove => command.uninstall(),
            },
            assets: match self {
                Self::Inspect => assets.check().map(|report| UserAssetActionResult {
                    report,
                    changed: false,
                }),
                Self::Install => assets.install(),
                Self::Remove => assets.uninstall(),
            },
            desktop: match self {
                Self::Inspect => desktop
                    .check()
                    .map(|report| DesktopIntegrationActionResult {
                        report,
                        changed: false,
                    }),
                Self::Install => desktop.install(),
                Self::Remove => desktop.uninstall(),
            },
            login: self.login(&MacOsLaunchAgent::discover()),
        }
    }

    pub(super) fn login(
        self,
        agent: &MacOsLaunchAgent,
    ) -> Result<MacOsLaunchAgentActionResult, MacOsLaunchAgentError> {
        match self {
            Self::Inspect => agent.check().map(|report| MacOsLaunchAgentActionResult {
                report,
                changed: false,
            }),
            Self::Install => agent.install(),
            Self::Remove => agent.uninstall(),
        }
    }
}

/// The registrations of this user that name the installation, and which of them the installer
/// may change.
///
/// The client registry is built, and the clients' configurations read, only when
/// [`Self::pending`] or [`Self::reconcile`] first needs them, so the Windows entries' own calls
/// read none.
pub struct Registrations {
    native_hosts: Option<NativeHostRegistry>,
    /// The client registry, once built; `None` where no client entry may be reconciled.
    harnesses: Option<OnceLock<HarnessRegistry>>,
    platform_entries: bool,
    residence: Residence,
}

impl Registrations {
    /// This user's registrations.
    ///
    /// Under a test home (`GHOSTLIGHT_TEST_HOME`) only native-host registrations rooted by
    /// `GHOSTLIGHT_NATIVE_HOST_DIR` are reconciled, so a journey never rewrites the registrations
    /// of the person running it.
    #[must_use]
    pub fn discover() -> Self {
        let test_home = env::var_os(TEST_HOME_VARIABLE).is_some();
        Self {
            native_hosts: native_hosts_allowed().then(NativeHostRegistry::discover),
            harnesses: (!test_home).then(OnceLock::new),
            platform_entries: !test_home,
            residence: Residence::detect(),
        }
    }

    /// Registrations over the given native hosts and clients, without platform entries, for
    /// tests that must not touch the machine.
    #[cfg(test)]
    pub(crate) fn isolated(native_hosts: NativeHostRegistry, harnesses: HarnessRegistry) -> Self {
        Self {
            native_hosts: Some(native_hosts),
            harnesses: Some(OnceLock::from(harnesses)),
            platform_entries: false,
            residence: Residence::Regular,
        }
    }

    /// The same registrations, run as if from inside `container`.
    #[cfg(test)]
    pub(crate) fn inside(mut self, container: AppContainer) -> Self {
        self.residence = Residence::AppContainer(container);
        self
    }

    /// The client registry, built at its first use; none where no client entry may be reconciled.
    fn harnesses(&self) -> Option<&HarnessRegistry> {
        self.harnesses
            .as_ref()
            .map(|clients| clients.get_or_init(HarnessRegistry::discover))
    }

    /// Inspect each independent resource for an ordinary deployment. No registration
    /// from this snapshot authorizes a write on its own.
    pub fn pending(&self, layout: &Layout, version: &str) -> RegistrationPlan {
        let mut plan = RegistrationPlan::default();
        if let Some(hosts) = &self.native_hosts {
            match hosts.check() {
                Ok(report) => {
                    for browser in report.browsers {
                        let candidate = browser.state.install_candidate();
                        let private = candidate && report.private_view.is_some();
                        plan.record(
                            RegistrationKind::NativeHost,
                            browser.id,
                            if private {
                                "shared manifest only, registry private"
                            } else {
                                words::browser_state(browser.state)
                            },
                            candidate,
                        );
                    }
                }
                Err(error) => plan
                    .registration_failures
                    .push(words::browser_connections_failed(&error)),
            }
        }
        if let Some(clients) = self.harnesses() {
            match clients.refresh() {
                Ok(summaries) => {
                    for summary in summaries {
                        let write = summary.owned_update_candidate();
                        if write {
                            plan.targets
                                .insert(summary.id.clone(), summary.config_path.clone());
                        }
                        let state = if summary.private_view {
                            "private view"
                        } else if summary.copy_only {
                            "manual setup"
                        } else if matches!(
                            summary.attention,
                            Some(Attention::Unreadable | Attention::Malformed)
                        ) {
                            plan.registration_failures
                                .push(format!("{}: {}", summary.label, summary.detail));
                            &summary.detail
                        } else {
                            words::client_state(summary.state)
                        };
                        plan.record(RegistrationKind::McpClient, summary.id, state, write);
                    }
                }
                Err(error) => plan
                    .registration_failures
                    .push(words::mcp_clients_failed(&error)),
            }
        }
        if self.platform_entries {
            let entries = PlatformIntent::Inspect.run(&self.residence);
            plan.platform(
                "command link",
                entries.command.map(|r| {
                    (
                        words::command_state(r.report.state),
                        matches!(
                            r.report.state,
                            CommandPathState::Missing | CommandPathState::Updatable
                        ),
                    )
                }),
            );
            plan.platform(
                "manual pages",
                entries.assets.map(|r| {
                    (
                        words::documentation_state(r.report.state),
                        r.report.state == UserAssetState::Missing,
                    )
                }),
            );
            plan.platform(
                "applications entry",
                entries.desktop.map(|r| {
                    (
                        words::applications_state(r.report.state),
                        matches!(
                            r.report.state,
                            DesktopIntegrationState::Missing | DesktopIntegrationState::Updatable
                        ),
                    )
                }),
            );
            plan.platform(
                "launch agent",
                entries.login.map(|r| {
                    (
                        r.report.state.label(),
                        matches!(
                            r.report.state,
                            MacOsLaunchAgentState::Missing | MacOsLaunchAgentState::Updatable
                        ),
                    )
                }),
            );
            match self.pending_windows_entries(layout, version) {
                Ok(entries) => {
                    for id in entries.would_update {
                        plan.record(RegistrationKind::Platform, id, "requires update", true);
                    }
                    for id in entries.kept_private {
                        plan.record(RegistrationKind::Platform, id, "private view", false);
                    }
                }
                Err(error) => plan
                    .registration_failures
                    .push(windows_entries_failure(&error)),
            }
        }
        plan
    }

    /// Replan after image replacement under the installation lock. The adapters
    /// still recheck ownership at the point of change.
    pub fn reconcile(
        &self,
        layout: &Layout,
        version: &str,
        preview: &RegistrationPlan,
    ) -> ReconcileReport {
        let current = self.pending(layout, version);
        let mut report = ReconcileReport {
            replanned: &current != preview,
            failures: current.registration_failures,
            ..ReconcileReport::default()
        };
        let mut browsers = Vec::new();
        for change in &current.registrations_to_rewrite {
            match change.kind {
                RegistrationKind::NativeHost => browsers.push(change.id.clone()),
                RegistrationKind::McpClient => {
                    if let Some(clients) = self.harnesses() {
                        match clients.reconcile_owned(&change.id, &current.targets[&change.id]) {
                            Ok(Some(result))
                                if result.changed
                                    && result.summary.state == HarnessState::Installed =>
                            {
                                report.clients_rewritten.push(result.summary.label)
                            }
                            Ok(_) => report.replanned = true,
                            Err(error) => report.failures.push(format!("{}: {error}", change.id)),
                        }
                    }
                }
                RegistrationKind::Platform => {}
            }
        }
        if !browsers.is_empty() {
            if let Some(hosts) = &self.native_hosts {
                reconcile_native_hosts(hosts, &browsers, &mut report);
            }
        }
        if let Some(clients) = self.harnesses() {
            for summary in clients.summaries() {
                match summary.state {
                    HarnessState::Updatable if summary.private_view => report
                        .kept_private
                        .push(words::mcp_client_name(&summary.label)),
                    HarnessState::NeedsAttention => report.clients_unchanged.push(UnchangedEntry {
                        client: summary.label,
                        found: summary.evidence,
                    }),
                    _ => {}
                }
            }
        }
        if self.platform_entries {
            reconcile_platform(layout, version, &self.residence, &mut report);
        }
        self.name_container(&mut report);
        report
    }

    /// Point only the Windows entries (the Start-menu shortcut and the Uninstall key) at the
    /// installation in `layout`, whose service is `version`: the part of [`Self::reconcile`] the
    /// `install` command does not otherwise reach. Inside an app container the entries are named
    /// in [`ReconcileReport::kept_private`] and not written. Other platforms have none.
    pub fn reconcile_windows_entries(&self, layout: &Layout, version: &str) -> ReconcileReport {
        let mut report = ReconcileReport::default();
        if self.platform_entries {
            reconcile_windows(layout, version, &self.residence, &mut report);
        }
        self.name_container(&mut report);
        report
    }

    /// The Windows entries [`Self::reconcile_windows_entries`] would write now, in the words the
    /// reconcile reports them. Inside an app container the out-of-date ones are the ones it would
    /// leave unwritten, so they are named as kept private instead. Nothing is changed.
    pub fn pending_windows_entries(
        &self,
        layout: &Layout,
        version: &str,
    ) -> io::Result<PendingWindowsEntries> {
        if !self.platform_entries {
            return Ok(PendingWindowsEntries::default());
        }
        pending_windows(layout, version, &self.residence)
    }

    /// Remove the Windows Start-menu shortcut and Uninstall key when they are this installation's;
    /// entries that name anything else are left and named in [`WindowsRemoval::kept`].
    ///
    /// Inside an app container nothing is touched: a removal there would reach only that app's
    /// view, and `ghostlight uninstall` is refused there before it gets this far. Other platforms
    /// have no such entries.
    pub fn remove_windows_entries(&self, layout: &Layout) -> WindowsRemoval {
        self.windows_removal(layout, true)
    }

    /// What [`Self::remove_windows_entries`] would remove now. Nothing is changed.
    pub fn pending_windows_removals(&self, layout: &Layout) -> WindowsRemoval {
        self.windows_removal(layout, false)
    }

    /// The removal of the Windows entries, carried out when `apply` is set.
    fn windows_removal(&self, layout: &Layout, apply: bool) -> WindowsRemoval {
        if !self.platform_entries || self.residence.container().is_some() {
            return WindowsRemoval::default();
        }
        removal_of_windows(layout, apply)
    }

    /// Record the container a reconcile ran in when it had to leave registrations unwritten.
    fn name_container(&self, report: &mut ReconcileReport) {
        if !report.kept_private.is_empty() {
            report.container = self.residence.container().cloned();
        }
    }
}

/// How the reports word `error`, which stopped the Windows entries from being read or written.
#[must_use]
pub fn windows_entries_failure(error: &io::Error) -> String {
    words::windows_entries_failed(error)
}

/// Whether this process may change native-host registrations: always for a real home, and under
/// a test home only when `GHOSTLIGHT_NATIVE_HOST_DIR` roots them somewhere else.
#[must_use]
pub fn native_hosts_allowed() -> bool {
    env::var_os(TEST_HOME_VARIABLE).is_none() || env::var_os(NATIVE_HOST_DIR_VARIABLE).is_some()
}

/// Write every supported browser's manifest, reclaiming one that names another host.
/// Manifests Ghostlight does not own are left for a person.
fn reconcile_native_hosts(
    hosts: &NativeHostRegistry,
    ids: &[String],
    report: &mut ReconcileReport,
) {
    match hosts.install_selected(ids) {
        Ok(result) => {
            for browser in result.report.browsers {
                if !ids.contains(&browser.id) {
                    continue;
                }
                if result.private.contains(&browser.name) {
                    report
                        .kept_private
                        .push(words::browser_connection_name(&browser.name));
                } else if browser.state == NativeHostState::Current {
                    report.browsers.push(browser.name);
                } else {
                    report.replanned = true;
                }
            }
        }
        Err(error) => report
            .failures
            .push(words::browser_connections_failed(&error)),
    }
}

/// Write the platform's own entries for the installed service.
fn reconcile_platform(
    layout: &Layout,
    version: &str,
    residence: &Residence,
    report: &mut ReconcileReport,
) {
    let entries = PlatformIntent::Install.run(residence);
    match entries.command {
        Ok(result) if result.changed => {
            report.platform.push(format!(
                "command link: {}",
                words::command_state(result.report.state)
            ));
            report.needs_new_terminal |= result.needs_new_terminal;
        }
        Ok(result) if result.report.state == CommandPathState::PrivateView => {
            report.kept_private.push(PATH_ENTRY_REGISTRATION.to_owned());
        }
        Ok(_) => {}
        Err(error) => report.failures.push(format!("Command link: {error}")),
    }
    match entries.assets {
        Ok(result) if result.changed => report.platform.push(format!(
            "manual pages: {}",
            words::documentation_state(result.report.state)
        )),
        Ok(_) => {}
        Err(error) => report.failures.push(format!("Manual pages: {error}")),
    }
    match entries.desktop {
        Ok(result) if result.changed => report.platform.push(format!(
            "applications entry: {}",
            words::applications_state(result.report.state)
        )),
        Ok(_) => {}
        Err(error) => report.failures.push(format!("Applications entry: {error}")),
    }
    match entries.login {
        Ok(result) if result.changed => report
            .platform
            .push(format!("launch agent: {}", result.report.state.label())),
        Ok(_) => {}
        Err(error) => report.failures.push(format!("Launch agent: {error}")),
    }
    reconcile_windows(layout, version, residence, report);
}

/// Write the Start-menu shortcut and the Uninstall key.
///
/// Inside an app container both would land in that app's private view, so neither is written;
/// each one that is out of date is named in [`ReconcileReport::kept_private`], and the next
/// install from a regular terminal writes it.
#[cfg(windows)]
fn reconcile_windows(
    layout: &Layout,
    version: &str,
    residence: &Residence,
    report: &mut ReconcileReport,
) {
    reconcile_entries(
        residence,
        report,
        || super::windows_entry::plan(layout, version),
        || super::windows_entry::reconcile(layout, version),
    );
}

/// Apply `apply` to the Windows entries, or, inside an app container, only name what `plan` says
/// is out of date.
#[cfg(windows)]
fn reconcile_entries(
    residence: &Residence,
    report: &mut ReconcileReport,
    plan: impl FnOnce() -> std::io::Result<WindowsEntryChange>,
    apply: impl FnOnce() -> std::io::Result<WindowsEntryChange>,
) {
    if residence.container().is_some() {
        match plan() {
            Ok(change) => report.kept_private.extend(private_names(&change)),
            Err(error) => report.failures.push(windows_entries_failure(&error)),
        }
        return;
    }
    match apply() {
        Ok(change) => report.platform.extend(entry_names(&change)),
        Err(error) => report.failures.push(windows_entries_failure(&error)),
    }
}

/// How the reports name what `change` wrote.
#[cfg(windows)]
fn entry_names(change: &WindowsEntryChange) -> Vec<String> {
    let mut names = Vec::new();
    if change.shortcut {
        names.push(START_MENU_SHORTCUT.to_owned());
    }
    if change.uninstall_key {
        names.push(
            if change.other_removed {
                INSTALLED_APPS_ENTRY_REPLACING_OTHER
            } else {
                INSTALLED_APPS_ENTRY
            }
            .to_owned(),
        );
    }
    names
}

/// How the reports name what `change` would write inside an app container, where it is not.
#[cfg(windows)]
fn private_names(change: &WindowsEntryChange) -> Vec<String> {
    let mut names = Vec::new();
    if change.shortcut {
        names.push(START_MENU_SHORTCUT.to_owned());
    }
    if change.uninstall_key {
        names.push(INSTALLED_APPS_ENTRY.to_owned());
    }
    names
}

/// The Windows entries a reconcile would write now, or inside a container leave unwritten.
#[cfg(windows)]
fn pending_windows(
    layout: &Layout,
    version: &str,
    residence: &Residence,
) -> io::Result<PendingWindowsEntries> {
    super::windows_entry::plan(layout, version).map(|change| pending_from(&change, residence))
}

/// Sort what `change` names into what a reconcile would write and what `residence` keeps private.
#[cfg(windows)]
fn pending_from(change: &WindowsEntryChange, residence: &Residence) -> PendingWindowsEntries {
    match residence.container() {
        Some(container) => PendingWindowsEntries {
            kept_private: private_names(change),
            container: Some(container.clone()),
            ..PendingWindowsEntries::default()
        },
        None => PendingWindowsEntries {
            would_update: entry_names(change),
            ..PendingWindowsEntries::default()
        },
    }
}

/// Remove, or with `apply` unset only plan the removal of, the entries that are this
/// installation's.
#[cfg(windows)]
fn removal_of_windows(layout: &Layout, apply: bool) -> WindowsRemoval {
    report_removal(&if apply {
        super::windows_entry::remove(layout)
    } else {
        super::windows_entry::plan_removal(layout)
    })
}

/// Name each entry of `removal` under what became of it.
#[cfg(windows)]
fn report_removal(removal: &WindowsEntryRemoval) -> WindowsRemoval {
    let mut report = WindowsRemoval::default();
    for (name, fate) in [
        (START_MENU_SHORTCUT, &removal.shortcut),
        (INSTALLED_APPS_ENTRY, &removal.uninstall_key),
    ] {
        match fate {
            EntryFate::Absent => {}
            EntryFate::Removed => report.removed.push(name.to_owned()),
            EntryFate::Kept => report.kept.push(name.to_owned()),
            EntryFate::Failed(reason) => report.failures.push(format!("{name}: {reason}")),
        }
    }
    report
}

/// Other platforms have no Start menu or Uninstall key to write.
#[cfg(not(windows))]
fn pending_windows(
    _layout: &Layout,
    _version: &str,
    _residence: &Residence,
) -> io::Result<PendingWindowsEntries> {
    Ok(PendingWindowsEntries::default())
}

/// Other platforms have no Start menu or Uninstall key to remove.
#[cfg(not(windows))]
fn removal_of_windows(_layout: &Layout, _apply: bool) -> WindowsRemoval {
    WindowsRemoval::default()
}

/// Other platforms have no Start menu or Uninstall key.
#[cfg(not(windows))]
fn reconcile_windows(
    _layout: &Layout,
    _version: &str,
    _residence: &Residence,
    _report: &mut ReconcileReport,
) {
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use ghostlight_relay::home::EDGE_EXECUTABLE_NAME;
    use serde_json::{json, Value};

    use super::super::layout::RETIRED_MCP_CONNECTOR_NAME;
    use super::super::native_host::HOST_NAME;
    use super::*;
    use crate::scratch::Scratch;

    /// File name of the retired MCP connector, which client entries written for earlier builds
    /// still name.
    fn retired_mcp_connector() -> String {
        format!(
            "{RETIRED_MCP_CONNECTOR_NAME}{}",
            std::env::consts::EXE_SUFFIX
        )
    }

    /// Browser whose manifest the tests plant.
    const BROWSER: &str = "chrome";

    struct Fixture {
        _scratch: Scratch,
        layout: Layout,
        root: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let scratch = Scratch::new();
            let root = fs::canonicalize(scratch.path()).unwrap();
            let layout = Layout::new(root.join("home"));
            fs::create_dir_all(layout.bin()).unwrap();
            fs::write(layout.edge(), b"edge").unwrap();
            Self {
                _scratch: scratch,
                layout,
                root,
            }
        }

        fn private_registrations(&self, app: &str) -> Registrations {
            Registrations::isolated(
                NativeHostRegistry::isolated(&self.root.join("hosts"), &self.layout.edge()),
                HarnessRegistry::isolated_inside(
                    &self.root.join("clients"),
                    &self.layout.edge(),
                    &self.layout.state(),
                    AppContainer { app: app.into() },
                ),
            )
            .inside(AppContainer { app: app.into() })
        }

        fn registrations(&self) -> Registrations {
            Registrations::isolated(
                NativeHostRegistry::isolated(&self.root.join("hosts"), &self.layout.edge()),
                HarnessRegistry::isolated(
                    &self.root.join("clients"),
                    &self.layout.edge(),
                    &self.layout.state(),
                ),
            )
        }

        fn reconcile(&self, registrations: &Registrations) -> ReconcileReport {
            let plan = registrations.pending(&self.layout, "2.0.0");
            registrations.reconcile(&self.layout, "2.0.0", &plan)
        }

        fn manifest(&self) -> PathBuf {
            NativeHostRegistry::isolated(&self.root.join("hosts"), &self.layout.edge())
                .isolated_manifest(BROWSER)
        }

        fn client_config(&self, relative: &str) -> PathBuf {
            relative
                .split('/')
                .fold(self.root.join("clients"), |path, part| path.join(part))
        }

        fn write_json(path: &Path, value: &Value) {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, serde_json::to_string_pretty(value).unwrap()).unwrap();
        }
    }

    /// Protects ADR-0197 Decisions 13 and 14 and ADR-0199 Decision 1: a reconcile points every
    /// registration Ghostlight owns at `bin`, once. A manifest naming another host is reclaimed
    /// and a second reconcile finds nothing to do; an owned client entry is rewritten while one
    /// that starts the npm launcher is reported and left as it is. Inside another app's container
    /// nothing that would land in that app's private view is written, it is named instead, and
    /// inside the client's own container the client is rewritten.
    #[test]
    fn a_reconcile_points_what_it_owns_at_bin_once_and_leaves_the_rest() {
        {
            let fixture = Fixture::new();
            let old = fixture.root.join("old").join(EDGE_EXECUTABLE_NAME);
            Fixture::write_json(
                &fixture.manifest(),
                &json!({
                    "name": HOST_NAME,
                    "description": "Ghostlight browser connector",
                    "path": old,
                    "type": "stdio",
                    "allowed_origins": [],
                }),
            );
            let registrations = fixture.registrations();
            assert!(registrations
                .pending(&fixture.layout, "2.0.0")
                .registrations_to_rewrite
                .iter()
                .any(
                    |pending| pending.kind == RegistrationKind::NativeHost && pending.id == BROWSER
                ));
            let report = fixture.reconcile(&registrations);
            assert!(report.failures.is_empty(), "{report:?}");
            assert!(!report.browsers.is_empty());
            let manifest: Value =
                serde_json::from_str(&fs::read_to_string(fixture.manifest()).unwrap()).unwrap();
            assert_eq!(
                fs::canonicalize(manifest["path"].as_str().unwrap()).unwrap(),
                fs::canonicalize(fixture.layout.edge()).unwrap()
            );
            let again = fixture.reconcile(&fixture.registrations());
            assert!(again.browsers.is_empty(), "{again:?}");
            let broken = fixture.client_config("config/Claude/claude_desktop_config.json");
            fs::create_dir_all(broken.parent().unwrap()).unwrap();
            fs::write(&broken, b"{").unwrap();
            // A broken client must not hide or block an independent repair.
            let mut outdated = manifest;
            outdated["path"] = json!(old);
            Fixture::write_json(&fixture.manifest(), &outdated);
            let preview = registrations.pending(&fixture.layout, "2.0.0");
            assert!(preview
                .registration_failures
                .iter()
                .any(|line| line.contains("Claude Desktop")));
            let report = registrations.reconcile(&fixture.layout, "2.0.0", &preview);
            assert_eq!(report.failures, preview.registration_failures);
            assert!(!report.replanned);
            assert!(!report.browsers.is_empty());
            let after = registrations.pending(&fixture.layout, "2.0.0");
            assert_eq!(after.registration_failures, report.failures);
            assert!(after.registrations_to_rewrite.is_empty());
            assert_eq!(fs::read(broken).unwrap(), b"{");
        }
        {
            let fixture = Fixture::new();
            let owned = fixture.client_config("config/Claude/claude_desktop_config.json");
            let old_connector = fixture.root.join("old").join(retired_mcp_connector());
            Fixture::write_json(
                &owned,
                &json!({"mcpServers": {"ghostlight": {"command": old_connector}}}),
            );
            let npx = fixture.client_config("home/.cline/data/settings/cline_mcp_settings.json");
            let npx_entry = json!({"mcpServers": {"ghostlight": {"command": "npx", "args": ["-y", "ghostlight"]}}});
            Fixture::write_json(&npx, &npx_entry);
            let npx_before = fs::read(&npx).unwrap();
            let owned_before = fs::read(&owned).unwrap();

            let private = fixture.private_registrations("OpenAI.Codex");
            let preview = private.pending(&fixture.layout, "2.0.0");
            assert!(preview
                .registrations_skipped
                .iter()
                .any(|r| r.id == "claude-desktop" && r.state == "private view"));
            assert!(!preview
                .registrations_to_rewrite
                .iter()
                .any(|r| r.kind == RegistrationKind::McpClient));
            let report = private.reconcile(&fixture.layout, "2.0.0", &preview);
            assert!(!report.replanned);
            assert!(report.failures.is_empty(), "{report:?}");
            assert!(report.clients_rewritten.is_empty(), "{report:?}");
            assert_eq!(report.kept_private, ["Claude Desktop MCP client"]);
            assert_eq!(
                report.container,
                Some(AppContainer {
                    app: "OpenAI.Codex".into()
                })
            );
            assert_eq!(fs::read(&owned).unwrap(), owned_before);

            let regular = fixture.registrations();
            let preview = regular.pending(&fixture.layout, "2.0.0");
            assert!(preview
                .registrations_to_rewrite
                .iter()
                .any(|r| r.id == "claude-desktop"));
            // Losing ownership between plan and apply must not turn an update into an install.
            Fixture::write_json(&owned, &json!({"mcpServers":{"unrelated":{}}}));
            let foreign = fs::read(&owned).unwrap();
            let drifted = regular.reconcile(&fixture.layout, "2.0.0", &preview);
            assert!(drifted.replanned);
            assert!(drifted.clients_rewritten.is_empty());
            assert_eq!(fs::read(&owned).unwrap(), foreign);
            fs::write(&owned, &owned_before).unwrap();
            assert!(regular
                .harnesses()
                .unwrap()
                .reconcile_owned("claude-desktop", "different")
                .unwrap()
                .is_none());
            assert_eq!(fs::read(&owned).unwrap(), owned_before);
            let report = fixture.reconcile(&regular);
            assert!(!report.replanned);
            assert!(report.failures.is_empty(), "{report:?}");
            assert!(report.kept_private.is_empty(), "{report:?}");
            assert_eq!(report.container, None);
            assert_eq!(report.clients_rewritten, ["Claude Desktop"]);
            assert_eq!(report.clients_unchanged.len(), 1, "{report:?}");
            assert!(report.clients_unchanged[0]
                .found
                .as_deref()
                .is_some_and(|found| found.contains("npx")));
            assert_eq!(fs::read(&npx).unwrap(), npx_before);
            let rewritten: Value =
                serde_json::from_str(&fs::read_to_string(&owned).unwrap()).unwrap();
            assert_eq!(
                Path::new(
                    rewritten["mcpServers"]["ghostlight"]["command"]
                        .as_str()
                        .unwrap()
                ),
                fixture.layout.edge()
            );
        }
        {
            let fixture = Fixture::new();
            let owned = fixture.client_config("config/Claude/claude_desktop_config.json");
            let old_connector = fixture.root.join("old").join(retired_mcp_connector());
            Fixture::write_json(
                &owned,
                &json!({"mcpServers": {"ghostlight": {"command": old_connector}}}),
            );
            let report = fixture.reconcile(&fixture.private_registrations("Claude"));
            assert!(report.failures.is_empty(), "{report:?}");
            assert_eq!(report.clients_rewritten, ["Claude Desktop"]);
            assert!(report.kept_private.is_empty(), "{report:?}");
            assert_eq!(report.container, None);
        }
        #[cfg(windows)]
        {
            let stale = || {
                Ok(WindowsEntryChange {
                    shortcut: true,
                    uninstall_key: true,
                    other_removed: false,
                })
            };
            let container = Residence::AppContainer(AppContainer {
                app: "Claude".into(),
            });
            let mut report = ReconcileReport::default();
            reconcile_entries(&container, &mut report, stale, || {
                panic!("a container must not write its private view")
            });
            assert_eq!(
                report.kept_private,
                ["Start-menu shortcut", "installed-apps entry"]
            );
            assert!(report.platform.is_empty(), "{report:?}");

            let mut report = ReconcileReport::default();
            reconcile_entries(
                &Residence::Regular,
                &mut report,
                || panic!("a regular install writes without planning"),
                stale,
            );
            assert_eq!(
                report.platform,
                ["Start-menu shortcut", "installed-apps entry"]
            );
            assert!(report.kept_private.is_empty(), "{report:?}");

            for residence in [container, Residence::Regular] {
                let mut report = ReconcileReport::default();
                reconcile_entries(
                    &residence,
                    &mut report,
                    || Err(io::Error::other("no registry")),
                    || Err(io::Error::other("no registry")),
                );
                assert_eq!(report.failures, ["Start menu: no registry"]);
            }
        }
    }
}
