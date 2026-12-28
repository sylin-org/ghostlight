//! Ownership-checked per-user LaunchAgent entry for macOS installations.
//!
//! Writes `~/Library/LaunchAgents/org.sylin.ghostlight.plist` starting `bin/ghostlight-service`
//! with `serve` on login. Only files carrying Ghostlight's ownership marker and label are updated
//! or removed; foreign files and symbolic links are left untouched.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;
use thiserror::Error;

use super::files::{Link, Replace};
use crate::language::deployment as words;

const APPLICATION_ID: &str = ghostlight_relay::APPLICATION_ID;
const OWNERSHIP_MARKER: &str = "<!-- X-Ghostlight-Owned=true -->";
const SERVE_ARGUMENT: &str = "serve";

/// Current state of Ghostlight's per-user LaunchAgent registration.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MacOsLaunchAgentState {
    /// This operating system does not use a macOS LaunchAgent.
    NotApplicable,
    /// No Ghostlight-owned LaunchAgent plist exists.
    Missing,
    /// The LaunchAgent plist names this exact installed service executable.
    Current,
    /// A Ghostlight-owned LaunchAgent plist needs an ordinary version-path update.
    Updatable,
    /// A foreign file or symlink occupies Ghostlight's LaunchAgent plist location.
    NeedsAttention,
}

impl MacOsLaunchAgentState {
    /// Short state label for reconciliation reports.
    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::NotApplicable => "not applicable",
            Self::Missing => "missing",
            Self::Current => "current",
            Self::Updatable => "updatable",
            Self::NeedsAttention => "needs attention",
        }
    }
}

/// Read-only result for the per-user LaunchAgent plist.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct MacOsLaunchAgentReport {
    /// Current ownership and freshness state.
    pub state: MacOsLaunchAgentState,
    /// Product-authored explanation of the state.
    pub detail: String,
    /// Exact LaunchAgent plist location; absent outside macOS.
    pub plist: Option<PathBuf>,
}

/// Result of a LaunchAgent install or uninstall request.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct MacOsLaunchAgentActionResult {
    /// Whether an owned file changed.
    pub changed: bool,
    /// State observed after the action.
    pub report: MacOsLaunchAgentReport,
}

/// Product-owned macOS LaunchAgent integration service.
#[derive(Clone, Debug)]
pub struct MacOsLaunchAgent {
    context: MacOsLaunchAgentContext,
}

impl MacOsLaunchAgent {
    /// Discover the current service executable and user home.
    #[must_use]
    pub fn discover() -> Self {
        Self {
            context: MacOsLaunchAgentContext::system(),
        }
    }

    /// Inspect the LaunchAgent plist without changing it.
    pub fn check(&self) -> Result<MacOsLaunchAgentReport, MacOsLaunchAgentError> {
        inspect(&self.context)
    }

    /// Install or update the owned LaunchAgent plist.
    pub fn install(&self) -> Result<MacOsLaunchAgentActionResult, MacOsLaunchAgentError> {
        apply_install(&self.context)
    }

    /// Remove only the owned LaunchAgent plist.
    pub fn uninstall(&self) -> Result<MacOsLaunchAgentActionResult, MacOsLaunchAgentError> {
        apply_uninstall(&self.context)
    }
}

#[derive(Clone, Debug)]
struct MacOsLaunchAgentContext {
    macos: bool,
    executable: PathBuf,
    home: PathBuf,
}

impl MacOsLaunchAgentContext {
    fn system() -> Self {
        Self {
            macos: cfg!(target_os = "macos")
                && std::env::var_os(ghostlight_relay::home::TEST_HOME_VARIABLE).is_none(),
            executable: super::layout::Layout::current()
                .map(|layout| layout.service_executable())
                .unwrap_or_default(),
            home: super::user_dirs::UserDirs::system().home().to_path_buf(),
        }
    }

    fn plist_path(&self) -> PathBuf {
        self.home
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{APPLICATION_ID}.plist"))
    }
}

