//! Execution for `browser_inspect`: structural document snapshots, tree diffs, and shared target listing.

use serde::Serialize;
use serde_json::Value;

use crate::chromium::{BrowserCommand, BrowserOutcome, TreeNode, TreeNodeKind};
use crate::language::outcome::{Outcome, TargetNoun};
use crate::language::{FindScope, InspectPage, InspectScope, DEFAULT_DOCUMENT_DEPTH};
use crate::session::{SnapshotScope, WorkspaceLease};

use super::item::{control_item, ControlItem};
use super::{
    into_facts, observed_host, readiness, ApplicationExecutor, Effect, InvocationContext, Terminal,
};

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub(crate) struct OutlineNode {
    pub(crate) kind: TreeNodeKind,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub(crate) label: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) children: Vec<OutlineNode>,
}

impl From<TreeNode> for OutlineNode {
    fn from(node: TreeNode) -> Self {
        Self {
            kind: node.kind,
            label: node.label,
            children: node.children.into_iter().map(Self::from).collect(),
        }
    }
}

#[derive(Serialize)]
struct TreeDiffFact {
    added: usize,
    removed: usize,
    changed: usize,
    paths: Vec<String>,
}

#[derive(Serialize)]
struct InspectDocumentFacts<'a> {
    tab: &'a str,
    snapshot: &'a str,
    nodes: usize,
    truncated: bool,
    document_generation: u64,
    tree: Option<OutlineNode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    diff: Option<TreeDiffFact>,
}

#[derive(Serialize)]
struct InspectItemsFacts<'a> {
    tab: &'a str,
    document_generation: u64,
    items: Vec<ControlItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    left_out: Option<Value>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    modal_open: bool,
}

/// One governed target-listing query shared between `browser_inspect` and `browser_find`.
pub(super) enum TargetListingQuery {
    Inspect {
        kind: InspectScope,
        max_items: usize,
    },
    Find {
        text: String,
        kind: FindScope,
        max_results: usize,
    },
}

impl TargetListingQuery {
    fn noun(&self) -> TargetNoun {
        match self {
            Self::Inspect { kind, .. } => {
                if *kind == InspectScope::Controls {
                    TargetNoun::Control
                } else {
                    TargetNoun::Item
                }
            }
            Self::Find { .. } => TargetNoun::Match,
        }
    }

    fn into_command(self, tab_id: u64, locator: Option<String>) -> BrowserCommand {
        match self {
            Self::Inspect { kind, max_items } => BrowserCommand::Inspect {
                tab_id,
                locator,
                kind,
                max_items,
            },
            Self::Find {
                text,
                kind,
                max_results,
            } => BrowserCommand::Find {
                tab_id,
                locator,
                text,
                kind,
                max_results,
            },
        }
    }
}

impl ApplicationExecutor {
    pub(super) fn inspect_page(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        request: &InspectPage,
    ) -> Terminal {
        let requested_tab = request.tab.as_deref();
        let kind = request.scope;
        if kind == InspectScope::Document {
            return self.inspect_document(
                context,
                lease,
                requested_tab,
                request.root.as_deref(),
                request.max_depth.unwrap_or(DEFAULT_DOCUMENT_DEPTH),
            );
        }
        self.execute_target_listing(
            context,
            lease,
            requested_tab,
            request.root.as_deref(),
            TargetListingQuery::Inspect {
                kind,
                max_items: request.max_items,
            },
            |tab, document_generation, items, left_out, modal_open| {
                into_facts(InspectItemsFacts {
                    tab,
                    document_generation,
                    items,
                    left_out,
                    modal_open,
                })
            },
        )
    }

    fn inspect_document(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        requested_tab: Option<&str>,
        root: Option<&str>,
        max_depth: usize,
    ) -> Terminal {
        self.with_authorized_optional_target(
            context,
            lease,
            requested_tab,
            root,
            |selected, locator, _, decision| match self.dispatch(
                context,
                BrowserCommand::InspectTree {
                    tab_id: selected.physical_id,
                    locator,
                    max_depth,
                },
            ) {
                Ok(BrowserOutcome::DocumentTree {
                    tab_id,
                    tree,
                    truncated,
                }) if tab_id == selected.physical_id => {
                    let nodes = tree.as_ref().map_or(0, TreeNode::nodes);
                    let outline = tree.map(OutlineNode::from);
                    let tree_value = serde_json::to_value(&outline).unwrap_or(Value::Null);
                    let scope = SnapshotScope {
                        root: root.map(str::to_owned),
                        max_depth,
                    };
                    let diff = lease
                        .previous_snapshot(selected, &scope)
                        .map(|old| diff_trees(&old, &tree_value));
                    let handle = match lease.register_snapshot(selected, scope, tree_value) {
                        Ok(handle) => handle,
                        Err(error) => return self.workspace_failure(context, error),
                    };
                    let differences = diff.as_ref().map(TreeDiff::total);
                    let text = crate::language::controls_text::outline(outline.as_ref());
                    let facts = into_facts(InspectDocumentFacts {
                        tab: selected.handle.as_str(),
                        snapshot: handle.as_str(),
                        nodes,
                        truncated,
                        document_generation: selected.generation,
                        tree: outline,
                        diff: diff.map(|diff| TreeDiffFact {
                            added: diff.added,
                            removed: diff.removed,
                            changed: diff.changed,
                            paths: diff.paths,
                        }),
                    });
                    self.succeeded(
                        context,
                        decision,
                        Some(tab_id),
                        Effect::None,
                        readiness(selected.readiness),
                        true,
                        Outcome::DocumentInspected {
                            nodes,
                            truncated,
                            differences,
                        },
                        facts,
                    )
                    .with_digest(text)
                }
                Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
                Err(error) => {
                    self.browser_failure(context, decision, error, Some(selected.physical_id))
                }
            },
        )
    }

