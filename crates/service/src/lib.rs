//! The service: Ghostlight's product authority, and everything else the `ghostlight-service`
//! executable is (docs/1.0/ARCHITECTURE.md).
//!
//! One part has three names here. The directory is `crates/service`, the package is
//! `ghostlight-service` and this library `ghostlight_service`, and the process-diagnostics
//! component, with its log files, is `orchestrator`. All three are the service. None is renamed:
//! the ADRs, the install layout and the diagnostics log names read them.
//!
//! The product authority, which every model-requested call crosses once:
//!
//! - [`service`]: the persistent service, its lifetime, its one relay endpoint and the streams it
//!   serves.
//! - [`intake`]: how a caller's request enters the service: the opening, the MCP engine and the
//!   shell's stream contract.
//! - [`language`]: every word Ghostlight accepts and every word it says.
//! - [`ops`]: the single application executor, its completion path, typed arrival digests, and
//!   its 23 vertical operation slices.
//! - [`session`]: the workspace aggregate, its handles, ownership, generations and leases.
//! - [`authority`]: the policy authority and its final-boundary decisions.
//! - [`chromium`]: the Chromium port and protocol 4 adapter.
//! - [`presentation`]: content-free feedback in the browser.
//! - [`audit`], [`events`] and [`provenance`]: the audit writer (with [`audit::diagnostics`]),
//!   the closed domain events and connection evidence.
//!
//! The rest of the executable:
//!
//! - [`cli`]: the command line, every typed command from its arguments to its exit.
//! - [`host`]: everything that puts Ghostlight on a computer, keeps it current and takes it
//!   off.
//! - [`agent`]: who an agent is and what the window shows for it.
//! - [`workbench`]: the desktop workbench the UI's window shows, served on loopback.

#[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
compile_error!("Ghostlight supports Windows, Linux, and macOS only.");

pub mod agent;
pub mod audit;
pub mod authority;
pub mod chromium;
pub mod cli;
#[path = "../../desktop_launch.rs"]
mod desktop_launch;
pub mod events;
pub mod host;
pub mod intake;
pub mod language;
pub mod ops;
pub mod presentation;
pub mod provenance;
#[cfg(test)]
pub(crate) mod scratch;
pub mod service;
pub mod session;
pub(crate) mod sync;
pub mod workbench;
