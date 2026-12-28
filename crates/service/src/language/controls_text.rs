//! Text-only projections of checked controls and document outlines.

use super::text::{one_line, quote_one_line};
use super::text_view::format_options;
use crate::ops::{ArrivalDigest, ControlItem, OutlineNode};
use serde_json::Value;
use std::fmt::Write as _;

const TREE_MAX_LINES: usize = 120;

fn control(target: &str, role: &str, name: Option<&str>, value: Option<&Value>) -> String {
    let role = if role.is_empty() { "control" } else { role };
    let mut line = format!("- [{target}] {role}");
    if let Some(name) = name {
        let _ = write!(line, " {}", quote_one_line(name));
    }
    if let Some(value) = value.filter(|v| !v.is_null()) {
        let _ = write!(line, " = {value}");
    }
    line
}

pub(crate) fn arrival(digest: Option<&ArrivalDigest>) -> String {
    let Some(digest) = digest.filter(|d| !d.controls.is_empty()) else {
        return String::new();
    };
    let mut text = String::from("Controls on page:");
    for item in &digest.controls {
        text.push('\n');
        text.push_str(&control(
            &item.target,
            &item.role,
            (!item.name.is_empty()).then_some(item.name.as_str()),
            item.value.as_ref(),
        ));
    }
    text
}

pub(crate) fn controls(items: &[ControlItem]) -> String {
    let mut lines = Vec::with_capacity(items.len());
    for item in items {
        let mut line = control(
            &item.target,
            &item.role,
            Some(&item.name),
            item.value.as_ref(),
        );
        let mut meta = Vec::new();
        if let Some(kind) = &item.input_type {
            meta.push(format!("type: {kind}"));
        }
        if !item.state.is_empty() {
            meta.push(format!("state: {}", item.state.join(", ")));
        }
        if let Some(options) = item.options.as_ref().filter(|opts| !opts.is_empty()) {
            let rendered = format_options(options, item.options_total);
            if !rendered.is_empty() {
                meta.push(format!("options: {rendered}"));
            }
        }
        for (label, value) in [("group", &item.group), ("context", &item.context)] {
            if let Some(value) = value {
                meta.push(format!("{label}: {}", one_line(value)));
            }
        }
        if let Some(nth) = item.nth {
            meta.push(format!("nth: {nth}"));
        }
        if let Some(area) = item.area {
            meta.push(format!("area: {area}"));
        }
        if item.credential_class {
            meta.push("credential: true".into());
        }
        for (label, value) in [("hint", &item.hint), ("error", &item.error)] {
            if let Some(value) = value {
                meta.push(format!("{label}: {}", one_line(value)));
            }
        }
        if !meta.is_empty() {
            let _ = write!(line, " ({})", meta.join(", "));
        }
        lines.push(line);
    }
    lines.join("\n")
}

pub(crate) fn outline(tree: Option<&OutlineNode>) -> String {
    fn walk(node: &OutlineNode, depth: usize, out: &mut Vec<String>) {
        let mut line = format!("{}{}", "  ".repeat(depth), node.kind.as_str());
        if !node.label.is_empty() {
            let _ = write!(line, " {}", quote_one_line(&node.label));
        }
        out.push(line);
        for child in &node.children {
            if out.len() >= TREE_MAX_LINES {
                break;
            }
            walk(child, depth + 1, out);
        }
    }
    let mut lines = Vec::new();
    if let Some(root) = tree {
        walk(root, 0, &mut lines);
    }
    lines.join("\n")
}
