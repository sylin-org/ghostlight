// Ghostlight -- the service worker of adapter protocol 4.
//
// The worker is the extension's bootstrap and router. lib/link.js holds the native port, the hello
// and the retries; the worker answers each service frame (a request gets exactly one receipt), keeps
// the set of tabs Ghostlight controls, forwards browser events for those tabs only, and feeds
// Chrome's events to the modules in lib/. It makes no policy decision: whether a tab may be touched, what a
// page message means and what an effect was are the service's business.
importScripts("lib/protocol.js", "lib/messages.js", "lib/shared.js", "lib/state.js", "lib/connection-log.js", "lib/link.js", "lib/chunks.js",
  "lib/sessions.js", "lib/arguments.js", "lib/inventory.js", "lib/world.js", "lib/input.js", "lib/tabs.js",
  "lib/capture.js", "lib/presentation-queue.js", "lib/notice.js", "lib/body-preview.js", "lib/diagnostics.js", "lib/recording.js",
  "lib/buffers.js", "vendor/acorn.js", "lib/evaluate.js", "lib/primitives.js");

const protocol = globalThis.GhostlightProtocol;
const shared = globalThis.GhostlightShared;
const errorText = globalThis.GhostlightLink.errorText;
const stateApi = globalThis.GhostlightState;
const manifest = chrome.runtime.getManifest();

const SERVICE_UNAVAILABLE = "The local Ghostlight service is unavailable.";
const ASSETS_REJECTED = "The service sent page code that failed its checksum.";
const POPUP_ONLY = "Open the Ghostlight popup to export developer diagnostics.";
const SERVICE_DISCONNECTED = "Ghostlight service is disconnected.";
const UNKNOWN_MESSAGE = "Unknown extension message.";
const CONTROLLED_KEY = "ghostlight.controlled";
// The epoch of the service that granted the custody in CONTROLLED_KEY, kept beside it.
const SERVICE_EPOCH_KEY = "ghostlight.service_epoch";

const CONTROL = Object.freeze({ MANAGED: "managed", RELEASED: "released" });
const RUNTIME = protocol.RUNTIME_STATE;
const STOP_REASON = protocol.RECORDING_STOP_REASON;
const RECEIPT_FAILURE = protocol.RECEIPT_FAILURE;
const FRAME = protocol.FRAME;
// The field of a backend_unavailable frame by which the browser relay says no service is there at all.
const BACKEND_SERVICE_FIELD = "service";
const BACKEND_SERVICE_ABSENT = "absent";
const EVENT = protocol.EVENT;
const MESSAGE = globalThis.GhostlightMessages.PAGE;
const APPROVAL_CHOICES = new Set(Object.values(globalThis.GhostlightMessages.APPROVAL_CHOICE));
const DEBUGGER_EVENT = Object.freeze({
  DIALOG_OPENING: "Page.javascriptDialogOpening",
  DIALOG_CLOSED: "Page.javascriptDialogClosed",
  DRAG_INTERCEPTED: "Input.dragIntercepted",
  SCREENCAST_FRAME: "Page.screencastFrame"
});
// The diagnostics store method that takes each Runtime and Network event.
const DIAGNOSTIC_EVENTS = Object.freeze({
  "Runtime.executionContextCreated": "executionContextCreated",
  "Runtime.executionContextDestroyed": "executionContextDestroyed",
  "Runtime.executionContextsCleared": "executionContextsCleared",
  "Runtime.consoleAPICalled": "consoleAPICalled",
  "Runtime.exceptionThrown": "exceptionThrown",
  "Network.requestWillBeSent": "requestWillBeSent",
  "Network.responseReceived": "responseReceived",
  "Network.loadingFinished": "loadingFinished",
  "Network.loadingFailed": "loadingFailed"
});

const adapterEpoch = `adapter_${crypto.randomUUID().replaceAll("-", "")}`;
const connectionEvents = globalThis.GhostlightConnectionLog.EVENTS;
const connectionLog = globalThis.GhostlightConnectionLog.create({
  storage: chrome.storage.local,
  debugKey: stateApi.DEBUG_KEY,
  context: {
    epoch: adapterEpoch,
    adapter_version: manifest.version,
    extension_id: chrome.runtime.id,
    browser_version: navigator.userAgent
  }
});
connectionLog.record(connectionEvents.WORKER_STARTED);

