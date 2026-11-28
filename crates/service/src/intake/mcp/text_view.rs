//! Compact, pure-ASCII text digest of model-essential `facts` for MCP `TextContent` rendering.
//!
//! MCP clients negotiated at `2025-06-18` or later receive the lean JSON envelope in
//! `structuredContent`, yet hosts without `outputSchema` may surface only `content[0].text` to the
//! model (ADR-0209 Decision 4). This module renders a concise, token-dense digest of `facts` when
//! `facts` carries handles, page text, listings, diagnostics, steps, or refusal details that the
//! summary alone does not convey, and returns an empty string when the summary already states
//! everything.

use std::fmt::Write as _;

use serde_json::{Map, Value};

/// Maximum number of lines emitted for a document tree outline.
const TREE_MAX_LINES: usize = 120;

/// Render a concise, pure-ASCII digest of model-essential `facts` from a lean result envelope.
///
/// Returns an empty string when `facts` is absent or carries nothing beyond `summary`.
pub(super) fn render_facts_digest(envelope: &Value) -> String {
    let Some(facts) = envelope.get("facts").and_then(Value::as_object) else {
        return String::new();
    };
    let summary = envelope
        .get("summary")
        .and_then(Value::as_str)
        .unwrap_or("");
    let mut lines = Vec::new();

    push_tabs_and_browsers(facts, &mut lines);
    push_read_text(facts, &mut lines);
    push_arrival_digest(facts, &mut lines);
    push_target_items(facts, &mut lines);
    push_tree(facts, &mut lines);
    push_policy(facts, &mut lines);
    push_diagnostics(facts, &mut lines);
    push_flow_steps(facts, &mut lines);
    push_single_target(facts, summary, &mut lines);
    push_screenshot_view(facts, &mut lines);
    push_refusal_details(facts, &mut lines);

    lines.join("\n")
}

