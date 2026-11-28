//! Ownership-checked per-user Chromium native-messaging registration.
//!
//! The context resolves from the running executable and the user environment. Setting
//! `GHOSTLIGHT_NATIVE_HOST_DIR` roots every manifest and Windows registry key below one
//! directory, so journeys and scratch builds exercise the real install and recovery seams
//! without adopting the machine's persistent browser registration.
//!
//! On Windows the one manifest lives in `home/manifests`, which no app container redirects, and
//! each browser's `HKCU` value names that fixed path. A registry value is written only when it
//! differs from what is read, so an install that runs inside an app container (whose registry
//! writes only that app sees) and finds the right value already registered writes nothing. When
//! it would have to write one, it leaves the value alone and names the browser in
//! [`NativeHostActionResult::private`] (ADR-0197 amendment, 2026-10-14). On Linux and macOS the
//! browsers read each manifest file itself from their own configuration directory.

use std::collections::HashSet;
use std::env;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use thiserror::Error;

use super::browser_package::{self, BrowserPackage, BrowserPackageContext, BrowserPackageSpec};
use super::container::{AppContainer, Residence};
use super::files;
use super::layout::{program_file_name, Layout, EDGE_COMMAND_NAME, MANIFESTS_DIRECTORY_NAME};
use super::paths::{canonical_path, same_location_on};
use super::user_dirs::{self, UserDirs};
use crate::language::deployment as words;

/// Stable native-messaging identity used by every supported Chromium browser.
pub const HOST_NAME: &str = "org.sylin.ghostlight";
/// Public Chrome Web Store extension identity.
pub const STORE_EXTENSION_ID: &str = "lejccfmoeogmhemakeknjjdhkfkgncdl";
/// Unpacked development extension identity pinned by `extension/manifest.json`.
pub const DEVELOPMENT_EXTENSION_ID: &str = "cjcmhepmagomefjggkcohdbfemacojoa";

/// Environment variable that roots every manifest and registry key below one directory.
pub const NATIVE_HOST_DIR_VARIABLE: &str = "GHOSTLIGHT_NATIVE_HOST_DIR";

const HOST_DESCRIPTION: &str = "Ghostlight";

/// Operating-system registration layout.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum NativeHostPlatform {
    /// Per-user Windows manifest plus HKCU browser keys.
    Windows,
    /// Per-browser files below the XDG user configuration directory.
    Linux,
    /// Per-browser files below the macOS Application Support directory.
    MacOs,
}

impl NativeHostPlatform {
    /// Whether paths of this layout are Windows paths, which the same-location rule reads
    /// without regard to case or slash direction.
    const fn is_windows(self) -> bool {
        matches!(self, Self::Windows)
    }
}

/// State of one browser's Ghostlight native-host registration.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum NativeHostState {
    /// No registration is present.
    Missing,
    /// The registration exactly names this sibling edge and the fixed origins.
    Current,
    /// A Ghostlight-owned registration of this installation carries stale details.
    Updatable,
    /// A Ghostlight-owned registration names an edge outside this installation.
    ///
    /// Recovery must not adopt it: silent cross-tree repair is how a scratch build rewrites the
    /// machine's real registration (ADR-0149 amendment). Only a deliberate install adopts it.
    OwnedElsewhere,
    /// Malformed or foreign state occupies Ghostlight's registration location.
    NeedsAttention,
}

impl NativeHostState {
    /// Whether the registration is one a Ghostlight manifest makes, which an uninstall removes.
    #[must_use]
    pub const fn owned(self) -> bool {
        matches!(self, Self::Current | Self::Updatable | Self::OwnedElsewhere)
    }
}

/// Read-only state for one supported browser.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct BrowserRegistration {
    /// Stable browser identifier.
    pub id: String,
    /// Human-readable browser name.
    pub name: String,
    /// Detected package form and native-messaging usability.
    pub package: BrowserPackage,
    /// Content-free package-form explanation.
    pub package_detail: String,
    /// Current ownership and freshness state.
    pub state: NativeHostState,
    /// Content-free explanation of the state.
    pub detail: String,
}

/// Complete native-host inspection result.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct NativeHostReport {
    /// Exact edge path the current installation expects.
    pub connector: PathBuf,
    /// One result for every supported browser.
    pub browsers: Vec<BrowserRegistration>,
    /// The app container this inspection ran in, when there is one: the registry it read is that
    /// app's private view, so the states above say nothing about what other apps see.
    pub private_view: Option<AppContainer>,
}

impl NativeHostReport {
    /// Whether any state requires a person before Ghostlight may change it.
    #[must_use]
    pub fn needs_attention(&self) -> bool {
        self.browsers
            .iter()
            .any(|browser| browser.state == NativeHostState::NeedsAttention)
    }
}

/// Definite result of an install or uninstall request.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct NativeHostActionResult {
    /// Whether at least one owned registration changed.
    pub changed: bool,
    /// State observed after the action.
    pub report: NativeHostReport,
    /// Browsers whose registry value had to change but was left alone, because this process runs
    /// inside an app container whose registry writes no other app sees.
    pub private: Vec<String>,
}

/// How a person knows one supported browser family.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
pub struct BrowserIdentity {
    /// Stable browser identifier.
    pub id: &'static str,
    /// Full product name, for example `Google Chrome`.
    pub name: &'static str,
    /// Short name for running text, for example `Chrome`.
    pub short: &'static str,
}

/// Product-owned native-host lifecycle service.
#[derive(Clone, Debug)]
pub struct NativeHostRegistry {
    context: NativeHostContext,
}

impl NativeHostRegistry {
    /// Discover the current per-user and sibling-executable context.
    #[must_use]
    pub fn discover() -> Self {
        Self {
            context: NativeHostContext::system(),
        }
    }

    /// Inspect every supported registration without changing the machine.
    pub fn check(&self) -> Result<NativeHostReport, NativeHostError> {
        inspect(&self.context, &SystemRegistrationIo)
    }

    /// The edge each browser's Ghostlight-owned registration names, by browser id.
    ///
    /// Browsers without an owned registration are left out. Nothing is changed.
    pub fn registered_connectors(&self) -> Result<Vec<(String, PathBuf)>, NativeHostError> {
        let mut registered = Vec::new();
        for browser in BROWSERS {
            let (_, connector) = inspect_browser(&self.context, &SystemRegistrationIo, browser)?;
            if let Some(connector) = connector {
                registered.push((browser.id.to_owned(), connector));
            }
        }
        Ok(registered)
    }

    /// Resolve the ordinary installed executable for one supported browser without changing the
    /// machine.
    #[must_use]
    pub fn browser_executable(&self, browser_id: &str) -> Option<PathBuf> {
        let browser = BROWSERS.iter().find(|browser| browser.id == browser_id)?;
        browser_executable(&self.context, browser)
    }

    /// Where one supported browser keeps its profiles (its user data directory), or `None` for an
    /// id Ghostlight does not support. The directory may not exist. Nothing is read or changed.
    #[must_use]
    pub fn user_data_directory(&self, browser_id: &str) -> Option<PathBuf> {
        let browser = BROWSERS.iter().find(|browser| browser.id == browser_id)?;
        Some(user_data_directory(&self.context, browser))
    }

    /// The current user's home directory, where a browser started for them is given its working
    /// directory. It may be empty when the environment names none.
    #[must_use]
    pub fn user_home(&self) -> &Path {
        &self.context.home
    }

    /// Every supported browser family, in the table's order.
    #[must_use]
    pub fn browser_identities(&self) -> Vec<BrowserIdentity> {
        supported_browsers()
    }

    /// Install or update every safe per-user registration.
    pub fn install(&self) -> Result<NativeHostActionResult, NativeHostError> {
        apply_install(&self.context, &SystemRegistrationIo)
    }

    /// Install or update only the named browser registrations.
    pub fn install_selected(
        &self,
        browser_ids: &[String],
    ) -> Result<NativeHostActionResult, NativeHostError> {
        let browsers = select_browsers(browser_ids)?;
        apply_install_for(&self.context, &SystemRegistrationIo, &browsers)
    }

    /// Ensure one registration is current, repairing it only when fresh inspection still proves
    /// Ghostlight owns its stale state.
    pub fn repair_owned_registration(
        &self,
        browser_id: &str,
    ) -> Result<NativeHostActionResult, NativeHostError> {
        let browsers = select_browsers(&[browser_id.to_owned()])?;
        apply_owned_repair_for(&self.context, &SystemRegistrationIo, &browsers)
    }

    /// Remove only registrations whose manifest proves Ghostlight ownership.
    pub fn uninstall(&self) -> Result<NativeHostActionResult, NativeHostError> {
        apply_uninstall(&self.context, &SystemRegistrationIo)
    }

    /// Remove only owned registrations for the named browsers.
    pub fn uninstall_selected(
        &self,
        browser_ids: &[String],
    ) -> Result<NativeHostActionResult, NativeHostError> {
        let browsers = select_browsers(browser_ids)?;
        apply_uninstall_for(&self.context, &SystemRegistrationIo, &browsers)
    }

    /// Register every browser that has no Ghostlight registration and can start the edge.
    ///
    /// Registrations that exist are left as they are, whoever owns them; reclaiming those is the
    /// installer's deliberate act. Returns `None` when nothing was missing.
    pub fn register_missing(&self) -> Result<Option<NativeHostActionResult>, NativeHostError> {
        let missing: Vec<String> = self
            .check()?
            .browsers
            .into_iter()
            .filter(|browser| {
                browser.state == NativeHostState::Missing
                    && browser.package.native_messaging_usable()
            })
            .map(|browser| browser.id)
            .collect();
        if missing.is_empty() {
            return Ok(None);
        }
        self.install_selected(&missing).map(Some)
    }

    /// A registry over Linux-style manifests below `root`, naming the edge at `connector`, for
    /// tests that must not touch the machine.
    #[cfg(test)]
    pub(crate) fn isolated(root: &Path, connector: &Path) -> Self {
        Self {
            context: NativeHostContext {
                platform: NativeHostPlatform::Linux,
                home: root.to_path_buf(),
                config: root.join(".config"),
                local: root.join("local"),
                layout: Layout::new(root.join("ghostlight")),
                manifests: root.join(MANIFESTS_DIRECTORY_NAME),
                connector: canonical_path(connector),
                browser_packages: BrowserPackageContext::isolated(&root.join("browser-packages")),
                windows_browser_roots: Vec::new(),
                registry_isolated: true,
                residence: Residence::Regular,
            },
        }
    }

    /// Where the Linux-style manifest of `browser_id` lives for a registry made by
    /// [`Self::isolated`].
    #[cfg(test)]
    pub(crate) fn isolated_manifest(&self, browser_id: &str) -> PathBuf {
        let browser = BROWSERS
            .iter()
            .find(|browser| browser.id == browser_id)
            .expect("a supported browser id");
        browser_manifest_path(&self.context, browser)
    }
}

