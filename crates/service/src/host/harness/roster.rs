//! The roster: every harness Ghostlight can set up, one row each, as it stands on a
//! computer, and the agent-catalog queries the rest of the service asks of it.

use std::sync::OnceLock;

use toml_edit::{InlineTable, TableLike, Value as TomlValue};

use super::*;

/// Declarative catalog manifest of every supported agent harness (ADR-0209 Decision 10).
const AGENTS_MANIFEST: &str = include_str!("agents.toml");

/// One roster row as it stands on one computer: the row, and what this look resolved for it.
/// The row's fields read through it ([`std::ops::Deref`]).
#[derive(Clone)]
pub(in crate::host) struct ResolvedHarness {
    pub(in crate::host) row: &'static HarnessRow,
    /// The name a person reads: `name`, with the host added when several targets share the name.
    pub(in crate::host) label: String,
    pub(in crate::host) path: PathBuf,
    pub(in crate::host) default_path: PathBuf,
    pub(in crate::host) located_executable: Option<PathBuf>,
    pub(in crate::host) located_stale: bool,
    /// Every place this look found the agent's settings may be, the one it reads first leading
    /// ([`Packages::copies`]): the Store packages' private copies, then the plain path.
    pub(in crate::host) copies: Vec<SettingsCopy>,
}

impl std::ops::Deref for ResolvedHarness {
    type Target = HarnessRow;

    fn deref(&self) -> &HarnessRow {
        self.row
    }
}

impl ResolvedHarness {
    /// Whether an act may write this client's file from here: Ghostlight writes it, and it is not
    /// private to the app container this process runs in.
    pub(super) fn is_writable_from(&self, context: &HarnessContext) -> bool {
        !matches!(self.dialect, ConfigDialect::Manual(_)) && context.private_to(self).is_none()
    }

    /// Whether `path` is the private copy of the agent's settings kept by its own Store app, on
    /// Windows (`windows`) or another system.
    pub(super) fn packaged(&self, windows: bool) -> bool {
        self.copies.iter().any(|copy| {
            copy.place == CopyPlace::OwnPackage
                && paths::spelled_alike(&copy.file, &self.path, windows)
        })
    }

    /// The configuration files of the agent's other copies of its settings that exist: what
    /// `path` is not, but an earlier install or another package may still hold, on Windows
    /// (`windows`) or another system.
    pub(super) fn other_copies(&self, windows: bool) -> impl Iterator<Item = &Path> {
        self.copies
            .iter()
            .filter(move |copy| {
                !paths::spelled_alike(&copy.file, &self.path, windows) && copy.file.is_file()
            })
            .map(|copy| copy.file.as_path())
    }

    pub(super) fn accepts_config_path(&self, path: &Path) -> bool {
        let Some(name) = path.file_name().and_then(OsStr::to_str) else {
            return false;
        };
        self.default_path.file_name() == Some(OsStr::new(name)) || self.candidates.contains(&name)
    }
}

