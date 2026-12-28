//! `ghostlight deployment install` on the command line: run the installer and say what it did.
//!
//! `--plan` prints the plan as one JSON document. Otherwise each step that changed something gets
//! one line, and a service that did not start is an error, so the exit code tells a script that
//! the next launch will install again. Every sentence is in [`crate::language::deployment`]; this
//! module chooses which to print and where.

use crate::host::deployment::{self, InstallOutcome, Mode, Request, ServiceDidNotStart};
use crate::host::layout::Layout;
use crate::host::reconcile::ReconcileReport;
use crate::language::deployment::{self as words, Placed};
use crate::language::environment;
use crate::language::workbench as workbench_words;

/// Where a line of the report goes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Stream {
    /// Standard output: what happened.
    Output,
    /// Standard error: something a person should look at.
    Problem,
}

/// One line of the report.
#[derive(Clone, Debug, Eq, PartialEq)]
struct Line {
    stream: Stream,
    text: String,
}

impl Line {
    fn output(text: String) -> Self {
        Self {
            stream: Stream::Output,
            text,
        }
    }

    fn problem(text: String) -> Self {
        Self {
            stream: Stream::Problem,
            text,
        }
    }
}

/// Run `request` and report it on standard output.
pub fn run(request: &Request) -> anyhow::Result<()> {
    let outcome = deployment::run(request)?;
    if request.plan_only {
        println!("{}", serde_json::to_string_pretty(&outcome.plan)?);
        return Ok(());
    }
    let layout = Layout::current()?;
    for line in report(&outcome, &layout) {
        match line.stream {
            Stream::Output => println!("{}", line.text),
            Stream::Problem => eprintln!("{}", line.text),
        }
    }
    if let Some(failure) = ServiceDidNotStart::of(&outcome, &layout) {
        return Err(failure.into());
    }
    Ok(())
}

/// One line for each thing `outcome` changed, saying only what was observed.
fn report(outcome: &InstallOutcome, layout: &Layout) -> Vec<Line> {
    let plan = &outcome.plan;
    let mut lines = Vec::new();
    if plan.unchanged {
        lines.push(Line::output(words::already_installed(
            &plan.version,
            &layout.bin().display().to_string(),
        )));
        return lines;
    }
    for placed in &plan.swaps {
        lines.push(Line::output(words::installed_file(
            &placed.name,
            &placed.directory.display().to_string(),
        )));
    }
    lines.extend(
        plan.edge_replaced
            .map(|reason| Line::output(words::edge_replaced(reason))),
    );
    lines.extend(service_line(outcome, layout));
    lines.extend(outcome.strays_left.iter().map(|stray| {
        Line::problem(workbench_words::stray_not_stopped_line(
            &stray.image.display().to_string(),
        ))
    }));
    if outcome.service_started == Some(true) {
        lines.push(Line::output(words::SERVICE_STARTED.to_owned()));
    }
    if let Some(registrations) = &outcome.registrations {
        lines.extend(registration_lines(registrations, layout));
    }
    lines
}

/// Where the installed build serves from, said only once a service was seen answering.
fn service_line(outcome: &InstallOutcome, layout: &Layout) -> Option<Line> {
    let placed = match outcome.plan.mode {
        Mode::Development => Placed::Development,
        Mode::Restore => Placed::Release,
        Mode::Release => return None,
    };
    let service = layout.service_executable().display().to_string();
    match outcome.service_started {
        Some(true) => Some(Line::output(words::serves_from(placed, &service))),
        Some(false) => Some(Line::problem(words::placed_without_service(
            placed, &service,
        ))),
        None => None,
    }
}

