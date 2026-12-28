//! Text for composed results, applied handles and recovery. The caller supplies the
//! same typed values as the structured result, including its omission decisions.

use std::fmt::Write as _;

use super::field_problem::{OfferedOption, RejectedField};
use super::text::{one_line, quote_one_line};
use crate::ops::result::{stored_name, Effect, Status, UnexecutedStatus};
use crate::ops::CandidateItem;

/// A handle is present only when the corresponding action facts are returned.
pub(crate) enum Handle {
    Target(String),
    View(String),
}

impl Handle {
    pub(crate) fn render(&self, summary: &str) -> String {
        match self {
            Self::Target(id) if !id.is_empty() && !summary.contains(id.as_str()) => {
                format!("Target: {id}")
            }
            Self::View(id) if !id.is_empty() => format!("View: {id}"),
            _ => String::new(),
        }
    }
}

/// A step's summary is visible only while its child envelope fits in the flow.
pub(crate) enum FlowStep<'a> {
    Completed(Status, Effect, Option<&'a str>),
    Unexecuted(UnexecutedStatus, Option<&'a str>),
}

impl FlowStep<'_> {
    pub(crate) fn render(self, id: &str) -> String {
        let (status, effect, detail) = match self {
            Self::Completed(status, effect, summary) => (status.stored_name(), effect, summary),
            Self::Unexecuted(status, error) => (status.stored_name(), Effect::None, error),
        };
        let mut line = format!("- [{id}] {status} ({})", effect.stored_name());
        if let Some(detail) = detail.filter(|s| !s.is_empty()) {
            let _ = write!(line, " -- {}", one_line(detail));
        }
        line
    }
}

pub(crate) fn field_problems(fields: &[RejectedField]) -> String {
    let mut lines = Vec::with_capacity(fields.len());
    for field in fields {
        let (target, problem) = field.digest_fields();
        let mut line = if target.is_empty() {
            format!("- [field {}] ", problem.field)
        } else {
            format!("- [{target}] ")
        };
        line.push_str(&stored_name(problem.kind));
        let mut meta = Vec::new();
        if let Some(expected) = problem.expected.as_deref().filter(|s| !s.is_empty()) {
            meta.push(format!("expected: {}", one_line(expected)));
        }
        if let Some(route) = problem.route {
            meta.push(format!("route: {}", stored_name(route)));
        }
        if let Some(now) = problem.now.as_deref().filter(|s| !s.is_empty()) {
            meta.push(format!("now: {}", quote_one_line(now)));
        }
        if let Some(group) = problem.group.as_deref().filter(|s| !s.is_empty()) {
            meta.push(format!("group: {}", one_line(group)));
        }
        if !problem.options.is_empty() {
            let options = format_options(&problem.options, problem.options_total);
            if !options.is_empty() {
                meta.push(format!("options: {options}"));
            }
        }
        if !meta.is_empty() {
            let _ = write!(line, " ({})", meta.join(", "));
        }
        lines.push(line);
    }
    lines.join("\n")
}

pub(crate) fn append_candidates(text: &mut String, candidates: &[CandidateItem]) {
    for candidate in candidates {
        if !text.is_empty() {
            text.push('\n');
        }
        let role = if candidate.role.is_empty() {
            "control"
        } else {
            &candidate.role
        };
        let _ = write!(text, "- [{}] {role}", candidate.target);
        if let Some(name) = &candidate.name {
            let _ = write!(text, " {}", quote_one_line(name));
        }
        let mut meta = Vec::new();
        if let Some(context) = &candidate.context {
            meta.push(format!("context: {}", one_line(context)));
        }
        if let Some(nth) = candidate.nth {
            meta.push(format!("nth: {nth}"));
        }
        if !meta.is_empty() {
            let _ = write!(text, " ({})", meta.join(", "));
        }
    }
}

pub(super) fn format_options(options: &[OfferedOption], total: Option<usize>) -> String {
    let mut parts = Vec::new();
    collect_option_labels(options, &mut parts);
    let mut joined = parts.join(", ");
    if let Some(total_count) = total.filter(|&n| n > parts.len()) {
        if !joined.is_empty() {
            joined.push_str(", ");
        }
        let _ = write!(joined, "... ({total_count} total)");
    }
    joined
}

fn collect_option_labels(options: &[OfferedOption], out: &mut Vec<String>) {
    for entry in options {
        match entry {
            OfferedOption::Text(text) => out.push(quote_one_line(text)),
            OfferedOption::Group { options, .. } => collect_option_labels(options, out),
            OfferedOption::Entry { text, disabled, .. } => {
                let mut label = quote_one_line(text);
                if *disabled {
                    label.push_str(" [disabled]");
                }
                out.push(label);
            }
        }
    }
}
