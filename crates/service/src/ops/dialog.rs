//! Governed browser JavaScript dialog inspection and handling.

use serde::Serialize;

use crate::chromium::{BrowserCommand, BrowserOutcome};
use crate::language::outcome::{DialogKind, Outcome, PromptField, Refusal};
use crate::language::{DialogAction, HandleDialog};
use crate::session::WorkspaceLease;

use super::result::Effect;
use super::{readiness, ApplicationExecutor, InvocationContext, Terminal};

#[derive(Serialize)]
struct DialogObservedFacts<'a> {
    tab: &'a str,
    present: bool,
    dialog_type: String,
}

#[derive(Serialize)]
struct DialogHandledFacts<'a> {
    tab: &'a str,
    dialog_type: String,
    accepted: bool,
    handled: bool,
}

#[derive(Serialize)]
struct DialogAbsentFacts<'a> {
    tab: &'a str,
    handled: bool,
}

impl ApplicationExecutor {
    /// Keep the workspace's record of a tab's dialog in line with what the browser just said,
    /// whether or not the matching event arrived.
    fn note_dialog(
        &self,
        context: &InvocationContext<'_>,
        physical_id: u64,
        dialog: Option<DialogKind>,
    ) {
        if let Some(browser) = self.workspaces.browser_of(context.workspace.as_str()) {
            self.workspaces
                .apply_browser_dialog(&browser, physical_id, dialog);
        }
    }

    /// Report or answer the dialog showing on a tab.
    ///
    /// Status asks the browser what is showing. Every other action sends one handling command,
    /// whose own answer says whether a dialog was there; the browser step looks first, so no
    /// separate look is needed here.
    pub(super) fn handle_dialog(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &HandleDialog,
    ) -> Terminal {
        self.with_authorized_tab(
            context,
            lease,
            value.tab.as_deref(),
            |selected, decision| {
                if value.action == DialogAction::Status {
                    return match self.dispatch(
                        context,
                        BrowserCommand::InspectDialog {
                            tab_id: selected.physical_id,
                        },
                    ) {
                        Ok(BrowserOutcome::Dialog {
                            tab_id,
                            present,
                            dialog_type,
                            message,
                            default_prompt,
                            ..
                        }) if tab_id == selected.physical_id => {
                            let kind = present.then(|| DialogKind::classify(&dialog_type));
                            self.note_dialog(context, tab_id, kind);
                            let prompt = (kind == Some(DialogKind::Prompt)).then(|| {
                                default_prompt.map_or(PromptField::Unreported, PromptField::Holds)
                            });
                            self.succeeded(
                                context,
                                decision,
                                Some(tab_id),
                                Effect::None,
                                readiness(selected.readiness),
                                true,
                                Outcome::DialogObserved {
                                    present,
                                    message,
                                    prompt,
                                },
                                super::into_facts(DialogObservedFacts {
                                    tab: selected.handle.as_str(),
                                    present,
                                    dialog_type,
                                }),
                            )
                        }
                        Ok(_) => {
                            self.protocol_failure(context, decision, Some(selected.physical_id))
                        }
                        Err(error) => self.browser_failure(
                            context,
                            decision,
                            error,
                            Some(selected.physical_id),
                        ),
                    };
                }
                let accept = value.action != DialogAction::Dismiss;
                let text = (value.action == DialogAction::Respond)
                    .then(|| value.text.clone())
                    .flatten();
                match self.dispatch(
                    context,
                    BrowserCommand::HandleDialog {
                        tab_id: selected.physical_id,
                        accept,
                        text,
                    },
                ) {
                    Ok(BrowserOutcome::DialogHandled {
                        tab_id,
                        dialog_type,
                        accepted,
                        ..
                    }) if tab_id == selected.physical_id => {
                        self.note_dialog(context, tab_id, None);
                        self.succeeded(
                            context,
                            decision,
                            Some(tab_id),
                            Effect::Applied,
                            readiness(selected.readiness),
                            false,
                            Outcome::DialogHandled { accepted },
                            super::into_facts(DialogHandledFacts {
                                tab: selected.handle.as_str(),
                                dialog_type,
                                accepted,
                                handled: true,
                            }),
                        )
                    }
                    Ok(BrowserOutcome::DialogAbsent { tab_id })
                        if tab_id == selected.physical_id =>
                    {
                        self.note_dialog(context, tab_id, None);
                        self.failed(
                            context,
                            decision,
                            Some(tab_id),
                            Refusal::NoDialogVisible,
                            super::into_facts(DialogAbsentFacts {
                                tab: selected.handle.as_str(),
                                handled: false,
                            }),
                        )
                    }
                    Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
                    Err(error) => {
                        self.browser_failure(context, decision, error, Some(selected.physical_id))
                    }
                }
            },
        )
    }
}
