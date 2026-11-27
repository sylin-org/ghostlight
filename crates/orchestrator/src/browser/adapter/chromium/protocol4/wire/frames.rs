//! Inbound and outbound frames exchanged on the protocol 4 browser relay.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::mirrors::{Readiness, RuntimeControlState};
use super::primitives::{Failure, Notice, Primitive, Tab};
use crate::browser::adapter as physical;

// ---- frames, extension to service ----

/// A frame the extension sends to the service.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Inbound {
    /// The first frame on every port.
    Hello(Hello),
    /// The answer to one request.
    Receipt(Receipt),
    /// A fact about a controlled tab or the browser.
    Event {
        /// The event carried by the frame.
        event: Event,
    },
    /// The answer to a service heartbeat.
    HeartbeatAck {
        /// Sequence of the heartbeat being answered.
        sequence: u32,
    },
    /// An uncorrelated extension error.
    Error {
        /// Closed error code, or empty when absent.
        #[serde(default)]
        code: String,
        /// Bounded human-readable description, or empty when absent.
        #[serde(default)]
        message: String,
    },
    /// A frame kind this service does not know.
    #[serde(other)]
    Unknown,
}

/// The extension's opening frame: who it is and what it speaks.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct Hello {
    /// Protocol major the extension speaks.
    pub protocol: u16,
    /// Stable browser-instance identity chosen by the extension.
    pub browser_id: String,
    /// The extension's life in this browser run, an opaque id the extension keeps in session
    /// storage. The browser keeps it across a worker and a native-host restart and clears it on
    /// a browser restart and on an extension reload, update or disable, so one life names one
    /// browser run, in which tab ids are never reused (ADR-0203 Decision 1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub life: Option<String>,
    /// Display name of the browser.
    #[serde(default)]
    pub browser_name: Option<String>,
    /// Platform identity, for example `ghostlight/chromium`.
    #[serde(default)]
    pub platform: Option<String>,
    /// Browser engine version, informational only.
    #[serde(default)]
    pub engine_version: Option<String>,
    /// Version of the extension build.
    pub adapter_version: String,
    /// Whether a person is attending the browser right now.
    #[serde(default)]
    pub attended: bool,
}

/// The extension's answer to one request: facts, never judgement.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct Receipt {
    /// Correlation of the request this receipt answers.
    pub correlation: String,
    /// The primitive's outcome object, decoded by the caller against the primitive's outcome.
    #[serde(default)]
    pub ok: Option<Value>,
    /// The closed failure code. A receipt carries exactly one of `ok` and `failure`.
    #[serde(default)]
    pub failure: Option<Failure>,
    /// Bounded description that accompanies a failure.
    #[serde(default)]
    pub message: Option<String>,
    /// Whether the extension issued anything that can change browser or page state.
    #[serde(default)]
    pub dispatched: bool,
    /// Top-frame commits seen on the primitive's tab from just before dispatch to settle.
    #[serde(default)]
    pub committed_urls: Vec<String>,
    /// The tab read after the primitive, when it named one and dispatched.
    #[serde(default)]
    pub tab: Option<Tab>,
}

/// An extension event, sent only for tabs Ghostlight controls or for the browser as a whole.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum Event {
    /// A top frame committed a document.
    DocumentCommitted {
        /// Tab whose top frame committed.
        tab_id: u64,
        /// Committed URL.
        url: String,
    },
    /// A tab's readiness changed.
    ReadinessChanged {
        /// Tab whose readiness changed.
        tab_id: u64,
        /// The new readiness.
        readiness: Readiness,
    },
    /// A JavaScript dialog opened or closed.
    DialogChanged {
        /// Tab that holds the dialog.
        tab_id: u64,
        /// Whether a dialog is now showing.
        present: bool,
        /// Dialog kind reported by the browser.
        #[serde(default)]
        dialog_type: String,
    },
    /// A controlled tab closed.
    TabClosed {
        /// Tab that closed.
        tab_id: u64,
    },
    /// A person began attending the browser.
    Attended,
    /// The toolbar asked for a runtime control change.
    RuntimeControlRequested {
        /// The requested intent, parsed by [`Event::control_intent`].
        intent: String,
    },
    /// A person in an extension page asked to see Ghostlight.
    ShowRequested,
    /// An event this service does not know.
    #[serde(other)]
    Unknown,
}

impl Event {
    /// The runtime control intent a `RuntimeControlRequested` event names.
    ///
    /// Returns `None` for any other event and for an intent this service does not know, which is
    /// ignored.
    #[must_use]
    pub fn control_intent(&self) -> Option<physical::RuntimeControlIntent> {
        let Self::RuntimeControlRequested { intent } = self else {
            return None;
        };
        serde_json::from_value(Value::String(intent.clone())).ok()
    }
}

// ---- frames, service to extension ----

/// A frame the service sends to the extension.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Outbound {
    /// The answer to a hello: the service identity, control state and page assets.
    HelloAccepted {
        /// Identity of this service run; a change settles the extension's boundary state.
        service_epoch: String,
        /// Display-only service version.
        service_version: String,
        /// Runtime control state at acceptance.
        control_state: RuntimeControlState,
        /// The page assets the extension installs into its isolated world.
        assets: Assets,
    },
    /// One primitive for the extension to run.
    Request {
        /// Correlation minted per primitive and never resent.
        correlation: String,
        /// The primitive to run.
        primitive: Primitive,
    },
    /// One part of a request too large to send whole.
    CommandChunk {
        /// Identity of the transfer this part belongs to.
        transfer_id: String,
        /// Correlation of the request being transferred.
        correlation: String,
        /// Zero-based index of this part.
        index: u16,
        /// Number of parts in the transfer.
        count: u16,
        /// Decoded size of the whole transfer.
        total_bytes: u32,
        /// Lowercase hex SHA-256 of the whole transfer.
        sha256: String,
        /// Base64 bytes of this part.
        data: String,
    },
    /// Interrupt the request with this correlation. One-way.
    Cancel {
        /// Correlation of the request to interrupt.
        correlation: String,
    },
    /// A one-way presentation signal.
    Notice(Notice),
    /// A runtime control state change.
    ControlState {
        /// The new state.
        state: RuntimeControlState,
    },
    /// Periodic liveness, never per request.
    Heartbeat {
        /// Monotonic heartbeat sequence.
        sequence: u32,
    },
    /// An uncorrelated service error, for example `adapter_incompatible`.
    Error {
        /// Closed error code.
        code: String,
        /// Human-readable description.
        message: String,
    },
}

/// The page assets the service ships to the extension in `hello_accepted`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Assets {
    /// Lowercase hex SHA-256 of `source`.
    pub id: String,
    /// The JavaScript that runs in the isolated world.
    pub source: String,
}
