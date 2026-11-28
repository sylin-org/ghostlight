//! The command line of the `ghostlight-service` executable: every typed command, from its
//! arguments to its exit.
//!
//! [`start`](mod@start) performs the entry rule before any command runs, [`parse`](mod@parse)
//! turns the arguments into a launch mode, and [`dispatch`] runs it. `open`, `call` and `policy`
//! are in [`open`]; `serve` in [`serve`]; `install`, `uninstall` and the native host in
//! [`setup`]; `deployment install` in [`deployment`]; `doctor` in [`doctor`], which reads the
//! machine through [`machine`]; `status` in [`status`]; and `diagnostics` in [`diagnostics`].
//! [`sign_out`] is the session listener of every process that is not the service.
//!
//! `call` is the command-line intake: one local edge for scripts and programs. It is an MCP client
//! of the service through [`client`] (ADR-0105 Decision 1, ADR-0197 Decision 17), and [`caller`]
//! says who owns its session (ADR-0106). This module parses a call, renders its result and picks
//! its exit code, and makes no product decision: every call crosses the same relay listener, MCP
//! session, executor, governance facade, and completion path a model's call does.

pub mod caller;
pub mod client;
pub mod deployment;
pub mod diagnostics;
pub mod doctor;
pub mod machine;
pub mod open;
pub mod parse;
pub mod serve;
pub mod setup;
pub mod sign_out;
pub mod start;
pub mod status;
pub mod update;
pub mod verbs;

use std::io::{BufRead, Write};

use std::path::{Path, PathBuf};

use anyhow::{anyhow, Result};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::Value;

use crate::ops::result::Status;
use client::{ClientError, McpClient};

/// Terminal status to process exit code.
///
/// Zero means the browser did what was asked. Every other outcome is distinguishable, and an
/// uncertain effect is never zero, because a script must not treat "cannot be determined" as done.
/// The codes are stable for scripts; 3 is not used.
const EXIT_SUCCEEDED: i32 = 0;
const EXIT_USAGE: i32 = 1;
const EXIT_BLOCKED: i32 = 2;
const EXIT_FAILED: i32 = 4;
const EXIT_CANCELLED: i32 = 5;
const EXIT_UNKNOWN: i32 = 6;

/// Validation error message when `--session` is empty, over 64 chars, or contains characters
/// outside `[A-Za-z0-9._-]`.
pub(crate) const INVALID_SESSION_SCOPE: &str =
    "--session must be 1..=64 ASCII characters in [A-Za-z0-9._-]";

/// How a caller wants results rendered, and where bounded content should land.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Rendering {
    /// Print the whole terminal result rather than its sentence.
    pub json: bool,
    /// Where to write bounded content, such as a screenshot's image bytes.
    ///
    /// Without this an image is reported as omitted: a script asking for a capture wants a file,
    /// not a megabyte of base64 in its terminal.
    pub output: Option<PathBuf>,
    /// Optional explicit user session scope (`--session <name>`), overriding `GHOSTLIGHT_SESSION`.
    pub session: Option<String>,
}

/// What the caller asked the command line to do.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Command {
    /// Invoke one tool with one input.
    Call {
        /// Exact catalog tool name.
        tool: String,
        /// Opaque JSON input, validated by the service.
        input: String,
        /// How to render the result.
        rendering: Rendering,
    },
    /// Read `<tool> <json>` lines from standard input over one session.
    ///
    /// Handles belong to a session, so multi-step scripted work needs one process. Reading a line
    /// at a time lets a caller use a handle the previous line returned, and a tool that takes an
    /// optional tab resolves the session's only tab without one.
    Batch {
        /// How to render each result.
        rendering: Rendering,
    },
    /// List the catalog this service offers.
    Catalog {
        /// Render the tool catalog as JSON.
        json: bool,
    },
}

