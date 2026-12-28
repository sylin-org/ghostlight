//! Model-facing policy explanation execution (ADR-0136).
//!
//! The one operation that crosses no browser seam: the authority in force is the compiled answer
//! of the publication the call's frame enforces -- the same answer the workbench renders -- handed
//! to the model with machine-local document texts and paths withheld.

use serde::Serialize;

use crate::authority::audit_requirement::AuditPolicy;
use crate::authority::effective::{
    BrowserStartupView, CapabilityLine, LayerKind, RuleView, SettingView,
};
use crate::authority::{CapabilitySet, Decision};
use crate::language::audit_health::AuditHealth;
use crate::language::outcome::Outcome;

use super::{ApplicationExecutor, Effect, InvocationContext, Readiness, Terminal};

#[derive(Serialize)]
pub(crate) struct OrganizationFact {
    pub(crate) name: Option<String>,
    pub(crate) statement: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct PolicyLayerFact {
    pub(crate) kind: LayerKind,
    pub(crate) title: String,
    pub(crate) policy_name: String,
    pub(crate) version: String,
    pub(crate) rules: Vec<RuleView>,
    pub(crate) settings: Vec<SettingView>,
}

#[derive(Serialize)]
pub(crate) struct PolicyExplainFacts {
    pub(crate) situation: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) organization: Option<OrganizationFact>,
    pub(crate) capabilities: Vec<CapabilityLine>,
    pub(crate) layers: Vec<PolicyLayerFact>,
    pub(crate) ceilings: Vec<String>,
    pub(crate) browser_startup: BrowserStartupView,
    pub(crate) audit: AuditPolicy,
    pub(crate) audit_health: AuditHealth,
}

impl ApplicationExecutor {
    /// Explain current authority from the orchestrator-owned projection.
    pub(super) fn explain_policy(&self, context: &InvocationContext<'_>) -> Terminal {
        // Explaining authority requires no browser permission and remains available while that
        // authority stops browser work. Keep the ordinary completion/audit path, without changing
        // human controls or inventing a grant evaluation (ADR-0136).
        let decision = Decision::permitted();
        context.findings.permit(context.snapshot.decision_evidence(
            CapabilitySet::EMPTY,
            None,
            decision,
        ));
        let authority = context.publication.authority().clone();
        let capabilities = authority.capabilities.len();
        let layers = authority.layers.len();
        // Machine-local reading aids (`path` and `document`) stay out of model results by type
        // (ADR-0136 Decision 2). The person's workbench destination keeps rendering them.
        let projected_layers = authority
            .layers
            .into_iter()
            .map(|layer| PolicyLayerFact {
                kind: layer.kind,
                title: layer.title,
                policy_name: layer.policy_name,
                version: layer.version,
                rules: layer.rules,
                settings: layer.settings,
            })
            .collect();
        let digest = crate::language::text::policy(&authority.capabilities, &authority.ceilings);
        let facts = super::into_facts(PolicyExplainFacts {
            situation: authority.headline,
            organization: authority.organization.map(|org| OrganizationFact {
                name: org.name,
                statement: org.statement,
            }),
            capabilities: authority.capabilities,
            layers: projected_layers,
            ceilings: authority.ceilings,
            browser_startup: authority.browser_startup,
            audit: authority.audit,
            audit_health: self.audit.health(),
        });
        self.succeeded(
            context,
            decision,
            None,
            Effect::None,
            Readiness::NotApplicable,
            true,
            Outcome::PolicyExplained {
                capabilities,
                layers,
            },
            facts,
        )
        .with_digest(digest)
    }
}