/// A directory variable selects the declared child file. A file variable
/// already names it. Only the context knows about stored user environments.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(in crate::host) enum Override {
    CodexHome(&'static str),
    ClaudeDirectory(&'static str),
    CrushFile,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(in crate::host) enum Root {
    Home,
    Config,
}

/// How a harness resolves its default configuration path on a computer.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(in crate::host) enum ConfigPathRule {
    HomeRelative(&'static str),
    ConfigRootRelative(&'static str),
    ConfigRootOs {
        windows: &'static str,
        unix: &'static str,
    },
    Environment {
        source: Override,
        root: Root,
        relative: &'static str,
    },
}

impl ConfigPathRule {
    fn resolve(self, context: &HarnessContext) -> PathBuf {
        match self {
            Self::HomeRelative(relative) => context.home.join(relative),
            Self::ConfigRootRelative(relative) => context.config_root.join(relative),
            Self::ConfigRootOs { windows, unix } => {
                if context.windows {
                    context.config_root.join(windows)
                } else {
                    context.config_root.join(unix)
                }
            }
            Self::Environment {
                source,
                root,
                relative,
            } => {
                let named = match source {
                    Override::CodexHome(file) => {
                        context.codex_home.as_ref().map(|dir| dir.join(file))
                    }
                    Override::ClaudeDirectory(file) => {
                        context.claude_config_dir.as_ref().map(|dir| dir.join(file))
                    }
                    Override::CrushFile => context.crush_config.clone(),
                };
                named.unwrap_or_else(|| match root {
                    Root::Home => context.home.join(relative),
                    Root::Config => context.config_root.join(relative),
                })
            }
        }
    }
}

/// One harness: one agent Ghostlight can set up, on one host. It says who the agent is, how the
/// window shows it (its monogram, and where the app's own icon may be found), and where its MCP
/// configuration lives on a computer. The roster is the one record of all of it, and the catalog
/// of agents beside the command line and an unknown agent ([`crate::agent`]).
pub(in crate::host) struct HarnessRow {
    /// The harness id: one per host the agent runs on.
    pub(in crate::host) id: &'static str,
    /// The agent's catalog id: one per agent, shared by every host it runs on, and the id every
    /// place the window names the agent carries ([`Agent::id`]). It is the catalog's own, never
    /// the product id, which two agents can share.
    pub(in crate::host) agent_id: &'static str,
    /// The product id, shared by every host of one product.
    pub(in crate::host) product_id: &'static str,
    /// The product name, as the install summary says it.
    pub(in crate::host) name: &'static str,
    /// The names the agent's client is known to report for itself on an MCP connection besides
    /// its harness id and product name.
    pub(in crate::host) aliases: &'static [&'static str],
    pub(in crate::host) target: &'static str,
    /// The agent's packaged monogram tile, the image the window serves for it when no better one
    /// is found ([`crate::agent::image`]): the same for every host of one agent.
    pub(in crate::host) monogram: Monogram,
    pub(in crate::host) download_url: Option<&'static str>,
    /// Where the configuration file is on the computer a context describes when the agent has
    /// none yet: the file a new configuration is written to.
    pub(in crate::host) config_path: ConfigPathRule,
    /// The file names the agent reads beside `config_path`, in the order it prefers them, when it
    /// reads more than one: the first that exists is its file. Empty when it reads only one file.
    pub(in crate::host) candidates: &'static [&'static str],
    pub(in crate::host) executables: &'static [&'static str],
    pub(in crate::host) dialect: ConfigDialect,
    /// The package name of the packaged app that reads this configuration, when the client is one.
    pub(in crate::host) own_package: Option<&'static str>,
    /// Where this host's own app icon may be found, in order ([`icons`]). Empty when the host has
    /// no app of its own or none is known with confidence.
    pub(in crate::host) app_places: &'static [AppPlace],
    /// The catalog id of the agent whose icon stands for this one when none of its own is found:
    /// a terminal tool wears its vendor's desktop app's icon. `None` shows the agent's monogram
    /// instead.
    pub(in crate::host) icon_family: Option<&'static str>,
    /// The catalog ids of the agents whose apps this host is known to run inside: Claude Code
    /// inside Claude Desktop, a Cline extension inside its editor. A connection is said to be the
    /// agent "in" an app only when this list names that app ([`runs_inside`]). Empty when the host
    /// runs on its own or no host app is known with confidence.
    pub(in crate::host) runs_inside: &'static [&'static str],
}

/// Folders a catalog agent's own programs live in that none of its icon sources names, by agent id.
/// The Claude desktop app downloads Claude Code into
/// `%APPDATA%\Claude\claude-code\<version>\<build>\claude.exe`, which lies in no folder of the
/// desktop app's own, so without this entry the caller walk passed it and stopped at the desktop
/// app's `claude.exe` (ADR-0106, amendment of 2026-10-21). The desktop app from the Microsoft Store
/// keeps it in `%LOCALAPPDATA%\Claude-Data\claude_pzs8sxrjxfjjc\claude-code`, its package family's
/// data folder, found on leo-desktop-02 by the 2.0.1 candidate check.
pub(super) const AGENT_APP_FOLDERS: &[(&str, KnownFolder, &str)] = &[
    (
        "claude-code",
        KnownFolder::RoamingAppData,
        "Claude/claude-code",
    ),
    (
        "claude-code",
        KnownFolder::LocalAppData,
        "Claude-Data/claude_pzs8sxrjxfjjc/claude-code",
    ),
];

/// Every agent Ghostlight can set up, one row per host, parsed once from [`AGENTS_MANIFEST`].
pub(in crate::host) fn roster() -> &'static [HarnessRow] {
    static ROSTER: OnceLock<&'static [HarnessRow]> = OnceLock::new();
    ROSTER.get_or_init(|| {
        let rows = parse_agents_manifest(AGENTS_MANIFEST)
            .unwrap_or_else(|error| panic!("invalid embedded agents.toml: {error}"));
        leak_slice(rows)
    })
}

impl HarnessRow {
    /// Resolve this host's default configuration path on `context`.
    pub(in crate::host) fn resolve_path(&self, context: &HarnessContext) -> PathBuf {
        self.config_path.resolve(context)
    }

    /// Whether the agent's client calls itself `reported`: its catalog id, its harness id, its
    /// product name or one of its aliases, ignoring case. The product id is not matched, because
    /// two products can share one: Devin's product id is Windsurf's id.
    pub(super) fn is_called(&self, reported: &str) -> bool {
        [self.agent_id, self.id, self.name]
            .iter()
            .chain(self.aliases)
            .any(|known| known.eq_ignore_ascii_case(reported))
    }

