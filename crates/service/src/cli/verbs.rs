//! Ergonomic first-class CLI verbs (`ADR-0209 Decision 7`).
//!
//! Each verb parses human- and agent-friendly command-line arguments into a catalog tool name,
//! JSON payload, and [`Rendering`] configuration without starting the service. Execution routes
//! through the same `McpClient` + `caller::marker()` session binding and terminal exit-code
//! contract as `ghostlight call`.

use std::ffi::OsString;
use std::path::PathBuf;

use anyhow::{anyhow, bail, Result};
use serde_json::{json, Map, Value};

use crate::cli::Rendering;
use crate::language::choices::{FindScope, InspectScope, TabAction};
use crate::language::handle::HandleKind;
use crate::language::tool::Tool;
use crate::language::wait::WaitCondition;

/// Default image filename written by `ghostlight shot` when `<output-path>` and `--json` are both
/// omitted.
const DEFAULT_SHOT_OUTPUT: &str = "ghostlight-shot.jpg";
/// Usage error when verb arguments are not valid UTF-8.
const ARGUMENTS_NOT_UTF8: &str = "Ghostlight command arguments must be valid UTF-8";

/// One of the 11 top-level browser CLI verbs.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Verb {
    /// `ghostlight nav` -> `browser_navigate`.
    Nav,
    /// `ghostlight snap` -> `browser_inspect`.
    Snap,
    /// `ghostlight read` -> `browser_read`.
    Read,
    /// `ghostlight find` -> `browser_find`.
    Find,
    /// `ghostlight click` -> `browser_click`.
    Click,
    /// `ghostlight fill` -> `browser_fill_form`.
    Fill,
    /// `ghostlight type` -> `browser_type_text`.
    Type,
    /// `ghostlight key` -> `browser_press_key`.
    Key,
    /// `ghostlight wait` -> `browser_wait`.
    Wait,
    /// `ghostlight tabs` -> `browser_tabs`.
    Tabs,
    /// `ghostlight shot` -> `browser_screenshot`.
    Shot,
}

impl Verb {
    /// All 11 verbs in canonical help order.
    pub const ALL: [Self; 11] = [
        Self::Nav,
        Self::Snap,
        Self::Read,
        Self::Find,
        Self::Click,
        Self::Fill,
        Self::Type,
        Self::Key,
        Self::Wait,
        Self::Tabs,
        Self::Shot,
    ];

    /// Resolve a command-line verb name, if recognized.
    #[must_use]
    pub fn named(name: &str) -> Option<Self> {
        match name {
            "nav" => Some(Self::Nav),
            "snap" => Some(Self::Snap),
            "read" => Some(Self::Read),
            "find" => Some(Self::Find),
            "click" => Some(Self::Click),
            "fill" => Some(Self::Fill),
            "type" => Some(Self::Type),
            "key" => Some(Self::Key),
            "wait" => Some(Self::Wait),
            "tabs" => Some(Self::Tabs),
            "shot" => Some(Self::Shot),
            _ => None,
        }
    }

    /// The command-line verb word.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Nav => "nav",
            Self::Snap => "snap",
            Self::Read => "read",
            Self::Find => "find",
            Self::Click => "click",
            Self::Fill => "fill",
            Self::Type => "type",
            Self::Key => "key",
            Self::Wait => "wait",
            Self::Tabs => "tabs",
            Self::Shot => "shot",
        }
    }

    /// The catalog tool name this verb invokes.
    #[must_use]
    pub const fn tool(self) -> &'static str {
        match self {
            Self::Nav => Tool::Navigate.name(),
            Self::Snap => Tool::Inspect.name(),
            Self::Read => Tool::Read.name(),
            Self::Find => Tool::Find.name(),
            Self::Click => Tool::Click.name(),
            Self::Fill => Tool::FillForm.name(),
            Self::Type => Tool::TypeText.name(),
            Self::Key => Tool::PressKey.name(),
            Self::Wait => Tool::Wait.name(),
            Self::Tabs => Tool::Tabs.name(),
            Self::Shot => Tool::Screenshot.name(),
        }
    }
}

/// Whether `name` is one of the 11 top-level browser verbs.
#[must_use]
pub fn is_verb(name: &str) -> bool {
    Verb::named(name).is_some()
}

/// A parsed verb invocation ready to dispatch to the service.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerbCall {
    /// Exact catalog tool name.
    pub tool: &'static str,
    /// Serialized JSON object input for the tool.
    pub input: String,
    /// How to render the output and captured media.
    pub rendering: Rendering,
}

/// Result of parsing a verb invocation: either help text or an executable call.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ParsedVerb {
    /// `--help` or `-h` was requested; exit 0 without starting the service.
    Help(Verb),
    /// A validated verb call ready for execution.
    Call(VerbCall),
}

/// Parse a top-level verb invocation (`arguments[0]` is the verb name).
///
/// # Errors
///
/// Returns a usage error when the verb is unknown, an argument is not valid UTF-8, a flag is
/// unrecognized or missing a value, or required positional arguments are missing.
pub fn parse(arguments: &[OsString]) -> Result<ParsedVerb> {
    let strings = arguments
        .iter()
        .map(|arg| {
            arg.to_str()
                .map(str::to_owned)
                .ok_or_else(|| anyhow!(ARGUMENTS_NOT_UTF8))
        })
        .collect::<Result<Vec<_>>>()?;
    parse_str(&strings)
}

