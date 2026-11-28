//! The closed route table, the context gate and the answer to each route.
//!
//! Every request passes the same gates in the same order: the `Host` header, protocol upgrades and
//! framing, the route, the context the request is in, the checks every change must pass, the
//! route's answer for that context, the rate limit of a watcher, and the body. A route not in the
//! table is not served, and a context a route does not name is refused (ADR-0199, amendment of
//! 2026-10-15).

use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};

use super::assets::{self, Asset};
use super::events::{Refused, EVENT_STREAM_TYPE};
use super::http::{header, Head, Incoming, Method, Response, Status};
use super::limits::retry_after_seconds;
use super::{same_secret, Shared};
use crate::agent::ICON_DIRECTORY;
use crate::host::HarnessAction;
use crate::language::setup::SetupAction;
use crate::language::workbench as words;
use crate::session::approvals::ApprovalChoice;
use crate::workbench::context::{availability, WebAct, WebContext};
use crate::workbench::parts::{Audience, Part, Projection};
use crate::workbench::{
    validate_policy_document, validate_search_query, HarnessActError, PageAddress,
    PolicyWriteError, RuntimeSource, WorkbenchDestination, WorkbenchRuntimeIntent,
    POLICY_DOCUMENT_LIMIT,
};

/// The prefix of every route that carries data or takes a change.
const API_PREFIX: &str = "/api/";

/// The bearer scheme, with the space that follows it.
const BEARER_PREFIX: &str = "Bearer ";

/// The authentication scheme a refused request is told to use.
pub(super) const BEARER_SCHEME: &str = "Bearer";

/// The type of every JSON body.
const JSON_TYPE: &str = "application/json";

/// The type sent with a JSON body.
const JSON_RESPONSE_TYPE: &str = "application/json; charset=utf-8";

/// The most a small request body holds.
pub(super) const SMALL_BODY: usize = 4 * 1024;

/// The room a policy document's envelope, `{"document":""}`, takes in its body, with spare.
const DOCUMENT_ENVELOPE: usize = 64;

/// The most a request body holding a policy document holds: a document at
/// [`POLICY_DOCUMENT_LIMIT`] with every byte escaped as two, as JSON writes a quote, a backslash
/// or a line break, in its envelope. So the document's own limit, and its sentence, decide (U-D1).
pub(super) const POLICY_BODY: usize = POLICY_DOCUMENT_LIMIT * 2 + DOCUMENT_ENVELOPE;

/// The value of Sec-Fetch-Site for a request from the same origin.
const FETCH_SAME_ORIGIN: &str = "same-origin";

/// The value of Sec-Fetch-Site for a request the person typed or bookmarked.
const FETCH_NONE: &str = "none";

/// How a page is cached: kept, but checked against its tag every time.
const PAGE_CACHE: &str = "no-cache";

/// How a data response is cached: not at all.
pub(super) const API_CACHE: &str = "no-store";

/// Every response: the browser takes the type it is given and guesses none.
pub(super) const NOSNIFF: &str = "nosniff";
/// Every response: a request from the page says nothing of where it came from.
pub(super) const NO_REFERRER: &str = "no-referrer";
/// Every response: only this origin may load it.
pub(super) const SAME_ORIGIN_ONLY: &str = "same-origin";
/// A page: no other page may frame it.
pub(super) const DENY_FRAMES: &str = "DENY";

/// What a page may load and do: its own origin, no frames, no plugins, no forms.
pub(super) const PAGE_POLICY: &str =
    "default-src 'self'; connect-src 'self'; img-src 'self' data:; \
style-src 'self'; script-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; \
form-action 'none'; frame-ancestors 'none'";

/// What an agent's image may do once loaded: nothing. An image needs no policy to show, the
/// packaged tiles need nothing beyond their own markup, and an image opened on its own runs
/// nothing.
pub(super) const IMAGE_POLICY: &str = "default-src 'none'; sandbox";

/// Every route that is not a page file.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Api {
    Context,
    Snapshot,
    Events,
    Policy,
    Search,
    PolicyPreview,
    Rescan,
    Window,
    Runtime,
    PutPolicy,
    DeletePolicy,
    SetDiagnostics,
    SetWatching,
    SetupAll,
    HarnessAct,
    TestNotification,
    Open,
    RevealDiagnostics,
    Locate,
    SetupAct,
    Quit,
    CheckUpdate,
    InstallUpdate,
    DecideApproval,
}

/// What a route does, which decides whom it answers: a read answers every context that receives
/// data, and an act answers a context exactly when [`availability`] says the act is available
/// there, the same answer the context document gives the page.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Does {
    /// It reads what the context's audience is shown.
    Read,
    /// It does this act.
    Act(WebAct),
    /// It does the runtime intent its body names, which `runtime()` gates as that intent's act.
    Intent,
}

struct Route {
    api: Api,
    method: Method,
    path: &'static str,
    does: Does,
    body_cap: usize,
}