#[derive(Clone, Debug)]
struct NativeHostContext {
    platform: NativeHostPlatform,
    home: PathBuf,
    config: PathBuf,
    local: PathBuf,
    /// The Ghostlight home, for the commands a report names.
    layout: Layout,
    /// Where the Windows manifest lives: `home/manifests`, or below the isolated root.
    manifests: PathBuf,
    connector: PathBuf,
    browser_packages: BrowserPackageContext,
    windows_browser_roots: Vec<PathBuf>,
    /// Registry writes stay below the Ghostlight-owned isolated subkey (env-scoped journeys).
    registry_isolated: bool,
    /// Where this process runs. Registry writes inside an app container are that app's alone.
    residence: Residence,
}

impl NativeHostContext {
    fn system() -> Self {
        let dirs = UserDirs::system();
        let platform = if cfg!(target_os = "windows") {
            NativeHostPlatform::Windows
        } else if cfg!(target_os = "macos") {
            NativeHostPlatform::MacOs
        } else {
            NativeHostPlatform::Linux
        };
        let (home, local, config, registry_isolated) =
            environment_native_host_roots(&dirs, &|name| env::var_os(name));
        let layout = Layout::current().unwrap_or_else(|_| Layout::new(PathBuf::new()));
        let connector = layout.bin().join(program_file_name(
            EDGE_COMMAND_NAME,
            platform == NativeHostPlatform::Windows,
        ));
        let manifests = if registry_isolated {
            home.join(MANIFESTS_DIRECTORY_NAME)
        } else {
            layout.manifests()
        };
        // An isolated registry key is read by this process's own descendants only, so an app
        // container's private view is exactly right for it.
        let residence = if registry_isolated || platform != NativeHostPlatform::Windows {
            Residence::Regular
        } else {
            Residence::detect()
        };
        let browser_packages =
            BrowserPackageContext::system(&dirs, platform == NativeHostPlatform::Linux);
        let windows_browser_roots = if platform == NativeHostPlatform::Windows {
            windows_browser_roots(&local, dirs.program_files())
        } else {
            Vec::new()
        };
        Self {
            platform,
            home,
            config,
            local,
            layout,
            manifests,
            connector: canonical_path(&connector),
            browser_packages,
            windows_browser_roots,
            registry_isolated,
            residence,
        }
    }

    /// The app container whose private registry view this process writes to, on Windows.
    fn private_registry(&self) -> Option<&AppContainer> {
        if self.platform == NativeHostPlatform::Windows {
            self.residence.container()
        } else {
            None
        }
    }

    /// Registry location this context reads and writes for one browser.
    fn registry_key(&self, browser: &BrowserSpec) -> String {
        registry_key_of(browser.windows_vendor, self.registry_isolated)
    }
}

/// The manifest roots and the registry scope of the person's directories `dirs`, with the
/// explicit root `lookup` names. A variable that is empty or relative names none ([`user_dirs`]):
/// such an explicit root isolates nothing, and the per-user roots fall back below the home
/// instead of the working directory.
fn environment_native_host_roots(
    dirs: &UserDirs,
    lookup: user_dirs::Lookup<'_>,
) -> (PathBuf, PathBuf, PathBuf, bool) {
    native_host_roots(
        user_dirs::directory_in(lookup, NATIVE_HOST_DIR_VARIABLE),
        Some(dirs.local()),
        Some(dirs.xdg_config()),
        dirs.home(),
    )
}

/// Resolve the manifest roots and the registry scope for this process.
///
/// An explicit root (from `GHOSTLIGHT_NATIVE_HOST_DIR`) carries both platform roots and marks
/// the registry isolated, so no real browser key is read or written. Without it, the ordinary
/// per-user locations apply.
fn native_host_roots(
    explicit: Option<PathBuf>,
    local_appdata: Option<PathBuf>,
    xdg_config_home: Option<PathBuf>,
    home: &Path,
) -> (PathBuf, PathBuf, PathBuf, bool) {
    match explicit {
        Some(root) => (root.clone(), root.clone(), root, true),
        None => (
            home.to_path_buf(),
            local_appdata.unwrap_or_else(|| home.join("AppData/Local")),
            xdg_config_home.unwrap_or_else(|| home.join(".config")),
            false,
        ),
    }
}

/// Every supported browser family, in the table's order. This is the one list of the families
/// Ghostlight supports; every sentence that names them composes it from here.
#[must_use]
pub fn supported_browsers() -> Vec<BrowserIdentity> {
    BROWSERS
        .iter()
        .map(|browser| BrowserIdentity {
            id: browser.id,
            name: browser.name,
            short: browser.short,
        })
        .collect()
}

#[derive(Clone, Copy)]
struct BrowserSpec {
    id: &'static str,
    name: &'static str,
    /// The name a sentence uses when the family is clear from context: `Chrome`, not
    /// `Google Chrome`.
    short: &'static str,
    windows_vendor: &'static [&'static str],
    windows_executable: &'static str,
    /// The browser's directory below the XDG configuration home on Linux: its profiles, and its
    /// native-messaging manifests in [`NATIVE_MESSAGING_HOSTS`] below it.
    linux_config_directory: &'static str,
    /// The browser's directory below `~/Library/Application Support` on macOS: its profiles, and
    /// its native-messaging manifests in [`NATIVE_MESSAGING_HOSTS`] below it.
    macos_config_directory: &'static str,
    /// Relative path to the browser binary inside an Applications directory on macOS.
    macos_app_executable: &'static str,
    package: BrowserPackageSpec,
}

/// The supported browser families, one row per family. Each row is the family's stable channel:
/// its executable, its profile directory and its native-messaging location. Beta, Dev and Canary
/// channels install separately with their own profiles, and Ghostlight does not support them.
const BROWSERS: &[BrowserSpec] = &[
    BrowserSpec {
        id: "chrome",
        name: "Google Chrome",
        short: "Chrome",
        windows_vendor: &["Google", "Chrome"],
        windows_executable: "chrome.exe",
        linux_config_directory: "google-chrome",
        macos_config_directory: "Google/Chrome",
        macos_app_executable: "Google Chrome.app/Contents/MacOS/Google Chrome",
        package: BrowserPackageSpec {
            executables: &["google-chrome", "google-chrome-stable"],
            snap_executable: "google-chrome",
            flatpak_ids: &["com.google.Chrome"],
        },
    },
    BrowserSpec {
        id: "edge",
        name: "Microsoft Edge",
        short: "Edge",
        windows_vendor: &["Microsoft", "Edge"],
        windows_executable: "msedge.exe",
        linux_config_directory: "microsoft-edge",
        macos_config_directory: "Microsoft Edge",
        macos_app_executable: "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        package: BrowserPackageSpec {
            executables: &["microsoft-edge", "microsoft-edge-stable"],
            snap_executable: "microsoft-edge",
            flatpak_ids: &["com.microsoft.Edge"],
        },
    },
    BrowserSpec {
        id: "brave",
        name: "Brave",
        short: "Brave",
        windows_vendor: &["BraveSoftware", "Brave-Browser"],
        windows_executable: "brave.exe",
        linux_config_directory: "BraveSoftware/Brave-Browser",
        macos_config_directory: "BraveSoftware/Brave-Browser",
        macos_app_executable: "Brave Browser.app/Contents/MacOS/Brave Browser",
        package: BrowserPackageSpec {
            executables: &["brave-browser", "brave"],
            snap_executable: "brave",
            flatpak_ids: &["com.brave.Browser"],
        },
    },
    BrowserSpec {
        id: "chromium",
        name: "Chromium",
        short: "Chromium",
        windows_vendor: &["Chromium"],
        windows_executable: "chrome.exe",
        linux_config_directory: "chromium",
        macos_config_directory: "Chromium",
        macos_app_executable: "Chromium.app/Contents/MacOS/Chromium",
        package: BrowserPackageSpec {
            executables: &["chromium", "chromium-browser"],
            snap_executable: "chromium",
            flatpak_ids: &["org.chromium.Chromium"],
        },
    },
];

/// Name of the directory under a Windows vendor path that holds the profiles.
const WINDOWS_USER_DATA_DIRECTORY: &str = "User Data";
/// The directory below a browser's configuration that holds its native-messaging manifests, and
/// the registry key below a vendor's key that names them.
const NATIVE_MESSAGING_HOSTS: &str = "NativeMessagingHosts";

/// The directory below a Windows browser's vendor path that holds its program.
const WINDOWS_APPLICATION_DIRECTORY: &str = "Application";

/// The registry key below which an isolated context keeps every browser's registration.
const ISOLATED_REGISTRY_ROOT: &str = r"Software\Ghostlight\Isolated";

/// The registry key below which every browser's registration is kept.
const REGISTRY_ROOT: &str = "Software";

/// The file name of Ghostlight's host manifest, which every browser reads.
fn manifest_file_name() -> String {
    format!("{HOST_NAME}.json")
}

/// The registry key that names Ghostlight's manifest for the browser of `vendor`, below the
/// isolated root when `isolated`.
fn registry_key_of(vendor: &[&str], isolated: bool) -> String {
    let root = if isolated {
        ISOLATED_REGISTRY_ROOT
    } else {
        REGISTRY_ROOT
    };
    format!(
        r"{root}\{}\{NATIVE_MESSAGING_HOSTS}\{HOST_NAME}",
        vendor.join(r"\")
    )
}

/// The directory that holds one browser's profiles, derived from the same table as its
/// registration: the vendor path under `LOCALAPPDATA` on Windows, and the native-messaging
/// directory's parent under the XDG configuration home on Linux.
fn user_data_directory(context: &NativeHostContext, browser: &BrowserSpec) -> PathBuf {
    match context.platform {
        NativeHostPlatform::Windows => browser
            .windows_vendor
            .iter()
            .fold(context.local.clone(), |path, component| {
                path.join(component)
            })
            .join(WINDOWS_USER_DATA_DIRECTORY),
        NativeHostPlatform::Linux => context.config.join(browser.linux_config_directory),
        NativeHostPlatform::MacOs => {
            macos_support_directory(context).join(browser.macos_config_directory)
        }
    }
}

/// Where a Windows browser may be installed: the local application data directory, then each
/// program folder that is not that directory.
fn windows_browser_roots(local: &Path, program_files: &[PathBuf]) -> Vec<PathBuf> {
    let mut roots = vec![local.to_path_buf()];
    for root in program_files {
        if !roots.contains(root) {
            roots.push(root.clone());
        }
    }
    roots
}

fn browser_executable(context: &NativeHostContext, browser: &BrowserSpec) -> Option<PathBuf> {
    match context.platform {
        NativeHostPlatform::Windows => context
            .windows_browser_roots
            .iter()
            .map(|root| windows_browser_executable_path(root, browser))
            .find(|candidate| candidate.is_file())
            .or_else(|| {
                let app_alias = context
                    .local
                    .join("Microsoft")
                    .join("WindowsApps")
                    .join(browser.windows_executable);
                if app_alias.is_file() {
                    Some(app_alias)
                } else {
                    None
                }
            }),
        NativeHostPlatform::Linux => browser.package.executables.iter().find_map(|name| {
            browser_package::native_executable_path(&context.browser_packages, name)
        }),
        NativeHostPlatform::MacOs => {
            let applications = [
                PathBuf::from("/Applications"),
                context.home.join("Applications"),
            ];
            applications
                .into_iter()
                .map(|root| root.join(browser.macos_app_executable))
                .find(|candidate| candidate.is_file())
        }
    }
}

fn windows_browser_executable_path(root: &Path, browser: &BrowserSpec) -> PathBuf {
    browser
        .windows_vendor
        .iter()
        .fold(root.to_path_buf(), |path, component| path.join(component))
        .join(WINDOWS_APPLICATION_DIRECTORY)
        .join(browser.windows_executable)
}

/// The id of the one supported browser that a connected extension's reported name denotes,
/// matched against each browser's full or short name (`Google Chrome` or `Chrome`). `None` when
/// no supported browser, or more than one, carries that name.
#[must_use]
pub fn browser_id_named(name: &str) -> Option<&'static str> {
    let mut named = BROWSERS
        .iter()
        .filter(|browser| browser.name == name || browser.short == name);
    let browser = named.next()?;
    named.next().is_none().then_some(browser.id)
}