// ---- connection state ---------------------------------------------------------------------------

let browserId = null;
let life = null;
let preferences = { ...stateApi.DEFAULT_PREFERENCES };
let serviceEpoch = null;
let negotiation = Promise.resolve();
let persistChain = Promise.resolve();
// `adapter_outdated` is set when the service refuses this extension as outdated and cleared only
// by an accepted hello; `adapter_refusal` is the sentence the service sent with that refusal.
let liveState = {
  connected: false,
  compatible: true,
  service_outdated: false,
  adapter_outdated: false,
  adapter_refusal: null,
  control_state: RUNTIME.ACTIVE,
  pending_approval: null,
  last_error: null
};

// tab id -> CONTROL.MANAGED or CONTROL.RELEASED. Only these tabs have events and ambient state.
const controlled = new Map();

function send(frame) {
  return link.send(frame);
}

function sendEvent(event) {
  return send(shared.browserEventFrame(event));
}

// Browser events are for tabs Ghostlight controls. An opener, a group label or passive browsing never adds one.
function sendControlledEvent(event) {
  if (controlled.has(event.tab_id)) sendEvent(event);
}

// Tells the service that a controlled tab no longer shows a JavaScript dialog.
function sendDialogClosed(tabId) {
  sendControlledEvent({ event: EVENT.DIALOG_CHANGED, tab_id: tabId, present: false, dialog_type: protocol.UNKNOWN_DIALOG_TYPE });
}

function recordError(error) {
  setConnection({ last_error: errorText(error) });
}

function controlStateOf(value) {
  return protocol.isKnown("control_states", value) ? value : null;
}

function managedIds() {
  return Array.from(controlled, ([tabId, state]) => (state === CONTROL.MANAGED ? tabId : null)).filter((tabId) => tabId !== null);
}

function runtimeFact() {
  return liveState.connected && liveState.compatible ? liveState.control_state : RUNTIME.DISCONNECTED;
}

function persistControlled() {
  const snapshot = Array.from(controlled);
  persistChain = persistChain
    .then(() => chrome.storage.session.set({ [CONTROLLED_KEY]: snapshot }))
    .catch(() => {});
  return persistChain;
}

function persistPresentationQueue() {
  return chrome.storage.session.set({ [stateApi.PRESENTATIONS_KEY]: presentationQueue.snapshot() });
}

function normalizePendingApproval(value) {
  if (!value || typeof value !== "object") return null;
  const id = typeof value.id === "string" && value.id !== "" ? value.id : null;
  if (!id) return null;
  return {
    id,
    agent: typeof value.agent === "string" ? value.agent : "",
    host: typeof value.host === "string" ? value.host : "",
    summary: typeof value.summary === "string" ? value.summary : ""
  };
}

// What the popup draws. The link is classified here from the raw reason, so a surface gets the
// closed value and never Chrome's message text.
function uiSnapshot() {
  return {
    connected: liveState.connected,
    compatible: liveState.compatible,
    control_state: liveState.control_state,
    link_state: shared.linkState({
      connected: liveState.connected,
      compatible: liveState.compatible,
      outdated: liveState.service_outdated,
      adapterOutdated: liveState.adapter_outdated,
      lastError: liveState.last_error
    }),
    adapter_refusal: liveState.adapter_outdated ? liveState.adapter_refusal : null,
    pending_approval: liveState.connected && liveState.compatible ? liveState.pending_approval : null,
    attached_tabs: lifecycle.attachedCount(),
    recording_tabs: recording.count(),
    activity: notice.activityList()
  };
}

function updateBadge() {
  const unseen = presentationQueue.size();
  const badge = unseen > 0
    ? { text: "!", color: stateApi.BADGE_RECORDING }
    : stateApi.badge({ ...liveState, recording_tabs: recording.count() });
  chrome.action.setBadgeBackgroundColor({ color: badge.color });
  chrome.action.setBadgeTextColor?.({ color: stateApi.BADGE_TEXT_COLOR });
  chrome.action.setBadgeText({ text: badge.text });
  chrome.action.setTitle({ title: unseen > 0 ? "Ghostlight has an unseen guardrail notice" : manifest.name });
}