fn inspect(
    context: &MacOsLaunchAgentContext,
) -> Result<MacOsLaunchAgentReport, MacOsLaunchAgentError> {
    let plist = context.plist_path();
    let state = if !context.macos {
        MacOsLaunchAgentState::NotApplicable
    } else if symlink(&plist)? {
        MacOsLaunchAgentState::NeedsAttention
    } else {
        let existing = read_optional(&plist)?;
        let expected = render_plist(&context.executable);
        let owned = existing.as_deref().is_some_and(plist_owned);
        if existing.as_deref() == Some(expected.as_bytes()) {
            MacOsLaunchAgentState::Current
        } else if existing.is_some() && !owned {
            MacOsLaunchAgentState::NeedsAttention
        } else if owned {
            MacOsLaunchAgentState::Updatable
        } else {
            MacOsLaunchAgentState::Missing
        }
    };
    let detail = if context.macos {
        state_detail(state, &plist)
    } else {
        "macOS LaunchAgent integration is only used on macOS.".to_owned()
    };
    Ok(MacOsLaunchAgentReport {
        state,
        detail,
        plist: context.macos.then_some(plist),
    })
}

fn state_detail(state: MacOsLaunchAgentState, plist: &Path) -> String {
    match state {
        MacOsLaunchAgentState::NotApplicable => {
            "macOS LaunchAgent integration is only used on macOS.".to_owned()
        }
        MacOsLaunchAgentState::Missing => {
            format!(
                "No Ghostlight LaunchAgent plist exists at {}.",
                plist.display()
            )
        }
        MacOsLaunchAgentState::Current => {
            format!(
                "The owned LaunchAgent plist at {} starts this installation.",
                plist.display()
            )
        }
        MacOsLaunchAgentState::Updatable => {
            format!(
                "The owned LaunchAgent plist at {} points at an older installation.",
                plist.display()
            )
        }
        MacOsLaunchAgentState::NeedsAttention => {
            format!(
                "A foreign file or symlink occupies {} and was left untouched.",
                plist.display()
            )
        }
    }
}

fn apply_install(
    context: &MacOsLaunchAgentContext,
) -> Result<MacOsLaunchAgentActionResult, MacOsLaunchAgentError> {
    let before = inspect(context)?;
    if before.state == MacOsLaunchAgentState::NotApplicable
        || before.state == MacOsLaunchAgentState::Current
    {
        return Ok(MacOsLaunchAgentActionResult {
            changed: false,
            report: before,
        });
    }
    if before.state == MacOsLaunchAgentState::NeedsAttention {
        return Err(MacOsLaunchAgentError::ForeignState {
            plist: context.plist_path(),
        });
    }
    write_atomic(
        &context.plist_path(),
        render_plist(&context.executable).as_bytes(),
    )?;
    let report = inspect(context)?;
    if report.state != MacOsLaunchAgentState::Current {
        return Err(MacOsLaunchAgentError::VerificationFailed);
    }
    Ok(MacOsLaunchAgentActionResult {
        changed: true,
        report,
    })
}

fn apply_uninstall(
    context: &MacOsLaunchAgentContext,
) -> Result<MacOsLaunchAgentActionResult, MacOsLaunchAgentError> {
    let before = inspect(context)?;
    if before.state == MacOsLaunchAgentState::NotApplicable {
        return Ok(MacOsLaunchAgentActionResult {
            changed: false,
            report: before,
        });
    }
    let mut changed = false;
    let plist = context.plist_path();
    if !symlink(&plist)? && read_optional(&plist)?.as_deref().is_some_and(plist_owned) {
        remove_file(&plist)?;
        changed = true;
    }
    let report = inspect(context)?;
    if changed && report.state != MacOsLaunchAgentState::Missing {
        return Err(MacOsLaunchAgentError::VerificationFailed);
    }
    Ok(MacOsLaunchAgentActionResult { changed, report })
}