fn push_tabs_and_browsers(facts: &Map<String, Value>, lines: &mut Vec<String>) {
    let Some(tabs) = facts.get("tabs").and_then(Value::as_array) else {
        return;
    };
    for tab in tabs {
        let handle = tab.get("tab").and_then(Value::as_str).unwrap_or("");
        if handle.is_empty() {
            continue;
        }
        let title = tab
            .get("title")
            .and_then(Value::as_str)
            .map(one_line)
            .unwrap_or_default();
        let location = tab
            .get("url")
            .or_else(|| tab.get("host"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let line = match (title.is_empty(), location.is_empty()) {
            (false, false) => format!("- [{handle}] {title} ({location})"),
            (true, false) => format!("- [{handle}] ({location})"),
            (false, true) => format!("- [{handle}] {title}"),
            (true, true) => format!("- [{handle}]"),
        };
        lines.push(line);
    }
    if !tabs.is_empty() {
        return;
    }
    let Some(browsers) = facts.get("browsers").and_then(Value::as_array) else {
        return;
    };
    for browser in browsers {
        let id = browser.get("browser").and_then(Value::as_str).unwrap_or("");
        if id.is_empty() {
            continue;
        }
        let name = browser
            .get("name")
            .and_then(Value::as_str)
            .map(one_line)
            .unwrap_or_default();
        let attendance = match browser.get("attended").and_then(Value::as_bool) {
            Some(true) => " (attended)",
            Some(false) => " (unattended)",
            None => "",
        };
        if name.is_empty() {
            lines.push(format!("- [{id}]{attendance}"));
        } else {
            lines.push(format!("- [{id}] {name}{attendance}"));
        }
    }
}

fn push_read_text(facts: &Map<String, Value>, lines: &mut Vec<String>) {
    let Some(text) = facts.get("text").and_then(Value::as_str) else {
        return;
    };
    let offset = facts.get("offset").and_then(Value::as_u64);
    let total = facts.get("total_chars").and_then(Value::as_u64);
    if offset.is_some() || total.is_some() {
        let start = offset.unwrap_or(0);
        let len = u64::try_from(text.chars().count()).unwrap_or(u64::MAX);
        let end = start.saturating_add(len);
        match total {
            Some(total_chars) => lines.push(format!("[chars {start}..{end} of {total_chars}]")),
            None => lines.push(format!("[chars {start}..{end}]")),
        }
    }
    if !text.is_empty() {
        lines.push(text.to_owned());
    }
}

fn push_arrival_digest(facts: &Map<String, Value>, lines: &mut Vec<String>) {
    let Some(controls) = facts
        .get("digest")
        .and_then(|digest| digest.get("controls"))
        .and_then(Value::as_array)
        .filter(|controls| !controls.is_empty())
    else {
        return;
    };
    lines.push("Controls on page:".to_owned());
    for control in controls {
        let mut line = String::from("- ");
        if let Some(target) = non_empty_str(control, "target") {
            let _ = write!(line, "[{target}] ");
        }
        let role = non_empty_str(control, "role").unwrap_or("control");
        line.push_str(role);
        if let Some(name) = non_empty_str(control, "name") {
            line.push(' ');
            line.push_str(&quote_one_line(name));
        }
        if let Some(value) = control.get("value").filter(|v| !v.is_null()) {
            let _ = write!(line, " = {value}");
        }
        lines.push(line);
    }
}

fn push_target_items(facts: &Map<String, Value>, lines: &mut Vec<String>) {
    for key in ["items", "matches"] {
        let Some(entries) = facts.get(key).and_then(Value::as_array) else {
            continue;
        };
        for item in entries {
            let mut line = String::from("- ");
            if let Some(target) = non_empty_str(item, "target") {
                let _ = write!(line, "[{target}] ");
            }
            let role = non_empty_str(item, "role").unwrap_or("control");
            line.push_str(role);
            if let Some(name) = item.get("name").and_then(Value::as_str) {
                line.push(' ');
                line.push_str(&quote_one_line(name));
            }
            if let Some(value) = item.get("value").filter(|v| !v.is_null()) {
                let _ = write!(line, " = {value}");
            }
            let meta = item_metadata(item);
            if !meta.is_empty() {
                let _ = write!(line, " ({})", meta.join(", "));
            }
            lines.push(line);
        }
    }
}

fn item_metadata(item: &Value) -> Vec<String> {
    let mut meta = Vec::new();
    if let Some(input_type) =
        non_empty_str(item, "type").or_else(|| non_empty_str(item, "input_type"))
    {
        meta.push(format!("type: {input_type}"));
    }
    if let Some(states) = item.get("state").and_then(Value::as_array) {
        let joined: Vec<&str> = states.iter().filter_map(Value::as_str).collect();
        if !joined.is_empty() {
            meta.push(format!("state: {}", joined.join(", ")));
        }
    }
    if let Some(options) = item
        .get("options")
        .and_then(Value::as_array)
        .filter(|opts| !opts.is_empty())
    {
        let formatted = format_options(options, item.get("options_total").and_then(Value::as_u64));
        if !formatted.is_empty() {
            meta.push(format!("options: {formatted}"));
        }
    }
    if let Some(group) = non_empty_str(item, "group") {
        meta.push(format!("group: {}", one_line(group)));
    }
    if let Some(context) = non_empty_str(item, "context") {
        meta.push(format!("context: {}", one_line(context)));
    }
    if let Some(nth) = item.get("nth").and_then(Value::as_u64) {
        meta.push(format!("nth: {nth}"));
    }
    if let Some(area) = non_empty_str(item, "area") {
        meta.push(format!("area: {area}"));
    }
    if item.get("credential_class").and_then(Value::as_bool) == Some(true) {
        meta.push("credential: true".to_owned());
    }
    if let Some(hint) = non_empty_str(item, "hint") {
        meta.push(format!("hint: {}", one_line(hint)));
    }
    if let Some(error) = non_empty_str(item, "error") {
        meta.push(format!("error: {}", one_line(error)));
    }
    meta
}

fn push_tree(facts: &Map<String, Value>, lines: &mut Vec<String>) {
    let Some(tree) = facts.get("tree").filter(|v| v.is_object()) else {
        return;
    };
    let mut tree_lines = Vec::new();
    collect_tree_lines(tree, 0, &mut tree_lines);
    lines.extend(tree_lines);
}

fn collect_tree_lines(node: &Value, depth: usize, out: &mut Vec<String>) {
    if out.len() >= TREE_MAX_LINES || !node.is_object() {
        return;
    }
    let kind = non_empty_str(node, "kind").unwrap_or("node");
    let indent = "  ".repeat(depth);
    let line = match non_empty_str(node, "label") {
        Some(label) => format!("{indent}{kind} {}", quote_one_line(label)),
        None => format!("{indent}{kind}"),
    };
    out.push(line);
    if let Some(children) = node.get("children").and_then(Value::as_array) {
        for child in children {
            if out.len() >= TREE_MAX_LINES {
                break;
            }
            collect_tree_lines(child, depth + 1, out);
        }
    }
}

fn push_policy(facts: &Map<String, Value>, lines: &mut Vec<String>) {
    if let Some(capabilities) = facts.get("capabilities").and_then(Value::as_array) {
        for entry in capabilities {
            let cap = non_empty_str(entry, "capability")
                .or_else(|| non_empty_str(entry, "label"))
                .unwrap_or("capability");
            let state = non_empty_str(entry, "state");
            let detail = non_empty_str(entry, "detail").map(one_line);
            let line = match (state, detail) {
                (Some(state), Some(detail)) => format!("- {cap} ({state}): {detail}"),
                (Some(state), None) => format!("- {cap} ({state})"),
                (None, Some(detail)) => format!("- {cap}: {detail}"),
                (None, None) => format!("- {cap}"),
            };
            lines.push(line);
        }
    }
    if let Some(ceilings) = facts.get("ceilings").and_then(Value::as_array) {
        for ceiling in ceilings {
            if let Some(text) = ceiling.as_str().filter(|s| !s.is_empty()) {
                lines.push(format!("- ceiling: {}", one_line(text)));
            }
        }
    }
}

fn push_diagnostics(facts: &Map<String, Value>, lines: &mut Vec<String>) {
    let Some(entries) = facts.get("entries").and_then(Value::as_array) else {
        return;
    };
    for entry in entries {
        let source = non_empty_str(entry, "entry")
            .or_else(|| non_empty_str(entry, "source"))
            .unwrap_or("diagnostic");
        let level_or_status = non_empty_str(entry, "level")
            .map(str::to_owned)
            .or_else(|| {
                entry
                    .get("status")
                    .and_then(Value::as_u64)
                    .map(|status| status.to_string())
            })
            .or_else(|| non_empty_str(entry, "failure").map(str::to_owned))
            .unwrap_or_else(|| "unknown".to_owned());
        let text = non_empty_str(entry, "text");
        let method = non_empty_str(entry, "method");
        let url = non_empty_str(entry, "url");
        let detail = match (text, method, url) {
            (Some(text), _, Some(url)) if !text.contains(url) => {
                format!("{} ({url})", one_line(text))
            }
            (Some(text), _, _) => one_line(text),
            (None, Some(method), Some(url)) => {
                if entry.get("status").is_some() {
                    if let Some(failure) = non_empty_str(entry, "failure") {
                        format!("{method} {url} ({failure})")
                    } else {
                        format!("{method} {url}")
                    }
                } else {
                    format!("{method} {url}")
                }
            }
            (None, _, Some(url)) => url.to_owned(),
            (None, Some(method), None) => method.to_owned(),
            (None, None, None) => String::new(),
        };
        let body_preview = non_empty_str(entry, "body_preview").map(one_line);
        let mut line = if detail.is_empty() {
            format!("- [{source}/{level_or_status}]")
        } else {
            format!("- [{source}/{level_or_status}] {detail}")
        };
        if let Some(body) = body_preview {
            let _ = write!(line, " -- {body}");
        }
        lines.push(line);
    }
}

fn push_flow_steps(facts: &Map<String, Value>, lines: &mut Vec<String>) {
    let Some(steps) = facts.get("steps").and_then(Value::as_array) else {
        return;
    };
    for row in steps {
        let id_or_step = non_empty_str(row, "id")
            .map(str::to_owned)
            .or_else(|| {
                row.get("step")
                    .or_else(|| row.get("position"))
                    .and_then(Value::as_u64)
                    .map(|n| n.to_string())
            })
            .unwrap_or_else(|| "?".to_owned());
        let tool = non_empty_str(row, "tool");
        let status = non_empty_str(row, "status").unwrap_or("unknown");
        let effect = non_empty_str(row, "effect");
        let step_summary = row
            .pointer("/result/summary")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .or_else(|| non_empty_str(row, "error"));
        let mut line = format!("- [{id_or_step}] ");
        if let Some(tool) = tool {
            let _ = write!(line, "{tool}: ");
        }
        line.push_str(status);
        if let Some(effect) = effect {
            let _ = write!(line, " ({effect})");
        }
        if let Some(summary) = step_summary {
            let _ = write!(line, " -- {}", one_line(summary));
        }
        lines.push(line);
    }
}

fn push_single_target(facts: &Map<String, Value>, summary: &str, lines: &mut Vec<String>) {
    if let Some(target) = facts
        .get("target")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && !summary.contains(*s))
    {
        lines.push(format!("Target: {target}"));
    }
}

fn push_screenshot_view(facts: &Map<String, Value>, lines: &mut Vec<String>) {
    let Some(view) = facts
        .get("view")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    else {
        return;
    };
    let mut line = format!("View: {view}");
    if let (Some(width), Some(height)) = (
        facts.get("width").and_then(Value::as_u64),
        facts.get("height").and_then(Value::as_u64),
    ) {
        let _ = write!(line, " ({width}x{height})");
    }
    if let Some(image) = facts
        .get("image")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        let _ = write!(line, ", Image: {image}");
    }
    lines.push(line);
}