function publishUiState() {
  updateBadge();
  chrome.runtime.sendMessage({ kind: MESSAGE.UI_STATE_CHANGED }).catch(() => {});
}

function setConnection(patch) {
  liveState = { ...liveState, ...patch };
  publishUiState();
}

// ---- modules ------------------------------------------------------------------------------------

const cancellations = globalThis.GhostlightPrimitives.createCancellations();
const presentationQueue = globalThis.GhostlightPresentationQueue.create();
const diagnostics = globalThis.GhostlightDiagnostics.create({
  onExpired: (tabId) => buffers.captureExpired(tabId),
  getResponseBody: (tabId, requestId) => lifecycle.cdp({ tabId }, "Network.getResponseBody", { requestId })
});
const recording = globalThis.GhostlightRecording.create({
  onStop: (...stop) => buffers.recordingEnded(...stop)
});
const commandChunks = globalThis.GhostlightCommandChunks.create({
  decodeBase64: (value) => Uint8Array.from(atob(value), (character) => character.charCodeAt(0)),
  decodeUtf8: (bytes) => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  sha256Hex: async (bytes) => {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
});
const lifecycle = globalThis.GhostlightSessions.create(chrome.debugger, {
  installer: (session) => world.register(session),
  onRelease: (tabId) => world.disposeTab(tabId),
  onSessionGone: (tabId, sessionId, dialogEnded) => {
    world.sessionGone(tabId, sessionId);
    // The dialog a frame raised went with the frame's session, so the service's fact is cleared too.
    if (dialogEnded) sendDialogClosed(tabId);
  }
});
const inventory = globalThis.GhostlightInventory.create({ lifecycle, webNavigation: chrome.webNavigation });
const world = globalThis.GhostlightWorld.create({
  lifecycle,
  inventory,
  isCancelled: cancellations.isCancelled,
  local: {
    preferences: () => preferences,
    managed: (tabId) => controlled.get(tabId) === CONTROL.MANAGED,
    recording: (tabId) => Boolean(recording.activeForTab(tabId)),
    runtime: runtimeFact
  }
});

// The controlled-tab hook the tab primitives and the dispatcher call. `manage` runs before every
// primitive that addresses a tab: it records the tab as controlled, keeps its debugger session, and
// tells the page when the tab is new to Ghostlight or its session was lost. `release` ends control
// of a tab the person kept: it is observed until its next top-level commit and then forgotten.
const controlledTabs = Object.freeze({
  async manage(tabId) {
    const was = controlled.get(tabId);
    const attached = lifecycle.rootSession(tabId) !== null;
    controlled.set(tabId, CONTROL.MANAGED);
    if (was !== CONTROL.MANAGED) persistControlled();
    try {
      await lifecycle.retain(tabId);
    } catch (error) {
      recordError(error);
      throw error;
    }
    if (was !== CONTROL.MANAGED || !attached) await world.ambientAll(tabId).catch(() => false);
  },
  async release(tabId) {
    controlled.set(tabId, CONTROL.RELEASED);
    persistControlled();
    await lifecycle.unretain(tabId);
    await world.ambientAll(tabId).catch(() => false);
  }
});

const input = globalThis.GhostlightInput.create({
  lifecycle, inventory, worldCalls: world, isCancelled: cancellations.isCancelled
});
const tabs = globalThis.GhostlightTabs.create({
  lifecycle, controlled: controlledTabs, isCancelled: cancellations.isCancelled
});
const capture = globalThis.GhostlightCapture.create({ lifecycle, worldCalls: world });
const notice = globalThis.GhostlightNotice.create({
  worldCalls: world,
  inventory,
  queue: presentationQueue,
  changed: () => {
    persistPresentationQueue().catch(() => {});
    publishUiState();
  }
});
const buffers = globalThis.GhostlightBuffers.create({
  lifecycle, inventory, worldCalls: world, diagnostics, recording, changed: publishUiState
});
const evaluate = globalThis.GhostlightEvaluate.create({ lifecycle, inventory });
const primitives = globalThis.GhostlightPrimitives.create({
  send, controlled: controlledTabs, cancellations, lifecycle, inventory, world, tabs, capture, input, buffers, evaluate
});

// ---- local state --------------------------------------------------------------------------------

async function initializeLocalState() {
  const started = Date.now();
  connectionLog.record(connectionEvents.INITIALIZE_STARTED);
  const stored = await chrome.storage.local.get([
    stateApi.BROWSER_ID_KEY,
    stateApi.EFFECTS_KEY,
    stateApi.CAPTIONS_KEY,
    stateApi.DEBUG_KEY,
    stateApi.PRESERVE_TABS_KEY
  ]);
  browserId = stored[stateApi.BROWSER_ID_KEY];
  if (!browserId) {
    browserId = stateApi.newBrowserId(() => crypto.randomUUID());
    await chrome.storage.local.set({ [stateApi.BROWSER_ID_KEY]: browserId });
  }
  preferences = stateApi.preferencesFromStorage(stored);
  await chrome.storage.local.set(stateApi.preferencesForStorage(preferences));
  const session = await chrome.storage.session.get([
    stateApi.LIFE_KEY,
    CONTROLLED_KEY,
    SERVICE_EPOCH_KEY,
    stateApi.PRESENTATIONS_KEY
  ]);
  life = session[stateApi.LIFE_KEY];
  if (typeof life !== "string" || !life) {
    life = stateApi.newLife(() => crypto.randomUUID());
    await chrome.storage.session.set({ [stateApi.LIFE_KEY]: life }).catch(() => {});
  }
  presentationQueue.restore(session[stateApi.PRESENTATIONS_KEY]);
  serviceEpoch = typeof session[SERVICE_EPOCH_KEY] === "string" ? session[SERVICE_EPOCH_KEY] : null;
  await restoreControlled(session[CONTROLLED_KEY]);
  connectionLog.record(connectionEvents.INITIALIZE_FINISHED, { browser_id: browserId, duration_ms: Date.now() - started });
}

// Rebuilds the controlled set from storage, keeping only tabs that still exist.
async function restoreControlled(stored) {
  const live = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
  controlled.clear();
  for (const entry of Array.isArray(stored) ? stored : []) {
    const [tabId, state] = Array.isArray(entry) ? entry : [];
    if (live.has(tabId) && (state === CONTROL.MANAGED || state === CONTROL.RELEASED)) controlled.set(tabId, state);
  }
}

// A restarted worker keeps its managed tabs: each one is retained again. Page code exists only once
// the service has accepted the hello, so telling the tabs their state, showing any waiting notice and
// releasing custody that a service no longer running granted happen in negotiate().
async function resumeControlledTabs() {
  await Promise.allSettled(managedIds().map((tabId) => lifecycle.retain(tabId)));
}

// ---- native link --------------------------------------------------------------------------------

// The local state the hello names is made once, before the first hello.
async function readyForHello() {
  if (!browserId) {
    await initializeLocalState();
    resumeControlledTabs().catch(recordError);
  }
  return { browserId, life };
}

const link = globalThis.GhostlightLink.create({
  chromeApi: chrome,
  navigatorApi: navigator,
  manifest,
  log: connectionLog,
  events: connectionEvents,
  ready: readyForHello,
  onFrame: onNativeMessage,
  onClosed: () => {
    settleServiceBoundaryState().catch(recordError);
    broadcastAmbient();
  },
  setConnection,
  adapterOutdated: () => liveState.adapter_outdated
});

// What must not outlive the service it belonged to: work in flight, partial transfers, focus
// emulation, recordings and diagnostics.
async function settleServiceBoundaryState() {
  if (liveState.pending_approval !== null) setConnection({ pending_approval: null });
  primitives.disconnect();
  commandChunks.clear();
  try {
    await lifecycle.setFocusEmulationEnabled(false);
  } finally {
    await buffers.settle(STOP_REASON.SERVICE_DISCONNECTED);
  }
}

// Custody ends with the service that granted it. On a new service epoch every managed tab is
// released: its debugger session, focus emulation and glow go, and it stays released until its next
// top-level commit. The service takes a tab back with its next call that addresses it.
async function releaseManagedTabs() {
  await Promise.allSettled(managedIds().map((tabId) => controlledTabs.release(tabId)));
}

async function serviceLost(message, absent = false) {
  link.serviceLost(absent);
  setConnection({
    connected: false,
    pending_approval: null,
    last_error: message,
    ...(absent ? { service_outdated: false } : {})
  });
  await settleServiceBoundaryState();
  await broadcastAmbient();
}

// ---- frame router -------------------------------------------------------------------------------

async function onNativeMessage(frame, port) {
  if (!link.isCurrent(port)) return;
  switch (frame?.kind) {
    case FRAME.HEARTBEAT: {
      const acknowledgement = shared.heartbeatAcknowledgement(frame);
      if (acknowledgement) send(acknowledgement);
      return;
    }
    case FRAME.HELLO_ACCEPTED:
      return accept(frame, port);
    case FRAME.COMMAND_CHUNK:
      await negotiation;
      if (!link.isCurrent(port)) return;
      commandChunks.accept(
        frame,
        (request) => { onNativeMessage(request, port).catch(recordError); },
        (correlation, reason) => {
          if (typeof correlation === "string") primitives.reject(correlation, RECEIPT_FAILURE.INVALID_REQUEST, reason);
        }
      );
      return;
    case FRAME.REQUEST:
      return runRequest(frame, port);
    case FRAME.CANCEL:
      if (typeof frame.correlation === "string") primitives.cancel(frame.correlation);
      return;
    case FRAME.NOTICE:
      await notice.deliver(frame);
      return;
    case FRAME.CONTROL_STATE: {
      await negotiation;
      const state = controlStateOf(frame.state);
      if (link.isCurrent(port)) {
        if ("pending_approval" in frame) setConnection({ pending_approval: normalizePendingApproval(frame.pending_approval) });
        if (state) await applyRuntimeState(state);
      }
      return;
    }
    case "pending_approval":
      await negotiation;
      if (link.isCurrent(port)) {
        const next = "approval" in frame ? frame.approval : ("pending_approval" in frame ? frame.pending_approval : frame);
        setConnection({ pending_approval: normalizePendingApproval(next) });
      }
      return;
    case FRAME.BACKEND_UNAVAILABLE:
      return serviceLost(SERVICE_UNAVAILABLE, frame[BACKEND_SERVICE_FIELD] === BACKEND_SERVICE_ABSENT);
    case FRAME.ERROR:
      if (frame.code === shared.ADAPTER_INCOMPATIBLE) return link.refused(frame.message);
      setConnection({ last_error: errorText(frame.message) });
      return;
    default:
      return;
  }
}

// A request waits for the hello_accepted work before it runs, so it never meets a world without
// page code. It gets exactly one receipt, from the dispatcher.
async function runRequest(frame, port) {
  await negotiation;
  if (!link.isCurrent(port) || typeof frame.correlation !== "string") return;
  await primitives.run(frame.correlation, frame.primitive);
}

function accept(frame, port) {
  link.accepted();
  negotiation = negotiation.then(() => negotiate(frame, port)).catch(recordError);
  return negotiation;
}

async function negotiate(frame, port) {
  if (!link.isCurrent(port)) return;
  if (!(await world.setAssets(frame.assets))) {
    setConnection({ compatible: false });
    link.close(port, ASSETS_REJECTED);
    return;
  }
  if (!link.isCurrent(port)) return;
  if (frame.service_epoch !== serviceEpoch) {
    await settleServiceBoundaryState();
    await releaseManagedTabs();
    serviceEpoch = frame.service_epoch;
    await chrome.storage.session.set({ [SERVICE_EPOCH_KEY]: serviceEpoch }).catch(() => {});
    if (!link.isCurrent(port)) return;
  }
  link.serviceBack();
  connectionLog.record(connectionEvents.HELLO_ACCEPTED, { service_version: frame.service_version });
  setConnection({
    connected: true,
    compatible: true,
    service_outdated: false,
    adapter_outdated: false,
    adapter_refusal: null,
    pending_approval: "pending_approval" in frame ? normalizePendingApproval(frame.pending_approval) : null,
    last_error: null
  });
  await applyRuntimeState(controlStateOf(frame.control_state) ?? RUNTIME.ACTIVE);
  await Promise.all(managedIds().map((tabId) => notice.flush(tabId).catch(() => false)));
}

// ---- runtime control ----------------------------------------------------------------------------

// Tells the page of every managed tab the current local facts (control state, preferences,
// recording, connection), best effort.
async function broadcastAmbient() {
  await Promise.all(managedIds().map((tabId) => world.ambientAll(tabId).catch(() => false)));
}

async function applyRuntimeState(state) {
  setConnection({ control_state: state });
  try {
    await lifecycle.setFocusEmulationEnabled(state === RUNTIME.ACTIVE && liveState.connected && liveState.compatible);
  } finally {
    if (state !== RUNTIME.ACTIVE) await buffers.settle(STOP_REASON.RUNTIME_HELD);
    await broadcastAmbient();
    if (state === RUNTIME.ENDED) await lifecycle.detachAll();
  }
}

function requestRuntimeControl(intent) {
  if (!link.open()) throw new Error(SERVICE_DISCONNECTED);
  if (!protocol.isKnown("runtime_control_intents", intent)) throw new Error("Unknown runtime control intent.");
  sendEvent({ event: EVENT.RUNTIME_CONTROL_REQUESTED, intent });
}

// Asks the service to bring Ghostlight forward for a person in an extension page. Best effort: the
// service may have nothing to show, and that is never an error.
function requestShow() {
  if (!link.open() || !liveState.connected || !liveState.compatible) throw new Error(SERVICE_DISCONNECTED);
  sendEvent({ event: EVENT.SHOW_REQUESTED });
}

function sendApprovalDecision(approvalId, choice) {
  if (!link.open() || !liveState.connected || !liveState.compatible) throw new Error(SERVICE_DISCONNECTED);
  if (typeof approvalId !== "string" || approvalId === "") throw new Error("Missing approval identifier.");
  if (!APPROVAL_CHOICES.has(choice)) throw new Error("Unknown approval choice.");
  send({ kind: "approval_decision", approval_id: approvalId, choice });
  if (liveState.pending_approval?.id === approvalId) setConnection({ pending_approval: null });
}

// A purely local, mechanical release: it never touches the native port. If the service is gone for
// good, nothing else would clear Chrome's "controlled by automated software" banner.
async function releaseDebuggerSessions() {
  await buffers.settle(STOP_REASON.BROWSER_DETACHED);
  await lifecycle.detachAll();
}

// ---- Chrome listeners ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener((details) => {
  connectionLog.record(connectionEvents.EXTENSION_INSTALLED, { trigger: details?.reason });
  link.connect("installed");
});