fn select_browsers(ids: &[String]) -> Result<Vec<BrowserSpec>, NativeHostError> {
    let mut selected = Vec::new();
    for id in ids {
        let browser = BROWSERS
            .iter()
            .find(|browser| browser.id == id)
            .copied()
            .ok_or_else(|| NativeHostError::UnknownBrowser(id.clone()))?;
        if !selected
            .iter()
            .any(|selected: &BrowserSpec| selected.id == browser.id)
        {
            selected.push(browser);
        }
    }
    Ok(selected)
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
struct HostManifest {
    name: String,
    description: String,
    path: PathBuf,
    #[serde(rename = "type")]
    connection_type: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    allowed_origins: Vec<String>,
}

impl HostManifest {
    fn expected(connector: &Path) -> Self {
        Self {
            name: HOST_NAME.into(),
            description: HOST_DESCRIPTION.into(),
            path: canonical_path(connector),
            connection_type: "stdio".into(),
            allowed_origins: expected_origins(),
        }
    }

    fn owned(&self) -> bool {
        self.name == HOST_NAME
    }

    fn current(&self, expected: &Self, platform: NativeHostPlatform) -> bool {
        self.name == expected.name
            && self.description == expected.description
            && same_location_on(&self.path, &expected.path, platform.is_windows())
            && self.connection_type == expected.connection_type
            && self.allowed_origins == expected.allowed_origins
    }

    fn to_json(&self) -> Result<String, NativeHostError> {
        Ok(serde_json::to_string_pretty(self).map_err(NativeHostError::Serialize)? + "\n")
    }
}

fn expected_origins() -> Vec<String> {
    [STORE_EXTENSION_ID, DEVELOPMENT_EXTENSION_ID]
        .into_iter()
        .map(|id| format!("chrome-extension://{id}/"))
        .collect()
}

trait RegistrationIo {
    fn read_file(&self, path: &Path) -> Result<Option<String>, NativeHostError>;
    fn write_file(&self, path: &Path, contents: &str) -> Result<(), NativeHostError>;
    fn remove_file(&self, path: &Path) -> Result<(), NativeHostError>;
    /// Remove `path` when it is an empty directory; whether it was removed.
    fn remove_empty_directory(&self, path: &Path) -> Result<bool, NativeHostError>;
    fn read_registry(&self, key: &str) -> Result<Option<String>, NativeHostError>;
    fn write_registry(&self, key: &str, value: &str) -> Result<(), NativeHostError>;
    fn remove_registry(&self, key: &str) -> Result<(), NativeHostError>;
    /// Whether one path names an existing file, for dead-edge diagnosis.
    fn path_exists(&self, path: &Path) -> bool;
}

struct SystemRegistrationIo;

impl RegistrationIo for SystemRegistrationIo {
    fn read_file(&self, path: &Path) -> Result<Option<String>, NativeHostError> {
        match fs::read_to_string(path) {
            Ok(contents) => Ok(Some(contents)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(source) => Err(NativeHostError::Read {
                path: path.to_path_buf(),
                source,
            }),
        }
    }

    fn write_file(&self, path: &Path, contents: &str) -> Result<(), NativeHostError> {
        files::atomic_replace_keeping_access(path, contents.as_bytes()).map_err(|source| {
            NativeHostError::Write {
                path: path.to_path_buf(),
                source,
            }
        })
    }

    fn remove_file(&self, path: &Path) -> Result<(), NativeHostError> {
        match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(source) => Err(NativeHostError::Write {
                path: path.to_path_buf(),
                source,
            }),
        }
    }

    fn remove_empty_directory(&self, path: &Path) -> Result<bool, NativeHostError> {
        let empty = match fs::read_dir(path) {
            Ok(mut entries) => entries.next().is_none(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(source) => {
                return Err(NativeHostError::Read {
                    path: path.to_path_buf(),
                    source,
                })
            }
        };
        if !empty {
            return Ok(false);
        }
        match fs::remove_dir(path) {
            Ok(()) => Ok(true),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
            Err(source) => Err(NativeHostError::Write {
                path: path.to_path_buf(),
                source,
            }),
        }
    }

    fn read_registry(&self, key: &str) -> Result<Option<String>, NativeHostError> {
        read_registry_value(key)
    }

    fn write_registry(&self, key: &str, value: &str) -> Result<(), NativeHostError> {
        write_registry_value(key, value)
    }

    fn remove_registry(&self, key: &str) -> Result<(), NativeHostError> {
        remove_registry_key(key)
    }

    fn path_exists(&self, path: &Path) -> bool {
        path.is_file()
    }
}

fn inspect(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
) -> Result<NativeHostReport, NativeHostError> {
    let browsers = BROWSERS
        .iter()
        .map(|browser| {
            let (state, registered_connector) = inspect_browser(context, registration_io, browser)?;
            let package = browser_package::inspect(&context.browser_packages, browser.package);
            let detail = match state {
                NativeHostState::OwnedElsewhere => {
                    owned_elsewhere_detail(registration_io, registered_connector.as_deref())
                }
                _ => state_detail(state).into(),
            };
            Ok(BrowserRegistration {
                id: browser.id.into(),
                name: browser.name.into(),
                package,
                package_detail: browser_package::detail(browser.name, package),
                state,
                detail,
            })
        })
        .collect::<Result<Vec<_>, NativeHostError>>()?;
    Ok(NativeHostReport {
        connector: context.connector.clone(),
        browsers,
        private_view: context.private_registry().cloned(),
    })
}

fn inspect_browser(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
    browser: &BrowserSpec,
) -> Result<(NativeHostState, Option<PathBuf>), NativeHostError> {
    let expected = HostManifest::expected(&context.connector);
    match context.platform {
        NativeHostPlatform::Windows => {
            let Some(registered_path) =
                registration_io.read_registry(&context.registry_key(browser))?
            else {
                return Ok((NativeHostState::Missing, None));
            };
            let registered_path = PathBuf::from(registered_path);
            let contents = registration_io.read_file(&registered_path)?;
            if contents.is_none()
                && names_host_manifest(&registered_path)
                && context.private_registry().is_none()
            {
                // Ghostlight's own value names Ghostlight's own manifest and the file is gone:
                // nothing registers the browser, so install writes the registration again. Inside
                // an app container the value read is that app's own copy, which says nothing
                // about the value the browser reads, so the row stays one nobody can check here.
                return Ok((NativeHostState::Missing, None));
            }
            classify_manifest(
                contents.as_deref(),
                &expected,
                context.platform,
                same_location_on(
                    &registered_path,
                    &browser_manifest_path(context, browser),
                    context.platform.is_windows(),
                ),
            )
        }
        NativeHostPlatform::Linux | NativeHostPlatform::MacOs => {
            let path = browser_manifest_path(context, browser);
            classify_manifest(
                registration_io.read_file(&path)?.as_deref(),
                &expected,
                context.platform,
                true,
            )
        }
    }
}

/// Classify one registration and, when a Ghostlight-owned manifest named an edge, return
/// that edge path so the owning installation can be named in the diagnosis.
fn classify_manifest(
    contents: Option<&str>,
    expected: &HostManifest,
    platform: NativeHostPlatform,
    current_location: bool,
) -> Result<(NativeHostState, Option<PathBuf>), NativeHostError> {
    let absent = if current_location {
        NativeHostState::Missing
    } else {
        NativeHostState::NeedsAttention
    };
    let Some(contents) = contents else {
        return Ok((absent, None));
    };
    let manifest: HostManifest = match serde_json::from_str(contents) {
        Ok(manifest) => manifest,
        Err(_) => return Ok((NativeHostState::NeedsAttention, None)),
    };
    if !manifest.owned() {
        return Ok((NativeHostState::NeedsAttention, None));
    }
    let registered_connector = manifest.path.clone();
    let same_installation = manifest
        .path
        .parent()
        .zip(expected.path.parent())
        .is_some_and(|(registered, expected)| {
            same_location_on(registered, expected, platform.is_windows())
        });
    Ok((
        if current_location && manifest.current(expected, platform) {
            NativeHostState::Current
        } else if !same_installation {
            NativeHostState::OwnedElsewhere
        } else {
            NativeHostState::Updatable
        },
        Some(registered_connector),
    ))
}

fn apply_install(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
) -> Result<NativeHostActionResult, NativeHostError> {
    apply_install_for(context, registration_io, BROWSERS)
}

fn apply_install_for(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
    browsers: &[BrowserSpec],
) -> Result<NativeHostActionResult, NativeHostError> {
    apply_install_for_mode(
        context,
        registration_io,
        browsers,
        InstallMode::InstallOrUpdate,
    )
}

fn apply_owned_repair_for(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
    browsers: &[BrowserSpec],
) -> Result<NativeHostActionResult, NativeHostError> {
    apply_install_for_mode(context, registration_io, browsers, InstallMode::OwnedRepair)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum InstallMode {
    InstallOrUpdate,
    OwnedRepair,
}

fn apply_install_for_mode(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
    browsers: &[BrowserSpec],
    mode: InstallMode,
) -> Result<NativeHostActionResult, NativeHostError> {
    if !context.connector.is_file() {
        return Err(NativeHostError::ConnectorMissing(context.connector.clone()));
    }
    let before = inspect(context, registration_io)?;
    if mode == InstallMode::OwnedRepair {
        for browser in browsers {
            let observed = before
                .browsers
                .iter()
                .find(|observed| observed.id == browser.id)
                .expect("every browser specification has an inspection result");
            if !matches!(
                observed.state,
                NativeHostState::Current | NativeHostState::Updatable
            ) {
                return Err(NativeHostError::OwnedRepairUnavailable(browser.id.into()));
            }
        }
    }
    if browsers.iter().all(|browser| {
        let observed = before
            .browsers
            .iter()
            .find(|observed| observed.id == browser.id)
            .expect("every browser specification has an inspection result");
        observed.state == NativeHostState::Current
            || (mode == InstallMode::InstallOrUpdate
                && observed.state == NativeHostState::NeedsAttention)
    }) {
        let superseded_changed = remove_superseded(context, registration_io)?;
        return Ok(NativeHostActionResult {
            changed: superseded_changed,
            report: before,
            private: Vec::new(),
        });
    }

    let observed_state = |browser: &BrowserSpec| {
        before
            .browsers
            .iter()
            .find(|observed| observed.id == browser.id)
            .expect("every browser specification has an inspection result")
            .state
    };
    let mut changed = false;
    let mut private = Vec::new();
    match context.platform {
        NativeHostPlatform::Windows => {
            let mut written_manifests = HashSet::new();
            for browser in browsers {
                if observed_state(browser) == NativeHostState::NeedsAttention {
                    continue;
                }
                let manifest_path = browser_manifest_path(context, browser);
                if written_manifests.insert(manifest_path.clone()) {
                    changed |= write_windows_manifest(context, registration_io, &manifest_path)?;
                }
                match register_manifest(context, registration_io, browser, &manifest_path)? {
                    Registration::Unchanged => {}
                    Registration::Written => changed = true,
                    Registration::KeptPrivate => private.push(browser.name.to_owned()),
                }
            }
        }
        NativeHostPlatform::Linux | NativeHostPlatform::MacOs => {
            for browser in browsers {
                let state = observed_state(browser);
                if state != NativeHostState::NeedsAttention {
                    let expected = HostManifest::expected(&context.connector);
                    let contents = expected.to_json()?;
                    registration_io
                        .write_file(&browser_manifest_path(context, browser), &contents)?;
                }
                changed |= matches!(
                    state,
                    NativeHostState::Missing
                        | NativeHostState::Updatable
                        | NativeHostState::OwnedElsewhere
                );
            }
        }
    }
    let report = inspect(context, registration_io)?;
    if browsers.iter().any(|browser| {
        let observed = report
            .browsers
            .iter()
            .find(|observed| observed.id == browser.id)
            .expect("every browser specification has an inspection result");
        if private.iter().any(|name| name == browser.name) {
            return false;
        }
        match mode {
            InstallMode::InstallOrUpdate => matches!(
                observed.state,
                NativeHostState::Missing
                    | NativeHostState::Updatable
                    | NativeHostState::OwnedElsewhere
            ),
            InstallMode::OwnedRepair => observed.state != NativeHostState::Current,
        }
    }) {
        return Err(NativeHostError::VerificationFailed);
    }
    changed |= remove_superseded(context, registration_io)?;
    Ok(NativeHostActionResult {
        changed,
        report,
        private,
    })
}

/// What registering one browser's manifest path did.
enum Registration {
    /// The registry already names the manifest.
    Unchanged,
    /// The registry value was written.
    Written,
    /// The value differs, but this process runs inside an app container: a write would reach
    /// only that app's private view, so none was made.
    KeptPrivate,
}

/// Write the Windows manifest unless it already holds exactly the expected contents. A manifest
/// that is not Ghostlight's is never replaced.
fn write_windows_manifest(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
    manifest_path: &Path,
) -> Result<bool, NativeHostError> {
    let contents = HostManifest::expected(&context.connector).to_json()?;
    if let Some(existing) = registration_io.read_file(manifest_path)? {
        if existing == contents {
            return Ok(false);
        }
        let parsed = serde_json::from_str::<HostManifest>(&existing).ok();
        if !parsed.as_ref().is_some_and(HostManifest::owned) {
            return Err(NativeHostError::ForeignManifest(
                manifest_path.to_path_buf(),
            ));
        }
    }
    registration_io.write_file(manifest_path, &contents)?;
    Ok(true)
}

/// Point one browser's registry value at the manifest, reading it first and writing only when it
/// differs.
fn register_manifest(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
    browser: &BrowserSpec,
    manifest_path: &Path,
) -> Result<Registration, NativeHostError> {
    let key = context.registry_key(browser);
    let value = canonical_path(manifest_path).to_string_lossy().into_owned();
    if registration_io.read_registry(&key)?.is_some_and(|current| {
        same_location_on(
            Path::new(&current),
            Path::new(&value),
            context.platform.is_windows(),
        )
    }) {
        return Ok(Registration::Unchanged);
    }
    if context.private_registry().is_some() {
        return Ok(Registration::KeptPrivate);
    }
    registration_io.write_registry(&key, &value)?;
    Ok(Registration::Written)
}

fn apply_uninstall(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
) -> Result<NativeHostActionResult, NativeHostError> {
    apply_uninstall_for(context, registration_io, BROWSERS)
}

fn apply_uninstall_for(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
    browsers: &[BrowserSpec],
) -> Result<NativeHostActionResult, NativeHostError> {
    if let Some(container) = context.private_registry() {
        return Err(NativeHostError::PrivateView(words::uninstall_refusal(
            container,
            &context.layout,
        )));
    }
    let mut changed = false;
    let mut owned_manifests = HashSet::new();
    match context.platform {
        NativeHostPlatform::Windows => {
            for browser in browsers {
                let key = context.registry_key(browser);
                let Some(value) = registration_io.read_registry(&key)? else {
                    continue;
                };
                let path = PathBuf::from(value);
                let owned = registration_io
                    .read_file(&path)?
                    .and_then(|contents| serde_json::from_str::<HostManifest>(&contents).ok())
                    .is_some_and(|manifest| manifest.owned());
                if owned {
                    registration_io.remove_registry(&key)?;
                    owned_manifests.insert(path);
                    changed = true;
                }
            }
            owned_manifests.insert(windows_manifest_path(context));
        }
        NativeHostPlatform::Linux | NativeHostPlatform::MacOs => {
            for browser in browsers {
                let path = browser_manifest_path(context, browser);
                let owned = registration_io
                    .read_file(&path)?
                    .and_then(|contents| serde_json::from_str::<HostManifest>(&contents).ok())
                    .is_some_and(|manifest| manifest.owned());
                if owned {
                    registration_io.remove_file(&path)?;
                    changed = true;
                }
            }
        }
    }
    for path in owned_manifests {
        let mut still_referenced = false;
        for browser in BROWSERS {
            if registration_io
                .read_registry(&context.registry_key(browser))?
                .is_some_and(|value| same_location_on(Path::new(&value), &path, true))
            {
                still_referenced = true;
                break;
            }
        }
        let owned = registration_io
            .read_file(&path)?
            .and_then(|contents| serde_json::from_str::<HostManifest>(&contents).ok())
            .is_some_and(|manifest| manifest.owned());
        if !still_referenced && owned {
            registration_io.remove_file(&path)?;
            changed = true;
        }
    }
    changed |= remove_superseded(context, registration_io)?;
    if context.platform == NativeHostPlatform::Windows {
        registration_io.remove_empty_directory(&context.manifests)?;
    }
    Ok(NativeHostActionResult {
        changed,
        report: inspect(context, registration_io)?,
        private: Vec::new(),
    })
}

/// Remove what earlier versions registered and this version no longer uses: on Windows, the
/// manifest in the old `AppData` directory once no browser names it, then that directory when it
/// is empty.
///
/// Nothing is removed from inside an app container: its view of `AppData` and the registry is
/// that app's alone, so what it sees there is not what other apps have.
fn remove_superseded(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
) -> Result<bool, NativeHostError> {
    if context.private_registry().is_some() {
        return Ok(false);
    }
    if context.platform == NativeHostPlatform::Windows {
        return remove_legacy_windows_manifest(context, registration_io);
    }
    Ok(false)
}

/// Remove the owned manifest in the old per-user `AppData` directory when no browser's registry
/// value still names it.
fn remove_legacy_windows_manifest(
    context: &NativeHostContext,
    registration_io: &dyn RegistrationIo,
) -> Result<bool, NativeHostError> {
    let directory = legacy_windows_manifest_directory(context);
    let manifest = directory.join(manifest_file_name());
    let owned = registration_io
        .read_file(&manifest)?
        .and_then(|contents| serde_json::from_str::<HostManifest>(&contents).ok())
        .is_some_and(|manifest| manifest.owned());
    let mut changed = false;
    if owned {
        let mut referenced = false;
        for browser in BROWSERS {
            referenced |= registration_io
                .read_registry(&context.registry_key(browser))?
                .is_some_and(|value| same_location_on(Path::new(&value), &manifest, true));
        }
        if !referenced {
            registration_io.remove_file(&manifest)?;
            changed = true;
        }
    }
    changed |= registration_io.remove_empty_directory(&directory)?;
    Ok(changed)
}

fn state_detail(state: NativeHostState) -> &'static str {
    words::native_host_state_detail(state)
}

/// Name the installation that owns a cross-tree registration, and say when that installation
/// no longer exists -- the state a deleted scratch tree leaves behind.
fn owned_elsewhere_detail(
    registration_io: &dyn RegistrationIo,
    registered_connector: Option<&Path>,
) -> String {
    let Some(connector) = registered_connector else {
        return state_detail(NativeHostState::OwnedElsewhere).into();
    };
    let location = connector.parent().map_or_else(
        || connector.display().to_string(),
        |dir| dir.display().to_string(),
    );
    words::native_host_owned_by(&location, registration_io.path_exists(connector))
}

/// The one Windows manifest every browser's registry value names: `home/manifests`.
fn windows_manifest_path(context: &NativeHostContext) -> PathBuf {
    context.manifests.join(manifest_file_name())
}

/// The per-user `AppData` directory earlier versions kept the Windows manifest in. Packaged apps
/// see a private copy of it, which is why the manifest moved below the Ghostlight home.
fn legacy_windows_manifest_directory(context: &NativeHostContext) -> PathBuf {
    context
        .local
        .join("Ghostlight")
        .join(NATIVE_MESSAGING_HOSTS)
}

fn macos_support_directory(context: &NativeHostContext) -> PathBuf {
    if context.registry_isolated {
        context.config.clone()
    } else {
        context.home.join("Library").join("Application Support")
    }
}

fn browser_manifest_path(context: &NativeHostContext, browser: &BrowserSpec) -> PathBuf {
    match context.platform {
        NativeHostPlatform::Windows => windows_manifest_path(context),
        // One join keeps the separators the browser's own path uses.
        NativeHostPlatform::Linux => context
            .config
            .join(format!(
                "{}/{NATIVE_MESSAGING_HOSTS}",
                browser.linux_config_directory
            ))
            .join(manifest_file_name()),
        NativeHostPlatform::MacOs => macos_support_directory(context)
            .join(format!(
                "{}/{NATIVE_MESSAGING_HOSTS}",
                browser.macos_config_directory
            ))
            .join(manifest_file_name()),
    }
}

/// Whether `path` names a manifest file of Ghostlight's host, `org.sylin.ghostlight.json`, in any
/// folder. Windows paths are split by hand so the answer does not depend on the host system.
fn names_host_manifest(path: &Path) -> bool {
    let file = manifest_file_name();
    path.to_string_lossy()
        .rsplit(['\\', '/'])
        .next()
        .is_some_and(|name| name.eq_ignore_ascii_case(&file))
}

#[cfg(windows)]
fn read_registry_value(key: &str) -> Result<Option<String>, NativeHostError> {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    use winreg::RegKey;

    match RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(key, KEY_READ) {
        Ok(key) => key
            .get_value("")
            .map(Some)
            .map_err(|error| NativeHostError::Registry(error.to_string())),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(NativeHostError::Registry(error.to_string())),
    }
}

#[cfg(not(windows))]
fn read_registry_value(_key: &str) -> Result<Option<String>, NativeHostError> {
    Err(NativeHostError::UnsupportedRegistry)
}

#[cfg(windows)]
fn write_registry_value(key: &str, value: &str) -> Result<(), NativeHostError> {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_WRITE};
    use winreg::RegKey;

    let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey_with_flags(key, KEY_WRITE)
        .map_err(|error| NativeHostError::Registry(error.to_string()))?;
    key.set_value("", &value)
        .map_err(|error| NativeHostError::Registry(error.to_string()))
}

#[cfg(not(windows))]
fn write_registry_value(_key: &str, _value: &str) -> Result<(), NativeHostError> {
    Err(NativeHostError::UnsupportedRegistry)
}

#[cfg(windows)]
fn remove_registry_key(key: &str) -> Result<(), NativeHostError> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    match RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(key) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(NativeHostError::Registry(error.to_string())),
    }
}