/// Parse the `call` subcommand's arguments.
pub fn parse(arguments: &[String]) -> Result<Command> {
    let mut rendering = Rendering::default();
    let mut positional: Vec<String> = Vec::new();
    let mut catalog = false;
    let mut batch = false;
    let mut remaining = arguments.iter();
    while let Some(argument) = remaining.next() {
        match argument.as_str() {
            "--json" => rendering.json = true,
            "--stdin" => batch = true,
            "--catalog" => catalog = true,
            "--output" => {
                let path = remaining
                    .next()
                    .ok_or_else(|| anyhow!("--output needs a file path"))?;
                rendering.output = Some(PathBuf::from(path));
            }
            other if other.starts_with("--output=") => {
                rendering.output = Some(PathBuf::from(&other["--output=".len()..]));
            }
            "--session" => {
                let raw = remaining
                    .next()
                    .ok_or_else(|| anyhow!("--session needs a scope name"))?;
                rendering.session = Some(
                    crate::provenance::bounded_session_scope(raw)
                        .ok_or_else(|| anyhow!(INVALID_SESSION_SCOPE))?,
                );
            }
            other if other.starts_with("--session=") => {
                let raw = &other["--session=".len()..];
                rendering.session = Some(
                    crate::provenance::bounded_session_scope(raw)
                        .ok_or_else(|| anyhow!(INVALID_SESSION_SCOPE))?,
                );
            }
            other if other.starts_with("--") => {
                return Err(anyhow!("unknown option {other}"));
            }
            other => positional.push(other.to_owned()),
        }
    }
    if catalog {
        return Ok(Command::Catalog {
            json: rendering.json,
        });
    }
    if batch {
        return Ok(Command::Batch { rendering });
    }
    match positional.as_slice() {
        [tool] => Ok(Command::Call {
            tool: tool.clone(),
            input: "{}".into(),
            rendering,
        }),
        [tool, input] => Ok(Command::Call {
            tool: tool.clone(),
            input: input.clone(),
            rendering,
        }),
        [] => Err(anyhow!(
            "ghostlight call <tool> [json] [--session <name>] [--json] [--output <file>]"
        )),
        _ => Err(anyhow!("one tool and at most one JSON input per call")),
    }
}

/// Run one command against the local service and return the process exit code.
pub fn run(command: Command, out: &mut impl Write) -> i32 {
    let session = match &command {
        Command::Call { rendering, .. } | Command::Batch { rendering } => {
            rendering.session.as_deref()
        }
        Command::Catalog { .. } => None,
    };
    let mut client = match McpClient::connect(caller::marker_for(session)) {
        Ok(client) => client,
        Err(error) => return report_transport(&error),
    };
    match command {
        Command::Catalog { json } => match client.tool_names() {
            Ok(tools) => {
                if json {
                    let _ = writeln!(
                        out,
                        "{}",
                        serde_json::to_string_pretty(&tools).unwrap_or_default()
                    );
                } else {
                    for tool in tools {
                        let _ = writeln!(out, "{tool}");
                    }
                }
                EXIT_SUCCEEDED
            }
            Err(error) => report_transport(&error),
        },
        Command::Call {
            tool,
            input,
            rendering,
        } => {
            let Ok(input) = serde_json::from_str::<Value>(&input) else {
                eprintln!("the input is not valid JSON");
                return EXIT_USAGE;
            };
            invoke_once(
                &mut client,
                &tool,
                input,
                &rendering,
                &mut Captures::default(),
                out,
            )
        }
        Command::Batch { rendering } => {
            let stdin = std::io::stdin();
            let mut worst = EXIT_SUCCEEDED;
            let mut captures = Captures::default();
            for line in stdin.lock().lines() {
                let Ok(line) = line else { return EXIT_USAGE };
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                let (tool, rest) = line.split_once(char::is_whitespace).unwrap_or((line, "{}"));
                let Ok(input) = serde_json::from_str::<Value>(rest.trim()) else {
                    eprintln!("the input is not valid JSON");
                    return EXIT_USAGE;
                };
                let code = invoke_once(&mut client, tool, input, &rendering, &mut captures, out);
                if code != EXIT_SUCCEEDED {
                    worst = code;
                }
            }
            worst
        }
    }
}

/// Run one parsed first-class verb against the local service and return the process exit code.
pub fn run_verb(call: &verbs::VerbCall, out: &mut impl Write) -> i32 {
    let mut client = match McpClient::connect(caller::marker_for(call.rendering.session.as_deref()))
    {
        Ok(client) => client,
        Err(error) => return report_transport(&error),
    };
    let Ok(input) = serde_json::from_str::<Value>(&call.input) else {
        eprintln!("the input is not valid JSON");
        return EXIT_USAGE;
    };
    invoke_with_text(
        &mut client,
        call.tool,
        input,
        &call.rendering,
        &mut Captures::default(),
        out,
        true,
    )
}

/// How many content items a session has already written, so a batch does not overwrite itself.
#[derive(Debug, Default)]
struct Captures(usize);

fn invoke_once(
    client: &mut McpClient,
    tool: &str,
    input: Value,
    rendering: &Rendering,
    captures: &mut Captures,
    out: &mut impl Write,
) -> i32 {
    invoke_with_text(client, tool, input, rendering, captures, out, false)
}