    /// The agent of this row, as the window names and shows it: the same for every host of one
    /// agent.
    pub(super) fn agent(&self) -> Agent {
        Agent::listed(self.agent_id, self.name, self.monogram)
    }

    /// The names of the Store packages of this host's own app: its packaged app, and the
    /// packages its icon sources name.
    pub(super) fn store_packages(&self) -> Vec<&'static str> {
        self.own_package
            .into_iter()
            .chain(self.app_places.iter().filter_map(|source| match source {
                AppPlace::WindowsPackage(name) => Some(*name),
                AppPlace::WindowsExe(_) | AppPlace::LinuxDesktop(_) => None,
            }))
            .collect()
    }

    /// Every place the agent's settings may be on the computer `context` describes, among the
    /// Store `packages` of this look, the one it reads first leading; in each, the configuration
    /// file is the first of the candidates beside the file `resolve_path` names that exists, else
    /// that file.
    ///
    /// Inside the container of the agent's own app, the plain path is that app's merged view: it
    /// shows the app's own private copy when that copy leads, so it is not another copy then.
    pub(super) fn copies_on(
        &self,
        context: &HarnessContext,
        packages: &Packages,
    ) -> Vec<SettingsCopy> {
        let mut copies = packages.copies(
            &self.resolve_path(context),
            &self.store_packages(),
            |file| {
                self.candidates
                    .iter()
                    .map(|candidate| file.with_file_name(candidate))
                    .find(|candidate| candidate.exists())
                    .unwrap_or_else(|| file.to_path_buf())
            },
        );
        let own_leads = copies
            .first()
            .is_some_and(|copy| copy.place == CopyPlace::OwnPackage);
        if own_leads && context.inside_own_app(self.own_package) {
            copies.retain(|copy| copy.place != CopyPlace::Plain);
        }
        copies
    }

    /// The row as it stands on the computer `context` describes, among the Store `packages` of
    /// this look, before any location the person chose.
    pub(in crate::host) fn on(
        &'static self,
        context: &HarnessContext,
        packages: &Packages,
    ) -> ResolvedHarness {
        let copies = self.copies_on(context, packages);
        let path = copies
            .first()
            .map_or_else(|| self.resolve_path(context), |copy| copy.file.clone());
        ResolvedHarness {
            row: self,
            label: self.name.to_owned(),
            default_path: path.clone(),
            path,
            located_executable: None,
            located_stale: false,
            copies,
        }
    }
}

/// Every roster row as this look finds it: the Store packages are listed once for all of them.
pub(super) fn definitions(context: &HarnessContext) -> Vec<ResolvedHarness> {
    let packages = context.packages();
    let mut rows: Vec<ResolvedHarness> = roster()
        .iter()
        .map(|row| row.on(context, &packages))
        .collect();
    let overrides = read_location_overrides(context).unwrap_or_default();
    for definition in &mut rows {
        if let Some(located) = overrides.get(definition.id) {
            if let Some(path) = &located.config {
                if path.is_file() {
                    definition.path = path.clone();
                } else {
                    definition.located_stale = true;
                }
            }
            if let Some(path) = &located.executable {
                if is_executable_file(path, context.windows) {
                    definition.located_executable = Some(path.clone());
                } else {
                    definition.located_stale = true;
                }
            }
        }
    }
    let shared: Vec<&'static str> = rows
        .iter()
        .filter(|row| rows.iter().filter(|other| other.name == row.name).count() > 1)
        .map(|row| row.name)
        .collect();
    for definition in &mut rows {
        if shared.contains(&definition.name) {
            definition.label = format!("{} ({})", definition.name, definition.target);
        }
    }
    rows
}

/// The roster's agent whose client calls itself `reported`, ignoring case and surrounding space;
/// none for a name Ghostlight does not know. A roster row matches its catalog id, its harness id,
/// its product name and its aliases, never its product id. Every host of one agent names the same
/// agent, because the name a client reports does not say the host.
///
/// The name stays the client's own claim: it names the agent for a person and grants nothing.
#[must_use]
pub fn agent_called(reported: &str) -> Option<Agent> {
    let reported = reported.trim();
    roster()
        .iter()
        .find(|row| row.is_called(reported))
        .map(HarnessRow::agent)
}

/// The catalog agent whose catalog id is `agent_id`, as the window names and shows it; none for an
/// id outside the catalog.
#[must_use]
pub fn catalog_agent(agent_id: &str) -> Option<Agent> {
    roster()
        .iter()
        .find(|row| row.agent_id == agent_id)
        .map(HarnessRow::agent)
}

/// Whether the catalog knows that the agent `agent_id` runs inside the app of the agent `host_id`
/// on one of its hosts ([`HarnessRow::runs_inside`]). False for any id outside the catalog.
#[must_use]
pub fn runs_inside(agent_id: &str, app_id: &str) -> bool {
    roster()
        .iter()
        .filter(|row| row.agent_id == agent_id)
        .any(|row| row.runs_inside.contains(&app_id))
}

