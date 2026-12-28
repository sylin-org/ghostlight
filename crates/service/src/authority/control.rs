//! Human runtime controls shared by local UI and dispatch gates.

use serde::{Deserialize, Serialize};

/// Human intent from a local control surface.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RuntimeControlIntent {
    /// Toggle between active and held.
    ToggleHold,
    /// Enter a hold.
    Hold,
    /// Resume active work.
    Resume,
    /// End the current admitted session.
    EndSession,
    /// Begin a new local runtime session after an ended state.
    StartSession,
}

/// Authoritative content-free runtime state published by the service.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RuntimeControlState {
    /// Effects may proceed subject to invocation authority.
    Active,
    /// Effects are held.
    Held,
    /// The admitted session has ended.
    Ended,
}
