//! The command line as a relay protocol 4 peer of the service.
//!
//! `ghostlight call` is an MCP client like any other (ADR-0197 Decision 17): it opens an `mcp`
//! stream on the `cli` channel, names the process that owns its session, initializes, and then
//! lists or calls tools. `status`, `doctor` and `open` use `control` streams, which read the
//! service's state or bring the workbench forward without opening a session. Nothing here starts
//! a service.

use std::path::Path;
use std::time::Instant;

use crate::intake::session::SessionMarker;
use ghostlight_relay::endpoint::{ConnectError, Connection};
use ghostlight_relay::frame::{self, FrameError};
use ghostlight_relay::protocol::{
    self, Control, ControlResult, Edge, McpFrame, Opening, Program, Role, CLI_CHANNEL,
};
use ghostlight_relay::{home, OPENING_DEADLINE};
use serde_json::{json, Value};
use thiserror::Error;

use crate::intake::listener::control;
use crate::intake::mcp::{content, method, result_field, JSONRPC_VERSION, LATEST_REVISION};
use crate::workbench::ReadinessSummary;

/// The label controlled tabs are grouped under for scripted work.
///
/// One stable label per channel, not one per calling program: the tab strip has a fixed budget of
/// attention, so a script's tabs group together instead of multiplying groups (ADR-0105).
pub const CLI_CLIENT_LABEL: &str = "ghostlight call";

/// Why the command line could not finish an exchange with the service.
#[derive(Debug, Error)]
pub enum ClientError {
    /// No service is running, or it could not be reached.
    #[error("Ghostlight is not running: {0}")]
    NoService(#[from] ConnectError),
    /// The service refused the connection, in its own words.
    #[error("{0}")]
    Refused(String),
    /// The service answered the request with an error, in its own words.
    #[error("{0}")]
    Rejected(String),
    /// The service closed the connection before it answered.
    #[error("the Ghostlight service closed the connection")]
    Closed,
    /// The service sent something the command line could not read.
    #[error("the Ghostlight service sent an unreadable answer: {0}")]
    Unreadable(String),
}

impl From<FrameError> for ClientError {
    fn from(error: FrameError) -> Self {
        Self::Unreadable(error.to_string())
    }
}

/// The program the command line presents itself as: a process of the service image.
fn edge() -> Edge {
    Edge::new(Program::Service, env!("CARGO_PKG_VERSION").into())
}

/// The opening of a `ghostlight call` session: an `mcp` stream on the command line's channel,
/// naming the session's owner when one was found.
fn mcp_opening(session: Option<Value>) -> Opening {
    let mut opening = Opening::new(Role::Mcp, edge());
    opening.channel = Some(CLI_CHANNEL.into());
    opening.session = session;
    opening
}

/// Open `opening` on the service of `home`, insisting that the service accepts it.
fn open(home: &Path, opening: &Opening) -> Result<Connection, ClientError> {
    let (connection, reply) = protocol::connect(home, opening, Instant::now() + OPENING_DEADLINE)?;
    if reply.accepted {
        Ok(connection)
    } else {
        Err(ClientError::Refused(reply.say.unwrap_or_default()))
    }
}

/// The home the command line talks to.
fn current_home() -> Result<std::path::PathBuf, ClientError> {
    home::home().map_err(|error| ClientError::NoService(ConnectError::Io(error)))
}

/// Run one control operation on the service of `home` and return its result value.
///
/// # Errors
///
/// Returns a [`ClientError`] when no service answers or the exchange fails.
pub fn control_at(home: &Path, operation: Control) -> Result<Value, ClientError> {
    let mut opening = Opening::new(Role::Control, edge());
    opening.control = Some(operation);
    let mut connection = open(home, &opening)?;
    connection
        .set_read_timeout(Some(OPENING_DEADLINE))
        .map_err(|error| ClientError::Unreadable(error.to_string()))?;
    match frame::read_frame::<ControlResult>(&mut connection)? {
        Some(ControlResult::Result { value }) => Ok(value),
        None => Err(ClientError::Closed),
    }
}

/// Run one control operation and return its result value.
///
/// # Errors
///
/// Returns a [`ClientError`] when no service answers or the exchange fails.
pub fn control(operation: Control) -> Result<Value, ClientError> {
    control_at(&current_home()?, operation)
}

/// Read the value of a control operation as the type the service answers it with.
fn control_as<T: serde::de::DeserializeOwned>(
    home: &Path,
    operation: Control,
) -> Result<T, ClientError> {
    serde_json::from_value(control_at(home, operation)?)
        .map_err(|error| ClientError::Unreadable(error.to_string()))
}

/// Read the running service's readiness without starting it or opening a session.
///
/// # Errors
///
/// Returns a [`ClientError`] when no service answers or the answer is not a readiness summary.
pub fn readiness() -> Result<ReadinessSummary, ClientError> {
    control_as(&current_home()?, Control::Readiness)
}

/// Read which service is running, without starting it or opening a session.
///
/// # Errors
///
/// Returns a [`ClientError`] when no service answers or the answer is not a status.
pub fn status() -> Result<control::Status, ClientError> {
    status_at(&current_home()?)
}

/// Read which service of `home` is running, without starting it or opening a session.
///
/// # Errors
///
/// Returns a [`ClientError`] when no service answers or the answer is not a status.
pub fn status_at(home: &Path) -> Result<control::Status, ClientError> {
    control_as(home, Control::Status)
}

/// Ask the running service to bring its workbench forward. Returns whether a workbench was there.
///
/// # Errors
///
/// Returns a [`ClientError`] when no service answers.
pub fn activate_workbench() -> Result<bool, ClientError> {
    Ok(control_as::<control::Shown>(&current_home()?, Control::Show)?.shown)
}

/// One finished tool call: the text block, the envelope, and any images that came with it.
#[derive(Clone, Debug, PartialEq)]
pub struct Invocation {
    /// The first text content block rendered by the service, if any.
    pub text: String,
    /// The structured result envelope.
    pub result: Value,
    /// Base64 image data, in the order the service sent it.
    pub images: Vec<String>,
}

/// One initialized MCP session with the service, used one request at a time.
#[derive(Debug)]
pub struct McpClient {
    socket: Connection,
    next_id: u64,
}

impl McpClient {
    /// Open an `mcp` stream on the `cli` channel and initialize the session.
    ///
    /// # Errors
    ///
    /// Returns a [`ClientError`] when no service answers, it refuses the session, or the
    /// initialization fails.
    pub fn connect(session: Option<SessionMarker>) -> Result<Self, ClientError> {
        let session = session
            .map(serde_json::to_value)
            .transpose()
            .map_err(|error| ClientError::Unreadable(error.to_string()))?;
        let socket = open(&current_home()?, &mcp_opening(session))?;
        let mut client = Self { socket, next_id: 1 };
        client.request(
            method::INITIALIZE,
            json!({
                "protocolVersion": LATEST_REVISION,
                "capabilities": {},
                "clientInfo": {"name": CLI_CLIENT_LABEL, "version": env!("CARGO_PKG_VERSION")},
            }),
        )?;
        client.send(&json!({"jsonrpc": JSONRPC_VERSION, "method": method::INITIALIZED}))?;
        Ok(client)
    }

