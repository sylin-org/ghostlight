//! CLI argument parsing and launch mode dispatch resolution.
//!
//! This module parses command-line arguments into typed launch modes without
//! performing execution or environmental mutation.

use std::ffi::OsString;

use ghostlight_relay::protocol::StartReason;
use ghostlight_relay::route::{BROWSER_ORIGIN_PREFIX, MCP_ARGUMENT};
use ghostlight_relay::spawn::{REASON_OPTION, SERVE_ARGUMENT};

use super::{EXIT_BLOCKED, EXIT_CANCELLED, EXIT_FAILED, EXIT_SUCCEEDED, EXIT_UNKNOWN, EXIT_USAGE};
use crate::host::deployment::{DEVELOPMENT_OPTION, PLAN_OPTION, RESTORE_OPTION};
use crate::host::ALL_CLIENTS_OPTION;

/// Every subcommand a person is offered, in help order.
///
/// This is the list the shell completions must match. `native-host` is deliberately absent: it is
/// the package-facing registration seam, and `serve` is the start Ghostlight's own programs make.
/// Neither is something to suggest at a prompt.
pub const SUBCOMMANDS: &[&str] = &[
    "open",
    "install",
    "uninstall",
    "doctor",
    "status",
    "call",
    "diagnostics",
    "policy",
    "update",
];

/// First-class browser verbs documented in CLI help alongside [`SUBCOMMANDS`].
pub const VERB_SUBCOMMANDS: &[&str] = &[
    "nav", "snap", "read", "find", "click", "fill", "type", "key", "wait", "tabs", "shot",
];

/// The parsed execution intent of a Ghostlight process invocation.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LaunchMode {
    /// Install a payload into the Ghostlight home as a release or as the development channel, or
    /// restore a release over a development installation.
    DeploymentInstall(crate::host::deployment::Request),
    /// Start or activate the desktop workbench.
    Desktop,
    /// Start the service and its backgrounded desktop for the stated reason. It never reveals a
    /// window, exits quietly when another service is running or when Quit holds the start back,
    /// and stops by itself if it stalls.
    Serve(ServeStart),
    /// Explicit local-human intent to make the workbench visible.
    Open,
    /// The edge's relay verbs, `mcp` or a Chrome extension origin. The edge runs them itself; a
    /// service image that receives one hands it to the installed edge.
    Relay,
    /// The command-line intake. A script asked for work, not for a window (ADR-0105).
    Call,
    /// Process diagnostics: read the shared log and actuate the marker (ADR-0145).
    Diagnostics(crate::cli::diagnostics::Command),
    /// Local policy validation, explanation, and audit-free simulation.
    Policy(crate::authority::inspection::Command),
    /// The narrow package-facing Chromium registration seam (ADR-0115).
    NativeHost(NativeHostCommand),
    /// Install the browser and selected MCP-client integrations.
    Install(SetupOptions),
    /// Remove only Ghostlight-owned browser and MCP-client integrations.
    Uninstall(SetupOptions),
    /// Inspect the complete local connection chain without changing it.
    Doctor {
        /// Apply ownership-safe repairs.
        fix: bool,
        /// Render structured JSON document.
        json: bool,
    },
    /// Check GitHub for a newer release because the person asked, and install it with
    /// `--install` (ADR-0206).
    Update {
        /// Install the newer release the check finds.
        install: bool,
    },
    /// Report the local engine endpoint without starting it.
    Status {
        /// Render structured JSON document.
        json: bool,
    },
    /// Render stable command-line help.
    Help,
    /// Render the usage of `call`, the command a script runs. It reaches no service.
    CallHelp,
    /// Run one first-class browser verb (ADR-0209 Decision 7).
    Verb(crate::cli::verbs::VerbCall),
    /// Render the usage of one first-class browser verb. It reaches no service.
    VerbHelp(crate::cli::verbs::Verb),
    /// Render the exact package version.
    Version,
}

/// Options configured for install and uninstall subcommands.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct SetupOptions {
    /// Show changes without writing them.
    pub dry_run: bool,
    /// Select every supported Chromium browser.
    pub all_browsers: bool,
    /// Specific browser identifiers to configure.
    pub browser_ids: Vec<String>,
    /// Include MCP clients not currently detected.
    pub all_clients: bool,
    /// Leave every MCP client configuration unchanged.
    pub no_clients: bool,
    /// Do not open the Ghostlight window.
    pub no_open: bool,
    /// Specific MCP client identifiers to configure.
    pub harness_ids: Vec<String>,
}

/// The command sent to the native host registration manager.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum NativeHostCommand {
    /// Check registration status without modifying state.
    Check,
    /// Register the native messaging host.
    Install,
    /// Remove the native messaging host registration.
    Uninstall,
}

/// How `serve` is used.
const SERVE_USAGE: &str =
    "usage: ghostlight serve --reason <agent|browser|command|person|recover|update>";

/// The option a start adds when it relaunches itself, so that the copy serves instead of
/// relaunching again (ADR-0199 amendment of 2026-10-21). It is internal to the service image:
/// no starter passes it, and the usage does not name it.
pub const RELAUNCHED_OPTION: &str = "--relaunched";

/// A `serve` start: why the service is started, and whether this process is the copy a start
/// relaunched.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ServeStart {
    /// Why the service is being started.
    pub reason: StartReason,
    /// Whether this is the relaunched copy, which serves.
    pub relaunched: bool,
}