fn invoke_with_text(
    client: &mut McpClient,
    tool: &str,
    input: Value,
    rendering: &Rendering,
    captures: &mut Captures,
    out: &mut impl Write,
    full_text: bool,
) -> i32 {
    match client.call(tool, input) {
        Ok(invocation) => {
            for item in &invocation.images {
                match rendering.output.as_deref() {
                    Some(path) => {
                        let path = numbered(path, captures.0);
                        captures.0 += 1;
                        if let Err(error) = write_content(item, &path) {
                            eprintln!("could not write {}: {error}", path.display());
                            return EXIT_USAGE;
                        }
                        eprintln!("wrote {}", path.display());
                    }
                    // The facts still carry the view handle that names the capture.
                    None => eprintln!("content omitted; pass --output <file> to keep it"),
                }
            }
            if rendering.json {
                let _ = writeln!(
                    out,
                    "{}",
                    serde_json::to_string(&invocation.result).unwrap_or_default()
                );
            } else if full_text && !invocation.text.is_empty() {
                let _ = writeln!(out, "{}", invocation.text);
            } else {
                let _ = writeln!(out, "{}", summary_of(&invocation.result));
            }
            exit_code(&invocation.result)
        }
        Err(error) => report_transport(&error),
    }
}

/// Decode one bounded base64 content item to disk.
fn write_content(data: &str, path: &Path) -> std::io::Result<()> {
    let bytes = BASE64
        .decode(data)
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidData, error))?;
    std::fs::write(path, bytes)
}

/// The first capture keeps the requested name; later ones in the same session gain an index.
fn numbered(path: &Path, index: usize) -> PathBuf {
    if index == 0 {
        return path.to_path_buf();
    }
    let stem = path
        .file_stem()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| "capture".into());
    let extension = path
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy()))
        .unwrap_or_default();
    path.with_file_name(format!("{stem}-{}{extension}", index + 1))
}

fn summary_of(result: &Value) -> String {
    result
        .get("summary")
        .and_then(Value::as_str)
        .unwrap_or("the service returned no summary")
        .to_owned()
}

/// Map the terminal status onto a process exit code.
/// The exit code of a call's status. A status this build does not know, as from a service of
/// another build, exits as unknown.
fn exit_code(result: &Value) -> i32 {
    let status = result
        .get("status")
        .cloned()
        .and_then(|status| serde_json::from_value::<Status>(status).ok());
    match status {
        Some(Status::Succeeded) => EXIT_SUCCEEDED,
        Some(Status::Blocked) => EXIT_BLOCKED,
        Some(Status::Failed) => EXIT_FAILED,
        Some(Status::Cancelled) => EXIT_CANCELLED,
        Some(Status::Unknown) | None => EXIT_UNKNOWN,
    }
}

fn report_transport(error: &ClientError) -> i32 {
    eprintln!("{error}");
    EXIT_USAGE
}