/// Parse UTF-8 verb arguments (`arguments[0]` is the verb name).
fn parse_str(arguments: &[String]) -> Result<ParsedVerb> {
    let Some(verb_name) = arguments.first() else {
        bail!("missing browser verb");
    };
    let verb = Verb::named(verb_name).ok_or_else(|| anyhow!("unknown verb {verb_name}"))?;
    let rest = &arguments[1..];
    if wants_help(rest) {
        return Ok(ParsedVerb::Help(verb));
    }
    let (input, rendering) = match verb {
        Verb::Nav => parse_nav(rest)?,
        Verb::Snap => parse_snap(rest)?,
        Verb::Read => parse_read(rest)?,
        Verb::Find => parse_find(rest)?,
        Verb::Click => parse_click(rest)?,
        Verb::Fill => parse_fill(rest)?,
        Verb::Type => parse_type(rest)?,
        Verb::Key => parse_key(rest)?,
        Verb::Wait => parse_wait(rest)?,
        Verb::Tabs => parse_tabs(rest)?,
        Verb::Shot => parse_shot(rest)?,
    };
    Ok(ParsedVerb::Call(VerbCall {
        tool: verb.tool(),
        input: Value::Object(input).to_string(),
        rendering,
    }))
}

/// True when `--help` or `-h` appears before any `--` end-of-options separator.
fn wants_help(arguments: &[String]) -> bool {
    for argument in arguments {
        if argument == "--" {
            return false;
        }
        if argument == "--help" || argument == "-h" {
            return true;
        }
    }
    false
}

/// Render per-verb `--help` usage text.
#[must_use]
pub fn usage(verb: Verb) -> &'static str {
    match verb {
        Verb::Nav => "\
Usage: ghostlight nav <url> [--new-tab] [--tab <id>] [--no-digest] [--json]

Navigate a tab to an HTTP(S) URL (bare domains default to https://).
Includes an arrival digest of landmarks and primary controls unless --no-digest is passed.

Options:
  --new-tab      Open in a new tab instead of reusing an existing one
  --tab <id>     Target tab handle (tab_...)
  --no-digest    Skip the arrival page digest
  --json         Print the full structured result JSON
  -h, --help     Show this help",
        Verb::Snap => "\
Usage: ghostlight snap [--scope controls|structure|all|document] [--root <target>] [--max-items <n>] [--tab <id>] [--json]

Inspect page controls or structural outline and mint fresh target_ handles.

Options:
  --scope <kind>   controls (default), structure, all, or document
  --root <target>  Subtree root target handle (target_...)
  --max-items <n>  Maximum items to return
  --tab <id>       Target tab handle (tab_...)
  --json           Print the full structured result JSON
  -h, --help       Show this help",
        Verb::Read => "\
Usage: ghostlight read [<target>] [--offset <n>] [--max-chars <n>] [--article] [--tab <id>] [--json]

Read visible page text (or one target element).

Options:
  --offset <n>     Character offset to continue reading
  --max-chars <n>  Maximum characters to return
  --article        Prefer article extraction over full visible page text
  --tab <id>       Target tab handle (tab_...)
  --json           Print the full structured result JSON
  -h, --help       Show this help",
        Verb::Find => "\
Usage: ghostlight find <text> [--root <target>] [--scope any|control|text] [--tab <id>] [--json]

Find controls or text matching <text> and mint fresh target_ handles.

Options:
  --root <target>  Subtree root target handle (target_...)
  --scope <kind>   any (default), control, or text
  --tab <id>       Target tab handle (tab_...)
  --json           Print the full structured result JSON
  -h, --help       Show this help",
        Verb::Click => "\
Usage: ghostlight click <target-or-name> [--role <role>] [--exact] [--no-digest] [--tab <id>] [--json]

Click a target_ handle or a control matched by accessible name.
Includes an arrival digest if the click navigates or opens a dialog unless --no-digest is passed.

Options:
  --role <role>  Semantic role filter (when selecting by name)
  --exact        Require an exact accessible name match (when selecting by name)
  --no-digest    Skip the post-navigation/dialog arrival digest
  --tab <id>     Target tab handle (tab_...)
  --json         Print the full structured result JSON
  -h, --help     Show this help",
        Verb::Fill => "\
Usage: ghostlight fill <field=value>... [--submit <target-or-name>] [--credentials] [--tab <id>] [--json]

Fill one or more form fields (inputs, selects, checkboxes, radios, ARIA comboboxes).
Prefix <field> with target_ to address by handle, otherwise by accessible name.

Options:
  --submit <target-or-name>  Click submit control after filling
  --credentials              Acknowledge explicit user authorization for credential fields
  --tab <id>                 Target tab handle (tab_...)
  --json                     Print the full structured result JSON
  -h, --help                 Show this help",
        Verb::Type => "\
Usage: ghostlight type <target-or-name> <text> [--clear] [--tab <id>] [--json]

Type real keyboard input into a target_ handle or a control matched by accessible name.

Options:
  --clear        Clear existing field contents before typing
  --tab <id>     Target tab handle (tab_...)
  --json         Print the full structured result JSON
  -h, --help     Show this help",
        Verb::Key => "\
Usage: ghostlight key <stroke>... [--target <id>] [--repeat <n>] [--tab <id>] [--json]

Send one key or chord (e.g. Enter, ctrl+a) or a sequence of strokes.

Options:
  --target <id>  Target element handle (target_...)
  --repeat <n>   Repeat the key or stroke sequence
  --tab <id>     Target tab handle (tab_...)
  --json         Print the full structured result JSON
  -h, --help     Show this help",
        Verb::Wait => "\
Usage: ghostlight wait [<text-or-duration>] [--condition <kind>] [--target <id>] [--timeout <ms>] [--tab <id>] [--json]

Wait for a page condition (inferred from arguments when --condition is omitted).

Options:
  --condition <kind>  load_ready, url_contains, text_present, text_absent, target_present,
                      target_absent, visual_settle, selector_present, or duration
  --target <id>       Target element handle (target_...)
  --timeout <ms>      Maximum wait budget in milliseconds
  --tab <id>          Target tab handle (tab_...)
  --json              Print the full structured result JSON
  -h, --help          Show this help",
        Verb::Tabs => "\
Usage: ghostlight tabs [list|focus|close|close-all|wait] [<tab>] [--timeout <ms>] [--no-digest] [--session <name>] [--json]

List this session's tabs, focus or close a tab_ handle, close all tabs in this session,
or wait for the user to hand a tab from the Ghostlight extension popup.

Options:
  --wait-shared     Wait for a human-shared tab (alias for 'ghostlight tabs wait')
  --timeout <ms>    Maximum wait budget in milliseconds (with 'wait' / --wait-shared)
  --no-digest       Skip the arrival page digest when receiving a shared tab
  --session <name>  Isolate tabs and audit attribution under a named user scope
  --json            Print the full structured result JSON
  -h, --help        Show this help",
        Verb::Shot => "\
Usage: ghostlight shot [<output-path>] [--target <id>] [--full-page] [--tab <id>] [--json]

Capture a screenshot of the viewport, a target_ element, or the full page.
Writes ghostlight-shot.jpg when <output-path> and --json are both omitted.

Options:
  --target <id>  Capture only the given target_ element
  --full-page    Capture the entire scrollable document
  --tab <id>     Target tab handle (tab_...)
  --json         Print the full structured result JSON
  -h, --help     Show this help",
    }
}