/// What the reconcile changed, on standard output, and what it left for a person, on standard
/// error: get.sh and get.ps1 discard the installer's standard output, so a line that asks the
/// person to act must not go there.
fn registration_lines(report: &ReconcileReport, layout: &Layout) -> Vec<Line> {
    let mut lines = Vec::new();
    if report.replanned {
        lines.push(Line::output(words::REGISTRATIONS_RECHECKED.to_owned()));
    }
    if !report.browsers.is_empty() {
        lines.push(Line::output(words::browsers_registered(&report.browsers)));
    }
    for client in &report.clients_rewritten {
        lines.push(Line::output(words::client_rewritten(client)));
    }
    for entry in &report.clients_unchanged {
        lines.push(Line::problem(match &entry.found {
            Some(found) => words::client_keeps_entry(&entry.client, found),
            None => words::client_entry_unchangeable(&entry.client),
        }));
    }
    for entry in &report.platform {
        lines.push(Line::output(words::platform_entry_updated(entry)));
    }
    if report.needs_new_terminal {
        lines.push(Line::problem(environment::OPEN_NEW_TERMINAL.to_owned()));
    }
    if let Some(container) = &report.container {
        lines.extend(
            words::kept_private_lines(container, &report.kept_private, layout)
                .into_iter()
                .map(Line::problem),
        );
    }
    lines.extend(
        report
            .failures
            .iter()
            .map(|failure| Line::problem(words::registration_failed(failure))),
    );
    lines
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::host::deployment::{InstallPlan, Swap};

    fn plan(mode: Mode, layout: &Layout) -> InstallPlan {
        InstallPlan {
            mode,
            version: "2.0.0".to_owned(),
            unchanged: false,
            swaps: vec![Swap {
                directory: layout.bin(),
                name: "ghostlight-service".to_owned(),
                source: PathBuf::from("payload"),
            }],
            edge_replaced: None,
            restart: true,
            record: None,
            processes_to_stop: Vec::new(),
            registration_plan: crate::host::reconcile::RegistrationPlan::default(),
        }
    }

    fn report_of(mode: Mode, layout: &Layout, started: Option<bool>) -> Vec<Line> {
        report(
            &InstallOutcome {
                plan: plan(mode, layout),
                service_started: started,
                start_failure: None,
                registrations: None,
                strays_left: Vec::new(),
            },
            layout,
        )
    }

    fn texts(lines: &[Line]) -> Vec<&str> {
        lines.iter().map(|line| line.text.as_str()).collect()
    }

    /// Protects the install report and finding 2 of the tests-1 install lane: a build is said to serve
    /// only once a service answered; a stray that would not stop is a problem; a
    /// release says nothing about serving from; a replaced edge is said once with its reason. Every
    /// line that asks the person to act goes to standard error, which get.sh and get.ps1 show, and
    /// never to standard output, which they discard.
    #[test]
    fn an_install_report_says_what_happened_and_shows_what_needs_a_person() {
        {
            let layout = Layout::new("home");
            let service = layout.service_executable().display().to_string();
            for (mode, noun) in [
                (Mode::Development, "development build"),
                (Mode::Restore, "release"),
            ] {
                let started = report_of(mode, &layout, Some(true));
                let sentence = format!("The {noun} now serves from {service}.");
                assert!(texts(&started).contains(&sentence.as_str()), "{started:?}");
                let failed = report_of(mode, &layout, Some(false));
                assert!(
                    failed.iter().all(|line| !line.text.contains("now serves")),
                    "{failed:?}"
                );
                assert!(
                    failed
                        .iter()
                        .any(|line| line.stream == Stream::Problem && line.text.contains(&service)),
                    "{failed:?}"
                );
            }
        }
        {
            use crate::host::deployment::{StrayKind, StrayProcess};

            let layout = Layout::new("home");
            let image = layout.bin().join("ghostlight-mcp-connector");
            let outcome = InstallOutcome {
                plan: plan(Mode::Release, &layout),
                service_started: Some(true),
                start_failure: None,
                registrations: None,
                strays_left: vec![StrayProcess {
                    pid: 7,
                    image: image.clone(),
                    kind: StrayKind::RetiredConnector,
                }],
            };
            let lines = report(&outcome, &layout);
            let sentence = format!("Could not stop {}. Close it yourself.", image.display());
            let named: Vec<&Line> = lines.iter().filter(|line| line.text == sentence).collect();
            assert_eq!(named.len(), 1, "{lines:?}");
            assert_eq!(named[0].stream, Stream::Problem);
        }
        {
            let layout = Layout::new("home");
            let lines = report_of(Mode::Release, &layout, Some(true));
            assert!(lines.iter().all(|line| !line.text.contains("serves")));
        }
        {
            use crate::host::deployment::EdgeReplacement;

            let layout = Layout::new("home");
            let outcome = |edge_replaced: Option<EdgeReplacement>| InstallOutcome {
                plan: InstallPlan {
                    edge_replaced,
                    ..plan(Mode::Development, &layout)
                },
                service_started: Some(true),
                start_failure: None,
                registrations: None,
                strays_left: Vec::new(),
            };
            let replaced = report(&outcome(Some(EdgeReplacement::Rebuilt)), &layout);
            let sentence = "The edge is replaced because this development build changed it.";
            let said: Vec<&Line> = replaced
                .iter()
                .filter(|line| line.text.contains("edge"))
                .collect();
            assert_eq!(said.len(), 1, "{replaced:?}");
            assert_eq!(said[0].text, sentence);
            assert_eq!(said[0].stream, Stream::Output);

            let kept = report(&outcome(None), &layout);
            assert!(
                kept.iter().all(|line| !line.text.contains("edge")),
                "{kept:?}"
            );
        }
        {
            use crate::host::container::AppContainer;
            use crate::host::reconcile::UnchangedEntry;

            let layout = Layout::new("home");
            let report = ReconcileReport {
                browsers: vec!["Chrome".to_owned()],
                clients_rewritten: vec!["Claude Desktop".to_owned()],
                clients_unchanged: vec![
                    UnchangedEntry {
                        client: "Cline".to_owned(),
                        found: Some("npx".to_owned()),
                    },
                    UnchangedEntry {
                        client: "Cursor".to_owned(),
                        found: None,
                    },
                ],
                needs_new_terminal: true,
                container: Some(AppContainer {
                    app: "Claude".to_owned(),
                }),
                kept_private: vec!["Claude Desktop MCP client".to_owned()],
                ..ReconcileReport::default()
            };
            let lines = registration_lines(&report, &layout);
            let on = |stream| {
                lines
                    .iter()
                    .filter(|line| line.stream == stream)
                    .map(|line| line.text.as_str())
                    .collect::<Vec<_>>()
            };
            let output = on(Stream::Output);
            assert_eq!(output.len(), 2, "only what happened: {output:?}");
            assert!(
                output.iter().any(|line| line.contains("Chrome")),
                "{output:?}"
            );
            assert!(
                output.iter().any(|line| line.contains("Claude Desktop")),
                "{output:?}"
            );
            let problems = on(Stream::Problem);
            for asks in ["Cline", "Cursor", environment::OPEN_NEW_TERMINAL] {
                assert!(
                    problems.iter().any(|line| line.contains(asks)),
                    "{asks} must reach the person: {problems:?}"
                );
            }
            assert!(
                problems.len() > 3,
                "the container's kept-private lines reach the person too: {problems:?}"
            );
        }
    }
}