fn render_plist(executable: &Path) -> String {
    let executable = escape_xml(&executable.to_string_lossy());
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
         <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \
         \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
         {OWNERSHIP_MARKER}\n\
         <plist version=\"1.0\">\n\
         <dict>\n\
         \t<key>Label</key>\n\
         \t<string>{APPLICATION_ID}</string>\n\
         \t<key>ProgramArguments</key>\n\
         \t<array>\n\
         \t\t<string>{executable}</string>\n\
         \t\t<string>{SERVE_ARGUMENT}</string>\n\
         \t</array>\n\
         \t<key>RunAtLoad</key>\n\
         \t<true/>\n\
         </dict>\n\
         </plist>\n"
    )
}

fn escape_xml(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&apos;"),
            character => escaped.push(character),
        }
    }
    escaped
}

fn plist_owned(bytes: &[u8]) -> bool {
    std::str::from_utf8(bytes).is_ok_and(|source| {
        source.lines().any(|line| line.trim() == OWNERSHIP_MARKER)
            && source.contains("<key>Label</key>")
            && source.contains(&format!("<string>{APPLICATION_ID}</string>"))
    })
}

fn read_optional(path: &Path) -> Result<Option<Vec<u8>>, MacOsLaunchAgentError> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(source) => Err(MacOsLaunchAgentError::Read {
            path: path.to_path_buf(),
            source,
        }),
    }
}

fn symlink(path: &Path) -> Result<bool, MacOsLaunchAgentError> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => Ok(metadata.file_type().is_symlink()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(source) => Err(MacOsLaunchAgentError::Read {
            path: path.to_path_buf(),
            source,
        }),
    }
}

const ENTRY_WRITE: Replace = Replace {
    link: Link::Refuse,
    ..Replace::SHARED
};

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), MacOsLaunchAgentError> {
    ENTRY_WRITE
        .write(path, bytes)
        .map_err(|source| MacOsLaunchAgentError::Write {
            path: path.to_path_buf(),
            source,
        })
}

fn remove_file(path: &Path) -> Result<(), MacOsLaunchAgentError> {
    fs::remove_file(path).map_err(|source| MacOsLaunchAgentError::Write {
        path: path.to_path_buf(),
        source,
    })
}

/// Safe LaunchAgent integration failure.
#[derive(Debug, Error)]
pub enum MacOsLaunchAgentError {
    /// An owned location could not be read.
    #[error("{}", words::location_unreadable(.path, .source))]
    Read {
        /// File that could not be read.
        path: PathBuf,
        /// Operating-system error.
        source: io::Error,
    },
    /// An owned location could not be changed.
    #[error("{}", words::location_unwritable(.path, .source))]
    Write {
        /// File that could not be changed.
        path: PathBuf,
        /// Operating-system error.
        source: io::Error,
    },
    /// Foreign state occupies the exact product LaunchAgent plist path.
    #[error("A foreign LaunchAgent plist occupies {} and was left untouched.", .plist.display())]
    ForeignState {
        /// LaunchAgent plist location.
        plist: PathBuf,
    },
    /// A completed write did not produce the expected state.
    #[error("LaunchAgent plist write did not produce the expected state.")]
    VerificationFailed,
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use crate::scratch::Scratch;

    use super::{
        apply_install, apply_uninstall, inspect, render_plist, MacOsLaunchAgentContext,
        MacOsLaunchAgentError, MacOsLaunchAgentState, APPLICATION_ID, OWNERSHIP_MARKER,
    };

    fn context(name: &str, macos: bool) -> (Scratch, MacOsLaunchAgentContext) {
        let root = Scratch::named(&format!("macos-entry-{name}"));
        let context = MacOsLaunchAgentContext {
            macos,
            executable: root.join(".ghostlight/bin/ghostlight-service"),
            home: root.to_path_buf(),
        };
        (root, context)
    }

