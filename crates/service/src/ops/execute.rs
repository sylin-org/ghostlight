//! Governed page script evaluation execution.

use serde::Serialize;
use serde_json::Value;

use crate::authority::Capability;
use crate::chromium::{BrowserCommand, BrowserOutcome, ScriptForm};
use crate::language::outcome::{EmptyObject, Outcome};
use crate::language::RunScript;
use crate::session::WorkspaceLease;

use super::{observed_host, ApplicationExecutor, InvocationContext, Terminal};

#[derive(Serialize)]
struct ExecuteScriptFacts<'a> {
    tab: &'a str,
    value: Value,
    truncated: bool,
}

impl ApplicationExecutor {
    pub(super) fn run_script(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &RunScript,
    ) -> Terminal {
        self.with_authorized_tab(
            context,
            lease,
            value.tab.as_deref(),
            |selected, decision| match self.dispatch(
                context,
                BrowserCommand::EvaluateScript {
                    tab_id: selected.physical_id,
                    script: value.script.clone(),
                    max_result_chars: value.max_result_chars,
                },
            ) {
                Ok(BrowserOutcome::ScriptEvaluated {
                    tab,
                    value,
                    truncated,
                    form,
                    committed_urls,
                }) => {
                    let empty_object = empty_object(&value, truncated, form);
                    let rendered = serde_json::from_str(&value).unwrap_or(Value::String(value));
                    let outcome = Outcome::ScriptEvaluated {
                        host: observed_host(&tab.url),
                        empty_object,
                    };
                    let digest = crate::language::outcome::script_digest(&rendered, truncated);
                    let terminal = self.action_success(
                        context,
                        lease,
                        decision,
                        Capability::Execute,
                        selected,
                        &tab,
                        &committed_urls,
                        outcome,
                        super::into_facts(ExecuteScriptFacts {
                            tab: selected.handle.as_str(),
                            value: rendered,
                            truncated,
                        }),
                    );
                    if terminal.result.status == super::Status::Succeeded {
                        terminal.with_digest(digest)
                    } else {
                        terminal
                    }
                }
                Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
                Err(error) => {
                    self.browser_failure(context, decision, error, Some(selected.physical_id))
                }
            },
        )
    }
}

/// What `{}` means for a script's result. Only a value that is exactly `{}` and was not cut can
/// be anything JSON shows as empty, and what the agent should try depends on whether the script
/// was awaited.
fn empty_object(value: &str, truncated: bool, form: ScriptForm) -> EmptyObject {
    match (value == "{}" && !truncated, form) {
        (false, _) => EmptyObject::Absent,
        (true, ScriptForm::Awaited) => EmptyObject::Awaited,
        (true, ScriptForm::AsWritten) => EmptyObject::NotAwaited,
    }
}