fn push_refusal_details(facts: &Map<String, Value>, lines: &mut Vec<String>) {
    for key in ["problems", "reverted"] {
        let Some(problems) = facts.get(key).and_then(Value::as_array) else {
            continue;
        };
        for problem in problems {
            let mut line = String::from("- ");
            if let Some(target) = non_empty_str(problem, "target") {
                let _ = write!(line, "[{target}] ");
            } else if let Some(field) = problem.get("field").and_then(Value::as_u64) {
                let _ = write!(line, "[field {field}] ");
            }
            let kind = non_empty_str(problem, "problem").unwrap_or("invalid");
            line.push_str(kind);
            let mut meta = Vec::new();
            if let Some(expected) = non_empty_str(problem, "expected") {
                meta.push(format!("expected: {}", one_line(expected)));
            }
            if let Some(route) = non_empty_str(problem, "route") {
                meta.push(format!("route: {route}"));
            }
            if let Some(now) = non_empty_str(problem, "now") {
                meta.push(format!("now: {}", quote_one_line(now)));
            }
            if let Some(group) = non_empty_str(problem, "group") {
                meta.push(format!("group: {}", one_line(group)));
            }
            if let Some(options) = problem
                .get("options")
                .and_then(Value::as_array)
                .filter(|opts| !opts.is_empty())
            {
                let formatted = format_options(
                    options,
                    problem.get("options_total").and_then(Value::as_u64),
                );
                if !formatted.is_empty() {
                    meta.push(format!("options: {formatted}"));
                }
            }
            if !meta.is_empty() {
                let _ = write!(line, " ({})", meta.join(", "));
            }
            lines.push(line);
        }
    }
    if let Some(candidates) = facts
        .get("recovery_candidates")
        .or_else(|| facts.get("candidates"))
        .and_then(Value::as_array)
    {
        for candidate in candidates {
            let mut line = String::from("- ");
            if let Some(target) = non_empty_str(candidate, "target") {
                let _ = write!(line, "[{target}] ");
            }
            let role = non_empty_str(candidate, "role").unwrap_or("control");
            line.push_str(role);
            if let Some(name) = candidate.get("name").and_then(Value::as_str) {
                line.push(' ');
                line.push_str(&quote_one_line(name));
            }
            let mut meta = Vec::new();
            if let Some(context) = non_empty_str(candidate, "context") {
                meta.push(format!("context: {}", one_line(context)));
            }
            if let Some(nth) = candidate.get("nth").and_then(Value::as_u64) {
                meta.push(format!("nth: {nth}"));
            }
            if !meta.is_empty() {
                let _ = write!(line, " ({})", meta.join(", "));
            }
            lines.push(line);
        }
    }
}

fn non_empty_str<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn quote_one_line(text: &str) -> String {
    let collapsed = one_line(text);
    serde_json::to_string(&collapsed).unwrap_or_else(|_| "\"\"".to_owned())
}

fn format_options(options: &[Value], total: Option<u64>) -> String {
    let mut parts = Vec::new();
    collect_option_labels(options, &mut parts);
    let shown = parts.len();
    let mut joined = parts.join(", ");
    if let Some(total_count) = total.filter(|&n| usize::try_from(n).unwrap_or(usize::MAX) > shown) {
        if !joined.is_empty() {
            joined.push_str(", ");
        }
        let _ = write!(joined, "... ({total_count} total)");
    }
    joined
}

fn collect_option_labels(options: &[Value], out: &mut Vec<String>) {
    for entry in options {
        if let Some(text) = entry.as_str() {
            out.push(quote_one_line(text));
        } else if let Some(group_options) = entry.get("options").and_then(Value::as_array) {
            collect_option_labels(group_options, out);
        } else if let Some(text) = entry.get("text").and_then(Value::as_str) {
            let mut label = quote_one_line(text);
            if entry.get("disabled") == Some(&Value::Bool(true)) {
                label.push_str(" [disabled]");
            }
            out.push(label);
        }
    }
}