chrome.runtime.onStartup.addListener(() => {
  connectionLog.record(connectionEvents.BROWSER_STARTED);
  link.connect("browser_startup");
});

chrome.alarms.onAlarm.addListener((alarm) => link.alarmed(alarm));

chrome.commands.onCommand.addListener((command) => {
  if (command !== globalThis.GhostlightMessages.COMMAND.TOGGLE_HOLD) return;
  try {
    requestRuntimeControl("toggle_hold");
  } catch (error) {
    recordError(error);
  }
});

chrome.webNavigation.onCommitted.addListener((details) => {
  buffers.committed(details);
  if (details.frameId !== 0) return;
  primitives.committed(details.tabId, details.url);
  input.cancelDragInterception(details.tabId);
  const state = controlled.get(details.tabId);
  if (!state) return;
  sendEvent({ event: EVENT.DOCUMENT_COMMITTED, tab_id: details.tabId, url: shared.bounded(details.url, protocol.URL_CHARS) });
  if (state === CONTROL.RELEASED) {
    controlled.delete(details.tabId);
    persistControlled();
  }
});

// Only a navigation of the tab's own page starts a fresh diagnostics ring. An embedded document
// that navigates keeps the console and network history the tab gathered.
chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (details.frameId === 0) buffers.beforeNavigate(details.tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.status) return;
  sendControlledEvent({ event: EVENT.READINESS_CHANGED, tab_id: tabId, readiness: shared.readinessForStatus(changeInfo.status) });
  if (changeInfo.status === "complete" && controlled.get(tabId) === CONTROL.MANAGED) {
    world.ambientAll(tabId).then(() => notice.flush(tabId)).catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  notice.flush(tabId).catch(() => {});
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  // The person just turned to this browser. Which window is a routing detail the service does not
  // model; that this browser was attended is the fact it needs.
  sendEvent({ event: EVENT.ATTENDED });
  notice.flushWindow(windowId).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  sendControlledEvent({ event: EVENT.TAB_CLOSED, tab_id: tabId });
  buffers.tabDetached(tabId);
  lifecycle.forget(tabId);
  world.dropTab(tabId);
  input.cancelDragInterception(tabId);
  if (controlled.delete(tabId)) persistControlled();
  if (presentationQueue.forget(tabId)) persistPresentationQueue().then(publishUiState).catch(() => {});
});