/// Read the arguments after `serve`: exactly `--reason` and one of the six start reasons, and
/// [`RELAUNCHED_OPTION`] after them in the copy a start relaunched.
fn serve_start(arguments: &[OsString]) -> anyhow::Result<ServeStart> {
    let (word, relaunched) = match arguments {
        [option, word] if option == REASON_OPTION => (word, false),
        [option, word, marker] if option == REASON_OPTION && marker == RELAUNCHED_OPTION => {
            (word, true)
        }
        _ => anyhow::bail!("{SERVE_USAGE}"),
    };
    let reason = word
        .to_str()
        .and_then(StartReason::parse)
        .ok_or_else(|| anyhow::anyhow!("{SERVE_USAGE}"))?;
    Ok(ServeStart { reason, relaunched })
}

/// How `deployment install` is used.
fn deployment_usage() -> String {
    format!(
        "usage: ghostlight deployment install [<payload directory>] [{DEVELOPMENT_OPTION} | {RESTORE_OPTION}] [{PLAN_OPTION}]"
    )
}

/// Read the options of `deployment install`: at most one payload directory, at most one of
/// [`DEVELOPMENT_OPTION`] and [`RESTORE_OPTION`], and [`PLAN_OPTION`]. A restore installs a
/// payload like any other install, so it takes the same optional payload directory.
fn deployment_request(arguments: &[OsString]) -> Option<crate::host::deployment::Request> {
    use crate::host::deployment::{Mode, Request};

    let mut request = Request {
        payload: None,
        mode: Mode::Release,
        plan_only: false,
    };
    for argument in arguments {
        match argument.to_str() {
            Some(DEVELOPMENT_OPTION) if request.mode == Mode::Release => {
                request.mode = Mode::Development;
            }
            Some(RESTORE_OPTION) if request.mode == Mode::Release => request.mode = Mode::Restore,
            Some(PLAN_OPTION) if !request.plan_only => request.plan_only = true,
            Some(option) if option.starts_with("--") => return None,
            _ if request.payload.is_none() => request.payload = Some(argument.into()),
            _ => return None,
        }
    }
    Some(request)
}

/// Whether `argument` selects one of the edge's relays: `mcp` or a Chrome extension origin.
fn is_relay_verb(argument: &OsString) -> bool {
    argument == MCP_ARGUMENT
        || argument
            .to_str()
            .is_some_and(|argument| argument.starts_with(BROWSER_ORIGIN_PREFIX))
}