fn is_target_handle(value: &str) -> bool {
    value.starts_with(HandleKind::Target.prefix())
}

/// Split `--flag=value` or consume `--flag <value>` from `remaining`.
fn take_flag_value(
    argument: &str,
    flag: &str,
    remaining: &mut std::slice::Iter<'_, String>,
) -> Result<Option<String>> {
    if argument == flag {
        let value = remaining
            .next()
            .ok_or_else(|| anyhow!("{flag} needs a value"))?;
        return Ok(Some(value.clone()));
    }
    if let Some(rest) = argument.strip_prefix(flag) {
        if let Some(value) = rest.strip_prefix('=') {
            if value.is_empty() {
                bail!("{flag} needs a non-empty value");
            }
            return Ok(Some(value.to_owned()));
        }
    }
    Ok(None)
}

fn parse_usize(flag: &str, raw: &str) -> Result<usize> {
    raw.parse::<usize>()
        .map_err(|_| anyhow!("{flag} expects a non-negative integer, got `{raw}`"))
}

fn parse_u64(flag: &str, raw: &str) -> Result<u64> {
    raw.parse::<u64>()
        .map_err(|_| anyhow!("{flag} expects a non-negative integer, got `{raw}`"))
}

fn insert_opt(map: &mut Map<String, Value>, key: &str, value: Option<String>) {
    if let Some(value) = value {
        map.insert(key.into(), Value::String(value));
    }
}

/// Shared scan loop over `arguments`, invoking `on_flag` for `--*` options before `--` and
/// collecting positional arguments. `--json` is handled uniformly for every verb.
fn scan_args(
    verb: Verb,
    arguments: &[String],
    mut on_flag: impl FnMut(&str, &mut std::slice::Iter<'_, String>) -> Result<bool>,
) -> Result<(Vec<String>, Rendering)> {
    let mut rendering = Rendering::default();
    let mut positionals = Vec::new();
    let mut after_double_dash = false;
    let mut remaining = arguments.iter();
    while let Some(argument) = remaining.next() {
        if after_double_dash {
            positionals.push(argument.clone());
            continue;
        }
        if argument == "--" {
            after_double_dash = true;
            continue;
        }
        if argument == "--json" {
            rendering.json = true;
            continue;
        }
        if let Some(raw) = take_flag_value(argument, "--session", &mut remaining)? {
            rendering.session = Some(
                crate::provenance::bounded_session_scope(&raw)
                    .ok_or_else(|| anyhow!(crate::cli::INVALID_SESSION_SCOPE))?,
            );
            continue;
        }
        if argument.starts_with("--") {
            if !on_flag(argument, &mut remaining)? {
                bail!("unknown option {argument} for ghostlight {}", verb.as_str());
            }
            continue;
        }
        positionals.push(argument.clone());
    }
    Ok((positionals, rendering))
}

fn single_required<'a>(positionals: &'a [String], what: &str, verb: Verb) -> Result<&'a str> {
    match positionals {
        [only] => Ok(only.as_str()),
        [] => bail!("ghostlight {} requires {what}", verb.as_str()),
        _ => bail!(
            "ghostlight {} takes only one {what}; quote multi-word values",
            verb.as_str()
        ),
    }
}