chrome.debugger.onEvent.addListener((source, method, params) => {
  const tabId = source.tabId;
  if (!tabId) return;
  if (method === DEBUGGER_EVENT.DIALOG_OPENING) {
    const type = params.type || protocol.UNKNOWN_DIALOG_TYPE;
    const sessionId = source.sessionId ?? null;
    // A dialog from a session that has ended is not recorded: nothing could answer it.
    if (!lifecycle.openDialog(tabId, { type, message: params.message, defaultPrompt: params.defaultPrompt, url: params.url, sessionId })) return;
    sendControlledEvent({ event: EVENT.DIALOG_CHANGED, tab_id: tabId, present: true, dialog_type: type });
    tabs.acceptBeforeUnload(tabId, { type, sessionId }).catch(() => {});
    return;
  }
  if (method === DEBUGGER_EVENT.DIALOG_CLOSED) {
    lifecycle.closeDialog(tabId).catch(() => {});
    sendDialogClosed(tabId);
    return;
  }
  if (method === DEBUGGER_EVENT.DRAG_INTERCEPTED) {
    input.dragIntercepted(tabId, params.data).catch(() => {});
    return;
  }
  if (method === DEBUGGER_EVENT.SCREENCAST_FRAME) {
    if (!source.sessionId) buffers.screencastFrame(tabId, params).catch(recordError);
    return;
  }
  const feed = DIAGNOSTIC_EVENTS[method];
  if (feed) diagnostics[feed](tabId, params);
});