    #[test]
    fn macos_launch_agent_install_checks_ownership_and_uninstalls() {
        use crate::host::reconcile::PlatformIntent;
        let (_root, lifecycle) = context("shared-lifecycle", true);
        let agent = super::MacOsLaunchAgent { context: lifecycle };
        for (intent, changed, expected) in [
            (
                PlatformIntent::Inspect,
                false,
                MacOsLaunchAgentState::Missing,
            ),
            (
                PlatformIntent::Install,
                true,
                MacOsLaunchAgentState::Current,
            ),
            (
                PlatformIntent::Install,
                false,
                MacOsLaunchAgentState::Current,
            ),
            (
                PlatformIntent::Inspect,
                false,
                MacOsLaunchAgentState::Current,
            ),
            (PlatformIntent::Remove, true, MacOsLaunchAgentState::Missing),
            (
                PlatformIntent::Remove,
                false,
                MacOsLaunchAgentState::Missing,
            ),
        ] {
            let result = intent.login(&agent).unwrap();
            assert_eq!((result.changed, result.report.state), (changed, expected));
        }
        {
            let (_root, context) = context("not-macos", false);
            assert_eq!(
                inspect(&context).unwrap().state,
                MacOsLaunchAgentState::NotApplicable
            );
            let installed = apply_install(&context).unwrap();
            assert!(!installed.changed);
            assert_eq!(installed.report.state, MacOsLaunchAgentState::NotApplicable);
            assert!(!context.plist_path().exists());
        }
        {
            let (_root, context) = context("lifecycle", true);
            assert_eq!(
                inspect(&context).unwrap().state,
                MacOsLaunchAgentState::Missing
            );

            let first = apply_install(&context).unwrap();
            assert!(first.changed);
            assert_eq!(first.report.state, MacOsLaunchAgentState::Current);
            assert_eq!(
                inspect(&context).unwrap().state,
                MacOsLaunchAgentState::Current
            );

            let plist = context.plist_path();
            assert_eq!(
                plist,
                context
                    .home
                    .join("Library")
                    .join("LaunchAgents")
                    .join(format!("{APPLICATION_ID}.plist"))
            );
            let contents = fs::read_to_string(&plist).unwrap();
            assert_eq!(contents, render_plist(&context.executable));
            assert!(contents.contains(OWNERSHIP_MARKER));
            assert!(contents.contains("<key>Label</key>"));
            assert!(contents.contains("<string>org.sylin.ghostlight</string>"));
            assert!(contents.contains("<key>ProgramArguments</key>"));
            assert!(contents.contains("<key>RunAtLoad</key>"));
            assert!(contents.contains("<true/>"));

            assert!(!apply_install(&context).unwrap().changed);

            let mut updated = context.clone();
            updated.executable = PathBuf::from("/Users/test/.ghostlight/bin/ghostlight-service");
            assert_eq!(
                inspect(&updated).unwrap().state,
                MacOsLaunchAgentState::Updatable
            );
            assert!(apply_install(&updated).unwrap().changed);
            assert_eq!(
                inspect(&updated).unwrap().state,
                MacOsLaunchAgentState::Current
            );

            let removed = apply_uninstall(&updated).unwrap();
            assert!(removed.changed);
            assert_eq!(removed.report.state, MacOsLaunchAgentState::Missing);
            assert!(!plist.exists());
            assert!(!apply_uninstall(&updated).unwrap().changed);
        }
        {
            let (_root, context) = context("foreign", true);
            let plist = context.plist_path();
            fs::create_dir_all(plist.parent().unwrap()).unwrap();
            let foreign = "<plist><dict><key>Label</key><string>org.example.foreign</string></dict></plist>\n";
            fs::write(&plist, foreign).unwrap();

            assert_eq!(
                inspect(&context).unwrap().state,
                MacOsLaunchAgentState::NeedsAttention
            );
            assert!(matches!(
                apply_install(&context),
                Err(MacOsLaunchAgentError::ForeignState { .. })
            ));
            assert!(!apply_uninstall(&context).unwrap().changed);
            assert_eq!(fs::read_to_string(&plist).unwrap(), foreign);
        }
    }
}