const fn route(api: Api, method: Method, path: &'static str, does: Does, body_cap: usize) -> Route {
    Route {
        api,
        method,
        path,
        does,
        body_cap,
    }
}

/// The closed table. Anything not here is not served.
static ROUTES: [Route; 24] = [
    route(Api::Context, Method::Get, "/api/context", Does::Read, 0),
    route(Api::Snapshot, Method::Get, "/api/snapshot", Does::Read, 0),
    route(Api::Events, Method::Get, "/api/events", Does::Read, 0),
    route(Api::Policy, Method::Get, "/api/policy", Does::Read, 0),
    route(
        Api::Search,
        Method::Post,
        "/api/search",
        Does::Act(WebAct::Search),
        SMALL_BODY,
    ),
    route(
        Api::PolicyPreview,
        Method::Post,
        "/api/policy/preview",
        Does::Act(WebAct::CheckPolicy),
        POLICY_BODY,
    ),
    route(
        Api::Rescan,
        Method::Post,
        "/api/integrations/rescan",
        Does::Act(WebAct::Rescan),
        SMALL_BODY,
    ),
    route(
        Api::Window,
        Method::Post,
        "/api/window",
        Does::Act(WebAct::ContinueInWindow),
        SMALL_BODY,
    ),
    route(
        Api::Runtime,
        Method::Post,
        "/api/runtime",
        Does::Intent,
        SMALL_BODY,
    ),
    route(
        Api::PutPolicy,
        Method::Put,
        "/api/policy/user",
        Does::Act(WebAct::ApplyPolicy),
        POLICY_BODY,
    ),
    route(
        Api::DeletePolicy,
        Method::Delete,
        "/api/policy/user",
        Does::Act(WebAct::RemovePolicy),
        SMALL_BODY,
    ),
    route(
        Api::SetDiagnostics,
        Method::Put,
        "/api/controls/diagnostics",
        Does::Act(WebAct::SetDiagnostics),
        SMALL_BODY,
    ),
    route(
        Api::SetWatching,
        Method::Put,
        "/api/controls/watching",
        Does::Act(WebAct::SetWatching),
        SMALL_BODY,
    ),
    route(
        Api::SetupAll,
        Method::Post,
        "/api/integrations/setup-all",
        Does::Act(WebAct::SetupAll),
        SMALL_BODY,
    ),
    route(
        Api::HarnessAct,
        Method::Post,
        "/api/integrations/act",
        Does::Act(WebAct::HarnessAct),
        SMALL_BODY,
    ),
    route(
        Api::TestNotification,
        Method::Post,
        "/api/notifications/test",
        Does::Act(WebAct::TestNotification),
        SMALL_BODY,
    ),
    route(
        Api::Open,
        Method::Post,
        "/api/open",
        Does::Act(WebAct::Open),
        SMALL_BODY,
    ),
    route(
        Api::RevealDiagnostics,
        Method::Post,
        "/api/diagnostics/reveal",
        Does::Act(WebAct::RevealDiagnostics),
        SMALL_BODY,
    ),
    route(
        Api::Locate,
        Method::Post,
        "/api/integrations/locate",
        Does::Act(WebAct::Locate),
        SMALL_BODY,
    ),
    route(
        Api::SetupAct,
        Method::Post,
        "/api/setup/act",
        Does::Act(WebAct::SetupAct),
        SMALL_BODY,
    ),
    route(
        Api::Quit,
        Method::Post,
        "/api/quit",
        Does::Act(WebAct::Quit),
        SMALL_BODY,
    ),
    route(
        Api::CheckUpdate,
        Method::Post,
        "/api/update/check",
        Does::Act(WebAct::CheckUpdate),
        SMALL_BODY,
    ),
    route(
        Api::InstallUpdate,
        Method::Post,
        "/api/update/install",
        Does::Act(WebAct::InstallUpdate),
        SMALL_BODY,
    ),
    route(
        Api::DecideApproval,
        Method::Post,
        "/api/approvals/decide",
        Does::Act(WebAct::DecideApproval),
        SMALL_BODY,
    ),
];

/// The method and path of every route in the table, for the test that keeps it equal to the
/// routes the page calls.
#[cfg(test)]
pub(super) fn table() -> Vec<(Method, &'static str)> {
    ROUTES
        .iter()
        .map(|route| (route.method, route.path))
        .collect()
}

/// The closed codes an error body carries.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ErrorCode {
    WrongKey,
    NeedsWindow,
    WatchingOff,
    TooMany,
    TooManyScreens,
    TooLarge,
    BadRequest,
    UnsupportedType,
    CrossSite,
    NotFound,
    MethodNotAllowed,
    Misdirected,
    Stale,
    Refused,
}