/// Dispatch a parsed launch mode to its dedicated subcommand handler.
pub fn dispatch(mode: parse::LaunchMode) -> anyhow::Result<()> {
    match mode {
        parse::LaunchMode::DeploymentInstall(request) => deployment::run(&request),
        parse::LaunchMode::Desktop | parse::LaunchMode::Open => open::open_desktop(),
        parse::LaunchMode::Serve(start) => serve::serve(start),
        parse::LaunchMode::Relay => anyhow::bail!(
            "mcp and a browser extension origin are run by the Ghostlight edge, not this program"
        ),
        parse::LaunchMode::Call => open::run_call(),
        parse::LaunchMode::Diagnostics(command) => diagnostics::run(&command),
        parse::LaunchMode::Policy(command) => open::run_policy(&command),
        parse::LaunchMode::NativeHost(command) => setup::run_native_host(command),
        parse::LaunchMode::Install(options) => {
            setup::run_setup(setup::Direction::Install, &options)
        }
        parse::LaunchMode::Uninstall(options) => {
            setup::run_setup(setup::Direction::Uninstall, &options)
        }
        parse::LaunchMode::Doctor { fix, json } => doctor::run_doctor(fix, json),
        parse::LaunchMode::Status { json } => status::run_status(json),
        parse::LaunchMode::Update { install } => update::run(install),
        parse::LaunchMode::Help => {
            parse::print_help();
            Ok(())
        }
        parse::LaunchMode::CallHelp => {
            parse::print_call_help();
            Ok(())
        }
        parse::LaunchMode::Verb(call) => open::run_verb(&call),
        parse::LaunchMode::VerbHelp(verb) => {
            println!("{}", verbs::usage(verb));
            Ok(())
        }
        parse::LaunchMode::Version => {
            println!("ghostlight {}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::{exit_code, numbered, parse, Command, Rendering, EXIT_SUCCEEDED, EXIT_UNKNOWN};
    use serde_json::json;

    fn arguments(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).to_string()).collect()
    }

    /// Protects the ghostlight call contract: a call takes one tool and an optional input, an output
    /// path is a value and not a tool, a batch does not overwrite its own captures, each status keeps
    /// its exit code, and an uncertain effect never exits zero, so a script never reads a maybe as done.
    #[test]
    fn a_call_takes_one_tool_and_its_exit_code_never_claims_an_uncertain_effect() {
        {
            assert_eq!(
                parse(&arguments(&["browser_tabs"])).unwrap(),
                Command::Call {
                    tool: "browser_tabs".into(),
                    input: "{}".into(),
                    rendering: Rendering::default()
                }
            );
            assert_eq!(
                parse(&arguments(&[
                    "browser_navigate",
                    "{\"url\":\"x\"}",
                    "--json"
                ]))
                .unwrap(),
                Command::Call {
                    tool: "browser_navigate".into(),
                    input: "{\"url\":\"x\"}".into(),
                    rendering: Rendering {
                        json: true,
                        output: None,
                        session: None,
                    }
                }
            );
            assert_eq!(
                parse(&arguments(&["browser_tabs", "--session", "docs-check",])).unwrap(),
                Command::Call {
                    tool: "browser_tabs".into(),
                    input: "{}".into(),
                    rendering: Rendering {
                        json: false,
                        output: None,
                        session: Some("docs-check".into()),
                    }
                }
            );
            assert!(parse(&arguments(&["browser_tabs", "--session", "bad scope!"])).is_err());
            assert_eq!(
                parse(&arguments(&["--catalog"])).unwrap(),
                Command::Catalog { json: false }
            );
            assert_eq!(
                parse(&arguments(&["--catalog", "--json"])).unwrap(),
                Command::Catalog { json: true }
            );
            assert!(parse(&arguments(&[])).is_err());
            assert!(parse(&arguments(&["a", "b", "c"])).is_err());
            assert!(parse(&arguments(&["browser_tabs", "--nonsense"])).is_err());
        }
        {
            // Without consuming its value, "shot.jpg" would look like a second positional and the
            // call would be rejected as ambiguous.
            assert_eq!(
                parse(&arguments(&["--stdin", "--json", "--output", "shot.jpg"])).unwrap(),
                Command::Batch {
                    rendering: Rendering {
                        json: true,
                        output: Some(PathBuf::from("shot.jpg")),
                        session: None,
                    }
                }
            );
            assert_eq!(
                parse(&arguments(&["browser_screenshot", "--output=shot.jpg"])).unwrap(),
                Command::Call {
                    tool: "browser_screenshot".into(),
                    input: "{}".into(),
                    rendering: Rendering {
                        json: false,
                        output: Some(PathBuf::from("shot.jpg")),
                        session: None,
                    }
                }
            );
            assert!(parse(&arguments(&["browser_screenshot", "--output"])).is_err());
        }
        {
            let path = PathBuf::from("shots/page.jpg");
            assert_eq!(numbered(&path, 0), path);
            assert_eq!(numbered(&path, 1), PathBuf::from("shots/page-2.jpg"));
            assert_eq!(numbered(&path, 2), PathBuf::from("shots/page-3.jpg"));
        }
        {
            for (status, code) in [
                ("succeeded", 0),
                ("blocked", 2),
                ("failed", 4),
                ("cancelled", 5),
                ("unknown", 6),
            ] {
                assert_eq!(exit_code(&json!({ "status": status })), code, "{status}");
            }
        }
        {
            // A script that treats "cannot be determined" as success will replay an effect that may
            // already have happened. Every terminal status is distinguishable for that reason.
            assert_eq!(exit_code(&json!({"status":"succeeded"})), EXIT_SUCCEEDED);
            assert_eq!(exit_code(&json!({"status":"unknown"})), EXIT_UNKNOWN);
            assert_eq!(exit_code(&json!({})), EXIT_UNKNOWN);
            for status in ["blocked", "failed", "cancelled"] {
                assert_ne!(
                    exit_code(&json!({ "status": status })),
                    EXIT_SUCCEEDED,
                    "{status} must not look like success to a shell"
                );
            }
        }
    }
}