/// Parse command-line arguments into a typed `LaunchMode`.
pub fn launch_mode(arguments: impl IntoIterator<Item = OsString>) -> anyhow::Result<LaunchMode> {
    let arguments = arguments.into_iter().collect::<Vec<_>>();
    if arguments
        .first()
        .is_some_and(|argument| argument == "deployment")
    {
        if arguments
            .get(1)
            .is_some_and(|argument| argument == "install")
        {
            if let Some(request) = deployment_request(&arguments[2..]) {
                return Ok(LaunchMode::DeploymentInstall(request));
            }
        }
        anyhow::bail!("{}", deployment_usage());
    }
    if arguments.is_empty() {
        return Ok(LaunchMode::Desktop);
    }
    if arguments.first().is_some_and(is_relay_verb) {
        return Ok(LaunchMode::Relay);
    }
    if arguments.len() == 1
        && arguments
            .first()
            .is_some_and(|argument| argument == "--version" || argument == "-V")
    {
        return Ok(LaunchMode::Version);
    }
    if arguments.len() == 1
        && arguments
            .first()
            .is_some_and(|argument| argument == "--help" || argument == "-h" || argument == "help")
    {
        return Ok(LaunchMode::Help);
    }
    if arguments
        .first()
        .is_some_and(|argument| argument == "install" || argument == "uninstall")
        && arguments[1..]
            .iter()
            .any(|argument| argument == "--help" || argument == "-h")
    {
        return Ok(LaunchMode::Help);
    }
    if arguments
        .first()
        .is_some_and(|argument| argument == "native-host")
    {
        let command = match arguments.get(1).and_then(|argument| argument.to_str()) {
            Some("check") => NativeHostCommand::Check,
            Some("install") => NativeHostCommand::Install,
            Some("uninstall") => NativeHostCommand::Uninstall,
            _ => anyhow::bail!("usage: ghostlight native-host <check|install|uninstall>"),
        };
        if arguments.len() != 2 {
            anyhow::bail!("usage: ghostlight native-host <check|install|uninstall>");
        }
        Ok(LaunchMode::NativeHost(command))
    } else if arguments
        .first()
        .is_some_and(|argument| argument == "install")
    {
        Ok(LaunchMode::Install(parse_setup_options(&arguments[1..])?))
    } else if arguments
        .first()
        .is_some_and(|argument| argument == "uninstall")
    {
        Ok(LaunchMode::Uninstall(parse_setup_options(&arguments[1..])?))
    } else if arguments
        .first()
        .is_some_and(|argument| argument == "doctor")
    {
        if arguments[1..]
            .iter()
            .any(|argument| argument == "--help" || argument == "-h")
        {
            return Ok(LaunchMode::Help);
        }
        let mut fix = false;
        let mut json = false;
        for argument in &arguments[1..] {
            match argument.to_str() {
                Some("--fix") => fix = true,
                Some("--json") => json = true,
                Some("--verbose") => {}
                Some(other) => anyhow::bail!("unknown doctor option {other}"),
                None => anyhow::bail!("Ghostlight command options must be valid UTF-8"),
            }
        }
        // --fix writes; --json is for a script reading the result. Combining them would print a
        // document describing a state that the repair has already replaced.
        if fix && json {
            anyhow::bail!("ghostlight doctor --json reports state; use it without --fix");
        }
        Ok(LaunchMode::Doctor { fix, json })
    } else if arguments
        .first()
        .is_some_and(|argument| argument == "status")
    {
        if arguments[1..]
            .iter()
            .any(|argument| argument == "--help" || argument == "-h")
        {
            return Ok(LaunchMode::Help);
        }
        match arguments.as_slice() {
            [_] => Ok(LaunchMode::Status { json: false }),
            [_, option] if option == "--json" => Ok(LaunchMode::Status { json: true }),
            _ => anyhow::bail!("usage: ghostlight status [--json]"),
        }
    } else if arguments
        .first()
        .is_some_and(|argument| argument == "update")
    {
        if arguments[1..]
            .iter()
            .any(|argument| argument == "--help" || argument == "-h")
        {
            return Ok(LaunchMode::Help);
        }
        match arguments.as_slice() {
            [_] => Ok(LaunchMode::Update { install: false }),
            [_, option] if option == "--install" => Ok(LaunchMode::Update { install: true }),
            _ => anyhow::bail!("usage: ghostlight update [--install]"),
        }
    } else if arguments.first().is_some_and(|argument| argument == "open") {
        if arguments[1..]
            .iter()
            .any(|argument| argument == "--help" || argument == "-h")
        {
            return Ok(LaunchMode::Help);
        }
        if arguments.len() == 1 {
            Ok(LaunchMode::Open)
        } else {
            anyhow::bail!("usage: ghostlight open")
        }
    } else if arguments
        .first()
        .is_some_and(|argument| argument == SERVE_ARGUMENT)
    {
        Ok(LaunchMode::Serve(serve_start(&arguments[1..])?))
    } else if arguments.first().is_some_and(|argument| argument == "call") {
        if arguments[1..]
            .iter()
            .any(|argument| argument == "--help" || argument == "-h")
        {
            Ok(LaunchMode::CallHelp)
        } else {
            Ok(LaunchMode::Call)
        }
    } else if arguments
        .first()
        .is_some_and(|argument| argument == "diagnostics")
    {
        let values = arguments[1..]
            .iter()
            .map(|argument| {
                argument
                    .to_str()
                    .map(str::to_owned)
                    .ok_or_else(|| anyhow::anyhow!("diagnostics arguments must be valid UTF-8"))
            })
            .collect::<anyhow::Result<Vec<_>>>()?;
        Ok(LaunchMode::Diagnostics(crate::cli::diagnostics::parse(
            &values,
        )?))
    } else if arguments
        .first()
        .is_some_and(|argument| argument == "policy")
    {
        if arguments[1..]
            .iter()
            .any(|argument| argument == "--help" || argument == "-h")
        {
            return Ok(LaunchMode::Help);
        }
        let values = arguments[1..]
            .iter()
            .map(|argument| {
                argument
                    .to_str()
                    .map(str::to_owned)
                    .ok_or_else(|| anyhow::anyhow!("policy paths must be valid UTF-8"))
            })
            .collect::<anyhow::Result<Vec<_>>>()?;
        Ok(LaunchMode::Policy(crate::authority::inspection::parse(
            &values,
        )?))
    } else if arguments
        .first()
        .and_then(|argument| argument.to_str())
        .is_some_and(crate::cli::verbs::is_verb)
    {
        match crate::cli::verbs::parse(&arguments)? {
            crate::cli::verbs::ParsedVerb::Help(verb) => Ok(LaunchMode::VerbHelp(verb)),
            crate::cli::verbs::ParsedVerb::Call(call) => Ok(LaunchMode::Verb(call)),
        }
    } else {
        // Naming what is available beats sending someone to --help to find out.
        anyhow::bail!(
            "unknown Ghostlight command; expected one of: {}, or a browser verb ({})",
            SUBCOMMANDS.join(", "),
            VERB_SUBCOMMANDS.join(", ")
        )
    }
}

/// Parse arguments for install and uninstall commands into `SetupOptions`.
pub fn parse_setup_options(arguments: &[OsString]) -> anyhow::Result<SetupOptions> {
    let mut options = SetupOptions::default();
    let mut remaining = arguments.iter();
    while let Some(argument) = remaining.next() {
        let argument = argument
            .to_str()
            .ok_or_else(|| anyhow::anyhow!("Ghostlight command options must be valid UTF-8"))?;
        match argument {
            "--dry-run" => options.dry_run = true,
            "--all-browsers" => options.all_browsers = true,
            ALL_CLIENTS_OPTION => options.all_clients = true,
            "--no-clients" => options.no_clients = true,
            "--no-open" => options.no_open = true,
            "--browser" => {
                let id = remaining
                    .next()
                    .and_then(|value| value.to_str())
                    .ok_or_else(|| anyhow::anyhow!("--browser needs a browser id"))?;
                options.browser_ids.push(id.into());
            }
            value if value.starts_with("--browser=") => {
                let id = &value["--browser=".len()..];
                if id.is_empty() {
                    anyhow::bail!("--browser needs a browser id");
                }
                options.browser_ids.push(id.into());
            }
            "--client" => {
                let id = remaining
                    .next()
                    .and_then(|value| value.to_str())
                    .ok_or_else(|| anyhow::anyhow!("--client needs a client id"))?;
                options.harness_ids.push(id.into());
            }
            value if value.starts_with("--client=") => {
                let id = &value["--client=".len()..];
                if id.is_empty() {
                    anyhow::bail!("--client needs a client id");
                }
                options.harness_ids.push(id.into());
            }
            other => anyhow::bail!("unknown setup option {other}"),
        }
    }
    if options.no_clients && (options.all_clients || !options.harness_ids.is_empty()) {
        anyhow::bail!("--no-clients cannot be combined with a client selection");
    }
    if options.all_browsers && !options.browser_ids.is_empty() {
        anyhow::bail!("--all-browsers cannot be combined with a browser selection");
    }
    Ok(options)
}