/// Whether the roster row `harness_id`, one host of an agent, is known to run inside the app of
/// the agent `host_id` ([`HarnessRow::runs_inside`]). False for any id outside the roster.
#[must_use]
pub fn host_runs_inside(harness_id: &str, app_id: &str) -> bool {
    roster()
        .iter()
        .any(|row| row.id == harness_id && row.runs_inside.contains(&app_id))
}

/// The packaged monogram tile of the catalog agent `agent_id`; none for an id outside the catalog.
#[must_use]
pub fn monogram_of(agent_id: &str) -> Option<Monogram> {
    roster()
        .iter()
        .find(|row| row.agent_id == agent_id)
        .map(|row| row.monogram)
}

/// Every roster row's monogram tile, for tests that check the packaged tiles.
#[cfg(test)]
pub(crate) fn monograms() -> Vec<Monogram> {
    roster().iter().map(|row| row.monogram).collect()
}

/// One catalog agent's app as the roster gives it: every host's install places and commands in
/// roster order, and the first icon family a host names.
pub(super) struct AgentApp {
    pub(super) agent_id: &'static str,
    pub(super) name: &'static str,
    pub(super) places: Vec<AppPlace>,
    pub(super) commands: Vec<&'static str>,
    pub(super) family: Option<&'static str>,
}

/// The roster grouped by agent, one entry per agent in roster order.
pub(super) fn agent_apps() -> Vec<AgentApp> {
    let mut apps: Vec<AgentApp> = Vec::new();
    for row in roster() {
        if let Some(app) = apps.iter_mut().find(|app| app.agent_id == row.agent_id) {
            app.places.extend_from_slice(row.app_places);
            app.commands.extend_from_slice(row.executables);
            app.family = app.family.or(row.icon_family);
        } else {
            apps.push(AgentApp {
                agent_id: row.agent_id,
                name: row.name,
                places: row.app_places.to_vec(),
                commands: row.executables.to_vec(),
                family: row.icon_family,
            });
        }
    }
    apps
}

/// Where each catalog agent's own icon may be found, one entry per agent in roster order: its name,
/// its hosts' app places in roster order, and the first family a host names.
#[must_use]
pub fn icon_catalog() -> Vec<AgentIconSources> {
    agent_apps()
        .into_iter()
        .map(|app| AgentIconSources {
            agent_id: app.agent_id,
            name: app.name,
            sources: app.places,
            family: app.family,
        })
        .collect()
}

/// Where each catalog agent's app may be installed, one entry per agent in roster order: its
/// hosts' app places and the commands they are started by, in roster order ([`apps`]).
#[must_use]
pub fn app_catalog() -> Vec<apps::AgentAppSources> {
    agent_apps()
        .into_iter()
        .map(|app| apps::AgentAppSources {
            agent_id: app.agent_id,
            sources: app.places,
            commands: app.commands,
            folders: AGENT_APP_FOLDERS
                .iter()
                .filter(|(agent_id, ..)| *agent_id == app.agent_id)
                .map(|(_, known, relative)| (*known, *relative))
                .collect(),
        })
        .collect()
}

fn leak_str(value: String) -> &'static str {
    Box::leak(value.into_boxed_str())
}

fn leak_str_slice(values: Vec<String>) -> &'static [&'static str] {
    if values.is_empty() {
        return &[];
    }
    let leaked: Vec<&'static str> = values.into_iter().map(leak_str).collect();
    Box::leak(leaked.into_boxed_slice())
}

fn leak_slice<T: 'static>(values: Vec<T>) -> &'static [T] {
    if values.is_empty() {
        return &[];
    }
    Box::leak(values.into_boxed_slice())
}

/// Reject typos even on optional fields and fields meant for another lookup strategy.
fn check_fields(table: &dyn TableLike, context: &str, keys: &[&str]) -> Result<(), String> {
    if let Some((key, _)) = table.iter().find(|(key, _)| !keys.contains(key)) {
        return Err(format!("{context}: field '{key}' does not apply here"));
    }
    Ok(())
}

fn required_str(table: &Table, key: &str, context: &str) -> Result<String, String> {
    table
        .get(key)
        .and_then(Item::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| format!("{context}: missing or empty string '{key}'"))
}

fn optional_str(table: &Table, key: &str, context: &str) -> Result<Option<String>, String> {
    match table.get(key) {
        None => Ok(None),
        Some(item) => item
            .as_str()
            .filter(|value| !value.is_empty())
            .map(|value| Some(value.to_owned()))
            .ok_or_else(|| format!("{context}: '{key}' must be a non-empty string")),
    }
}