    /// One governed target retrieval shared by `browser_inspect` and `browser_find`.
    ///
    /// The closed noun chooses the product sentence, and `build_facts` produces the typed JSON
    /// facts object (`items` vs `matches`).
    pub(super) fn execute_target_listing<F>(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        requested_tab: Option<&str>,
        root: Option<&str>,
        query: TargetListingQuery,
        build_facts: F,
    ) -> Terminal
    where
        F: FnOnce(&str, u64, Vec<ControlItem>, Option<Value>, bool) -> Value,
    {
        let noun = query.noun();
        self.with_authorized_optional_target(
            context,
            lease,
            requested_tab,
            root,
            |selected, locator, _, decision| {
                let command = query.into_command(selected.physical_id, locator);
                match self.dispatch(context, command) {
                    Ok(BrowserOutcome::Targets {
                        tab_id,
                        targets,
                        listing,
                    }) if tab_id == selected.physical_id => {
                        let mapped = match lease.register_targets(selected, &targets) {
                            Ok(mapped) => mapped,
                            Err(error) => return self.workspace_failure(context, error),
                        };
                        let items: Vec<ControlItem> = mapped
                            .into_iter()
                            .map(|(handle, target)| control_item(handle.as_str(), &target))
                            .collect();
                        let outcome = Outcome::TargetsListed {
                            noun,
                            count: items.len(),
                            host: observed_host(&selected.url),
                            left_out: listing.left_out.clone(),
                        };
                        let text = crate::language::controls_text::controls(&items);
                        let facts = build_facts(
                            selected.handle.as_str(),
                            selected.generation,
                            items,
                            listing.left_out.to_value(),
                            listing.modal_open,
                        );
                        self.succeeded(
                            context,
                            decision,
                            Some(tab_id),
                            Effect::None,
                            readiness(selected.readiness),
                            true,
                            outcome,
                            facts,
                        )
                        .with_digest(text)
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

/// The most positions one diff lists.
const DIFF_PATH_LIMIT: usize = 50;

/// The position of the root node in diff paths. Each level below adds `/` and a child index.
const TREE_ROOT_PATH: &str = "/";

fn tree_children(node: &Value) -> &[Value] {
    node.get("children")
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn node_label(node: &Value) -> &str {
    node.get("label").and_then(Value::as_str).unwrap_or("")
}

/// How many nodes a returned subtree holds.
fn subtree_nodes(node: &Value) -> usize {
    let mut count = 0;
    let mut stack = vec![node];
    while let Some(node) = stack.pop() {
        count += 1;
        stack.extend(tree_children(node));
    }
    count
}

/// The position of a parent's child in the returned tree.
fn child_path(parent: &str, index: usize) -> String {
    if parent == TREE_ROOT_PATH {
        format!("{TREE_ROOT_PATH}{index}")
    } else {
        format!("{parent}/{index}")
    }
}

/// Node-by-position differences between two snapshots of the same scope.
#[derive(Debug, Default, Eq, PartialEq)]
struct TreeDiff {
    /// Nodes present only in the returned tree.
    added: usize,
    /// Nodes present only in the previous snapshot.
    removed: usize,
    /// Nodes whose kind or label changed in place.
    changed: usize,
    /// Positions in the returned tree where something differs.
    paths: Vec<String>,
}

impl TreeDiff {
    fn total(&self) -> usize {
        self.added + self.removed + self.changed
    }

    fn mark(&mut self, path: &str) {
        if self.paths.len() < DIFF_PATH_LIMIT && !self.paths.iter().any(|known| known == path) {
            self.paths.push(path.to_owned());
        }
    }
}

/// Compare the previous snapshot with the returned tree, node by node by position.
///
/// Every path is a position in the returned tree: a new node, a node whose kind or label
/// changed, or a node that lost children.
fn diff_trees(old: &Value, new: &Value) -> TreeDiff {
    let mut diff = TreeDiff::default();
    match (old.is_object(), new.is_object()) {
        (true, true) => compare_nodes(old, new, TREE_ROOT_PATH, &mut diff),
        (false, true) => {
            diff.added += subtree_nodes(new);
            diff.mark(TREE_ROOT_PATH);
        }
        (true, false) => diff.removed += subtree_nodes(old),
        (false, false) => {}
    }
    diff
}

fn compare_nodes(old: &Value, new: &Value, path: &str, diff: &mut TreeDiff) {
    if old.get("kind") != new.get("kind") || node_label(old) != node_label(new) {
        diff.changed += 1;
        diff.mark(path);
    }
    let old_children = tree_children(old);
    let new_children = tree_children(new);
    let shared = old_children.len().min(new_children.len());
    for (index, (before, after)) in old_children.iter().zip(new_children).enumerate() {
        compare_nodes(before, after, &child_path(path, index), diff);
    }
    if old_children.len() > shared {
        diff.removed += old_children[shared..]
            .iter()
            .map(subtree_nodes)
            .sum::<usize>();
        diff.mark(path);
    }
    for (index, added) in new_children.iter().enumerate().skip(shared) {
        diff.added += subtree_nodes(added);
        diff.mark(&child_path(path, index));
    }
}