chrome.debugger.onDetach.addListener((source) => {
  const tabId = source.tabId;
  if (!tabId) return;
  // A detach that names a child session ends that frame's session, not the tab's attachment.
  if (source.sessionId) {
    lifecycle.endSession(tabId, source.sessionId);
    return;
  }
  lifecycle.detached(tabId);
  buffers.tabDetached(tabId);
  world.dropTab(tabId);
  input.cancelDragInterception(tabId);
  publishUiState();
});

// ---- extension pages ----------------------------------------------------------------------------

async function handleUiMessage(message, sender) {
  switch (message?.kind) {
    case MESSAGE.UI_SNAPSHOT:
      return uiSnapshot();
    case MESSAGE.GET_PREFERENCES:
      return preferences;
    case MESSAGE.SET_PREFERENCES:
      preferences = stateApi.preferences(message.preferences);
      await chrome.storage.local.set(stateApi.preferencesForStorage(preferences));
      await connectionLog.setEnabled(preferences.diagnostics);
      connectionLog.record(connectionEvents.PREFERENCES_CHANGED);
      broadcastAmbient().catch(() => {});
      return preferences;
    case MESSAGE.RUNTIME_CONTROL:
      requestRuntimeControl(message.intent);
      return { queued: true };
    case MESSAGE.APPROVAL_DECISION:
      sendApprovalDecision(message.approval_id, message.choice);
      return { queued: true };
    case MESSAGE.SHOW_GHOSTLIGHT:
      requestShow();
      return { queued: true };
    case MESSAGE.RELEASE_DEBUGGER_SESSIONS:
      await releaseDebuggerSessions();
      return { released: true };
    case MESSAGE.CONNECTION_DIAGNOSTICS:
      if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html")) throw new Error(POPUP_ONLY);
      return connectionLog.snapshot();
    default:
      throw new Error(UNKNOWN_MESSAGE);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Encoder traffic belongs to the offscreen document. Answering it here would race the real
  // handler and turn a working encode into an unknown-message error.
  if (message?.target === globalThis.GhostlightMessages.OFFSCREEN.TARGET) return false;
  handleUiMessage(message, sender)
    .then((value) => sendResponse({ ok: true, value }))
    .catch((error) => sendResponse({ ok: false, error: errorText(error) }));
  return true;
});

link.connect();
