//! Content-free observation measurements projected from outcomes and refusals for audit.

use serde::{Deserialize, Serialize};

/// Content-free observations about one action.
///
/// This is deliberately not `InvocationResult::facts`. Facts legitimately carry page text and
/// full URLs for the model; an audit record carries measurements and metadata only. Keeping the
/// two as separate closed types makes copying one into the other impossible rather than merely
/// discouraged.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub struct Observed {
    /// Governed host the action attempted or landed on, lowercased.
    ///
    /// Never the path, query, or fragment. The host answers "where did the agent go or try to go"
    /// and is already visible in the user's own request or tab strip; the path is where a record
    /// number would sit.
    #[serde(default)]
    pub host: Option<String>,
    /// Product readiness the browser reported, in the same vocabulary a result uses.
    #[serde(default)]
    pub readiness: Option<String>,
    /// However many things the action touched, named by the summary beside it.
    #[serde(default)]
    pub count: Option<u32>,
    /// Captured width in pixels.
    #[serde(default)]
    pub width: Option<u32>,
    /// Captured height in pixels.
    #[serde(default)]
    pub height: Option<u32>,
    /// Whether the action used a handle that followed its control through a re-render the page
    /// proved. A closed fact: it names no handle, row or link.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub rebound: bool,
}

impl Observed {
    /// Fold a later account into the facts already gathered for an invocation.
    ///
    /// A fact absent from the later account leaves the earlier fact standing. Outcome language is
    /// merged after the browser seam, so its named measurements take precedence without erasing
    /// seam-owned host or readiness.
    #[must_use]
    pub fn merged(self, later: Self) -> Self {
        Self {
            host: later.host.or(self.host),
            readiness: later.readiness.or(self.readiness),
            count: later.count.or(self.count),
            width: later.width.or(self.width),
            height: later.height.or(self.height),
            rebound: later.rebound || self.rebound,
        }
    }
}