/// Render the CLI help text.
pub fn help_text() -> String {
    format!(
        "Ghostlight {version}\n\nUsage:\n  ghostlight open                    Open the desktop workbench\n  ghostlight serve --reason <word>   Start the service without a window (Ghostlight programs run this)\n  ghostlight mcp                     Run as a local stdio MCP server for an MCP client\n  ghostlight install [options]       Connect browsers and detected MCP clients\n  ghostlight uninstall [options]     Remove only Ghostlight-owned registrations\n  ghostlight doctor [--fix] [--json] Check the complete local installation, or repair owned entries\n  ghostlight status [--json]         Check the local service endpoint\n  ghostlight update [--install]      Ask GitHub for a newer release, and install it\n  ghostlight call <tool> [json]      Run one browser tool\n  ghostlight diagnostics path|show|prune|on|off\n                                     Read the shared diagnostics log, or turn it on and off\n  ghostlight diagnostics show [--last <window>] [--component <name>] [--op <id>] [--json]\n                                     Read retained records filtered by window, component, or op\n  ghostlight policy validate <file>  Validate one schema-4 policy\n  ghostlight policy migrate <file>   Move a schema-3 policy to schema 4, keeping a backup\n  ghostlight policy explain <file>   Explain policy and the RAWX capability map\n  ghostlight policy simulate <file> <audit.jsonl>\n                                     Preview denials against existing audit\n  ghostlight policy keygen <dir>     Create customer-owned policy signing keys\n  ghostlight policy pubkey ...       Print public bootstrap verification keys\n  ghostlight policy sign ...         Sign a policy at an explicit sequence\n  ghostlight policy publish ...      Advance sequence and prepare deployment\n\nBrowser verbs (use 'ghostlight <verb> --help' for all options):\n  ghostlight nav <url> [--new-tab] [--tab <id>] [--no-digest] [--json]\n  ghostlight snap [--scope controls|structure|all|document] [--root <target>] [--json]\n  ghostlight read [<target>] [--offset <n>] [--max-chars <n>] [--article] [--json]\n  ghostlight find <text> [--root <target>] [--scope <scope>] [--tab <id>] [--json]\n  ghostlight click <target-or-name> [--role <role>] [--exact] [--no-digest] [--json]\n  ghostlight fill <field=value>... [--submit <target-or-name>] [--credentials] [--json]\n  ghostlight type <target-or-name> <text> [--clear] [--tab <id>] [--json]\n  ghostlight key <stroke>... [--target <id>] [--repeat <n>] [--tab <id>] [--json]\n  ghostlight wait [<text-or-duration>] [--condition <kind>] [--target <id>] [--json]\n  ghostlight tabs [list|focus|close|close-all|wait] [<tab>] [--json]\n  ghostlight shot [<output-path>] [--target <id>] [--full-page] [--tab <id>] [--json]\n\nInstall options:\n  --dry-run                          Show changes without writing them\n  --browser <id>                     {browsers}\n  --all-browsers                     Select every supported browser\n  --client <id>                      Select an agent's detected hosts, or one host (repeatable)\n  --all-clients                      Include clients not currently detected\n  --no-clients                       Leave every MCP client configuration unchanged\n  --no-open                          Do not open the Ghostlight window\n\n{clients}\n\nUse 'ghostlight call --catalog [--json]' to list browser tools.",
        version = env!("CARGO_PKG_VERSION"),
        clients = client_id_lines(),
        browsers = crate::language::deployment::browser_option_help(),
    )
}

/// The widest line the help text's id lists fill.
const HELP_WIDTH: usize = 96;

/// The help text's list of `--client` values, read from the agent catalog: the agent ids, each
/// of which selects the agent's detected hosts, then the host ids, each of which selects one.
fn client_id_lines() -> String {
    let ids = crate::host::harness_ids();
    format!(
        "Client ids (an agent id selects its detected hosts, or every host with {ALL_CLIENTS_OPTION}):\n{}\n{}",
        id_list("  Agents: ", &ids.agents),
        id_list("  Hosts:  ", &ids.harnesses)
    )
}

/// `ids` after `lead`, comma separated and wrapped at [`HELP_WIDTH`] under the first id.
fn id_list(lead: &str, ids: &[&str]) -> String {
    let indent = " ".repeat(lead.len());
    let mut lines = Vec::new();
    let mut line = lead.to_owned();
    for (index, id) in ids.iter().enumerate() {
        let comma = if index + 1 < ids.len() { "," } else { "" };
        let word = format!("{id}{comma}");
        if line.len() > indent.len() && line.len() + 1 + word.len() > HELP_WIDTH {
            lines.push(std::mem::replace(&mut line, indent.clone()));
        } else if line.len() > indent.len() {
            line.push(' ');
        }
        line.push_str(&word);
    }
    lines.push(line);
    lines.join("\n")
}