impl ErrorCode {
    const fn token(self) -> &'static str {
        match self {
            Self::WrongKey => "wrong_key",
            Self::NeedsWindow => "needs_window",
            Self::WatchingOff => "watching_off",
            Self::TooMany => "too_many",
            Self::TooManyScreens => "too_many_screens",
            Self::TooLarge => "too_large",
            Self::BadRequest => "bad_request",
            Self::UnsupportedType => "unsupported_type",
            Self::CrossSite => "cross_site",
            Self::NotFound => "not_found",
            Self::MethodNotAllowed => "method_not_allowed",
            Self::Misdirected => "misdirected",
            Self::Stale => "stale",
            Self::Refused => "refused",
        }
    }
}

fn json_response(status: Status, body: &Value) -> Response {
    Response::new(status).with_body(
        JSON_RESPONSE_TYPE,
        serde_json::to_vec(body).expect("a JSON value serializes"),
    )
}

fn failure(status: Status, code: ErrorCode, message: &str) -> Response {
    json_response(
        status,
        &json!({ "error": { "code": code.token(), "message": message } }),
    )
}

fn needs_window() -> Response {
    failure(
        Status::Unauthorized,
        ErrorCode::NeedsWindow,
        words::CHANGE_IN_WINDOW,
    )
    .with_header(header::WWW_AUTHENTICATE, BEARER_SCHEME)
}

/// Refuse `act` where the context document says it is not available there: a watcher is told to
/// use the window, and a tab while watching is off that watching is off.
fn may(act: WebAct, context: WebContext) -> Result<(), Response> {
    if availability(act, context).available {
        Ok(())
    } else if context == WebContext::Closed {
        Err(watching_off())
    } else {
        Err(needs_window())
    }
}

fn wrong_key() -> Response {
    failure(Status::Unauthorized, ErrorCode::WrongKey, words::WRONG_KEY)
        .with_header(header::WWW_AUTHENTICATE, BEARER_SCHEME)
}

fn watching_off() -> Response {
    failure(
        Status::Forbidden,
        ErrorCode::WatchingOff,
        words::WATCHING_OFF,
    )
}

fn too_many(wait: Duration) -> Response {
    failure(Status::TooManyRequests, ErrorCode::TooMany, words::TOO_MANY)
        .with_header(header::RETRY_AFTER, retry_after_seconds(wait).to_string())
}

fn bad_request() -> Response {
    failure(
        Status::BadRequest,
        ErrorCode::BadRequest,
        words::BAD_REQUEST,
    )
}

fn refused(message: &str) -> Response {
    failure(Status::Unprocessable, ErrorCode::Refused, message)
}

/// The answer to a request the server could not read.
pub(super) fn unreadable() -> Response {
    decorate(bad_request(), "")
}

/// Add the headers every response carries.
fn decorate(response: Response, path: &str) -> Response {
    let mut response = response
        .with_header(header::NOSNIFF, NOSNIFF)
        .with_header(header::REFERRER_POLICY, NO_REFERRER)
        .with_header(header::RESOURCE_POLICY, SAME_ORIGIN_ONLY);
    if path.starts_with(API_PREFIX) {
        response = response.with_header(header::CACHE_CONTROL, API_CACHE);
    }
    if response
        .header(header::CONTENT_TYPE)
        .is_some_and(|kind| kind.starts_with("text/html"))
    {
        response = response
            .with_header(header::FRAME_OPTIONS, DENY_FRAMES)
            .with_header(header::CONTENT_SECURITY_POLICY, PAGE_POLICY);
    }
    response
}

/// Answer one request.
pub(super) fn answer(shared: &Shared, head: &Head, incoming: &mut Incoming) -> Response {
    decorate(respond(shared, head, incoming), &head.path)
}

/// Whether a path could name a file outside the table.
fn unsafe_path(path: &str) -> bool {
    path.contains("..") || path.contains('%') || path.contains('\\')
}

fn respond(shared: &Shared, head: &Head, incoming: &mut Incoming) -> Response {
    // 2. Only this server's own address is served.
    let own = format!("127.0.0.1:{}", shared.port);
    let localhost = format!("localhost:{}", shared.port);
    match head.header(header::HOST) {
        Some(host) if host == own => {}
        Some(host)
            if host == localhost
                && matches!(head.method, Method::Get | Method::Head)
                && !head.path.starts_with(API_PREFIX) =>
        {
            return Response::new(Status::PermanentRedirect)
                .with_header(header::LOCATION, format!("http://{own}{}", head.path));
        }
        _ => {
            return failure(
                Status::Misdirected,
                ErrorCode::Misdirected,
                words::MISDIRECTED,
            );
        }
    }

    // 3. No protocol change, no framing the server does not read, no preflight.
    if head.header(header::UPGRADE).is_some() || head.header(header::TRANSFER_ENCODING).is_some() {
        return bad_request();
    }
    if head.method == Method::Options || head.method == Method::Other {
        return failure(
            Status::MethodNotAllowed,
            ErrorCode::MethodNotAllowed,
            words::METHOD_NOT_ALLOWED,
        );
    }

    // 4. The route.
    let target = match find(head) {
        Ok(target) => target,
        Err(response) => return response,
    };

    // 5. The context.
    let context = match context_of(shared, head) {
        Ok(context) => context,
        Err(response) => return response,
    };

    // 6. Every change must be JSON from this origin.
    if matches!(head.method, Method::Post | Method::Put | Method::Delete) {
        if let Err(response) = check_change(shared, head) {
            return response;
        }
    }

    match target {
        Target::Page(asset) => page(head, asset),
        Target::AgentImage(_) if context == WebContext::Closed => watching_off(),
        Target::AgentImage(agent_id) => agent_image(shared, head, agent_id),
        Target::Api(route) => api(shared, route, context, head, incoming),
    }
}

