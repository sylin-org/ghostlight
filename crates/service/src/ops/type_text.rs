//! Execution of `browser_type_text`: targeted and focused text entry with credential preflight.

use serde::Serialize;
use serde_json::json;

use crate::authority::Capability;
use crate::chromium::{
    BrowserCommand, BrowserOutcome, PhysicalActionSubject, PhysicalTypeFocused, PhysicalTypeText,
};
use crate::language::{outcome::Outcome, TypeText};
use crate::session::WorkspaceLease;

use super::result::Effect;
use super::{
    action_subject, followed, into_facts, observed_host, ApplicationExecutor, InvocationContext,
    Terminal,
};

/// Structured facts reported by a completed `browser_type_text` invocation.
#[derive(Serialize)]
struct TypeTextFacts<'a> {
    tab: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    target: Option<&'a str>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    focused: bool,
    typed: bool,
    character_count: usize,
}

impl ApplicationExecutor {
    pub(super) fn perform_type_text(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &TypeText,
    ) -> Terminal {
        if value.focused {
            return self.type_focused(context, lease, value);
        }
        let (selected, target) = if let Some(selector) = &value.selector {
            match self.resolve_semantic(context, lease, value.tab.as_deref(), selector) {
                Ok(value) => value,
                Err(terminal) => return *terminal,
            }
        } else {
            match self.resolve_target(context, lease, value.tab.as_deref(), &value.target) {
                Ok(value) => value,
                Err(error) => return self.workspace_failure(context, error),
            }
        };
        let typed_role = target.role;
        let decision = self.authorize(context, context.requirements, Some(selected.url.as_str()));
        if !decision.allowed {
            return self.blocked(
                context,
                decision,
                Some(selected.physical_id),
                Effect::None,
                true,
                json!({}),
            );
        }
        let (targets, described_rebound) =
            match self.describe_targets(context, &selected, decision, vec![target.locator.clone()])
            {
                Ok(described) => described,
                Err(terminal) => return *terminal,
            };
        let (edit, decision) = match self.admit_input(
            context,
            &selected,
            &targets,
            value.user_authorized_credentials,
            |_| Some(target.handle.as_str()),
            Some(std::slice::from_ref(&target.locator)),
        ) {
            Ok(admitted) => admitted,
            Err(terminal) => return *terminal,
        };
        let context = &edit;
        self.indicate_target(context, selected.physical_id, &target.locator, None);
        match self.dispatch(
            context,
            BrowserCommand::TypeText(PhysicalTypeText {
                tab_id: selected.physical_id,
                locator: target.locator,
                text: value.text.clone(),
                clear_first: value.clear_first,
                allow_credentials: edit.input == crate::authority::InputSubject::Credential,
            }),
        ) {
            Ok(BrowserOutcome::Typed {
                tab,
                character_count,
                subject,
                committed_urls,
            }) => {
                let outcome = Outcome::TextTyped {
                    host: observed_host(&tab.url),
                    subject: followed(
                        action_subject(context, subject, Some(typed_role)),
                        described_rebound,
                    )
                    .expect("typing has a fallback subject"),
                    characters: character_count,
                };
                let facts = into_facts(TypeTextFacts {
                    tab: selected.handle.as_str(),
                    target: Some(target.handle.as_str()),
                    focused: false,
                    typed: true,
                    character_count,
                });
                self.finish_with_expectation(
                    context,
                    lease,
                    decision,
                    Capability::Action,
                    &selected,
                    &tab,
                    &committed_urls,
                    outcome,
                    super::ActionFacts {
                        facts,
                        handle: Some(super::Handle::Target(target.handle.as_str().to_owned())),
                    },
                    value.expect.as_ref(),
                )
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }

    fn type_focused(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &TypeText,
    ) -> Terminal {
        self.with_authorized_tab(
            context,
            lease,
            value.tab.as_deref(),
            |selected, decision| {
                // The describe step is not only a credential gate: the control it observes is the
                // typing receipt's subject. The typed outcome itself carries no subject, so without
                // this fallback a fully successful focused typing panicked after the effect landed
                // (the work done, the operation never settled).
                let targets = match self.dispatch(
                    context,
                    BrowserCommand::DescribeFocused {
                        tab_id: selected.physical_id,
                    },
                ) {
                    Ok(BrowserOutcome::TargetsDescribed {
                        tab_id, targets, ..
                    }) if tab_id == selected.physical_id && targets.len() == 1 => targets,
                    Ok(_) => {
                        return self.protocol_failure(context, decision, Some(selected.physical_id))
                    }
                    Err(error) => {
                        return self.browser_failure(
                            context,
                            decision,
                            error,
                            Some(selected.physical_id),
                        )
                    }
                };
                let (edit, decision) = match self.admit_input(
                    context,
                    selected,
                    &targets,
                    value.user_authorized_credentials,
                    |_| None,
                    None,
                ) {
                    Ok(admitted) => admitted,
                    Err(terminal) => return *terminal,
                };
                let context = &edit;
                let focused = Some(PhysicalActionSubject {
                    role: targets[0].role.clone(),
                    name: targets[0].name.clone(),
                    rebound: false,
                });
                match self.dispatch(
                    context,
                    BrowserCommand::TypeFocused(PhysicalTypeFocused {
                        tab_id: selected.physical_id,
                        credential_locator: targets[0]
                            .credential_class
                            .then(|| targets[0].locator.clone()),
                        text: value.text.clone(),
                        clear_first: value.clear_first,
                        allow_credentials: edit.input == crate::authority::InputSubject::Credential,
                    }),
                ) {
                    Ok(BrowserOutcome::Typed {
                        tab,
                        character_count,
                        subject,
                        committed_urls,
                    }) => {
                        let outcome = Outcome::TextTyped {
                            host: observed_host(&tab.url),
                            subject: action_subject(context, subject.or(focused), None)
                                .expect("focused typing always names its control"),
                            characters: character_count,
                        };
                        let facts = into_facts(TypeTextFacts {
                            tab: selected.handle.as_str(),
                            target: None,
                            focused: true,
                            typed: true,
                            character_count,
                        });
                        self.finish_with_expectation(
                            context,
                            lease,
                            decision,
                            Capability::Action,
                            selected,
                            &tab,
                            &committed_urls,
                            outcome,
                            facts,
                            value.expect.as_ref(),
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
