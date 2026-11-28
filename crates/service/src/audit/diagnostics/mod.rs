//! The service's process-diagnostics hub: it owns this process's sink and performs the
//! person-facing toggle act for every surface.

pub mod sink;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::audit::diagnostics::sink::{
    event, resolve, set_marker, Activation, Component, Level, Sink,
};

use crate::chromium::AdapterLifecycleObserver;

/// A session left the browser it worked in, which was not connected, for a connected one; the
/// detail names the workspace, both browsers and why (ADR-0196 Decision 12 amendment, 2026-11-13).
/// The process log is the one place the move is told. The name is the service's own; the other
/// event names are `crate::audit::diagnostics::sink::event`.
pub const SESSION_BROWSER_MOVED: &str = "session_browser_moved";

/// A point-in-time read of the diagnostics state for `doctor` and the workbench. It observes
/// only; it never demand-starts anything.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct DiagnosticsReport {
    /// The active activation layer.
    pub layer: &'static str,
    /// The directory diagnostics write into, when active.
    pub directory: Option<String>,
    /// Bytes of diagnostics log files currently on disk.
    pub used_bytes: u64,
}

/// Observe the diagnostics state of the Ghostlight home `home`.
#[must_use]
pub fn observe(home: &Path) -> DiagnosticsReport {
    let activation = resolve(None, home);
    let layer = activation.layer();
    // The folder is named even while off: retained logs stay readable there, and the folder is
    // where the next activation will write.
    let directory = Some(
        activation
            .directory()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| crate::audit::diagnostics::sink::default_directory(home))
            .to_string_lossy()
            .into(),
    );
    let folder: std::path::PathBuf = directory
        .as_ref()
        .map(std::path::PathBuf::from)
        .expect("the report always names a folder");
    let used_bytes = std::fs::read_dir(&folder)
        .map(|entries| {
            entries
                .flatten()
                .filter(|entry| entry.file_name().to_string_lossy().ends_with(".jsonl"))
                .filter_map(|entry| entry.metadata().ok())
                .map(|meta| meta.len())
                .sum::<u64>()
        })
        .unwrap_or(0);
    DiagnosticsReport {
        layer,
        directory,
        used_bytes,
    }
}

/// The orchestrator-owned hub around the shared process sink (ADR-0145).
pub struct DiagnosticsHub {
    sink: Arc<Sink>,
    home: PathBuf,
}

impl DiagnosticsHub {
    /// Birth the hub's sink from the process environment and log the process start.
    pub fn birth(home: &Path) -> Arc<Self> {
        let sink = Sink::birth(Component::Orchestrator, env!("CARGO_PKG_VERSION"), home);
        sink.emit(
            event::PROCESS_STARTED,
            Level::Info,
            None,
            "service starting",
        );
        Arc::new(Self {
            sink,
            home: home.to_path_buf(),
        })
    }

    /// A hub whose sink writes into `directory`, for a test that reads what the process log says.
    #[cfg(test)]
    pub fn for_tests_in(directory: &Path) -> Arc<Self> {
        let sink = Sink::birth_with(
            Component::Orchestrator,
            env!("CARGO_PKG_VERSION"),
            directory,
            Some(directory.to_path_buf()),
            None,
        );
        Arc::new(Self {
            sink,
            home: directory.to_path_buf(),
        })
    }

    /// A hub whose sink is off and silent, for test fixtures.
    #[cfg(test)]
    pub fn for_tests() -> Arc<Self> {
        let sink = Sink::birth_with(
            Component::Orchestrator,
            env!("CARGO_PKG_VERSION"),
            Path::new("/ghostlight-test"),
            None,
            None,
        );
        Arc::new(Self {
            sink,
            home: PathBuf::from("/ghostlight-test"),
        })
    }

    /// The shared sink, for direct operational event emission at owned seams.
    pub fn sink(&self) -> Arc<Sink> {
        Arc::clone(&self.sink)
    }

    /// The directory diagnostics write into, when active.
    pub fn directory(&self) -> Option<PathBuf> {
        self.sink.activation().directory().map(Path::to_path_buf)
    }

    /// A point-in-time report for `doctor` and the workbench.
    #[must_use]
    pub fn report(&self) -> DiagnosticsReport {
        observe(&self.home)
    }

    /// The person-facing toggle act: flip the marker, then let the sink re-evaluate.
    pub fn toggle(&self) {
        let on = matches!(self.sink.activation(), Activation::Off);
        self.sink.emit(
            event::DIAGNOSTICS_TOGGLE_REQUESTED,
            Level::Info,
            None,
            if on { "on" } else { "off" },
        );
        if let Err(error) = set_marker(&self.home, on) {
            self.sink.emit(
                event::DIAGNOSTICS_TOGGLED,
                Level::Warn,
                None,
                &format!("marker write failed: {error}"),
            );
        }
        self.sink.evaluate();
        self.sink.emit(
            event::DIAGNOSTICS_TOGGLED,
            Level::Info,
            None,
            &format!("layer now {}", self.sink.activation().layer()),
        );
    }
}

impl AdapterLifecycleObserver for DiagnosticsHub {
    fn adapter_attached(&self, browser_id: &str, replaced: bool) {
        let detail = if replaced {
            format!("{browser_id} replaced a prior connection")
        } else {
            format!("{browser_id} attached")
        };
        self.sink
            .emit(event::ADAPTER_ATTACHED, Level::Info, None, &detail);
    }

    fn adapter_detached(&self, browser_id: &str) {
        self.sink.emit(
            event::ADAPTER_DISCONNECTED,
            Level::Info,
            None,
            &format!("{browser_id} disconnected"),
        );
    }

    /// An attached adapter that stops answering is not a disconnect, and new work stops before
    /// dispatch while it lasts, so the transition is logged on its own.
    fn adapter_unanswered(&self, browser_id: &str) {
        self.sink.emit(
            event::HEARTBEAT_LOST,
            Level::Warn,
            None,
            &format!("{browser_id} stopped answering liveness probes"),
        );
    }

    fn adapter_answering(&self, browser_id: &str) {
        self.sink.emit(
            event::HEARTBEAT_RESUMED,
            Level::Info,
            None,
            &format!("{browser_id} answering again"),
        );
    }
}