enum Target<'a> {
    Page(&'static Asset),
    /// The image of the agent with this catalog id. Which image it is says what is installed on
    /// this computer, so it answers the window and a watcher and, while watching is off, says so
    /// like every data route, whatever the id. The page fetches it, with its bearer when it has
    /// one, rather than drawing it by address.
    AgentImage(&'a str),
    Api(&'static Route),
}

/// The agent id an image path names: `/agent-icons/<id>`.
fn image_path(path: &str) -> Option<&str> {
    path.strip_prefix('/')?
        .strip_prefix(ICON_DIRECTORY)?
        .strip_prefix('/')
        .filter(|id| !id.is_empty() && !id.contains('/'))
}

/// Find the route a request names, or the refusal that says why there is none.
fn find(head: &Head) -> Result<Target<'_>, Response> {
    let not_found = || failure(Status::NotFound, ErrorCode::NotFound, words::NOT_FOUND);
    if unsafe_path(&head.path) {
        return Err(not_found());
    }
    if let Some(agent_id) = image_path(&head.path) {
        return if matches!(head.method, Method::Get | Method::Head) {
            Ok(Target::AgentImage(agent_id))
        } else {
            Err(method_not_allowed(&[Method::Get, Method::Head]))
        };
    }
    if let Some(asset) = assets::lookup(&head.path) {
        return if matches!(head.method, Method::Get | Method::Head) {
            Ok(Target::Page(asset))
        } else {
            Err(method_not_allowed(&[Method::Get, Method::Head]))
        };
    }
    let mut allowed = Vec::new();
    for route in &ROUTES {
        if route.path != head.path {
            continue;
        }
        if route.method == head.method {
            return Ok(Target::Api(route));
        }
        allowed.push(route.method);
    }
    if allowed.is_empty() {
        Err(not_found())
    } else {
        Err(method_not_allowed(&allowed))
    }
}

fn method_not_allowed(allowed: &[Method]) -> Response {
    let list: Vec<&str> = allowed.iter().map(|method| method.token()).collect();
    failure(
        Status::MethodNotAllowed,
        ErrorCode::MethodNotAllowed,
        words::METHOD_NOT_ALLOWED,
    )
    .with_header(header::ALLOW, list.join(", "))
}

/// Whether a request carries this start's bearer.
pub(super) fn carries_bearer(shared: &Shared, head: &Head) -> bool {
    head.header(header::AUTHORIZATION)
        .and_then(|value| value.strip_prefix(BEARER_PREFIX))
        .is_some_and(|token| same_secret(token.as_bytes(), shared.bearer.as_bytes()))
}

/// The context of a request: the bearer makes it Control; none makes it Watch or Closed.
fn context_of(shared: &Shared, head: &Head) -> Result<WebContext, Response> {
    match head.header(header::AUTHORIZATION) {
        None => Ok(if shared.watching.is_on() {
            WebContext::Watch
        } else {
            WebContext::Closed
        }),
        Some(value) => {
            let carried = value.strip_prefix(BEARER_PREFIX);
            if carried.is_some_and(|token| same_secret(token.as_bytes(), shared.bearer.as_bytes()))
            {
                Ok(WebContext::Control)
            } else {
                Err(wrong_key())
            }
        }
    }
}

/// A change is JSON, and comes from this origin when the browser says where it comes from.
fn check_change(shared: &Shared, head: &Head) -> Result<(), Response> {
    let has_body = head.content_length > 0;
    if head.method != Method::Delete || has_body {
        let json = head.header(header::CONTENT_TYPE).is_some_and(|kind| {
            kind.split(';')
                .next()
                .is_some_and(|media| media.trim().eq_ignore_ascii_case(JSON_TYPE))
        });
        if !json {
            return Err(failure(
                Status::UnsupportedMediaType,
                ErrorCode::UnsupportedType,
                words::UNSUPPORTED_TYPE,
            ));
        }
    }
    let cross_site = || failure(Status::Forbidden, ErrorCode::CrossSite, words::CROSS_SITE);
    let origin = format!("http://127.0.0.1:{}", shared.port);
    if head
        .header(header::ORIGIN)
        .is_some_and(|value| value != origin)
    {
        return Err(cross_site());
    }
    if head
        .header(header::SEC_FETCH_SITE)
        .is_some_and(|value| value != FETCH_SAME_ORIGIN && value != FETCH_NONE)
    {
        return Err(cross_site());
    }
    Ok(())
}

fn page(head: &Head, asset: &'static Asset) -> Response {
    let tag = assets::etag(asset);
    let unchanged = head
        .header(header::IF_NONE_MATCH)
        .is_some_and(|value| value == tag);
    let response = if unchanged {
        Response::new(Status::NotModified)
    } else {
        Response::new(Status::Ok).with_body(asset.kind.media_type(), asset.bytes.to_vec())
    };
    response
        .with_header(header::ETAG, tag)
        .with_header(header::CACHE_CONTROL, PAGE_CACHE)
}

/// Serve the image the service has for the catalog agent `agent_id` now (its app's own icon, else
/// its monogram), tagged with its version and with a policy that lets it run nothing. An id
/// outside the catalog is not found.
fn agent_image(shared: &Shared, head: &Head, agent_id: &str) -> Response {
    let Some(image) = shared.facade.agent_image(agent_id) else {
        return failure(Status::NotFound, ErrorCode::NotFound, words::NOT_FOUND);
    };
    let tag = format!("\"{}\"", image.version);
    let unchanged = head
        .header(header::IF_NONE_MATCH)
        .is_some_and(|value| value == tag);
    let response = if unchanged {
        Response::new(Status::NotModified)
    } else {
        Response::new(Status::Ok).with_body(image.media_type, image.bytes)
    };
    response
        .with_header(header::ETAG, tag)
        .with_header(header::CACHE_CONTROL, PAGE_CACHE)
        .with_header(header::CONTENT_SECURITY_POLICY, IMAGE_POLICY)
}

fn api(
    shared: &Shared,
    route: &Route,
    context: WebContext,
    head: &Head,
    incoming: &mut Incoming,
) -> Response {
    // 7. The route's answer for the context.
    let audience = match context {
        WebContext::Control => Audience::Control,
        WebContext::Watch => {
            if let Does::Act(act) = route.does {
                if let Err(response) = may(act, context) {
                    return response;
                }
            }
            Audience::Watch
        }
        WebContext::Closed => {
            if route.api == Api::Context {
                return json_response(Status::Ok, &shared.facade.context_document(context));
            }
            return watching_off();
        }
    };
    let projection = Projection::new(audience);
    let watching = audience == Audience::Watch;

    // 8. A watcher's rate limit.
    let mut preview_permit = None;
    if watching {
        match route.api {
            Api::Search => {
                if let Err(wait) = shared.limits.search() {
                    return too_many(wait);
                }
            }
            Api::PolicyPreview => match shared.limits.preview() {
                Ok(permit) => preview_permit = Some(permit),
                Err(wait) => return too_many(wait),
            },
            Api::Window => {
                if let Err(wait) = shared.limits.window() {
                    return too_many(wait);
                }
            }
            _ => {}
        }
    }

    // 9. The body.
    let body = match read_body(route, head, incoming) {
        Ok(body) => body,
        Err(response) => return response,
    };

    let response = match route.api {
        Api::Context => json_response(Status::Ok, &shared.facade.context_document(context)),
        Api::Snapshot => snapshot(shared, head, &projection),
        Api::Events => events(shared, context),
        Api::Policy => json_response(Status::Ok, &projection.policy(&shared.facade.policy())),
        Api::Search => search(shared, &body),
        Api::PolicyPreview => preview(shared, &body),
        Api::Rescan => acted(shared, rescan(shared, &projection, watching, &body)),
        Api::Window => window(shared, &body),
        Api::Runtime => acted(shared, runtime(shared, &body, context)),
        Api::PutPolicy => acted(shared, put_policy(shared, head, &body)),
        Api::DeletePolicy => acted(shared, delete_policy(shared, head)),
        Api::SetDiagnostics => acted(shared, set_diagnostics(shared, &projection, &body)),
        Api::SetWatching => acted(shared, set_watching(shared, &projection, &body)),
        Api::SetupAll => acted(shared, setup_all(shared, &body)),
        Api::HarnessAct => acted(shared, harness_act(shared, &projection, &body)),
        Api::TestNotification => test_notification(shared, &body),
        Api::Open => open(shared, &body),
        Api::RevealDiagnostics => reveal_diagnostics(shared, &body),
        Api::Locate => acted(shared, locate(shared, &projection, &body)),
        Api::SetupAct => setup_act(shared, &body),
        Api::Quit => quit(shared, &body),
        Api::CheckUpdate => check_update(shared, &body),
        Api::InstallUpdate => install_update(shared, &body),
        Api::DecideApproval => acted(shared, decide_approval(shared, &body)),
    };
    drop(preview_permit);
    response
}

fn read_body(route: &Route, head: &Head, incoming: &mut Incoming) -> Result<Vec<u8>, Response> {
    if !matches!(head.method, Method::Post | Method::Put | Method::Delete) {
        return Ok(Vec::new());
    }
    if head.content_length > route.body_cap {
        return Err(failure(
            Status::PayloadTooLarge,
            ErrorCode::TooLarge,
            words::TOO_LARGE,
        ));
    }
    incoming
        .read_body(head.content_length)
        .map_err(|_| bad_request())
}

/// Read a body that must be one JSON object holding exactly the arguments `T` names.
fn decode<T: DeserializeOwned>(body: &[u8]) -> Result<T, Response> {
    let value: Value = serde_json::from_slice(body).map_err(|_| bad_request())?;
    if !value.is_object() {
        return Err(bad_request());
    }
    serde_json::from_value(value).map_err(|_| bad_request())
}

/// A body with no arguments: an empty JSON object.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NoArguments {}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SearchArguments {
    query: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DocumentArguments {
    document: String,
}

/// The views the window can be asked to bring forward.
#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum WindowView {
    Workbench,
}