fn string_array(table: &Table, key: &str, context: &str) -> Result<Vec<String>, String> {
    let array = table
        .get(key)
        .and_then(Item::as_array)
        .ok_or_else(|| format!("{context}: missing string array '{key}'"))?;
    array
        .iter()
        .map(|value| {
            value
                .as_str()
                .map(str::to_owned)
                .ok_or_else(|| format!("{context}: non-string item in '{key}'"))
        })
        .collect()
}

fn inline_required_str(table: &InlineTable, key: &str, context: &str) -> Result<String, String> {
    table
        .get(key)
        .and_then(TomlValue::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| format!("{context}: missing or empty string '{key}'"))
}

fn monogram_for_tile(tile: &str) -> Result<Monogram, String> {
    Ok(match tile {
        "antigravity.svg" => monogram!("antigravity.svg"),
        "claude-code.svg" => monogram!("claude-code.svg"),
        "claude-desktop.svg" => monogram!("claude-desktop.svg"),
        "cline.svg" => monogram!("cline.svg"),
        "codex.svg" => monogram!("codex.svg"),
        "continue.svg" => monogram!("continue.svg"),
        "copilot-cli.svg" => monogram!("copilot-cli.svg"),
        "crush.svg" => monogram!("crush.svg"),
        "cursor.svg" => monogram!("cursor.svg"),
        "goose.svg" => monogram!("goose.svg"),
        "junie.svg" => monogram!("junie.svg"),
        "kilo-code.svg" => monogram!("kilo-code.svg"),
        "kiro.svg" => monogram!("kiro.svg"),
        "opencode.svg" => monogram!("opencode.svg"),
        "qwen-code.svg" => monogram!("qwen-code.svg"),
        "vscode.svg" => monogram!("vscode.svg"),
        "windsurf.svg" => monogram!("windsurf.svg"),
        "zcode.svg" => monogram!("zcode.svg"),
        "zed.svg" => monogram!("zed.svg"),
        unknown => return Err(format!("unknown monogram tile '{unknown}' in agents.toml")),
    })
}

fn parse_dialect(dialect: &str, context: &str, id: &str) -> Result<ConfigDialect, String> {
    match dialect {
        "codex_toml" => Ok(ConfigDialect::CodexToml),
        "mcp_servers" => Ok(ConfigDialect::Json(JsonDialect::McpServers)),
        "servers" => Ok(ConfigDialect::Json(JsonDialect::Servers)),
        "zed_context_servers" => Ok(ConfigDialect::Json(JsonDialect::ContextServers)),
        "zcode" => Ok(ConfigDialect::Json(JsonDialect::ZCode)),
        "opencode_mcp" => Ok(ConfigDialect::OpenCode),
        "crush" => Ok(ConfigDialect::Json(JsonDialect::Crush)),
        "copilot" => Ok(ConfigDialect::Json(JsonDialect::Copilot)),
        "opencode_v1" => Ok(ConfigDialect::Json(JsonDialect::OpenCodeV1)),
        "opencode_v2" => Ok(ConfigDialect::Json(JsonDialect::OpenCodeV2)),
        "goose_extensions" => Ok(ConfigDialect::Manual(ManualDialect::Goose)),
        "manual" => Ok(ConfigDialect::Manual(ManualDialect::Continue)),
        other => Err(format!("{context} ({id}): unsupported dialect '{other}'")),
    }
}

fn parse_config_path(table: &Table, context: &str) -> Result<ConfigPathRule, String> {
    let config_path = table
        .get("config_path")
        .and_then(Item::as_table)
        .ok_or_else(|| format!("{context}: missing [harness.config_path] table"))?;
    let kind = required_str(config_path, "kind", context)?;
    let keys: &[&str] = match kind.as_str() {
        "home" | "config_root" => &["relative"],
        "config_root_os" => &["windows", "unix"],
        "env_dir_file" => &["env", "default_root", "relative", "file"],
        "env_file" => &["env", "default_root", "relative"],
        other => return Err(format!("{context}: unsupported config_path.kind '{other}'")),
    };
    for (key, _) in config_path.iter() {
        if key != "kind" && !keys.contains(&key) {
            return Err(format!(
                "{context}: config_path.{key} does not apply to {kind}"
            ));
        }
    }
    let part = |key: &str| {
        let value = required_str(config_path, key, context)?;
        if value.contains(['\\', ':'])
            || value
                .split('/')
                .any(|piece| matches!(piece, "" | "." | ".."))
            || (key == "file" && value.contains('/'))
        {
            return Err(format!(
                "{context}: config_path.{key} must name a relative {} below its root",
                if key == "file" { "file" } else { "path" }
            ));
        }
        Ok(leak_str(value))
    };
    match kind.as_str() {
        "home" => Ok(ConfigPathRule::HomeRelative(part("relative")?)),
        "config_root" => Ok(ConfigPathRule::ConfigRootRelative(part("relative")?)),
        "config_root_os" => Ok(ConfigPathRule::ConfigRootOs {
            windows: part("windows")?,
            unix: part("unix")?,
        }),
        _ => {
            let root = match required_str(config_path, "default_root", context)?.as_str() {
                "home" => Root::Home,
                "config_root" => Root::Config,
                other => {
                    return Err(format!(
                        "{context}: unsupported config_path.default_root '{other}'"
                    ))
                }
            };
            let env = required_str(config_path, "env", context)?;
            let source = match (kind.as_str(), env.as_str()) {
                ("env_dir_file", CODEX_HOME_VARIABLE) => Override::CodexHome(part("file")?),
                ("env_dir_file", CLAUDE_CONFIG_VARIABLE) => {
                    Override::ClaudeDirectory(part("file")?)
                }
                ("env_file", CRUSH_CONFIG_VARIABLE) => Override::CrushFile,
                _ => {
                    return Err(format!(
                        "{context}: unsupported config_path.env '{env}' for {kind}"
                    ))
                }
            };
            Ok(ConfigPathRule::Environment {
                source,
                root,
                relative: part("relative")?,
            })
        }
    }
}