    /// The names of the tools the service offers this session.
    ///
    /// # Errors
    ///
    /// Returns a [`ClientError`] when the request fails.
    pub fn tool_names(&mut self) -> Result<Vec<String>, ClientError> {
        let listed = self.request(method::TOOLS_LIST, json!({}))?;
        Ok(listed
            .get("tools")
            .and_then(Value::as_array)
            .map(|tools| {
                tools
                    .iter()
                    .filter_map(|tool| tool.get("name").and_then(Value::as_str))
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default())
    }

    /// Call one tool and wait for its result.
    ///
    /// # Errors
    ///
    /// Returns a [`ClientError`] when the request fails or the service rejects it.
    pub fn call(&mut self, tool: &str, input: Value) -> Result<Invocation, ClientError> {
        let called = self.request(
            method::TOOLS_CALL,
            json!({"name": tool, "arguments": input}),
        )?;
        let blocks = called.get(result_field::CONTENT).and_then(Value::as_array);
        let text = blocks
            .and_then(|blocks| {
                blocks.iter().find_map(|block| {
                    (block.get("type").and_then(Value::as_str) == Some(content::TEXT))
                        .then(|| block.get("text").and_then(Value::as_str))
                        .flatten()
                })
            })
            .unwrap_or_default()
            .to_owned();
        let images = blocks
            .map(|blocks| {
                blocks
                    .iter()
                    .filter(|block| {
                        block.get("type").and_then(Value::as_str) == Some(content::IMAGE)
                    })
                    .filter_map(|block| block.get("data").and_then(Value::as_str))
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        Ok(Invocation {
            text,
            result: called
                .get(result_field::STRUCTURED)
                .cloned()
                .unwrap_or(Value::Null),
            images,
        })
    }

    /// Send one request and return its result, skipping notices and resume tokens on the way.
    fn request(&mut self, name: &str, params: Value) -> Result<Value, ClientError> {
        let id = self.next_id;
        self.next_id += 1;
        self.send(
            &json!({"jsonrpc": JSONRPC_VERSION, "id": id, "method": name, "params": params}),
        )?;
        loop {
            let Some(frame) = frame::read_frame::<McpFrame>(&mut self.socket)? else {
                return Err(ClientError::Closed);
            };
            let McpFrame::Message { line } = frame else {
                continue;
            };
            let message: Value = serde_json::from_str(&line)
                .map_err(|error| ClientError::Unreadable(error.to_string()))?;
            if message.get("id") != Some(&json!(id)) {
                continue;
            }
            if let Some(result) = message.get("result") {
                return Ok(result.clone());
            }
            let detail = message
                .pointer("/error/message")
                .and_then(Value::as_str)
                .unwrap_or_default();
            return Err(ClientError::Rejected(detail.into()));
        }
    }

    /// Write one MCP line to the service.
    fn send(&mut self, line: &Value) -> Result<(), ClientError> {
        frame::write_frame(
            &mut self.socket,
            &McpFrame::Message {
                line: line.to_string(),
            },
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use ghostlight_relay::RELAY;
    use serde_json::json;

    use super::mcp_opening;

    /// The service picks the governing channel (`channels.cli.enabled`,
    /// `IntakeChannel::of_opening` in `intake/session.rs`) from the channel word of this opening,
    /// and reads a missing or other word as an MCP client (ADR-0202 Decision 22, commit
    /// 1c025dea). An absent session owner is left out, not sent as null.
    #[test]
    fn a_command_line_call_opens_an_mcp_stream_on_the_cli_channel_with_its_session_owner() {
        let session = json!({"kind": "process", "pid": 7, "started_at": 9, "name": "bash.exe"});
        let edge = json!({
            "program": "service",
            "revision": RELAY,
            "build": env!("CARGO_PKG_VERSION"),
        });
        assert_eq!(
            serde_json::to_value(mcp_opening(Some(session.clone()))).unwrap(),
            json!({
                "relay": RELAY,
                "role": "mcp",
                "edge": edge,
                "channel": "cli",
                "session": session,
            })
        );
        assert_eq!(
            serde_json::to_value(mcp_opening(None)).unwrap(),
            json!({"relay": RELAY, "role": "mcp", "edge": edge, "channel": "cli"})
        );
    }
}