/// The body of a request to bring the window forward: the view, and where in the page to open.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WindowArguments {
    view: WindowView,
    /// A place in the page. An unknown one makes the request a bad request.
    address: Option<PageAddress>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RuntimeArguments {
    intent: WorkbenchRuntimeIntent,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DiagnosticsArguments {
    on: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WatchingArguments {
    watch: bool,
}

/// The client acts a page can ask for. A check is not one: it changes nothing.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum HarnessWebAct {
    Install,
    Fix,
    Uninstall,
}

impl From<HarnessWebAct> for HarnessAction {
    fn from(act: HarnessWebAct) -> Self {
        match act {
            HarnessWebAct::Install => Self::Install,
            HarnessWebAct::Fix => Self::Fix,
            HarnessWebAct::Uninstall => Self::Uninstall,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HarnessArguments {
    id: String,
    action: HarnessWebAct,
    expected_state: String,
}

/// What the page asks to have opened: a destination from the closed vocabulary or a host's
/// download page by its harness id, and exactly one of the two.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OpenArguments {
    destination: Option<WorkbenchDestination>,
    harness: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LocateArguments {
    id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DecideApprovalArguments {
    id: String,
    choice: ApprovalChoice,
}

/// The query key that names the parts a snapshot should hold.
const PARTS_KEY: &str = "parts";

/// The parts a request asks for: every part when it names none.
fn requested_parts(query: Option<&str>) -> Result<Vec<Part>, Response> {
    let Some(query) = query else {
        return Ok(Part::ALL.to_vec());
    };
    let Some(list) = url::form_urlencoded::parse(query.as_bytes())
        .find(|(key, _)| key == PARTS_KEY)
        .map(|(_, value)| value.into_owned())
    else {
        return Ok(Part::ALL.to_vec());
    };
    let mut parts = Vec::new();
    for token in list.split(',') {
        let part = Part::from_token(token).map_err(|_| bad_request())?;
        if parts.contains(&part) {
            return Err(bad_request());
        }
        parts.push(part);
    }
    Ok(parts)
}

fn snapshot(shared: &Shared, head: &Head, projection: &Projection) -> Response {
    let parts = match requested_parts(head.query.as_deref()) {
        Ok(parts) => parts,
        Err(response) => return response,
    };
    // One look serves every part asked for, so the parts of one answer describe one moment.
    let look = shared.facade.look();
    let body = projection.parts(&parts, &look);
    json_response(
        Status::Ok,
        &json!({ "seq": look.seq(), "instance": shared.instance, "parts": body }),
    )
}

/// Open the live stream. It carries the changes numbered above the sequence its hello names.
fn events(shared: &Shared, context: WebContext) -> Response {
    match shared.events.open(context, || shared.facade.current_seq()) {
        Ok(subscription) => Response::new(Status::Ok)
            .with_header(header::CONTENT_TYPE, EVENT_STREAM_TYPE)
            .with_events(subscription),
        Err(Refused::WatchingOff) => watching_off(),
        Err(Refused::TooManyScreens) => failure(
            Status::ServiceUnavailable,
            ErrorCode::TooManyScreens,
            words::TOO_MANY_SCREENS,
        ),
    }
}

/// Name the last change an act caused, so a page can wait for that change instead of asking
/// again. Only an act that happened says so.
fn acted(shared: &Shared, response: Response) -> Response {
    if response.status == Status::Ok {
        response.with_header(header::SEQ, shared.facade.current_seq().to_string())
    } else {
        response
    }
}

fn search(shared: &Shared, body: &[u8]) -> Response {
    let arguments: SearchArguments = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    if let Err(message) = validate_search_query(&arguments.query) {
        return refused(&message);
    }
    // Search reads only what a watcher is shown, so no hit needs filtering for one.
    let hits = shared.facade.search(&arguments.query);
    json_response(
        Status::Ok,
        &serde_json::to_value(hits).expect("search hits are plain data"),
    )
}

fn preview(shared: &Shared, body: &[u8]) -> Response {
    let arguments: DocumentArguments = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    if let Err(message) = validate_policy_document(&arguments.document) {
        return refused(&message);
    }
    match shared.facade.preview_user_policy(&arguments.document) {
        Ok(preview) => json_response(
            Status::Ok,
            &serde_json::to_value(preview).expect("a preview is plain data"),
        ),
        Err(message) => refused(&message),
    }
}

fn rescan(shared: &Shared, projection: &Projection, watching: bool, body: &[u8]) -> Response {
    if let Err(response) = decode::<NoArguments>(body) {
        return response;
    }
    let scan = || {
        shared
            .facade
            .refresh_harnesses()
            .map_err(|error| error.to_string())
    };
    let outcome = if watching {
        shared
            .limits
            .rescan_for_watcher(scan, || Ok(shared.facade.cached_harnesses()))
    } else {
        shared.limits.rescan_for_window(scan)
    };
    match outcome {
        Ok(summaries) => json_response(Status::Ok, &projection.harnesses(&summaries)),
        Err(message) => refused(&message),
    }
}

fn window(shared: &Shared, body: &[u8]) -> Response {
    let WindowArguments {
        view: WindowView::Workbench,
        address,
    } = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    match shared.facade.reveal(address) {
        Ok(()) => json_response(Status::Ok, &json!({})),
        Err(error) => refused(&error.to_string()),
    }
}

fn runtime(shared: &Shared, body: &[u8], context: WebContext) -> Response {
    let arguments: RuntimeArguments = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    if let Err(response) = may(arguments.intent.into(), context) {
        return response;
    }
    let watching = context == WebContext::Watch;
    if watching {
        if let Err(wait) = shared.limits.hold() {
            return too_many(wait);
        }
    }
    let source = if watching {
        RuntimeSource::Watcher
    } else {
        RuntimeSource::Window
    };
    let result = shared
        .facade
        .apply_runtime_control(arguments.intent.into(), source);
    json_response(
        Status::Ok,
        &serde_json::to_value(result).expect("an intent result is plain data"),
    )
}

/// The tag a write quotes, without the quotes a client may put around it.
fn if_match(head: &Head) -> Option<&str> {
    head.header(header::IF_MATCH).map(|value| {
        let value = value.strip_prefix("W/").unwrap_or(value);
        value.trim_matches('"')
    })
}

fn precondition_required() -> Response {
    failure(
        Status::PreconditionRequired,
        ErrorCode::Stale,
        words::STALE_POLICY,
    )
}

fn policy_write_failure(error: PolicyWriteError) -> Response {
    match error {
        PolicyWriteError::Stale => failure(
            Status::PreconditionFailed,
            ErrorCode::Stale,
            words::STALE_POLICY,
        ),
        PolicyWriteError::Authoring(error) => refused(&error.to_string()),
    }
}

fn put_policy(shared: &Shared, head: &Head, body: &[u8]) -> Response {
    let Some(tag) = if_match(head) else {
        return precondition_required();
    };
    let arguments: DocumentArguments = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    if let Err(message) = validate_policy_document(&arguments.document) {
        return refused(&message);
    }
    match shared.facade.apply_user_policy_if(&arguments.document, tag) {
        Ok(result) => json_response(
            Status::Ok,
            &serde_json::to_value(result).expect("an intent result is plain data"),
        ),
        Err(error) => policy_write_failure(error),
    }
}

fn delete_policy(shared: &Shared, head: &Head) -> Response {
    let Some(tag) = if_match(head) else {
        return precondition_required();
    };
    match shared.facade.remove_user_policy_if(tag) {
        Ok(result) => json_response(
            Status::Ok,
            &serde_json::to_value(result).expect("an intent result is plain data"),
        ),
        Err(error) => policy_write_failure(error),
    }
}

fn set_diagnostics(shared: &Shared, projection: &Projection, body: &[u8]) -> Response {
    let arguments: DiagnosticsArguments = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    let report = shared.facade.set_diagnostics(arguments.on);
    json_response(Status::Ok, &projection.diagnostics_report(&report))
}

fn set_watching(shared: &Shared, projection: &Projection, body: &[u8]) -> Response {
    let arguments: WatchingArguments = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    match shared.facade.set_watching(arguments.watch) {
        Ok(controls) => json_response(Status::Ok, &projection.controls(&controls)),
        Err(error) => refused(&error.to_string()),
    }
}

fn setup_all(shared: &Shared, body: &[u8]) -> Response {
    if let Err(response) = decode::<NoArguments>(body) {
        return response;
    }
    match shared.facade.setup_detected_harnesses() {
        Ok(result) => json_response(
            Status::Ok,
            &serde_json::to_value(result).expect("a setup result is plain data"),
        ),
        Err(error) => refused(&error.to_string()),
    }
}

fn harness_act(shared: &Shared, projection: &Projection, body: &[u8]) -> Response {
    let arguments: HarnessArguments = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    match shared.facade.manage_harness_expecting(
        &arguments.id,
        arguments.action.into(),
        &arguments.expected_state,
    ) {
        Ok(result) => json_response(Status::Ok, &projection.harness_result(&result)),
        Err(HarnessActError::Stale) => {
            failure(Status::Conflict, ErrorCode::Stale, words::STALE_HARNESS)
        }
        Err(HarnessActError::Failed(error)) => refused(&error.to_string()),
    }
}

fn test_notification(shared: &Shared, body: &[u8]) -> Response {
    if let Err(response) = decode::<NoArguments>(body) {
        return response;
    }
    match shared.facade.test_notification() {
        Ok(()) => json_response(Status::Ok, &json!({})),
        Err(error) => refused(&error.to_string()),
    }
}

fn open(shared: &Shared, body: &[u8]) -> Response {
    let arguments: OpenArguments = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    let opened = match arguments {
        OpenArguments {
            destination: Some(destination),
            harness: None,
        } => shared.facade.open_destination(destination),
        OpenArguments {
            destination: None,
            harness: Some(harness),
        } => shared.facade.open_harness_download(&harness),
        OpenArguments { .. } => return bad_request(),
    };
    match opened {
        Ok(()) => json_response(Status::Ok, &json!({})),
        Err(error) => refused(&error.to_string()),
    }
}

fn reveal_diagnostics(shared: &Shared, body: &[u8]) -> Response {
    if let Err(response) = decode::<NoArguments>(body) {
        return response;
    }
    match shared.facade.reveal_diagnostics() {
        Ok(()) => json_response(Status::Ok, &json!({})),
        Err(error) => refused(&error.to_string()),
    }
}

/// Begin the person's Quit. The answer is 202: the service is on its way out, and the page says so
/// instead of waiting for a change that will not come.
fn quit(shared: &Shared, body: &[u8]) -> Response {
    if let Err(response) = decode::<NoArguments>(body) {
        return response;
    }
    match shared.facade.quit() {
        Ok(()) => json_response(Status::Accepted, &json!({ "message": words::QUITTING })),
        Err(error) => refused(&error.to_string()),
    }
}

/// Ask GitHub for a newer release, because the person clicked (ADR-0206). The answer is what the
/// About page shows; a check that could not run is refused with the sentence that says why.
fn check_update(shared: &Shared, body: &[u8]) -> Response {
    if let Err(response) = decode::<NoArguments>(body) {
        return response;
    }
    match shared.facade.check_update() {
        Ok(view) => json_response(
            Status::Ok,
            &serde_json::to_value(view).expect("the update view is plain data"),
        ),
        Err(error) => refused(&error.to_string()),
    }
}

/// Install the newer release, because the person clicked Install (ADR-0206 Decision 5). The
/// answer is 202: the installer has started and will stop this service, so the page says so
/// instead of waiting for a change that will not come.
fn install_update(shared: &Shared, body: &[u8]) -> Response {
    if let Err(response) = decode::<NoArguments>(body) {
        return response;
    }
    match shared.facade.install_update() {
        Ok(message) => json_response(Status::Accepted, &json!({ "message": message })),
        Err(error) => refused(&error.to_string()),
    }
}

/// Start a browser on a step of the setup view, then answer the setup part as it is now. A step
/// the computer no longer offers, and one made while the session is ending, are refused.
fn setup_act(shared: &Shared, body: &[u8]) -> Response {
    let action: SetupAction = match decode(body) {
        Ok(action) => action,
        Err(response) => return response,
    };
    match shared.facade.setup_act(&action) {
        Ok(view) => json_response(
            Status::Ok,
            &serde_json::to_value(view).expect("the setup view is plain data"),
        ),
        Err(error) => refused(&error.to_string()),
    }
}

/// Ask the person for a client's file, then answer the client's result, or `null` when they
/// closed the dialog. The answer holds the connection until the person answers.
fn locate(shared: &Shared, projection: &Projection, body: &[u8]) -> Response {
    let arguments: LocateArguments = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    match shared.facade.locate_harness_by_picking(&arguments.id) {
        Ok(Some(result)) => json_response(Status::Ok, &projection.harness_result(&result)),
        Ok(None) => json_response(Status::Ok, &Value::Null),
        Err(error) => refused(&error.to_string()),
    }
}

/// Record a human decision for a pending step-up approval prompt.
fn decide_approval(shared: &Shared, body: &[u8]) -> Response {
    let arguments: DecideApprovalArguments = match decode(body) {
        Ok(arguments) => arguments,
        Err(response) => return response,
    };
    match shared
        .facade
        .decide_approval_checked(&arguments.id, arguments.choice)
    {
        Ok(decided) => json_response(Status::Ok, &json!({ "decided": decided })),
        Err(message) => refused(&message),
    }
}