/// Print the CLI help text to standard output.
pub fn print_help() {
    println!("{}", help_text());
}

/// Render the usage of `ghostlight call`: its forms, its exit codes, and how it picks a session.
///
/// The exit codes come from the constants `run` returns, so the text cannot drift from them.
pub fn call_help_text() -> String {
    format!(
        "Usage:
  ghostlight call <tool> [json] [--session <name>] [--json] [--output <file>]
                                     Run one browser tool with a JSON object as its input
  ghostlight call --stdin [--session <name>] [--json] [--output <file>]
                                     Run one '<tool> <json>' line at a time over one session
  ghostlight call --catalog [--json] List the browser tools
  ghostlight call --help             Show this text

Options:
  --session <name>                   Isolate tabs and audit attribution under a named user scope
  --json                             Print the whole terminal result instead of its sentence
  --output <file>                    Write bounded content, such as a screenshot, to a file

Exit codes:
  {succeeded}  Succeeded
  {usage}  The call could not be made: bad arguments, bad JSON, or no reachable service
  {blocked}  Blocked by authority
  {failed}  Failed
  {cancelled}  Cancelled
  {unknown}  The effect cannot be determined; do not retry blindly

Calls from one terminal share tabs; pass --session <name> or set {session} to name an isolated session.",
        succeeded = EXIT_SUCCEEDED,
        usage = EXIT_USAGE,
        blocked = EXIT_BLOCKED,
        failed = EXIT_FAILED,
        cancelled = EXIT_CANCELLED,
        unknown = EXIT_UNKNOWN,
        session = crate::cli::caller::SESSION_VARIABLE,
    )
}