fn parse_known_folder(folder: &str, context: &str) -> Result<KnownFolder, String> {
    match folder {
        "local_app_data" => Ok(KnownFolder::LocalAppData),
        "roaming_app_data" => Ok(KnownFolder::RoamingAppData),
        "program_files" => Ok(KnownFolder::ProgramFiles),
        other => Err(format!("{context}: unsupported known folder '{other}'")),
    }
}

fn parse_program_place(value: &TomlValue, context: &str) -> Result<ProgramPlace, String> {
    let table = value
        .as_inline_table()
        .ok_or_else(|| format!("{context}: program entry must be an inline table"))?;
    let kind = inline_required_str(table, "kind", context)?;
    match kind.as_str() {
        "below" => {
            check_fields(table, context, &["kind", "folder", "path"])?;
            let folder =
                parse_known_folder(&inline_required_str(table, "folder", context)?, context)?;
            let path = leak_str(inline_required_str(table, "path", context)?);
            Ok(ProgramPlace::Below(folder, path))
        }
        "on_path" => {
            check_fields(table, context, &["kind", "name"])?;
            let name = leak_str(inline_required_str(table, "name", context)?);
            Ok(ProgramPlace::OnPath(name))
        }
        other => Err(format!("{context}: unsupported program.kind '{other}'")),
    }
}

fn parse_app_places(table: &Table, context: &str) -> Result<&'static [AppPlace], String> {
    let Some(item) = table.get("app_places") else {
        return Ok(&[]);
    };
    let entries = item
        .as_array_of_tables()
        .ok_or_else(|| format!("{context}: 'app_places' must be an array of tables"))?;
    let mut places = Vec::with_capacity(entries.len());
    for (index, entry) in entries.iter().enumerate() {
        let entry_ctx = format!("{context}.app_places[{index}]");
        let kind = required_str(entry, "kind", &entry_ctx)?;
        let place = match kind.as_str() {
            "windows_package" => {
                check_fields(entry, &entry_ctx, &["kind", "package"])?;
                let package = leak_str(required_str(entry, "package", &entry_ctx)?);
                AppPlace::WindowsPackage(package)
            }
            "windows_exe" => {
                check_fields(entry, &entry_ctx, &["kind", "programs"])?;
                let programs = entry
                    .get("programs")
                    .and_then(Item::as_array)
                    .ok_or_else(|| format!("{entry_ctx}: missing 'programs' array"))?;
                let parsed: Vec<ProgramPlace> = programs
                    .iter()
                    .enumerate()
                    .map(|(p_idx, value)| {
                        parse_program_place(value, &format!("{entry_ctx}.programs[{p_idx}]"))
                    })
                    .collect::<Result<_, _>>()?;
                AppPlace::WindowsExe(leak_slice(parsed))
            }
            "linux_desktop" => {
                check_fields(entry, &entry_ctx, &["kind", "names"])?;
                let names = leak_str_slice(string_array(entry, "names", &entry_ctx)?);
                AppPlace::LinuxDesktop(names)
            }
            other => return Err(format!("{entry_ctx}: unsupported app_place.kind '{other}'")),
        };
        places.push(place);
    }
    Ok(leak_slice(places))
}