#[cfg(not(windows))]
fn remove_registry_key(_key: &str) -> Result<(), NativeHostError> {
    Err(NativeHostError::UnsupportedRegistry)
}

/// Safe native-host lifecycle failure.
#[derive(Debug, Error)]
pub enum NativeHostError {
    /// A command named a browser outside the closed supported set.
    #[error("{}", words::unknown_browser(.0))]
    UnknownBrowser(String),
    /// The packaged sibling Ghostlight edge is unavailable.
    #[error("{}", words::native_host_edge_missing(.0))]
    ConnectorMissing(PathBuf),
    /// A registration file could not be read.
    #[error("{}", words::native_host_unreadable(.path, .source))]
    Read {
        /// File that could not be read.
        path: PathBuf,
        /// Operating-system error.
        source: io::Error,
    },
    /// A registration file could not be written or removed.
    #[error("{}", words::native_host_unwritable(.path, .source))]
    Write {
        /// File that could not be changed.
        path: PathBuf,
        /// Operating-system error.
        source: io::Error,
    },
    /// The manifest could not be encoded.
    #[error("{}", words::native_host_manifest_unencodable(.0))]
    Serialize(serde_json::Error),
    /// Windows registry access failed.
    #[error("{}", words::native_host_registry_failed(.0))]
    Registry(String),
    /// A non-Windows build was asked to touch the Windows registry.
    #[error("{}", words::NATIVE_HOST_REGISTRY_UNSUPPORTED)]
    UnsupportedRegistry,
    /// A foreign manifest occupies the current product location.
    #[error("{}", words::native_host_foreign_manifest(.0))]
    ForeignManifest(PathBuf),
    /// Recovery revalidation no longer proves that the named state is owned and stale.
    #[error("{}", words::native_host_repair_unavailable(.0))]
    OwnedRepairUnavailable(String),
    /// An action completed without reaching the required exact state.
    #[error("{}", words::NATIVE_HOST_UNVERIFIED)]
    VerificationFailed,
    /// The change would reach only the private view of the app container this process runs in.
    #[error("{0}")]
    PrivateView(String),
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::{Mutex, MutexGuard};