/// Print the `ghostlight call` usage to standard output.
pub fn print_call_help() {
    println!("{}", call_help_text());
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::path::PathBuf;

    use ghostlight_relay::protocol::StartReason;
    use ghostlight_relay::spawn::SERVE_ARGUMENT;

    use super::{
        call_help_text, help_text, launch_mode, LaunchMode, NativeHostCommand, ServeStart,
        SetupOptions, RELAUNCHED_OPTION, SUBCOMMANDS,
    };

    /// The text between the first `prefix` in `source` and the next `suffix`, trimmed.
    fn declared<'a>(file: &str, source: &'a str, prefix: &str, suffix: &str) -> &'a str {
        let start = source
            .find(prefix)
            .unwrap_or_else(|| panic!("{file} declares no {prefix:?} list"))
            + prefix.len();
        let end = start
            + source[start..]
                .find(suffix)
                .unwrap_or_else(|| panic!("{file} {prefix:?} list is unterminated"));
        source[start..end].trim()
    }

    /// Protects the command-line grammar: the Flatpak form and an unknown deployment option get the
    /// one-line usage, serve requires one of the six start reasons, desktop and call launches stay
    /// distinct intents, call help is asked for with --help or -h in any position and states the
    /// forms, the exit codes and the guide, and setup keeps the options a package depends on.
    #[test]
    fn the_command_line_takes_each_form_it_documents_and_refuses_the_rest() {
        {
            for command in ["check", "install", "uninstall"] {
                assert!(launch_mode(
                    ["native-host", command, "--flatpak-chromium"].map(Into::into)
                )
                .is_err());
            }
            assert!(launch_mode(
                [
                    "native-host",
                    "install",
                    "--flatpak-chromium",
                    "--allow-flatpak-activation"
                ]
                .map(Into::into)
            )
            .is_err());
            assert!(matches!(
                launch_mode(["native-host", "install"].map(Into::into)).unwrap(),
                LaunchMode::NativeHost(NativeHostCommand::Install)
            ));
        }
        {
            let error = launch_mode(["deployment", "install", "--bogus"].map(Into::into))
                .unwrap_err()
                .to_string();
            assert_eq!(
            error,
            "usage: ghostlight deployment install [<payload directory>] [--development | --restore] [--plan]"
        );
        }
        {
            let serve = |rest: &[&str]| {
                launch_mode(
                    std::iter::once(SERVE_ARGUMENT)
                        .chain(rest.iter().copied())
                        .map(OsString::from),
                )
            };
            for (word, reason) in [
                ("agent", StartReason::Agent),
                ("browser", StartReason::Browser),
                ("command", StartReason::Command),
                ("person", StartReason::Person),
                ("recover", StartReason::Recover),
                ("update", StartReason::Update),
            ] {
                assert_eq!(
                    serve(&["--reason", word]).unwrap(),
                    LaunchMode::Serve(ServeStart {
                        reason,
                        relaunched: false
                    })
                );
                assert_eq!(
                    serve(&["--reason", word, RELAUNCHED_OPTION]).unwrap(),
                    LaunchMode::Serve(ServeStart {
                        reason,
                        relaunched: true
                    })
                );
            }
            for refused in [
                &[][..],
                &["--reason"],
                &["--reason", "unknown"],
                &["--reason", "Agent"],
                &["agent"],
                &["--reason", "agent", "--now"],
                &["--now", "agent"],
                &[RELAUNCHED_OPTION, "--reason", "agent"],
                &["--reason", "agent", RELAUNCHED_OPTION, RELAUNCHED_OPTION],
                &["--reason", "unknown", RELAUNCHED_OPTION],
            ] {
                let error = serve(refused).unwrap_err().to_string();
                assert!(
                    error.starts_with("usage: ghostlight serve --reason"),
                    "{refused:?}"
                );
            }
        }
        {
            assert_eq!(launch_mode(Vec::new()).unwrap(), LaunchMode::Desktop);
            assert_eq!(launch_mode(["open".into()]).unwrap(), LaunchMode::Open);
            assert!(help_text().contains("ghostlight serve"));
            assert!(!SUBCOMMANDS.contains(&SERVE_ARGUMENT));
            assert!(launch_mode(["--headless".into()]).is_err());
            assert!(launch_mode(["service".into()]).is_err());
            assert_eq!(launch_mode(["call".into()]).unwrap(), LaunchMode::Call);
            assert_eq!(
                launch_mode(["policy".into(), "validate".into(), "policy.json".into()]).unwrap(),
                LaunchMode::Policy(crate::authority::inspection::Command::Validate(
                    "policy.json".into()
                ))
            );
            assert_eq!(
                launch_mode(["doctor".into()]).unwrap(),
                LaunchMode::Doctor {
                    fix: false,
                    json: false
                }
            );
            assert_eq!(
                launch_mode(["doctor".into(), "--verbose".into(), "--fix".into()]).unwrap(),
                LaunchMode::Doctor {
                    fix: true,
                    json: false
                }
            );
            assert_eq!(
                launch_mode(["doctor".into(), "--json".into()]).unwrap(),
                LaunchMode::Doctor {
                    fix: false,
                    json: true
                }
            );
            // --fix writes and --json reports; together they would describe a state the repair has
            // already replaced.
            assert!(launch_mode(["doctor".into(), "--json".into(), "--fix".into()]).is_err());
            assert_eq!(
                launch_mode(["status".into()]).unwrap(),
                LaunchMode::Status { json: false }
            );
            assert_eq!(
                launch_mode(["status".into(), "--json".into()]).unwrap(),
                LaunchMode::Status { json: true }
            );
            assert_eq!(launch_mode(["--help".into()]).unwrap(), LaunchMode::Help);
            for help_arguments in [
                vec!["open", "--help"],
                vec!["open", "-h"],
                vec!["doctor", "--help"],
                vec!["doctor", "-h"],
                vec!["status", "--help"],
                vec!["status", "-h"],
                vec!["update", "--help"],
                vec!["update", "-h"],
                vec!["policy", "--help"],
                vec!["policy", "-h"],
                vec!["install", "--help"],
                vec!["install", "-h"],
                vec!["install", "--dry-run", "--help"],
                vec!["uninstall", "--help"],
                vec!["uninstall", "-h"],
            ] {
                let arguments: Vec<OsString> = help_arguments.into_iter().map(Into::into).collect();
                assert_eq!(launch_mode(arguments).unwrap(), LaunchMode::Help);
            }
            assert_eq!(
                launch_mode(["diagnostics".into(), "--help".into()]).unwrap(),
                LaunchMode::Diagnostics(crate::cli::diagnostics::Command::Help { show: false })
            );
            assert_eq!(
                launch_mode(["diagnostics".into(), "-h".into()]).unwrap(),
                LaunchMode::Diagnostics(crate::cli::diagnostics::Command::Help { show: false })
            );
            assert_eq!(
                launch_mode(["diagnostics".into(), "show".into(), "--help".into()]).unwrap(),
                LaunchMode::Diagnostics(crate::cli::diagnostics::Command::Help { show: true })
            );
            assert_eq!(
                launch_mode(["diagnostics".into(), "show".into(), "-h".into()]).unwrap(),
                LaunchMode::Diagnostics(crate::cli::diagnostics::Command::Help { show: true })
            );
            assert_eq!(
                launch_mode(["--version".into()]).unwrap(),
                LaunchMode::Version
            );
            assert_eq!(
                launch_mode(["native-host".into(), "check".into()]).unwrap(),
                LaunchMode::NativeHost(NativeHostCommand::Check)
            );
            assert!(launch_mode(["native-host".into(), "guess".into()]).is_err());
            assert!(launch_mode(["nonsense".into()]).is_err());
        }
        {
            for arguments in [
                vec!["call", "--help"],
                vec!["call", "-h"],
                vec!["call", "browser_read", "--help"],
                vec!["call", "--json", "-h"],
            ] {
                let arguments: Vec<OsString> = arguments.into_iter().map(Into::into).collect();
                assert_eq!(launch_mode(arguments).unwrap(), LaunchMode::CallHelp);
            }
            assert_eq!(
                launch_mode(["call".into(), "browser_tabs".into()]).unwrap(),
                LaunchMode::Call
            );
        }
        {
            let help = call_help_text();
            for expected in [
                "ghostlight call <tool> [json]",
                "--json",
                "--stdin",
                "--catalog [--json]",
                "--output <file>",
                "GHOSTLIGHT_SESSION",
            ] {
                assert!(help.contains(expected), "call help lacks {expected}");
            }
            assert!(!help.contains("docs/guides/scripting.md"));
            assert!(help_text().contains("ghostlight doctor [--fix] [--json]"));
            assert!(help_text().contains(
                "ghostlight diagnostics show [--last <window>] [--component <name>] [--op <id>] [--json]"
            ));
            for line in [
                "0  Succeeded",
                "1  The call could not be made",
                "2  Blocked by authority",
                "4  Failed",
                "5  Cancelled",
                "6  The effect cannot be determined",
            ] {
                assert!(help.contains(line), "call help lacks the line {line}");
            }
            assert!(help.is_ascii());
        }
        {
            assert_eq!(
                launch_mode([
                    "install".into(),
                    "--dry-run".into(),
                    "--client".into(),
                    "codex".into(),
                    "--no-open".into(),
                ])
                .unwrap(),
                LaunchMode::Install(SetupOptions {
                    dry_run: true,
                    all_browsers: false,
                    browser_ids: Vec::new(),
                    all_clients: false,
                    no_clients: false,
                    no_open: true,
                    harness_ids: vec!["codex".into()],
                })
            );
            assert_eq!(
                launch_mode([
                    "uninstall".into(),
                    "--browser=brave".into(),
                    "--all-clients".into(),
                ])
                .unwrap(),
                LaunchMode::Uninstall(SetupOptions {
                    browser_ids: vec!["brave".into()],
                    all_clients: true,
                    ..SetupOptions::default()
                })
            );
            assert!(launch_mode([
                "install".into(),
                "--no-clients".into(),
                "--client=codex".into(),
            ])
            .is_err());
        }
    }

    /// Protects the shell completions, help and the manual as one surface with the parser: every
    /// subcommand and policy subcommand the parser takes completes and is documented, and the client
    /// ids they list are the catalog's.
    #[test]
    fn completions_help_and_the_manual_match_the_parser_and_the_catalog() {
        {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../packaging/linux/completions")
                .canonicalize()
                .expect("completion directory exists");
            let expected = SUBCOMMANDS.join(" ");
            for (file, prefix, suffix) in [
                ("ghostlight.bash", "local commands=\"", "\""),
                ("_ghostlight", "local -a ghostlight_commands=(", ")"),
                ("ghostlight.fish", "set -l ghostlight_commands ", "\n"),
            ] {
                let source =
                    std::fs::read_to_string(root.join(file)).expect("completion is readable");
                assert_eq!(
                    declared(file, &source, prefix, suffix),
                    expected,
                    "{file} offers a different command list than the command line has"
                );
            }
        }
        {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../packaging/linux/completions")
                .canonicalize()
                .expect("completion directory exists");
            let expected = crate::authority::inspection::SUBCOMMANDS.join(" ");
            for (file, prefix, suffix) in [
                ("ghostlight.bash", "local policy_commands=\"", "\""),
                ("_ghostlight", "local -a ghostlight_policy_commands=(", ")"),
                (
                    "ghostlight.fish",
                    "set -l ghostlight_policy_commands ",
                    "\n",
                ),
            ] {
                let source =
                    std::fs::read_to_string(root.join(file)).expect("completion is readable");
                assert_eq!(
                    declared(file, &source, prefix, suffix),
                    expected,
                    "{file} offers different policy commands than the policy command has"
                );
            }
        }
        {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../packaging/linux/completions")
                .canonicalize()
                .expect("completion directory exists");
            let expected = crate::host::harness_ids()
                .all()
                .collect::<Vec<_>>()
                .join(" ");
            for (file, prefix, suffix) in [
                ("ghostlight.bash", "local clients=\"", "\""),
                ("_ghostlight", "local -a ghostlight_clients=(", ")"),
                ("ghostlight.fish", "set -l ghostlight_clients ", "\n"),
            ] {
                let source =
                    std::fs::read_to_string(root.join(file)).expect("completion is readable");
                assert_eq!(
                    declared(file, &source, prefix, suffix),
                    expected,
                    "{file} offers different client ids than the agent catalog has"
                );
            }
        }
        {
            let page = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../packaging/linux/man/ghostlight.1");
            let source = std::fs::read_to_string(page).expect("the manual page is readable");
            let ids = crate::host::harness_ids();
            for (prefix, expected) in [
                ("\nAgent ids: ", &ids.agents),
                ("\nHost ids: ", &ids.harnesses),
            ] {
                assert_eq!(
                    declared("ghostlight.1", &source, prefix, "\n").replace(r"\-", "-"),
                    expected.join(", "),
                    "the manual page lists different ids than the agent catalog has"
                );
            }
            let help = help_text();
            let listed: Vec<&str> = help
                .split_once("Client ids")
                .expect("help lists the client ids")
                .1
                .split_once("\n\n")
                .expect("the client ids end in a blank line")
                .0
                .split([' ', ',', '\n'])
                .filter(|word| !word.is_empty())
                .skip_while(|word| *word != "Agents:")
                .filter(|word| !word.ends_with(':'))
                .collect();
            assert_eq!(listed, ids.all().collect::<Vec<_>>());
            assert!(help.lines().all(|line| line.len() <= 120));
            assert!(help.is_ascii());
        }
        {
            let help = help_text();
            let page = std::fs::read_to_string(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../../packaging/linux/man/ghostlight.1"),
            )
            .expect("the manual page is readable");
            for subcommand in SUBCOMMANDS {
                assert!(
                    help.contains(&format!("ghostlight {subcommand}")),
                    "help does not document {subcommand}"
                );
                if *subcommand != "policy" {
                    assert!(
                        page.lines().any(|line| line.starts_with(".B")
                            && line.split_whitespace().nth(1) == Some(subcommand)),
                        "the manual page does not document {subcommand}"
                    );
                }
            }
            for subcommand in crate::authority::inspection::SUBCOMMANDS {
                assert!(
                    help.contains(&format!("ghostlight policy {subcommand}")),
                    "help does not document policy {subcommand}"
                );
                assert!(
                    page.contains(&format!("policy {subcommand}")),
                    "the manual page does not document policy {subcommand}"
                );
            }
        }
        {
            // The policy subcommands the completions list are exactly the ones the command line
            // takes: one ordinary call of each parses.
            let samples: &[&[&str]] = &[
                &["validate", "policy.json"],
                &["migrate", "policy.json"],
                &["explain", "policy.json"],
                &["simulate", "policy.json", "audit.jsonl"],
                &["keygen", "keys"],
                &["pubkey", "ed25519.seed"],
                &[
                    "sign",
                    "policy.json",
                    "--ed25519-seed",
                    "s",
                    "--sequence",
                    "1",
                ],
                &[
                    "publish",
                    "policy.json",
                    "--ed25519-seed",
                    "s",
                    "--source",
                    "policy.json",
                ],
            ];
            let named: Vec<&str> = samples.iter().map(|sample| sample[0]).collect();
            assert_eq!(named, crate::authority::inspection::SUBCOMMANDS);
            for sample in samples {
                let arguments = std::iter::once("policy")
                    .chain(sample.iter().copied())
                    .map(OsString::from);
                if let Err(error) = launch_mode(arguments) {
                    panic!("policy {} does not parse: {error}", sample[0]);
                }
            }
        }
    }

    /// Protects the coordinator's reserve contract: `deployment install` takes one payload, one mode
    /// and a plan, and refuses anything else, and every form get.ps1, get.sh, the development loop and
    /// the npm and mcpb launchers run is still spelled in their sources and parses to the request
    /// they mean.
    #[test]
    fn deployment_install_takes_the_forms_its_carriers_and_the_development_loop_run() {
        {
            use crate::host::deployment::{Mode, Request};

            let parse = |arguments: &[&str]| {
                launch_mode(
                    ["deployment", "install"]
                        .iter()
                        .chain(arguments)
                        .map(Into::into)
                        .collect::<Vec<std::ffi::OsString>>(),
                )
            };
            let request = |payload: Option<&str>, mode, plan_only| {
                LaunchMode::DeploymentInstall(Request {
                    payload: payload.map(PathBuf::from),
                    mode,
                    plan_only,
                })
            };
            assert_eq!(parse(&[]).unwrap(), request(None, Mode::Release, false));
            assert_eq!(
                parse(&["payload", "--plan"]).unwrap(),
                request(Some("payload"), Mode::Release, true)
            );
            assert_eq!(
                parse(&["--development"]).unwrap(),
                request(None, Mode::Development, false)
            );
            assert_eq!(
                parse(&["--restore", "--plan"]).unwrap(),
                request(None, Mode::Restore, true)
            );
            assert_eq!(
                parse(&["--restore", "payload"]).unwrap(),
                request(Some("payload"), Mode::Restore, false)
            );
            assert_eq!(
                parse(&["payload", "--restore"]).unwrap(),
                request(Some("payload"), Mode::Restore, false)
            );
            for refused in [
                &["--development", "--restore"][..],
                &["--restore", "--development"],
                &["--restore", "payload", "extra"],
                &["one", "two"],
                &["--plan", "--plan"],
                &["--force"],
            ] {
                assert!(parse(refused).is_err(), "{refused:?}");
            }
            assert!(launch_mode(["deployment".into()]).is_err());

            // Each form a carrier or the development loop runs, as its source spells it.
            let callers = [
                (
                    "scripts/get.ps1",
                    include_str!("../../../../scripts/get.ps1"),
                    [
                        r#"@("deployment", "install")"#,
                        r#"$deployment += "--restore""#,
                    ],
                ),
                (
                    "scripts/get.sh",
                    include_str!("../../../../scripts/get.sh"),
                    ["deployment install $restore", r#"restore="--restore""#],
                ),
                (
                    "scripts/dev-loop.ps1",
                    include_str!("../../../../scripts/dev-loop.ps1"),
                    [
                        r#"@("deployment", "install", "--development")"#,
                        r#"$install += "--plan""#,
                    ],
                ),
                (
                    "packaging/npm/bin/ghostlight.js",
                    include_str!("../../../../packaging/npm/bin/ghostlight.js"),
                    [
                        r#"["deployment", "install"]"#,
                        "deployment install --restore",
                    ],
                ),
                (
                    "packaging/mcpb/server/launch.js",
                    include_str!("../../../../packaging/mcpb/server/launch.js"),
                    [
                        r#"["deployment", "install"]"#,
                        "deployment install --restore",
                    ],
                ),
            ];
            for (file, source, forms) in callers {
                for form in forms {
                    assert!(source.contains(form), "{file} no longer runs {form}");
                }
            }
            for (form, expected) in [
                (&[][..], request(None, Mode::Release, false)),
                (&["--restore"], request(None, Mode::Restore, false)),
                (&["--development"], request(None, Mode::Development, false)),
                (
                    &["--development", "--plan"],
                    request(None, Mode::Development, true),
                ),
            ] {
                assert_eq!(parse(form).unwrap(), expected, "{form:?}");
            }
        }
    }
}
