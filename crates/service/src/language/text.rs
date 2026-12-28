//! Projections for text-only clients, formed from the same authorized, bounded
//! values as the structured facts, before serialization.

use std::fmt::Write as _;

use crate::authority::effective::{CapabilityLine, CapabilityState};
use crate::chromium::DiagnosticEntry;
use crate::ops::{BrowserChoiceFact, ListedTabFact};

pub(super) fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(super) fn quote_one_line(text: &str) -> String {
    serde_json::to_string(&one_line(text)).expect("a string serializes")
}

pub(crate) fn read(text: &str, offset: Option<usize>, total: Option<usize>) -> String {
    if offset.is_none() && total.is_none() {
        return text.to_owned();
    }
    let start = offset.unwrap_or_default();
    let end = start.saturating_add(text.chars().count());
    let mut digest = match total {
        Some(total) => format!("[chars {start}..{end} of {total}]"),
        None => format!("[chars {start}..{end}]"),
    };
    if !text.is_empty() {
        digest.push('\n');
        digest.push_str(text);
    }
    digest
}

pub(crate) fn tabs(tabs: &[ListedTabFact], browsers: &[BrowserChoiceFact]) -> String {
    let mut lines = Vec::new();
    for entry in tabs {
        let (handle, title, location) = match entry {
            ListedTabFact::Readable {
                tab, title, url, ..
            } => (tab, one_line(title), url.as_str()),
            ListedTabFact::Withheld { tab, host, .. } => {
                (tab, String::new(), host.as_deref().unwrap_or_default())
            }
        };
        if let Some(line) = tab_line(handle, &title, location) {
            lines.push(line);
        }
    }
    if tabs.is_empty() {
        for choice in browsers.iter().filter(|choice| !choice.browser.is_empty()) {
            let name = one_line(&choice.name);
            let attendance = if choice.attended {
                "attended"
            } else {
                "unattended"
            };
            let mut line = format!("- [{}]", choice.browser);
            if !name.is_empty() {
                let _ = write!(line, " {name}");
            }
            let _ = write!(line, " ({attendance})");
            lines.push(line);
        }
    }
    lines.join("\n")
}

pub(crate) fn candidate_tabs(tabs: &[crate::session::SelectedTab]) -> String {
    tabs.iter()
        .filter_map(|tab| tab_line(tab.handle.as_str(), &one_line(&tab.title), &tab.url))
        .collect::<Vec<_>>()
        .join("\n")
}

fn tab_line(handle: &str, title: &str, location: &str) -> Option<String> {
    if handle.is_empty() {
        return None;
    }
    let mut line = format!("- [{handle}]");
    if !title.is_empty() {
        let _ = write!(line, " {title}");
    }
    if !location.is_empty() {
        let _ = write!(line, " ({location})");
    }
    Some(line)
}

pub(crate) fn screenshot(view: &str, width: u32, height: u32, image: Option<&str>) -> String {
    if view.is_empty() {
        return String::new();
    }
    let mut line = format!("View: {view} ({width}x{height})");
    if let Some(image) = image.filter(|id| !id.is_empty()) {
        let _ = write!(line, ", Image: {image}");
    }
    line
}

pub(crate) fn policy(capabilities: &[CapabilityLine], ceilings: &[String]) -> String {
    let mut lines = Vec::new();
    for entry in capabilities {
        let state = match entry.state {
            CapabilityState::Unavailable => "unavailable",
            CapabilityState::SomeAllowed => "some_allowed",
            CapabilityState::SomeBlocked => "some_blocked",
            CapabilityState::Available => "available",
        };
        let mut line = format!("- {} ({state})", entry.capability.as_str());
        if !entry.detail.is_empty() {
            let _ = write!(line, ": {}", one_line(&entry.detail));
        }
        lines.push(line);
    }
    for ceiling in ceilings.iter().filter(|s| !s.is_empty()) {
        lines.push(format!("- ceiling: {}", one_line(ceiling)));
    }
    lines.join("\n")
}

pub(crate) fn diagnostics(entries: &[DiagnosticEntry]) -> String {
    entries
        .iter()
        .map(diagnostic)
        .collect::<Vec<_>>()
        .join("\n")
}

fn diagnostic(entry: &DiagnosticEntry) -> String {
    match entry {
        DiagnosticEntry::Console {
            level, text, url, ..
        } => {
            let level = if level.is_empty() { "unknown" } else { level };
            let mut line = format!("- [console/{level}]");
            if !text.is_empty() {
                let _ = write!(line, " {}", one_line(text));
                if !url.is_empty() && !text.contains(url) {
                    let _ = write!(line, " ({url})");
                }
            } else if !url.is_empty() {
                let _ = write!(line, " {url}");
            }
            line
        }
        DiagnosticEntry::Network {
            method,
            url,
            status,
            failure,
            body_preview,
            ..
        } => {
            let failure = failure.as_deref().filter(|s| !s.is_empty());
            let label = status
                .map(|code| code.to_string())
                .unwrap_or_else(|| failure.unwrap_or("unknown").to_owned());
            let mut line = format!("- [network/{label}]");
            if !method.is_empty() {
                let _ = write!(line, " {method}");
            }
            if !url.is_empty() {
                let _ = write!(line, " {url}");
            }
            if status.is_some() && !method.is_empty() && !url.is_empty() {
                if let Some(reason) = failure {
                    let _ = write!(line, " ({reason})");
                }
            }
            if let Some(body) = body_preview.as_deref().filter(|s| !s.is_empty()) {
                let _ = write!(line, " -- {}", one_line(body));
            }
            line
        }
    }
}