    use super::*;
    use crate::scratch::Scratch;

    /// The registry key that names Ghostlight's manifest for `browser`, outside any isolation.
    fn windows_registry_key(browser: &BrowserSpec) -> String {
        registry_key_of(browser.windows_vendor, false)
    }

    #[derive(Default)]
    struct MemoryIo {
        files: Mutex<HashMap<PathBuf, String>>,
        directories: Mutex<HashSet<PathBuf>>,
        registry: Mutex<HashMap<String, String>>,
        registry_writes: Mutex<Vec<String>>,
    }

    impl MemoryIo {
        fn files(&self) -> MutexGuard<'_, HashMap<PathBuf, String>> {
            self.files.lock().unwrap()
        }

        fn registry(&self) -> MutexGuard<'_, HashMap<String, String>> {
            self.registry.lock().unwrap()
        }

        /// The registry keys written so far, in order.
        fn registry_writes(&self) -> Vec<String> {
            self.registry_writes.lock().unwrap().clone()
        }

        fn has_directory(&self, path: &Path) -> bool {
            self.directories.lock().unwrap().contains(path)
        }
    }

    impl RegistrationIo for MemoryIo {
        fn read_file(&self, path: &Path) -> Result<Option<String>, NativeHostError> {
            Ok(self.files().get(path).cloned())
        }

        fn write_file(&self, path: &Path, contents: &str) -> Result<(), NativeHostError> {
            self.files().insert(path.to_path_buf(), contents.into());
            if let Some(parent) = path.parent() {
                self.directories
                    .lock()
                    .unwrap()
                    .insert(parent.to_path_buf());
            }
            Ok(())
        }

        fn remove_file(&self, path: &Path) -> Result<(), NativeHostError> {
            self.files().remove(path);
            Ok(())
        }

        fn remove_empty_directory(&self, path: &Path) -> Result<bool, NativeHostError> {
            if self.files().keys().any(|file| file.starts_with(path)) {
                return Ok(false);
            }
            Ok(self.directories.lock().unwrap().remove(path))
        }

        fn read_registry(&self, key: &str) -> Result<Option<String>, NativeHostError> {
            Ok(self.registry().get(key).cloned())
        }

        fn write_registry(&self, key: &str, value: &str) -> Result<(), NativeHostError> {
            self.registry_writes.lock().unwrap().push(key.into());
            self.registry().insert(key.into(), value.into());
            Ok(())
        }

        fn remove_registry(&self, key: &str) -> Result<(), NativeHostError> {
            self.registry().remove(key);
            Ok(())
        }

        fn path_exists(&self, path: &Path) -> bool {
            self.files().contains_key(path)
        }
    }

    /// Registration files on disk, as the system keeps them, beside an in-memory registry.
    #[derive(Default)]
    struct DiskFiles {
        memory: MemoryIo,
    }

    impl RegistrationIo for DiskFiles {
        fn read_file(&self, path: &Path) -> Result<Option<String>, NativeHostError> {
            SystemRegistrationIo.read_file(path)
        }

        fn write_file(&self, path: &Path, contents: &str) -> Result<(), NativeHostError> {
            SystemRegistrationIo.write_file(path, contents)
        }

        fn remove_file(&self, path: &Path) -> Result<(), NativeHostError> {
            SystemRegistrationIo.remove_file(path)
        }

        fn remove_empty_directory(&self, path: &Path) -> Result<bool, NativeHostError> {
            SystemRegistrationIo.remove_empty_directory(path)
        }

        fn read_registry(&self, key: &str) -> Result<Option<String>, NativeHostError> {
            self.memory.read_registry(key)
        }

        fn write_registry(&self, key: &str, value: &str) -> Result<(), NativeHostError> {
            self.memory.write_registry(key, value)
        }

        fn remove_registry(&self, key: &str) -> Result<(), NativeHostError> {
            self.memory.remove_registry(key)
        }

        fn path_exists(&self, path: &Path) -> bool {
            SystemRegistrationIo.path_exists(path)
        }
    }

    /// A context rooted in a fresh scratch directory, which lives as long as the returned guard.
    fn context(platform: NativeHostPlatform) -> (Scratch, NativeHostContext) {
        let root = Scratch::named("native-host");
        let local = root.join("AppData/Local");
        let layout = Layout::new(root.join("Ghostlight"));
        let context = NativeHostContext {
            platform,
            home: root.to_path_buf(),
            config: root.join(".config"),
            local: local.clone(),
            manifests: layout.manifests(),
            layout,
            connector: root.join("Ghostlight/bin").join(program_file_name(
                EDGE_COMMAND_NAME,
                platform == NativeHostPlatform::Windows,
            )),
            browser_packages: BrowserPackageContext::isolated(&root.join("browser-packages")),
            windows_browser_roots: vec![
                local,
                root.join("Program Files"),
                root.join("Program Files (x86)"),
            ],
            registry_isolated: false,
            residence: Residence::Regular,
        };
        (root, context)
    }

    fn windows_context_with_connector() -> (Scratch, NativeHostContext) {
        let (root, context) = context(NativeHostPlatform::Windows);
        fs::create_dir_all(context.connector.parent().unwrap()).unwrap();
        fs::write(&context.connector, b"connector").unwrap();
        (root, context)
    }

    fn inside_container(mut context: NativeHostContext, app: &str) -> NativeHostContext {
        context.residence = Residence::AppContainer(AppContainer { app: app.into() });
        context
    }

    fn browser_names() -> Vec<String> {
        BROWSERS
            .iter()
            .map(|browser| browser.name.to_owned())
            .collect()
    }

    /// Plant an owned manifest in the old per-user `AppData` directory and point `browsers` at it.
    fn plant_legacy_manifest(
        context: &NativeHostContext,
        registration_io: &MemoryIo,
        browsers: &[BrowserSpec],
    ) -> PathBuf {
        let legacy = legacy_windows_manifest_directory(context).join("org.sylin.ghostlight.json");
        registration_io.files().insert(
            legacy.clone(),
            HostManifest::expected(&context.connector)
                .to_json()
                .unwrap(),
        );
        registration_io
            .directories
            .lock()
            .unwrap()
            .insert(legacy.parent().unwrap().to_path_buf());
        for browser in browsers {
            registration_io.registry().insert(
                context.registry_key(browser),
                legacy.to_string_lossy().into_owned(),
            );
        }
        legacy
    }

    /// Protects the native-messaging contract each Chromium browser reads: the manifest names both
    /// established extension identities, every browser family has the manifest location and registry
    /// key its browser reads, a brand name the browser reports maps to its one browser, user data
    /// lives where each browser keeps it, and on Windows a browser is found only under fixed roots, so
    /// no portable decoy is launched (defect 47d26b0b).
    #[test]
    fn the_browser_table_matches_where_each_chromium_browser_reads_and_names_itself() {
        {
            let chrome = HostManifest::expected(Path::new("/opt/ghostlight/browser"));
            assert_eq!(chrome.name, HOST_NAME);
            assert_eq!(chrome.connection_type, "stdio");
            assert_eq!(
                chrome.allowed_origins,
                vec![
                    format!("chrome-extension://{STORE_EXTENSION_ID}/"),
                    format!("chrome-extension://{DEVELOPMENT_EXTENSION_ID}/"),
                ]
            );
        }
        {
            let linux = NativeHostContext {
                platform: NativeHostPlatform::Linux,
                home: PathBuf::from("/home/test"),
                config: PathBuf::from("/home/test/.config"),
                local: PathBuf::from(r"C:\Users\test\AppData\Local"),
                layout: Layout::new("/home/test/.ghostlight"),
                manifests: PathBuf::from("/home/test/.ghostlight/manifests"),
                connector: PathBuf::from("/opt/ghostlight/ghostlight"),
                browser_packages: BrowserPackageContext::isolated(Path::new("/browser-packages")),
                windows_browser_roots: Vec::new(),
                registry_isolated: false,
                residence: Residence::Regular,
            };
            let windows = NativeHostContext {
                platform: NativeHostPlatform::Windows,
                home: PathBuf::from("/home/test"),
                config: PathBuf::from("/home/test/.config"),
                local: PathBuf::from(r"C:\Users\test\AppData\Local"),
                layout: Layout::new("/home/test/.ghostlight"),
                manifests: PathBuf::from("/home/test/.ghostlight/manifests"),
                connector: PathBuf::from(r"C:\Users\test\.ghostlight\bin\ghostlight.exe"),
                browser_packages: BrowserPackageContext::isolated(Path::new("/browser-packages")),
                windows_browser_roots: Vec::new(),
                registry_isolated: false,
                residence: Residence::Regular,
            };
            assert_eq!(BROWSERS.len(), 4);
            assert_eq!(
            browser_manifest_path(&linux, &BROWSERS[0]),
            PathBuf::from(
                "/home/test/.config/google-chrome/NativeMessagingHosts/org.sylin.ghostlight.json"
            )
        );
            assert_eq!(
                registry_key_of(BROWSERS[2].windows_vendor, false),
                r"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\org.sylin.ghostlight"
            );
            assert_eq!(
                browser_manifest_path(&windows, &BROWSERS[0]),
                windows_manifest_path(&windows)
            );
        }
        {
            assert_eq!(browser_id_named("Google Chrome"), Some("chrome"));
            assert_eq!(browser_id_named("Chrome"), Some("chrome"));
            assert_eq!(browser_id_named("Microsoft Edge"), Some("edge"));
            assert_eq!(browser_id_named("Brave"), Some("brave"));
            assert_eq!(browser_id_named("Chromium"), Some("chromium"));
            assert_eq!(browser_id_named("Opera"), None);
            assert_eq!(browser_id_named(""), None);
        }
        {
            let (_windows_root, windows) = context(NativeHostPlatform::Windows);
            let (_linux_root, linux) = context(NativeHostPlatform::Linux);
            let windows_tails = [
                "Google/Chrome/User Data",
                "Microsoft/Edge/User Data",
                "BraveSoftware/Brave-Browser/User Data",
                "Chromium/User Data",
            ];
            let linux_tails = [
                "google-chrome",
                "microsoft-edge",
                "BraveSoftware/Brave-Browser",
                "chromium",
            ];
            for (index, browser) in BROWSERS.iter().enumerate() {
                let on_windows = user_data_directory(&windows, browser);
                assert!(on_windows.starts_with(&windows.local), "{}", browser.id);
                assert!(on_windows.ends_with(windows_tails[index]), "{}", browser.id);
                let on_linux = user_data_directory(&linux, browser);
                assert!(on_linux.starts_with(&linux.config), "{}", browser.id);
                assert!(on_linux.ends_with(linux_tails[index]), "{}", browser.id);
            }
        }
        {
            let (_root, context) = context(NativeHostPlatform::Windows);
            let outside = context.home.join("Portable");
            let decoy = windows_browser_executable_path(&outside, &BROWSERS[0]);
            fs::create_dir_all(decoy.parent().unwrap()).unwrap();
            fs::write(&decoy, b"portable browser").unwrap();
            assert_eq!(browser_executable(&context, &BROWSERS[0]), None);

            let placements = [(0, 0), (1, 1), (2, 2), (3, 0)];
            for (browser_index, root_index) in placements {
                let browser = &BROWSERS[browser_index];
                let expected = windows_browser_executable_path(
                    &context.windows_browser_roots[root_index],
                    browser,
                );
                fs::create_dir_all(expected.parent().unwrap()).unwrap();
                fs::write(&expected, b"ordinary browser").unwrap();
                assert_eq!(browser_executable(&context, browser), Some(expected));
            }
        }
    }

    /// Protects Browser 22 and 23: a stale registration from this tree is updatable and repaired
    /// silently only after it is checked again, while one owned by another installation is diagnosed
    /// and adopted only by an explicit install.
    #[test]
    fn recovery_repairs_only_its_own_stale_registration_and_only_install_adopts_another() {
        {
            let expected = HostManifest::expected(Path::new("/opt/ghost/browser-connector"));
            let mut stale = expected.clone();
            stale.description = "Ghostlight connector (old)".into();
            assert_eq!(
                classify_manifest(
                    Some(&stale.to_json().unwrap()),
                    &expected,
                    NativeHostPlatform::Linux,
                    true
                )
                .unwrap()
                .0,
                NativeHostState::Updatable
            );
            let elsewhere = HostManifest::expected(Path::new("/other/tree/browser-connector"))
                .to_json()
                .unwrap();
            let (state, registered) =
                classify_manifest(Some(&elsewhere), &expected, NativeHostPlatform::Linux, true)
                    .unwrap();
            assert_eq!(state, NativeHostState::OwnedElsewhere);
            assert_eq!(
                registered.as_deref(),
                Some(Path::new("/other/tree/browser-connector"))
            );
            assert_eq!(
                classify_manifest(
                    Some(r#"{"name":"org.example.foreign"}"#),
                    &expected,
                    NativeHostPlatform::Linux,
                    true
                )
                .unwrap()
                .0,
                NativeHostState::NeedsAttention
            );
            assert_eq!(
                classify_manifest(Some("not json"), &expected, NativeHostPlatform::Linux, true)
                    .unwrap()
                    .0,
                NativeHostState::NeedsAttention
            );
        }
        {
            let (_root, context) = context(NativeHostPlatform::Windows);
            let registration_io = MemoryIo::default();
            fs::create_dir_all(context.connector.parent().unwrap()).unwrap();
            fs::write(&context.connector, b"connector").unwrap();
            // Joined components, not a backslash literal: Path::parent must split this path on
            // every host operating system, not only on Windows.
            let other_connector = context.local.join("other-tree").join("ghostlight.exe");
            let manifest_path = context.local.join("Ghostlight-old/host.json");
            registration_io.files().insert(
                manifest_path.clone(),
                HostManifest::expected(&other_connector).to_json().unwrap(),
            );
            // The other installation still exists, so the diagnosis names it as alive.
            registration_io
                .files()
                .insert(other_connector.clone(), "connector".into());
            for browser in BROWSERS {
                registration_io.registry().insert(
                    windows_registry_key(browser),
                    manifest_path.to_string_lossy().into_owned(),
                );
            }

            let observed = inspect(&context, &registration_io).unwrap();
            assert!(observed
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::OwnedElsewhere));
            assert!(
                observed.browsers.iter().all(|browser| browser
                    .detail
                    .contains("Another Ghostlight installation at"))
                    && observed
                        .browsers
                        .iter()
                        .all(|browser| browser.detail.contains("other-tree"))
            );

            // The owning installation is deleted: the dead-path diagnosis replaces the alive one.
            registration_io.files().remove(&other_connector);
            let removed = inspect(&context, &registration_io).unwrap();
            assert!(removed.browsers.iter().all(|browser| browser
                .detail
                .contains("A removed Ghostlight installation at")));

            // Recovery's ownership-checked repair refuses; only a deliberate install adopts.
            let refused = apply_owned_repair_for(&context, &registration_io, &[BROWSERS[0]]);
            assert!(matches!(
                refused,
                Err(NativeHostError::OwnedRepairUnavailable(_))
            ));
            assert!(apply_install(&context, &registration_io).unwrap().changed);
            assert!(inspect(&context, &registration_io)
                .unwrap()
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::Current));
        }
        {
            let (_root, context) = context(NativeHostPlatform::Windows);
            let registration_io = MemoryIo::default();
            fs::create_dir_all(context.connector.parent().unwrap()).unwrap();
            fs::write(&context.connector, b"connector").unwrap();
            let browser = BROWSERS[0];
            let key = windows_registry_key(&browser);
            let current_manifest = windows_manifest_path(&context);

            assert!(matches!(
                apply_owned_repair_for(&context, &registration_io, &[browser]),
                Err(NativeHostError::OwnedRepairUnavailable(id)) if id == browser.id
            ));
            assert!(registration_io.registry().is_empty());
            assert!(!registration_io.files().contains_key(&current_manifest));

            let occupied = context.local.join("foreign.json");
            registration_io
                .registry()
                .insert(key.clone(), occupied.to_string_lossy().into_owned());
            registration_io
                .files()
                .insert(occupied.clone(), r#"{"name":"org.example.foreign"}"#.into());
            assert!(matches!(
                apply_owned_repair_for(&context, &registration_io, &[browser]),
                Err(NativeHostError::OwnedRepairUnavailable(id)) if id == browser.id
            ));
            assert_eq!(
                registration_io.registry().get(&key),
                Some(&occupied.to_string_lossy().into_owned())
            );
            assert_eq!(
                registration_io.files().get(&occupied).map(String::as_str),
                Some(r#"{"name":"org.example.foreign"}"#)
            );
            assert!(!registration_io.files().contains_key(&current_manifest));

            // Same-tree stale details are the state recovery may silently repair; an edge in
            // another installation is OwnedElsewhere and is pinned by its own test.
            let stale_connector = context.connector.with_file_name("ghostlight-old.exe");
            registration_io.files().insert(
                occupied,
                HostManifest::expected(&stale_connector).to_json().unwrap(),
            );
            let repaired = apply_owned_repair_for(&context, &registration_io, &[browser]).unwrap();
            assert!(repaired.changed);
            assert_eq!(repaired.report.browsers[0].state, NativeHostState::Current);
            assert_eq!(
                registration_io.registry().get(&key),
                Some(&current_manifest.to_string_lossy().into_owned())
            );
            assert!(
                !apply_owned_repair_for(&context, &registration_io, &[browser])
                    .unwrap()
                    .changed
            );
        }
    }

    /// Protects the registration promise of ADR-0197 and defect c51204ca: an install writes the manifest
    /// in the home, names it from every browser, writes a registry value only when it differs and
    /// reads a respelled value as the same location, so a second install changes nothing; a selection
    /// touches only the named browsers; an uninstall removes only what Ghostlight owns, keeps a shared
    /// manifest another browser still uses and leaves no empty directory; and an empty root variable
    /// resolves below the home while only an explicit root isolates both platform roots.
    #[test]
    fn install_is_idempotent_and_uninstall_removes_only_what_ghostlight_owns() {
        {
            let (_root, context) = windows_context_with_connector();
            let registration_io = DiskFiles::default();
            apply_install(&context, &registration_io).unwrap();
            let written = registration_io.memory.registry_writes().len();
            assert_eq!(written, BROWSERS.len());

            // The same manifest, spelled through `.`, and on Windows also with forward slashes and in
            // capitals, as another tool may have written the value.
            let manifest = canonical_path(&windows_manifest_path(&context));
            let respelled = manifest
                .parent()
                .unwrap()
                .join(".")
                .join(manifest.file_name().unwrap())
                .to_string_lossy()
                .into_owned();
            let respelled = if cfg!(windows) {
                respelled.replace('\\', "/").to_uppercase()
            } else {
                respelled
            };
            for browser in BROWSERS {
                registration_io
                    .memory
                    .registry()
                    .insert(context.registry_key(browser), respelled.clone());
            }

            let report = inspect(&context, &registration_io).unwrap();
            assert!(report
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::Current));
            let again = apply_install(&context, &registration_io).unwrap();
            assert!(!again.changed);
            assert_eq!(registration_io.memory.registry_writes().len(), written);
        }
        {
            use super::user_dirs::{
                HOME_VARIABLE, LOCAL_APP_DATA_VARIABLE, USER_PROFILE_VARIABLE,
                XDG_CONFIG_HOME_VARIABLE,
            };
            use std::ffi::OsString;

            let home = if cfg!(windows) {
                "C:/Users/test"
            } else {
                "/home/test"
            };
            let lookup = |name: &str| match name {
                USER_PROFILE_VARIABLE | HOME_VARIABLE => Some(OsString::from(home)),
                NATIVE_HOST_DIR_VARIABLE | LOCAL_APP_DATA_VARIABLE | XDG_CONFIG_HOME_VARIABLE => {
                    Some(OsString::new())
                }
                _ => None,
            };
            let dirs = UserDirs::from_lookup(&lookup, cfg!(windows));
            let (resolved, local, config, isolated) = environment_native_host_roots(&dirs, &lookup);
            let home = Path::new(home);
            assert_eq!(resolved, home);
            assert_eq!(local, home.join("AppData").join("Local"));
            assert_eq!(config, home.join(".config"));
            assert!(!isolated);
        }
        {
            let (home, local, config, isolated) = native_host_roots(
                Some(PathBuf::from("/isolated")),
                Some(PathBuf::from("/real/Local")),
                Some(PathBuf::from("/real/config")),
                Path::new("/home/test"),
            );
            assert_eq!(home, PathBuf::from("/isolated"));
            assert_eq!(local, PathBuf::from("/isolated"));
            assert_eq!(config, PathBuf::from("/isolated"));
            assert!(isolated);

            let (home, local, config, isolated) = native_host_roots(
                None,
                Some(PathBuf::from("/real/Local")),
                Some(PathBuf::from("/real/config")),
                Path::new("/home/test"),
            );
            assert_eq!(home, PathBuf::from("/home/test"));
            assert_eq!(local, PathBuf::from("/real/Local"));
            assert_eq!(config, PathBuf::from("/real/config"));
            assert!(!isolated);

            let (home, local, config, isolated) =
                native_host_roots(None, None, None, Path::new("/home/test"));
            assert_eq!(home, PathBuf::from("/home/test"));
            assert_eq!(local, PathBuf::from("/home/test/AppData/Local"));
            assert_eq!(config, PathBuf::from("/home/test/.config"));
            assert!(!isolated);
        }
        {
            let (_isolated_root, mut isolated) = context(NativeHostPlatform::Windows);
            isolated.registry_isolated = true;
            assert_eq!(
                isolated.registry_key(&BROWSERS[0]),
                r"Software\Ghostlight\Isolated\Google\Chrome\NativeMessagingHosts\org.sylin.ghostlight"
            );
            let (_real_root, real) = context(NativeHostPlatform::Windows);
            assert_eq!(
                real.registry_key(&BROWSERS[0]),
                r"Software\Google\Chrome\NativeMessagingHosts\org.sylin.ghostlight"
            );
        }
        {
            let (_root, context) = context(NativeHostPlatform::Linux);
            let registration_io = MemoryIo::default();
            fs::create_dir_all(context.connector.parent().unwrap()).unwrap();
            fs::write(&context.connector, b"connector").unwrap();

            let first = apply_install(&context, &registration_io).unwrap();
            assert!(first.changed);
            assert!(first
                .report
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::Current));
            assert!(!apply_install(&context, &registration_io).unwrap().changed);

            let foreign_path = browser_manifest_path(&context, &BROWSERS[0]);
            registration_io.files().insert(
                foreign_path.clone(),
                r#"{"name":"org.example.foreign"}"#.into(),
            );
            let removed = apply_uninstall(&context, &registration_io).unwrap();
            assert!(removed.changed);
            assert!(registration_io.files().contains_key(&foreign_path));
            assert_eq!(
                removed.report.browsers[0].state,
                NativeHostState::NeedsAttention
            );
        }
        {
            let (_root, context) = context(NativeHostPlatform::Windows);
            let registration_io = MemoryIo::default();
            let manifest_path = windows_manifest_path(&context);
            registration_io.files().insert(
                manifest_path.clone(),
                HostManifest::expected(&context.connector)
                    .to_json()
                    .unwrap(),
            );

            let result = apply_uninstall(&context, &registration_io).unwrap();

            assert!(result.changed);
            assert!(!registration_io.files().contains_key(&manifest_path));
            assert!(result
                .report
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::Missing));
        }
        {
            let (_root, context) = context(NativeHostPlatform::Linux);
            let registration_io = MemoryIo::default();
            fs::create_dir_all(context.connector.parent().unwrap()).unwrap();
            fs::write(&context.connector, b"connector").unwrap();

            let installed = apply_install_for(&context, &registration_io, &[BROWSERS[0]]).unwrap();
            assert_eq!(installed.report.browsers[0].state, NativeHostState::Current);
            assert!(installed.report.browsers[1..]
                .iter()
                .all(|browser| browser.state == NativeHostState::Missing));

            apply_install_for(&context, &registration_io, &[BROWSERS[1]]).unwrap();
            let removed = apply_uninstall_for(&context, &registration_io, &[BROWSERS[0]]).unwrap();
            assert_eq!(removed.report.browsers[0].state, NativeHostState::Missing);
            assert_eq!(removed.report.browsers[1].state, NativeHostState::Current);
            assert!(select_browsers(&["firefox".into()]).is_err());
            assert!(select_browsers(&["safari".into()]).is_err());
        }
        {
            let (_root, context) = context(NativeHostPlatform::Windows);
            let registration_io = MemoryIo::default();
            fs::create_dir_all(context.connector.parent().unwrap()).unwrap();
            fs::write(&context.connector, b"connector").unwrap();
            apply_install_for(&context, &registration_io, &BROWSERS[..2]).unwrap();

            let removed = apply_uninstall_for(&context, &registration_io, &[BROWSERS[0]]).unwrap();
            assert_eq!(removed.report.browsers[0].state, NativeHostState::Missing);
            assert_eq!(removed.report.browsers[1].state, NativeHostState::Current);
            assert!(registration_io
                .files()
                .contains_key(&windows_manifest_path(&context)));
        }
        {
            let (_root, context) = windows_context_with_connector();
            let registration_io = MemoryIo::default();

            let result = apply_install(&context, &registration_io).unwrap();

            let manifest = windows_manifest_path(&context);
            assert!(manifest.starts_with(context.layout.home()));
            assert_eq!(
                manifest,
                context.layout.manifests().join("org.sylin.ghostlight.json")
            );
            assert!(registration_io.files().contains_key(&manifest));
            for browser in BROWSERS {
                assert_eq!(
                    registration_io
                        .registry()
                        .get(&context.registry_key(browser)),
                    Some(&manifest.to_string_lossy().into_owned()),
                    "{}",
                    browser.id
                );
            }
            assert!(result.changed);
            assert!(result.private.is_empty());
            assert_eq!(result.report.private_view, None);
        }
        {
            let (_root, context) = windows_context_with_connector();
            let registration_io = MemoryIo::default();
            apply_install(&context, &registration_io).unwrap();
            assert_eq!(registration_io.registry_writes().len(), BROWSERS.len());

            // A stale manifest is rewritten; the registry already names it, so it is not touched.
            let manifest = windows_manifest_path(&context);
            let mut stale = HostManifest::expected(&context.connector);
            stale.description = "Ghostlight connector (old)".into();
            registration_io
                .files()
                .insert(manifest.clone(), stale.to_json().unwrap());
            let repaired = apply_install(&context, &registration_io).unwrap();
            assert!(repaired.changed);
            assert_eq!(registration_io.registry_writes().len(), BROWSERS.len());
            assert!(repaired
                .report
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::Current));

            assert!(!apply_install(&context, &registration_io).unwrap().changed);
            assert_eq!(registration_io.registry_writes().len(), BROWSERS.len());
        }
        {
            let (_root, context) = windows_context_with_connector();
            let registration_io = MemoryIo::default();
            apply_install(&context, &registration_io).unwrap();

            apply_uninstall(&context, &registration_io).unwrap();

            assert!(!registration_io.has_directory(&context.manifests));
        }
    }

    /// Protects ACCEPTANCE C14 and defects 53a04ef2 and 85fbfa83: an install repoints Ghostlight's own
    /// old registrations and refuses any other. A value is Ghostlight's only by the host's own file
    /// name, a Ghostlight value naming a manifest that is gone is rewritten, and the old AppData
    /// manifest is repointed and removed with its directory unless it holds anything else or a
    /// browser outside the install still names it.
    #[test]
    fn install_repoints_ghostlights_old_registrations_and_leaves_any_other() {
        {
            let (_root, context) = context(NativeHostPlatform::Windows);
            let registration_io = MemoryIo::default();
            fs::create_dir_all(context.connector.parent().unwrap()).unwrap();
            fs::write(&context.connector, b"connector").unwrap();
            let old_path = context.local.join("Ghostlight-old/host.json");
            registration_io.files().insert(
                old_path.clone(),
                HostManifest::expected(Path::new(r"C:\old\ghostlight.exe"))
                    .to_json()
                    .unwrap(),
            );
            for browser in BROWSERS {
                registration_io.registry().insert(
                    windows_registry_key(browser),
                    old_path.to_string_lossy().into_owned(),
                );
            }

            assert!(apply_install(&context, &registration_io).unwrap().changed);
            assert!(inspect(&context, &registration_io)
                .unwrap()
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::Current));

            let foreign_path = context.local.join("foreign.json");
            registration_io.files().insert(
                foreign_path.clone(),
                r#"{"name":"org.example.foreign"}"#.into(),
            );
            registration_io.registry().insert(
                windows_registry_key(&BROWSERS[0]),
                foreign_path.to_string_lossy().into_owned(),
            );
            registration_io
                .registry()
                .remove(&windows_registry_key(&BROWSERS[1]));
            let partial = apply_install(&context, &registration_io).unwrap();
            assert!(partial.changed);
            assert_eq!(
                partial.report.browsers[0].state,
                NativeHostState::NeedsAttention
            );
            assert_eq!(partial.report.browsers[1].state, NativeHostState::Current);
        }
        {
            let (_root, context) = windows_context_with_connector();
            let registration_io = MemoryIo::default();
            let gone =
                legacy_windows_manifest_directory(&context).join("org.sylin.ghostlight.json");
            for browser in BROWSERS {
                registration_io.registry().insert(
                    windows_registry_key(browser),
                    gone.to_string_lossy().into_owned(),
                );
            }
            let foreign = context.local.join("Other").join("host.json");
            registration_io.registry().insert(
                windows_registry_key(&BROWSERS[1]),
                foreign.to_string_lossy().into_owned(),
            );

            let observed = inspect(&context, &registration_io).unwrap();
            assert_eq!(observed.browsers[0].state, NativeHostState::Missing);
            assert_eq!(observed.browsers[1].state, NativeHostState::NeedsAttention);

            assert!(apply_install(&context, &registration_io).unwrap().changed);
            let repaired = inspect(&context, &registration_io).unwrap();
            assert_eq!(repaired.browsers[0].state, NativeHostState::Current);
            assert_eq!(
                registration_io
                    .registry()
                    .get(&windows_registry_key(&BROWSERS[0])),
                Some(
                    &canonical_path(&windows_manifest_path(&context))
                        .to_string_lossy()
                        .into_owned()
                )
            );
            // Another product's value is never touched, even when its file is gone too.
            assert_eq!(repaired.browsers[1].state, NativeHostState::NeedsAttention);
            assert_eq!(
                registration_io
                    .registry()
                    .get(&windows_registry_key(&BROWSERS[1])),
                Some(&foreign.to_string_lossy().into_owned())
            );
        }
        {
            for own in [
                r"C:\Users\person\AppData\Local\Ghostlight\NativeMessagingHosts\org.sylin.ghostlight.json",
                r"C:\Users\person\.ghostlight\manifests\ORG.SYLIN.GHOSTLIGHT.JSON",
                "/home/person/.config/google-chrome/NativeMessagingHosts/org.sylin.ghostlight.json",
            ] {
                assert!(names_host_manifest(Path::new(own)), "{own}");
            }
            for other in [
                r"C:\Users\person\org.sylin.ghostlight\host.json",
                r"C:\Users\person\org.sylin.ghostlight.json.bak",
                r"C:\Users\person\org.example.foreign.json",
                "",
            ] {
                assert!(!names_host_manifest(Path::new(other)), "{other}");
            }
        }
        {
            let (_root, context) = windows_context_with_connector();
            let registration_io = MemoryIo::default();
            let legacy = plant_legacy_manifest(&context, &registration_io, BROWSERS);
            let before = inspect(&context, &registration_io).unwrap();
            assert!(before
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::Updatable));

            let result = apply_install(&context, &registration_io).unwrap();

            assert!(result.changed);
            let manifest = windows_manifest_path(&context);
            for browser in BROWSERS {
                assert_eq!(
                    registration_io
                        .registry()
                        .get(&context.registry_key(browser)),
                    Some(&manifest.to_string_lossy().into_owned())
                );
            }
            assert!(!registration_io.files().contains_key(&legacy));
            assert!(!registration_io.has_directory(legacy.parent().unwrap()));
            assert!(result
                .report
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::Current));
        }
        {
            let (_root, context) = windows_context_with_connector();
            let registration_io = MemoryIo::default();
            let legacy = plant_legacy_manifest(&context, &registration_io, BROWSERS);
            let other = legacy.with_file_name("notes.txt");
            registration_io.files().insert(other.clone(), "mine".into());

            apply_install(&context, &registration_io).unwrap();

            assert!(!registration_io.files().contains_key(&legacy));
            assert!(registration_io.files().contains_key(&other));
            assert!(registration_io.has_directory(legacy.parent().unwrap()));
        }
        {
            let (_root, context) = windows_context_with_connector();
            let registration_io = MemoryIo::default();
            let legacy = plant_legacy_manifest(&context, &registration_io, BROWSERS);

            apply_install_for(&context, &registration_io, &[BROWSERS[0]]).unwrap();

            assert!(registration_io.files().contains_key(&legacy));
            assert_eq!(
                registration_io
                    .registry()
                    .get(&context.registry_key(&BROWSERS[1])),
                Some(&legacy.to_string_lossy().into_owned())
            );
        }
    }

    /// Protects defects 85fbfa83 and 2b251105: inside an app container an install writes the manifest
    /// in the shared home and no registry value, which would land only in the container's private
    /// view. A registration it finds writes nothing private, a value naming a manifest that is gone is
    /// neither written nor judged, the old manifest and its values are left alone, and an uninstall is
    /// refused before anything changes.
    #[test]
    fn inside_an_app_container_install_writes_the_manifest_and_names_what_it_cannot_register() {
        {
            let (_root, context) = windows_context_with_connector();
            let context = inside_container(context, "Claude");
            let registration_io = MemoryIo::default();

            let result = apply_install(&context, &registration_io).unwrap();

            assert!(registration_io
                .files()
                .contains_key(&windows_manifest_path(&context)));
            assert!(registration_io.registry_writes().is_empty());
            assert!(registration_io.registry().is_empty());
            assert!(result.changed);
            assert_eq!(result.private, browser_names());
            assert_eq!(
                result.report.private_view,
                Some(AppContainer {
                    app: "Claude".into()
                })
            );
            assert!(result
                .report
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::Missing));
        }
        {
            let (_regular_root, regular) = windows_context_with_connector();
            let registration_io = MemoryIo::default();
            apply_install(&regular, &registration_io).unwrap();
            let writes = registration_io.registry_writes().len();

            // The manifest is stale but the registry value is right: only the manifest changes.
            let manifest = windows_manifest_path(&regular);
            let mut stale = HostManifest::expected(&regular.connector);
            stale.description = "Ghostlight connector (old)".into();
            registration_io
                .files()
                .insert(manifest.clone(), stale.to_json().unwrap());
            let context = inside_container(regular, "Codex");
            let result = apply_install(&context, &registration_io).unwrap();

            assert!(result.changed);
            assert!(result.private.is_empty());
            assert_eq!(registration_io.registry_writes().len(), writes);
            assert!(result
                .report
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::Current));
            assert!(!apply_install(&context, &registration_io).unwrap().changed);
        }
        {
            let (_root, context) = windows_context_with_connector();
            let context = inside_container(context, "Claude");
            let registration_io = MemoryIo::default();
            let gone =
                legacy_windows_manifest_directory(&context).join("org.sylin.ghostlight.json");
            for browser in BROWSERS {
                registration_io.registry().insert(
                    windows_registry_key(browser),
                    gone.to_string_lossy().into_owned(),
                );
            }

            let observed = inspect(&context, &registration_io).unwrap();
            assert!(observed
                .browsers
                .iter()
                .all(|browser| browser.state == NativeHostState::NeedsAttention));

            let result = apply_install(&context, &registration_io).unwrap();
            assert!(result.private.is_empty());
            assert!(registration_io.registry_writes().is_empty());
            for browser in BROWSERS {
                assert_eq!(
                    registration_io
                        .registry()
                        .get(&windows_registry_key(browser)),
                    Some(&gone.to_string_lossy().into_owned()),
                    "{}",
                    browser.id
                );
            }
        }
        {
            let (_root, context) = windows_context_with_connector();
            let context = inside_container(context, "Claude");
            let registration_io = MemoryIo::default();
            let manifest = windows_manifest_path(&context);
            registration_io.files().insert(
                manifest.clone(),
                HostManifest::expected(&context.connector)
                    .to_json()
                    .unwrap(),
            );

            let refused = apply_uninstall(&context, &registration_io).unwrap_err();

            assert!(matches!(refused, NativeHostError::PrivateView(_)));
            assert!(refused.to_string().contains("Claude"));
            assert!(refused.to_string().ends_with("uninstall"));
            assert!(registration_io.files().contains_key(&manifest));
        }
        {
            let (_root, context) = windows_context_with_connector();
            let context = inside_container(context, "Claude");
            let registration_io = MemoryIo::default();
            let legacy = plant_legacy_manifest(&context, &registration_io, BROWSERS);

            let result = apply_install(&context, &registration_io).unwrap();

            assert!(registration_io.files().contains_key(&legacy));
            assert!(registration_io.has_directory(legacy.parent().unwrap()));
            assert!(registration_io.registry_writes().is_empty());
            assert_eq!(result.private, browser_names());
            // The manifest in the home is ready for the install that runs outside the container.
            assert!(registration_io
                .files()
                .contains_key(&windows_manifest_path(&context)));
        }
    }

    /// The extension's manifest, whose `key` fixes the unpacked development build's identity.
    const EXTENSION_MANIFEST: &str = include_str!("../../../../browser/extension/manifest.json");

    /// Protects the coordinator's reserve contract between the native-host manifest and the
    /// extension: the development identity the manifest allows is the one Chromium derives from
    /// `extension/manifest.json`'s `key` (the SHA-256 of the key's bytes, its first sixteen bytes
    /// written one letter from `a` to `p` per half-byte), so an unpacked build connects.
    #[test]
    fn the_development_identity_is_the_one_the_extensions_key_gives() {
        use base64::Engine as _;
        use sha2::{Digest, Sha256};

        let manifest: serde_json::Value = serde_json::from_str(EXTENSION_MANIFEST).unwrap();
        let key = base64::engine::general_purpose::STANDARD
            .decode(manifest["key"].as_str().expect("the manifest has a key"))
            .expect("the key is base64");
        let identity: String = Sha256::digest(&key)[..16]
            .iter()
            .flat_map(|byte| [byte >> 4, byte & 0x0f])
            .map(|half| char::from(b'a' + half))
            .collect();
        assert_eq!(identity, DEVELOPMENT_EXTENSION_ID);
    }

    #[test]
    fn macos_native_host_install_inspect_and_uninstall_round_trip() {
        let (_root, mut context) = context(NativeHostPlatform::MacOs);
        fs::create_dir_all(context.connector.parent().unwrap()).unwrap();
        fs::write(&context.connector, b"connector").unwrap();

        let expected_tails = [
            "Library/Application Support/Google/Chrome/NativeMessagingHosts/org.sylin.ghostlight.json",
            "Library/Application Support/Microsoft Edge/NativeMessagingHosts/org.sylin.ghostlight.json",
            "Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts/org.sylin.ghostlight.json",
            "Library/Application Support/Chromium/NativeMessagingHosts/org.sylin.ghostlight.json",
        ];
        for (browser, tail) in BROWSERS.iter().zip(expected_tails) {
            let manifest_path = browser_manifest_path(&context, browser);
            assert_eq!(manifest_path, context.home.join(tail), "{}", browser.id);
        }

        let io = DiskFiles::default();
        let before = inspect(&context, &io).unwrap();
        assert!(before
            .browsers
            .iter()
            .all(|browser| browser.state == NativeHostState::Missing));

        let installed = apply_install(&context, &io).unwrap();
        assert!(installed.changed);
        assert!(installed
            .report
            .browsers
            .iter()
            .all(|browser| browser.state == NativeHostState::Current));

        let checked = inspect(&context, &io).unwrap();
        assert!(checked
            .browsers
            .iter()
            .all(|browser| browser.state == NativeHostState::Current));

        for browser in BROWSERS {
            let path = browser_manifest_path(&context, browser);
            let manifest: HostManifest =
                serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
            assert_eq!(manifest.name, HOST_NAME);
            assert_eq!(manifest.description, HOST_DESCRIPTION);
            assert_eq!(manifest.connection_type, "stdio");
            assert_eq!(manifest.path, canonical_path(&context.connector));
            assert_eq!(manifest.allowed_origins, expected_origins());
        }

        assert!(!apply_install(&context, &io).unwrap().changed);

        let removed = apply_uninstall(&context, &io).unwrap();
        assert!(removed.changed);
        assert!(removed
            .report
            .browsers
            .iter()
            .all(|browser| browser.state == NativeHostState::Missing));
        assert!(inspect(&context, &io)
            .unwrap()
            .browsers
            .iter()
            .all(|browser| browser.state == NativeHostState::Missing));

        // With GHOSTLIGHT_NATIVE_HOST_DIR set (registry_isolated), manifests root below config.
        context.registry_isolated = true;
        let isolated_manifest = browser_manifest_path(&context, &BROWSERS[0]);
        assert_eq!(
            isolated_manifest,
            context
                .config
                .join("Google/Chrome/NativeMessagingHosts/org.sylin.ghostlight.json")
        );
        let isolated_install = apply_install(&context, &io).unwrap();
        assert!(isolated_install.changed);
        assert!(isolated_manifest.is_file());
        assert!(apply_uninstall(&context, &io).unwrap().changed);
        assert!(!isolated_manifest.exists());
    }
}