fn parse_agents_manifest(source: &str) -> Result<Vec<HarnessRow>, String> {
    let document: DocumentMut = source
        .parse()
        .map_err(|error| format!("agents.toml parse error: {error}"))?;
    check_fields(document.as_table(), "agents.toml", &["harness"])?;
    let harnesses = document
        .get("harness")
        .and_then(Item::as_array_of_tables)
        .ok_or_else(|| "agents.toml must contain [[harness]] tables".to_owned())?;
    let mut parsed = Vec::with_capacity(harnesses.len());
    for (index, table) in harnesses.iter().enumerate() {
        let context = format!("harness[{index}]");
        let id = required_str(table, "id", &context)?;
        check_fields(
            table,
            &context,
            &[
                "id",
                "agent_id",
                "product_id",
                "name",
                "aliases",
                "target",
                "download_url",
                "dialect",
                "candidates",
                "executables",
                "runs_inside",
                "monogram",
                "config_path",
                "own_package",
                "icon_family",
                "app_places",
            ],
        )?;
        let monogram_table = table
            .get("monogram")
            .and_then(Item::as_table)
            .ok_or_else(|| format!("{context} ({id}): missing [harness.monogram] table"))?;
        check_fields(monogram_table, &format!("{context}.monogram"), &["tile"])?;
        let tile = required_str(monogram_table, "tile", &context)?;
        let monogram =
            monogram_for_tile(&tile).map_err(|error| format!("{context} ({id}): {error}"))?;
        let dialect = parse_dialect(&required_str(table, "dialect", &context)?, &context, &id)?;
        let config_path = parse_config_path(table, &context)?;
        let app_places = parse_app_places(table, &context)?;
        parsed.push(HarnessRow {
            id: leak_str(id),
            agent_id: leak_str(required_str(table, "agent_id", &context)?),
            product_id: leak_str(required_str(table, "product_id", &context)?),
            name: leak_str(required_str(table, "name", &context)?),
            aliases: leak_str_slice(string_array(table, "aliases", &context)?),
            target: leak_str(required_str(table, "target", &context)?),
            monogram,
            download_url: optional_str(table, "download_url", &context)?.map(leak_str),
            config_path,
            candidates: leak_str_slice(string_array(table, "candidates", &context)?),
            executables: leak_str_slice(string_array(table, "executables", &context)?),
            dialect,
            own_package: optional_str(table, "own_package", &context)?.map(leak_str),
            app_places,
            icon_family: optional_str(table, "icon_family", &context)?.map(leak_str),
            runs_inside: leak_str_slice(string_array(table, "runs_inside", &context)?),
        });
    }
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::{parse_agents_manifest, roster, AGENTS_MANIFEST};
    use std::path::Path;

    #[test]
    fn agents_toml_loads_all_harnesses_cleanly() {
        let rows = roster();
        assert_eq!(rows.len(), 23);
        let ids: BTreeSet<&str> = rows.iter().map(|row| row.id).collect();
        assert_eq!(ids.len(), rows.len(), "harness ids must be unique");
        let base = Path::new("fixture");
        let mut context = super::super::isolated_context(base, base, base);
        let example = AGENTS_MANIFEST.split("[[harness]]").nth(1).unwrap();
        let fixture = format!("[[harness]]{example}")
            .replace("\r\n", "\n")
            .replace("id = \"codex\"", "id = \"example\"");
        // A row can reuse a known writer and tile. No lookup or UI switch
        // needs a case for the new host. Exercise even optional metadata:
        // replacing any declared field with an integer must name that field.
        let source = format!("{AGENTS_MANIFEST}\n{fixture}");
        let extended = parse_agents_manifest(&source).unwrap();
        assert_eq!(extended.len(), rows.len() + 1);
        let extra = extended.last().unwrap();
        assert!(extra.is_called("example"));
        assert_eq!(extra.monogram, rows[0].monogram);
        assert!(matches!(extra.dialect, super::ConfigDialect::CodexToml));
        let manifest = AGENTS_MANIFEST.parse::<super::DocumentMut>().unwrap();
        let mut seen = BTreeSet::new();
        for table in manifest["harness"].as_array_of_tables().unwrap() {
            for (key, item) in table.iter() {
                if !item.is_value() || !seen.insert(key.to_owned()) {
                    continue;
                }
                let mut changed = table.clone();
                changed[key] = toml_edit::value(17);
                let mut doc = super::DocumentMut::new();
                doc["harness"] = toml_edit::Item::ArrayOfTables([changed].into_iter().collect());
                let Err(error) = parse_agents_manifest(&doc.to_string()) else {
                    panic!("ignored {key}");
                };
                assert!(error.contains(key), "{key}: {error}");
            }
        }
        let path = |source: &str, context: &super::HarnessContext| {
            parse_agents_manifest(source).unwrap()[0].resolve_path(context)
        };
        assert_eq!(path(&fixture, &context), base.join("codex/config.toml"));
        assert_eq!(
            path(
                &fixture.replace("file = \"config.toml\"", "file = \"another.toml\""),
                &context
            ),
            base.join("codex/another.toml")
        );
        context.codex_home = None;
        assert_eq!(
            path(&fixture, &context),
            base.join("home/.codex/config.toml")
        );
        assert_eq!(
            path(
                &fixture.replace(".codex/config.toml", "elsewhere/example.toml"),
                &context
            ),
            base.join("home/elsewhere/example.toml")
        );
        assert_eq!(
            path(
                &fixture.replace("default_root = \"home\"", "default_root = \"config_root\""),
                &context
            ),
            base.join("config/.codex/config.toml")
        );
        context.claude_config_dir = Some(base.join("override"));
        assert_eq!(
            path(
                &fixture.replace("CODEX_HOME", "CLAUDE_CONFIG_DIR"),
                &context
            ),
            base.join("override/config.toml")
        );
        for (from, to, expected) in [
            ("[[harness]]", "[[harness]]\nicon_famliy = 'example'", "icon_famliy"),
            ("[[harness]]", "overrides = []\n[[harness]]", "overrides"),
            ("[[harness.app_places]]", "[[harness.app_places]]\nnames = ['unused']", "names"),
            ("kind = \"windows_package\"\npackage = \"OpenAI.Codex\"",
             "kind = 'windows_exe'\nprograms = [{kind='on_path',name='example',folder='program_files'}]", "folder"),
            ("codex.svg", "missing.svg", "monogram tile"),
            (
                "[harness.monogram]",
                "[harness.monogram]\nletters = 'XX'",
                "letters",
            ),
            ("codex_toml", "unknown_writer", "unsupported dialect"),
            ("env_dir_file", "unknown_root", "config_path.kind"),
            (
                "file = \"config.toml\"",
                "file = 'dir/file'",
                "config_path.file",
            ),
            ("CODEX_HOME", "NOT_AN_OVERRIDE", "config_path.env"),
            (".codex/config.toml", "../escape", "relative"),
            (
                "default_root = \"home\"",
                "default_root = \"unknown\"",
                "default_root",
            ),
            ("env_dir_file", "env_file", "does not apply"),
        ] {
            assert!(fixture.contains(from), "missing mutation input: {from}");
            let Err(error) = parse_agents_manifest(&fixture.replace(from, to)) else {
                panic!("accepted invalid {to}");
            };
            assert!(error.contains(expected), "{error}");
        }
        // Change just the OS-specific field and check the other OS stays put.
        let (head, _) = fixture.split_once("[harness.config_path]").unwrap();
        let resolve = |rule: &str, windows| {
            let mut host = super::super::isolated_context(base, base, base);
            host.windows = windows;
            host.linux = !windows;
            path(&format!("{head}[harness.config_path]\n{rule}"), &host)
        };
        let os = "kind='config_root_os'\nwindows='win.json'\nunix='unix.json'";
        for (rule, windows, unix) in [
            (os.to_owned(), "win.json", "unix.json"),
            (os.replace("win.json", "new.json"), "new.json", "unix.json"),
            (os.replace("unix.json", "new.json"), "win.json", "new.json"),
        ] {
            assert_eq!(resolve(&rule, true), base.join("config").join(windows));
            assert_eq!(resolve(&rule, false), base.join("config").join(unix));
        }
        for (kind, root) in [("config_root", "config"), ("home", "home")] {
            let rule = format!("kind='{kind}'\nrelative='sub/file'");
            assert_eq!(resolve(&rule, false), base.join(root).join("sub/file"));
        }
        let retiled = parse_agents_manifest(&fixture.replace("codex.svg", "zed.svg")).unwrap();
        assert_eq!(
            retiled[0].monogram,
            rows.iter().find(|r| r.id == "zed").unwrap().monogram
        );
        assert_ne!(
            retiled[0].monogram,
            rows.iter().find(|r| r.id == "codex").unwrap().monogram
        );

        // Exercise the real file and directory overrides on each host. Only
        // the OS-specific path may differ when the config roots are identical.
        for overrides in [false, true] {
            context.codex_home = overrides.then(|| base.join("codex"));
            context.claude_config_dir = overrides.then(|| base.join("claude"));
            context.crush_config = overrides.then(|| base.join("crush.json"));
            for row in rows {
                context.windows = false;
                context.linux = true;
                let linux = row.resolve_path(&context);
                let expected = match (row.id, overrides) {
                    ("codex", true) => base.join("codex/config.toml"),
                    ("codex", false) => base.join("home/.codex/config.toml"),
                    ("claude-code", true) => base.join("claude/.claude.json"),
                    ("claude-code", false) => base.join("home/.claude.json"),
                    ("crush", true) => base.join("crush.json"),
                    ("crush", false) => base.join("home/.config/crush/crush.json"),
                    ("zed", _) => base.join("config/zed/settings.json"),
                    _ => linux.clone(),
                };
                assert_eq!(linux, expected, "{}", row.id);
                context.linux = false;
                assert_eq!(row.resolve_path(&context), expected, "Mac {}", row.id);
                context.windows = true;
                let windows = if row.id == "zed" {
                    base.join("config/Zed/settings.json")
                } else {
                    expected
                };
                assert_eq!(row.resolve_path(&context), windows, "Windows {}", row.id);
            }
        }
    }
}