fn single_optional(positionals: &[String], what: &str, verb: Verb) -> Result<Option<String>> {
    match positionals {
        [] => Ok(None),
        [only] => Ok(Some(only.clone())),
        _ => bail!("ghostlight {} takes at most one {what}", verb.as_str()),
    }
}

fn none_positional(positionals: &[String], verb: Verb) -> Result<()> {
    if !positionals.is_empty() {
        bail!(
            "ghostlight {} takes no positional arguments (got `{}`)",
            verb.as_str(),
            positionals[0]
        );
    }
    Ok(())
}

fn parse_nav(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut new_tab = false;
    let mut no_digest = false;
    let mut tab = None;
    let (positionals, rendering) = scan_args(Verb::Nav, arguments, |arg, rem| {
        if arg == "--new-tab" {
            new_tab = true;
        } else if arg == "--no-digest" {
            no_digest = true;
        } else if let Some(val) = take_flag_value(arg, "--tab", rem)? {
            tab = Some(val);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    let url = single_required(&positionals, "<url>", Verb::Nav)?;
    if new_tab && tab.is_some() {
        bail!("--new-tab and --tab cannot be combined");
    }
    let mut map = Map::new();
    map.insert("url".into(), Value::String(url.to_owned()));
    if new_tab {
        map.insert("new_tab".into(), Value::Bool(true));
    }
    insert_opt(&mut map, "tab", tab);
    if no_digest {
        map.insert("digest".into(), Value::Bool(false));
    }
    Ok((map, rendering))
}

fn parse_snap(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut scope = None;
    let mut root = None;
    let mut max_items = None;
    let mut tab = None;
    let (positionals, rendering) = scan_args(Verb::Snap, arguments, |arg, rem| {
        if let Some(val) = take_flag_value(arg, "--scope", rem)? {
            if !InspectScope::WORDS.contains(&val.as_str()) {
                bail!("--scope must be one of {}", InspectScope::WORDS.join(", "));
            }
            scope = Some(val);
        } else if let Some(val) = take_flag_value(arg, "--root", rem)? {
            root = Some(val);
        } else if let Some(val) = take_flag_value(arg, "--max-items", rem)? {
            max_items = Some(parse_usize("--max-items", &val)?);
        } else if let Some(val) = take_flag_value(arg, "--tab", rem)? {
            tab = Some(val);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    none_positional(&positionals, Verb::Snap)?;
    let mut map = Map::new();
    insert_opt(&mut map, "scope", scope);
    insert_opt(&mut map, "root", root);
    if let Some(max_items) = max_items {
        map.insert("max_items".into(), json!(max_items));
    }
    insert_opt(&mut map, "tab", tab);
    Ok((map, rendering))
}

fn parse_read(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut offset = None;
    let mut max_chars = None;
    let mut article = false;
    let mut tab = None;
    let (positionals, rendering) = scan_args(Verb::Read, arguments, |arg, rem| {
        if arg == "--article" {
            article = true;
        } else if let Some(val) = take_flag_value(arg, "--offset", rem)? {
            offset = Some(parse_usize("--offset", &val)?);
        } else if let Some(val) = take_flag_value(arg, "--max-chars", rem)? {
            max_chars = Some(parse_usize("--max-chars", &val)?);
        } else if let Some(val) = take_flag_value(arg, "--tab", rem)? {
            tab = Some(val);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    let target = single_optional(&positionals, "<target>", Verb::Read)?;
    let mut map = Map::new();
    insert_opt(&mut map, "target", target);
    if let Some(offset) = offset {
        map.insert("offset".into(), json!(offset));
    }
    if let Some(max_chars) = max_chars {
        map.insert("max_chars".into(), json!(max_chars));
    }
    if article {
        map.insert("mode".into(), json!("article"));
    }
    insert_opt(&mut map, "tab", tab);
    Ok((map, rendering))
}

fn parse_find(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut root = None;
    let mut scope = None;
    let mut tab = None;
    let (positionals, rendering) = scan_args(Verb::Find, arguments, |arg, rem| {
        if let Some(val) = take_flag_value(arg, "--root", rem)? {
            root = Some(val);
        } else if let Some(val) = take_flag_value(arg, "--scope", rem)? {
            if !FindScope::WORDS.contains(&val.as_str()) {
                bail!("--scope must be one of {}", FindScope::WORDS.join(", "));
            }
            scope = Some(val);
        } else if let Some(val) = take_flag_value(arg, "--tab", rem)? {
            tab = Some(val);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    let text = single_required(&positionals, "<text>", Verb::Find)?;
    let mut map = Map::new();
    map.insert("text".into(), Value::String(text.to_owned()));
    insert_opt(&mut map, "root", root);
    insert_opt(&mut map, "scope", scope);
    insert_opt(&mut map, "tab", tab);
    Ok((map, rendering))
}

fn parse_click(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut role = None;
    let mut exact = false;
    let mut no_digest = false;
    let mut tab = None;
    let (positionals, rendering) = scan_args(Verb::Click, arguments, |arg, rem| {
        if arg == "--exact" {
            exact = true;
        } else if arg == "--no-digest" {
            no_digest = true;
        } else if let Some(val) = take_flag_value(arg, "--role", rem)? {
            role = Some(val);
        } else if let Some(val) = take_flag_value(arg, "--tab", rem)? {
            tab = Some(val);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    let target_or_name = single_required(&positionals, "<target-or-name>", Verb::Click)?;
    let mut map = Map::new();
    if is_target_handle(target_or_name) {
        if role.is_some() || exact {
            bail!("--role and --exact apply only when clicking by name, not a target_ handle");
        }
        map.insert("target".into(), Value::String(target_or_name.to_owned()));
    } else {
        let mut selector = Map::new();
        selector.insert("name".into(), Value::String(target_or_name.to_owned()));
        insert_opt(&mut selector, "role", role);
        if exact {
            selector.insert("exact".into(), Value::Bool(true));
        }
        map.insert("selector".into(), Value::Object(selector));
    }
    if no_digest {
        map.insert("digest".into(), Value::Bool(false));
    }
    insert_opt(&mut map, "tab", tab);
    Ok((map, rendering))
}

fn parse_fill_value(raw: &str) -> Value {
    match raw {
        "true" => Value::Bool(true),
        "false" => Value::Bool(false),
        other => Value::String(other.to_owned()),
    }
}

fn parse_fill(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut submit = None;
    let mut credentials = false;
    let mut tab = None;
    let (positionals, rendering) = scan_args(Verb::Fill, arguments, |arg, rem| {
        if arg == "--credentials" {
            credentials = true;
        } else if let Some(val) = take_flag_value(arg, "--submit", rem)? {
            submit = Some(val);
        } else if let Some(val) = take_flag_value(arg, "--tab", rem)? {
            tab = Some(val);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    if positionals.is_empty() {
        bail!("ghostlight fill requires at least one <field=value> argument");
    }
    let mut fields = Vec::with_capacity(positionals.len());
    for pair in &positionals {
        let Some((field, raw_value)) = pair.split_once('=') else {
            bail!("each field must be <field=value>; got `{pair}`");
        };
        if field.is_empty() {
            bail!("field name before '=' cannot be empty in `{pair}`");
        }
        let mut entry = Map::new();
        if is_target_handle(field) {
            entry.insert("target".into(), Value::String(field.to_owned()));
        } else {
            entry.insert("selector".into(), json!({ "name": field }));
        }
        entry.insert("value".into(), parse_fill_value(raw_value));
        fields.push(Value::Object(entry));
    }
    let mut map = Map::new();
    map.insert("fields".into(), Value::Array(fields));
    if let Some(submit) = submit {
        if is_target_handle(&submit) {
            map.insert("submit_target".into(), Value::String(submit));
        } else {
            map.insert("submit_selector".into(), json!({ "name": submit }));
        }
    }
    if credentials {
        map.insert("user_authorized_credentials".into(), Value::Bool(true));
    }
    insert_opt(&mut map, "tab", tab);
    Ok((map, rendering))
}

fn parse_type(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut clear = false;
    let mut tab = None;
    let (positionals, rendering) = scan_args(Verb::Type, arguments, |arg, rem| {
        if arg == "--clear" {
            clear = true;
        } else if let Some(val) = take_flag_value(arg, "--tab", rem)? {
            tab = Some(val);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    let [target_or_name, text] = positionals.as_slice() else {
        bail!("ghostlight type requires <target-or-name> and <text>");
    };
    let mut map = Map::new();
    if is_target_handle(target_or_name) {
        map.insert("target".into(), Value::String(target_or_name.clone()));
    } else {
        map.insert("selector".into(), json!({ "name": target_or_name }));
    }
    map.insert("text".into(), Value::String(text.clone()));
    if clear {
        map.insert("clear_first".into(), Value::Bool(true));
    }
    insert_opt(&mut map, "tab", tab);
    Ok((map, rendering))
}

fn parse_key(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut target = None;
    let mut repeat = None;
    let mut tab = None;
    let (positionals, rendering) = scan_args(Verb::Key, arguments, |arg, rem| {
        if let Some(val) = take_flag_value(arg, "--target", rem)? {
            target = Some(val);
        } else if let Some(val) = take_flag_value(arg, "--repeat", rem)? {
            repeat = Some(parse_usize("--repeat", &val)?);
        } else if let Some(val) = take_flag_value(arg, "--tab", rem)? {
            tab = Some(val);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    if positionals.is_empty() {
        bail!("ghostlight key requires at least one <stroke>");
    }
    let mut map = Map::new();
    if positionals.len() == 1 {
        map.insert("key".into(), Value::String(positionals[0].clone()));
    } else {
        map.insert("strokes".into(), json!(positionals));
    }
    insert_opt(&mut map, "target", target);
    if let Some(repeat) = repeat {
        map.insert("repeat".into(), json!(repeat));
    }
    insert_opt(&mut map, "tab", tab);
    Ok((map, rendering))
}

fn parse_wait(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut condition = None;
    let mut target = None;
    let mut timeout = None;
    let mut tab = None;
    let (positionals, rendering) = scan_args(Verb::Wait, arguments, |arg, rem| {
        if let Some(val) = take_flag_value(arg, "--condition", rem)? {
            condition = Some(val);
        } else if let Some(val) = take_flag_value(arg, "--target", rem)? {
            target = Some(val);
        } else if let Some(val) = take_flag_value(arg, "--timeout", rem)? {
            timeout = Some(parse_u64("--timeout", &val)?);
        } else if let Some(val) = take_flag_value(arg, "--tab", rem)? {
            tab = Some(val);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    let text_or_duration = single_optional(&positionals, "<text-or-duration>", Verb::Wait)?;
    let mut map = Map::new();
    if let Some(value) = text_or_duration {
        if condition.as_deref() == Some(WaitCondition::SelectorPresent.as_str()) {
            map.insert("selector".into(), json!({ "name": value }));
        } else {
            map.insert("value".into(), Value::String(value));
        }
    }
    insert_opt(&mut map, "condition", condition);
    insert_opt(&mut map, "target", target);
    if let Some(timeout) = timeout {
        map.insert("timeout_ms".into(), json!(timeout));
    }
    insert_opt(&mut map, "tab", tab);
    Ok((map, rendering))
}

fn parse_tabs(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut wait_shared = false;
    let mut timeout_ms = None;
    let mut no_digest = false;
    let (positionals, rendering) = scan_args(Verb::Tabs, arguments, |arg, rem| {
        if arg == "--wait-shared" {
            wait_shared = true;
        } else if arg == "--no-digest" {
            no_digest = true;
        } else if let Some(val) = take_flag_value(arg, "--timeout", rem)? {
            timeout_ms = Some(parse_u64("--timeout", &val)?);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    let mut map = Map::new();
    let action = match positionals.first().map(String::as_str) {
        None if wait_shared => TabAction::AwaitShared,
        None => TabAction::DEFAULT,
        Some("wait") => TabAction::AwaitShared,
        Some("close-all") => TabAction::CloseAll,
        Some(word) => TabAction::named(word).map_err(|_| {
            anyhow!("unknown tabs action `{word}`; expected list, focus, close, close-all, or wait")
        })?,
    };
    if wait_shared && action != TabAction::AwaitShared {
        bail!(
            "--wait-shared cannot be combined with tabs action `{}`",
            action.as_str()
        );
    }
    map.insert("action".into(), json!(action.as_str()));
    if action.takes_tab() {
        let [_, tab] = positionals.as_slice() else {
            bail!(
                "ghostlight tabs {} requires a <tab> handle",
                action.as_str()
            );
        };
        map.insert("tab".into(), Value::String(tab.clone()));
    } else if positionals.len() > 1 {
        if action == TabAction::AwaitShared {
            bail!("ghostlight tabs wait takes no positional arguments");
        }
        bail!("ghostlight tabs {} takes no <tab> argument", positionals[0]);
    }
    if no_digest && !action.takes_digest() {
        bail!("--no-digest on ghostlight tabs is only valid with `wait` or `--wait-shared`");
    }
    if no_digest {
        map.insert("digest".into(), Value::Bool(false));
    }
    if let Some(timeout_ms) = timeout_ms {
        map.insert("timeout_ms".into(), json!(timeout_ms));
    }
    Ok((map, rendering))
}

fn parse_shot(arguments: &[String]) -> Result<(Map<String, Value>, Rendering)> {
    let mut target = None;
    let mut full_page = false;
    let mut tab = None;
    let (positionals, mut rendering) = scan_args(Verb::Shot, arguments, |arg, rem| {
        if arg == "--full-page" {
            full_page = true;
        } else if let Some(val) = take_flag_value(arg, "--target", rem)? {
            target = Some(val);
        } else if let Some(val) = take_flag_value(arg, "--tab", rem)? {
            tab = Some(val);
        } else {
            return Ok(false);
        }
        Ok(true)
    })?;
    if target.is_some() && full_page {
        bail!("--target and --full-page cannot be combined");
    }
    let output_path = single_optional(&positionals, "<output-path>", Verb::Shot)?;
    rendering.output = match (output_path, rendering.json) {
        (Some(path), _) => Some(PathBuf::from(path)),
        (None, false) => Some(PathBuf::from(DEFAULT_SHOT_OUTPUT)),
        (None, true) => None,
    };
    let mut map = Map::new();
    insert_opt(&mut map, "target", target);
    if full_page {
        map.insert("full_page".into(), Value::Bool(true));
    }
    insert_opt(&mut map, "tab", tab);
    Ok((map, rendering))
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::path::PathBuf;

    use serde_json::{json, Value};

    use super::{parse, usage, ParsedVerb, Verb, VerbCall, DEFAULT_SHOT_OUTPUT};
    use crate::cli::Rendering;
    use crate::language::choices::TabAction;

    fn args(items: &[&str]) -> Vec<OsString> {
        items.iter().map(OsString::from).collect()
    }

    fn call_of(items: &[&str]) -> (VerbCall, Value) {
        match parse(&args(items)).unwrap() {
            ParsedVerb::Call(call) => {
                let parsed: Value = serde_json::from_str(&call.input).unwrap();
                (call, parsed)
            }
            ParsedVerb::Help(verb) => panic!("expected Call, got Help({verb:?})"),
        }
    }

    /// Protects the 11 first-class CLI verbs (ADR-0209 Decision 7): every verb parses its flags
    /// and positional arguments into the exact catalog tool and JSON payload, `shot` defaults its
    /// output path unless `--json` is set without a path, and `--help` / `-h` resolves cleanly
    /// without touching the service.
    #[test]
    fn all_eleven_verbs_and_help_parse_into_expected_tool_calls() {
        // 1. nav
        let (call, input) = call_of(&[
            "nav",
            "https://example.com",
            "--new-tab",
            "--no-digest",
            "--json",
        ]);
        assert_eq!(call.tool, "browser_navigate");
        assert!(call.rendering.json);
        assert_eq!(
            input,
            json!({"url": "https://example.com", "new_tab": true, "digest": false})
        );
        let (_, input) = call_of(&["nav", "example.com", "--tab", "tab_1"]);
        assert_eq!(input, json!({"url": "example.com", "tab": "tab_1"}));
        assert!(parse(&args(&["nav"])).is_err());

        // 2. snap
        let (_, input) = call_of(&[
            "snap",
            "--scope",
            "document",
            "--root",
            "target_a",
            "--max-items",
            "25",
            "--tab=tab_2",
        ]);
        assert_eq!(
            input,
            json!({"scope": "document", "root": "target_a", "max_items": 25, "tab": "tab_2"})
        );
        assert!(parse(&args(&["snap", "--scope", "bogus"])).is_err());

        // 3. read
        let (call, input) = call_of(&[
            "read",
            "target_r1",
            "--offset",
            "100",
            "--max-chars",
            "5000",
            "--article",
            "--tab",
            "tab_3",
        ]);
        assert_eq!(call.tool, "browser_read");
        assert_eq!(
            input,
            json!({"target": "target_r1", "offset": 100, "max_chars": 5000, "mode": "article", "tab": "tab_3"})
        );

        // 4. find
        let (call, input) = call_of(&[
            "find",
            "Submit",
            "--root",
            "target_f0",
            "--scope",
            "control",
            "--tab",
            "tab_4",
        ]);
        assert_eq!(call.tool, "browser_find");
        assert_eq!(
            input,
            json!({"text": "Submit", "root": "target_f0", "scope": "control", "tab": "tab_4"})
        );
        assert!(parse(&args(&["find"])).is_err());

        // 5. click (handle vs selector)
        let (call, input) = call_of(&["click", "target_c1", "--no-digest"]);
        assert_eq!(call.tool, "browser_click");
        assert_eq!(input, json!({"target": "target_c1", "digest": false}));
        let (_, input) = call_of(&["click", "Sign in", "--role", "button", "--exact"]);
        assert_eq!(
            input,
            json!({"selector": {"name": "Sign in", "role": "button", "exact": true}})
        );
        assert!(parse(&args(&["click", "target_c1", "--exact"])).is_err());

        // 6. fill (target_ vs selector, bool vs string, submit target_ vs selector, credentials)
        let (call, input) = call_of(&[
            "fill",
            "target_u1=ada@example.com",
            "Remember me=true",
            "ZIP=02139",
            "--submit",
            "Continue",
            "--credentials",
            "--tab",
            "tab_6",
        ]);
        assert_eq!(call.tool, "browser_fill_form");
        assert_eq!(
            input,
            json!({
                "fields": [
                    {"target": "target_u1", "value": "ada@example.com"},
                    {"selector": {"name": "Remember me"}, "value": true},
                    {"selector": {"name": "ZIP"}, "value": "02139"}
                ],
                "submit_selector": {"name": "Continue"},
                "user_authorized_credentials": true,
                "tab": "tab_6"
            })
        );
        let (_, input) = call_of(&["fill", "Email=", "--submit", "target_sub1"]);
        assert_eq!(
            input,
            json!({
                "fields": [{"selector": {"name": "Email"}, "value": ""}],
                "submit_target": "target_sub1"
            })
        );
        assert!(parse(&args(&["fill", "no_equals"])).is_err());

        // 7. type
        let (call, input) = call_of(&["type", "Search", "ghostlight", "--clear", "--tab", "tab_7"]);
        assert_eq!(call.tool, "browser_type_text");
        assert_eq!(
            input,
            json!({"selector": {"name": "Search"}, "text": "ghostlight", "clear_first": true, "tab": "tab_7"})
        );
        let (_, input) = call_of(&["type", "target_t1", "hello"]);
        assert_eq!(input, json!({"target": "target_t1", "text": "hello"}));
        assert!(parse(&args(&["type", "only_one"])).is_err());

        // 8. key (1 stroke vs multiple strokes)
        let (call, input) = call_of(&["key", "Enter", "--target", "target_k1", "--repeat", "2"]);
        assert_eq!(call.tool, "browser_press_key");
        assert_eq!(
            input,
            json!({"key": "Enter", "target": "target_k1", "repeat": 2})
        );
        let (_, input) = call_of(&["key", "ctrl+a", "Backspace", "--tab", "tab_8"]);
        assert_eq!(
            input,
            json!({"strokes": ["ctrl+a", "Backspace"], "tab": "tab_8"})
        );

        // 9. wait
        let (call, input) = call_of(&[
            "wait",
            "2s",
            "--condition",
            "duration",
            "--timeout",
            "5000",
            "--tab",
            "tab_9",
        ]);
        assert_eq!(call.tool, "browser_wait");
        assert_eq!(
            input,
            json!({"value": "2s", "condition": "duration", "timeout_ms": 5000, "tab": "tab_9"})
        );
        let (_, input) = call_of(&[
            "wait",
            "--target",
            "target_w1",
            "--condition",
            "target_absent",
        ]);
        assert_eq!(
            input,
            json!({"condition": "target_absent", "target": "target_w1"})
        );
        let (_, input) = call_of(&["wait", "Save", "--condition", "selector_present"]);
        assert_eq!(
            input,
            json!({"condition": "selector_present", "selector": {"name": "Save"}})
        );

        // 10. tabs. Every catalog action has the same requirements through the CLI,
        // raw decode and a flow that supplies its local handle.
        for &word in TabAction::WORDS {
            let action = TabAction::named(word).unwrap();
            let mut argv = vec!["tabs", word];
            if action.takes_tab() {
                argv.push("tab_10");
            }
            let (call, fields) = call_of(&argv);
            let direct = crate::language::decode(call.tool, fields.clone()).unwrap();
            let step = crate::language::decode_flow_step(
                call.tool,
                json!({"action":word}),
                Some("tab_10"),
            )
            .unwrap();
            assert_eq!(direct, step.operation, "{word}");
            let variant = crate::language::capability_map::variants(call.tool)
                .find(|v| v.variant == Some(word))
                .expect("every action has requirements");
            assert_eq!(
                crate::language::capability_map::requirements(&direct),
                variant.requirements
            );
            let mut with_digest = fields;
            with_digest["digest"] = json!(false);
            argv.push("--no-digest");
            assert_eq!(parse(&args(&argv)).is_ok(), action.takes_digest());
            assert_eq!(
                crate::language::decode(call.tool, with_digest).is_ok(),
                action.takes_digest()
            );
        }

        let (call, input) = call_of(&["tabs", "--session", "pr_check"]);
        assert_eq!(call.tool, "browser_tabs");
        assert_eq!(call.rendering.session.as_deref(), Some("pr_check"));
        assert_eq!(input, json!({"action": "list"}));
        let (_, input) = call_of(&["tabs", "focus", "tab_10", "--json"]);
        assert_eq!(input, json!({"action": "focus", "tab": "tab_10"}));
        let (_, input) = call_of(&["tabs", "close-all"]);
        assert_eq!(input, json!({"action": "close_all"}));
        let (_, input) = call_of(&["tabs", "wait", "--timeout", "15000", "--no-digest"]);
        assert_eq!(
            input,
            json!({"action": "await_shared", "timeout_ms": 15000, "digest": false})
        );
        let (_, input) = call_of(&["tabs", "--wait-shared"]);
        assert_eq!(input, json!({"action": "await_shared"}));
        assert!(parse(&args(&["tabs", "close"])).is_err());
        assert!(parse(&args(&["tabs", "--session", "bad scope!"])).is_err());

        // 11. shot (default output path vs explicit vs --json)
        let (call, input) = call_of(&["shot", "--full-page", "--tab", "tab_11"]);
        assert_eq!(call.tool, "browser_screenshot");
        assert_eq!(input, json!({"full_page": true, "tab": "tab_11"}));
        assert_eq!(
            call.rendering,
            Rendering {
                json: false,
                output: Some(PathBuf::from(DEFAULT_SHOT_OUTPUT)),
                session: None,
            }
        );
        let (call, _) = call_of(&["shot", "--json"]);
        assert_eq!(
            call.rendering,
            Rendering {
                json: true,
                output: None,
                session: None,
            }
        );
        let (call, input) = call_of(&["shot", "out.jpg", "--target", "target_s1"]);
        assert_eq!(input, json!({"target": "target_s1"}));
        assert_eq!(
            call.rendering,
            Rendering {
                json: false,
                output: Some(PathBuf::from("out.jpg")),
                session: None,
            }
        );
        assert!(parse(&args(&["shot", "--target", "target_s1", "--full-page"])).is_err());

        // --help / -h for all 11 verbs
        for verb in Verb::ALL {
            assert_eq!(
                parse(&args(&[verb.as_str(), "--help"])).unwrap(),
                ParsedVerb::Help(verb)
            );
            assert_eq!(
                parse(&args(&[verb.as_str(), "-h"])).unwrap(),
                ParsedVerb::Help(verb)
            );
            let help = usage(verb);
            assert!(help.contains(&format!("ghostlight {}", verb.as_str())));
            assert!(help.is_ascii());
        }
    }
}
