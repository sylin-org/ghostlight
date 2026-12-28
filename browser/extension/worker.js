importScripts(
  "lib/protocol.js",
  "lib/messages.js",
  "lib/shared.js",
  "lib/state.js",
  "lib/connection-log.js",
  "lib/link.js",
  "lib/chunks.js",
  "lib/sessions.js",
  "lib/arguments.js",
  "lib/inventory.js",
  "lib/world.js",
  "lib/input.js",
  "lib/tabs.js",
  "lib/capture.js",
  "lib/presentation-queue.js",
  "lib/notice.js",
  "lib/body-preview.js",
  "lib/diagnostics.js",
  "lib/recording.js",
  "lib/buffers.js",
  "vendor/acorn.js",
  "lib/evaluate.js",
  "lib/primitives.js"
);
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
const SERVICE_EPOCH_KEY = "ghostlight.service_epoch";
const CONTROL = Object.freeze({ MANAGED: "managed", RELEASED: "released" });
const RUNTIME = protocol.RUNTIME_STATE;
const STOP_REASON = protocol.RECORDING_STOP_REASON;
const RECEIPT_FAILURE = protocol.RECEIPT_FAILURE;
const FRAME = protocol.FRAME;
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
let browserId = null;
let life = null;
let preferences = { ...stateApi.DEFAULT_PREFERENCES };
let serviceEpoch = null;
let negotiation = Promise.resolve();
let persistChain = Promise.resolve();
let liveState = {
  connected: false,
  compatible: true,
  service_outdated: false,
  adapter_outdated: false,
  adapter_refusal: null,
  control_state: RUNTIME.ACTIVE,
  pending_approval: null,
  sessions: [],
  last_error: null
};
const controlled = /* @__PURE__ */ new Map();
function send(frame) {
  return link.send(frame);
}
function sendEvent(event) {
  return send(shared.browserEventFrame(event));
}
function sendControlledEvent(event) {
  if (controlled.has(event.tab_id)) sendEvent(event);
}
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
  return Array.from(controlled, ([tabId, state]) => state === CONTROL.MANAGED ? tabId : null).filter((tabId) => tabId !== null);
}
function runtimeFact() {
  return liveState.connected && liveState.compatible ? liveState.control_state : RUNTIME.DISCONNECTED;
}
function persistControlled() {
  const snapshot = Array.from(controlled);
  persistChain = persistChain.then(() => chrome.storage.session.set({ [CONTROLLED_KEY]: snapshot })).catch(() => {
  });
  return persistChain;
}
function persistPresentationQueue() {
  return chrome.storage.session.set({ [stateApi.PRESENTATIONS_KEY]: presentationQueue.snapshot() });
}
function normalizePendingApproval(value) {
  if (!value || typeof value !== "object") return null;
  const candidate = value;
  const id = typeof candidate.id === "string" && candidate.id !== "" ? candidate.id : null;
  if (!id) return null;
  const capabilities = Array.isArray(candidate.capabilities) ? candidate.capabilities.filter((entry) => typeof entry === "string") : [];
  return {
    id,
    agent: typeof candidate.agent === "string" ? candidate.agent : "",
    host: typeof candidate.host === "string" ? candidate.host : "",
    tool: typeof candidate.tool === "string" ? candidate.tool : "",
    summary: typeof candidate.summary === "string" ? candidate.summary : "",
    capabilities,
    is_credential: Boolean(candidate.is_credential),
    can_always_allow: Boolean(candidate.can_always_allow)
  };
}
function normalizeSessions(value) {
  if (!Array.isArray(value)) return [];
  const entries = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const candidate = item;
    const workspace = typeof candidate.workspace === "string" && candidate.workspace !== "" ? candidate.workspace : null;
    if (!workspace) continue;
    entries.push({
      workspace,
      agent: typeof candidate.agent === "string" && candidate.agent !== "" ? candidate.agent : "Ghostlight",
      group_title: typeof candidate.group_title === "string" && candidate.group_title !== "" ? candidate.group_title : "\u{1F47B} Ghostlight"
    });
  }
  return entries;
}
function parseHttpHost(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.hostname;
  } catch {
    return null;
  }
}
async function activeTabSummary() {
  try {
    const queried = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = queried[0];
    if (!tab || typeof tab.id !== "number") return null;
    const url = typeof tab.url === "string" && tab.url !== "" ? tab.url : typeof tab.pendingUrl === "string" ? tab.pendingUrl : "";
    const host = parseHttpHost(url);
    return {
      tab_id: tab.id,
      title: shared.bounded(tab.title, protocol.TITLE_CHARS),
      host: host ?? "",
      shareable: host !== null,
      already_managed: controlled.get(tab.id) === CONTROL.MANAGED
    };
  } catch {
    return null;
  }
}
async function uiSnapshot() {
  const readyLink = liveState.connected && liveState.compatible;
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
    pending_approval: readyLink ? liveState.pending_approval : null,
    sessions: readyLink ? liveState.sessions : [],
    active_tab: readyLink ? await activeTabSummary() : null,
    attached_tabs: lifecycle.attachedCount(),
    recording_tabs: recording.count(),
    activity: notice.activityList()
  };
}
function updateBadge() {
  const unseen = presentationQueue.size();
  const hasApproval = liveState.connected && liveState.compatible && liveState.pending_approval !== null;
  const attention = unseen > 0 || hasApproval;
  const badge = attention ? { text: "!", color: stateApi.BADGE_RECORDING } : stateApi.badge({ ...liveState, recording_tabs: recording.count() });
  chrome.action.setBadgeBackgroundColor({ color: badge.color });
  chrome.action.setBadgeTextColor?.({ color: stateApi.BADGE_TEXT_COLOR });
  chrome.action.setBadgeText({ text: badge.text });
  const titleText = hasApproval ? "Ghostlight needs your approval" : unseen > 0 ? "Ghostlight has an unseen guardrail notice" : manifest.name;
  chrome.action.setTitle({ title: titleText });
}
function publishUiState() {
  updateBadge();
  chrome.runtime.sendMessage({ kind: MESSAGE.UI_STATE_CHANGED }).catch(() => {
  });
}
function setConnection(patch) {
  liveState = { ...liveState, ...patch };
  publishUiState();
}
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
const controlledTabs = Object.freeze({
  async manage(tabId) {
    waitingTabs.delete(tabId);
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
  lifecycle,
  inventory,
  worldCalls: world,
  isCancelled: cancellations.isCancelled
});
const tabs = globalThis.GhostlightTabs.create({
  lifecycle,
  controlled: controlledTabs,
  isCancelled: cancellations.isCancelled
});
const capture = globalThis.GhostlightCapture.create({ lifecycle, worldCalls: world });
const notice = globalThis.GhostlightNotice.create({
  worldCalls: world,
  inventory,
  queue: presentationQueue,
  changed: () => {
    persistPresentationQueue().catch(() => {
    });
    publishUiState();
  }
});
const buffers = globalThis.GhostlightBuffers.create({
  lifecycle,
  inventory,
  worldCalls: world,
  diagnostics,
  recording,
  changed: publishUiState
});
const evaluate = globalThis.GhostlightEvaluate.create({ lifecycle, inventory });
const primitives = globalThis.GhostlightPrimitives.create({
  send,
  controlled: controlledTabs,
  cancellations,
  lifecycle,
  inventory,
  world,
  tabs,
  capture,
  input,
  buffers,
  evaluate
});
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
  browserId = typeof stored[stateApi.BROWSER_ID_KEY] === "string" && stored[stateApi.BROWSER_ID_KEY] ? stored[stateApi.BROWSER_ID_KEY] : null;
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
    await chrome.storage.session.set({ [stateApi.LIFE_KEY]: life }).catch(() => {
    });
  }
  presentationQueue.restore(session[stateApi.PRESENTATIONS_KEY]);
  serviceEpoch = typeof session[SERVICE_EPOCH_KEY] === "string" ? session[SERVICE_EPOCH_KEY] : null;
  await restoreControlled(session[CONTROLLED_KEY]);
  connectionLog.record(connectionEvents.INITIALIZE_FINISHED, { browser_id: browserId, duration_ms: Date.now() - started });
}
async function restoreControlled(stored) {
  const queried = await chrome.tabs.query({});
  const live = new Set(queried.map((tab) => tab.id).filter((id) => typeof id === "number"));
  controlled.clear();
  for (const entry of Array.isArray(stored) ? stored : []) {
    const [tabId, state] = Array.isArray(entry) ? entry : [];
    if (typeof tabId === "number" && live.has(tabId) && (state === CONTROL.MANAGED || state === CONTROL.RELEASED)) {
      controlled.set(tabId, state);
    }
  }
}
async function resumeControlledTabs() {
  await Promise.allSettled(managedIds().map((tabId) => lifecycle.retain(tabId)));
}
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
async function settleServiceBoundaryState() {
  popupPort = null;
  waitingTabs.clear();
  for (const done of outstanding.values()) done({ status: "uncertain" });
  if (liveState.pending_approval !== null || liveState.sessions.length > 0) {
    setConnection({ pending_approval: null, sessions: [] });
  }
  primitives.disconnect();
  commandChunks.clear();
  try {
    await lifecycle.setFocusEmulationEnabled(false);
  } finally {
    await buffers.settle(STOP_REASON.SERVICE_DISCONNECTED);
  }
}
async function releaseManagedTabs() {
  await Promise.allSettled(managedIds().map((tabId) => controlledTabs.release(tabId)));
}
async function serviceLost(message, absent = false) {
  link.serviceLost(absent);
  setConnection({
    connected: false,
    pending_approval: null,
    sessions: [],
    last_error: message,
    ...absent ? { service_outdated: false } : {}
  });
  await settleServiceBoundaryState();
  await broadcastAmbient();
}
async function onNativeMessage(frame, port) {
  if (!link.isCurrent(port)) return;
  switch (frame?.kind) {
    case FRAME.HEARTBEAT: {
      const acknowledgement = shared.heartbeatAcknowledgement(frame);
      if (acknowledgement) send(acknowledgement);
      return;
    }
    case FRAME.HELLO_ACCEPTED:
      return duringActivity(() => accept(frame, port));
    case FRAME.COMMAND_CHUNK:
      await negotiation;
      if (!link.isCurrent(port)) return;
      commandChunks.accept(
        frame,
        (request) => {
          onNativeMessage(request, port).catch(recordError);
        },
        (correlation, reason) => {
          if (typeof correlation === "string") primitives.reject(correlation, RECEIPT_FAILURE.INVALID_REQUEST, reason);
        }
      );
      return;
    case FRAME.REQUEST:
      return duringActivity(() => runRequest(frame, port));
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
    case FRAME.POPUP_RESULT:
      if (port === popupPort?.native && typeof frame.correlation === "string" && frame.result) {
        outstanding.get(frame.correlation)?.(frame.result);
      }
      return;
    case FRAME.POPUP_CONTEXT:
      await negotiation;
      if (link.isCurrent(port)) {
        setConnection({
          pending_approval: normalizePendingApproval("pending_approval" in frame ? frame.pending_approval : frame.approval),
          sessions: normalizeSessions(frame.sessions)
        });
      }
      return;
    case "pending_approval":
      await negotiation;
      if (link.isCurrent(port)) {
        const next = "approval" in frame ? frame.approval : "pending_approval" in frame ? frame.pending_approval : frame;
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
  if (!await world.setAssets(frame.assets)) {
    setConnection({ compatible: false });
    link.close(port, ASSETS_REJECTED);
    return;
  }
  if (!link.isCurrent(port)) return;
  if (frame.service_epoch !== serviceEpoch) {
    await settleServiceBoundaryState();
    await releaseManagedTabs();
    serviceEpoch = typeof frame.service_epoch === "string" ? frame.service_epoch : null;
    await chrome.storage.session.set({ [SERVICE_EPOCH_KEY]: serviceEpoch }).catch(() => {
    });
    if (!link.isCurrent(port)) return;
  }
  popupPort = life && frame.popup_protocol === 1 ? { native: port } : null;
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
function requestShow() {
  if (!link.open() || !liveState.connected || !liveState.compatible) throw new Error(SERVICE_DISCONNECTED);
  sendEvent({ event: EVENT.SHOW_REQUESTED });
}
const POPUP_TIMEOUT = 4e3;
const UNCERTAIN = "Ghostlight could not confirm the result. Check the workbench before trying again.";
let popupPort = null;
const outstanding = /* @__PURE__ */ new Map();
const waitingTabs = /* @__PURE__ */ new Set();
const lending = /* @__PURE__ */ new Set();
const deciding = /* @__PURE__ */ new Set();
function popupConnection() {
  if (!link.open() || !liveState.connected || !liveState.compatible) throw new Error(SERVICE_DISCONNECTED);
  if (!popupPort) throw new Error("Update Ghostlight and reconnect to confirm popup actions.");
  return popupPort;
}
function popupId() {
  return "popup_" + crypto.randomUUID().replaceAll("-", "");
}
function exchange(port, request, correlation = popupId()) {
  if (port !== popupPort || !link.isCurrent(port.native)) throw new Error(SERVICE_DISCONNECTED);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done({ status: "uncertain" }), POPUP_TIMEOUT);
    function done(result) {
      clearTimeout(timer);
      outstanding.delete(correlation);
      resolve(result);
    }
    outstanding.set(correlation, done);
    if (!send({ kind: FRAME.POPUP_REQUEST, correlation, request })) {
      outstanding.delete(correlation);
      clearTimeout(timer);
      reject(new Error("Ghostlight could not send that request."));
    }
  });
}
async function sendApprovalDecision(approvalId, choice) {
  const port = popupConnection();
  if (typeof approvalId !== "string" || approvalId === "") throw new Error("Missing approval identifier.");
  if (typeof choice !== "string" || !APPROVAL_CHOICES.has(choice)) throw new Error("Unknown approval choice.");
  if (liveState.pending_approval?.id !== approvalId || deciding.has(approvalId)) throw new Error("This prompt is no longer available.");
  deciding.add(approvalId);
  try {
    const result = await exchange(port, { action: "decide", approval_id: approvalId, choice });
    if (port !== popupPort) throw new Error(UNCERTAIN);
    switch (result.status) {
      case "decided":
      case "saved":
      case "saved_stopped":
        if (liveState.pending_approval?.id === approvalId) setConnection({ pending_approval: null });
        return { message: result.status === "decided" ? "Decision recorded." : result.status === "saved" ? "Permission saved." : "Permission saved. The action stopped." };
      case "save_failed":
        throw new Error("Permission could not be saved. Check the workbench.");
      case "rejected":
        throw new Error("The service declined this decision. Check the current prompt.");
      default:
        throw new Error(UNCERTAIN);
    }
  } finally {
    deciding.delete(approvalId);
  }
}
async function shareActiveTab(requestedWorkspace) {
  const port = popupConnection();
  if (liveState.control_state !== RUNTIME.ACTIVE) throw new Error("Resume Ghostlight before sharing a tab.");
  const session = requestedWorkspace === void 0 ? liveState.sessions[0] : liveState.sessions.find((entry) => entry.workspace === requestedWorkspace);
  if (requestedWorkspace !== void 0 && !session) throw new Error("This session is no longer available.");
  if (requestedWorkspace === void 0 && liveState.sessions.length > 1) {
    throw new Error("Choose which Ghostlight session should receive this tab.");
  }
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!active || typeof active.id !== "number") throw new Error("No active browser tab found.");
  if (!parseHttpHost(active.url) || active.pendingUrl) throw new Error("Only settled http and https pages can be shared.");
  const tabId = active.id;
  if (lending.has(tabId)) throw new Error("This tab is already being shared.");
  lending.add(tabId);
  const offer = popupId();
  try {
    const workspace = session?.workspace ?? null;
    const reservation = await exchange(port, { action: "offer", tab: globalThis.GhostlightTabs.tabFact(active), workspace }, offer);
    if (port !== popupPort || reservation.status === "uncertain") throw new Error(UNCERTAIN);
    if (reservation.status !== "reserved" || workspace !== null && reservation.workspace !== workspace) {
      throw new Error("Ghostlight declined this handoff. Check the tab and session.");
    }
    const placement = await tabs.shareTab(active, reservation.workspace, reservation.group_title).catch((error) => {
      if (port === popupPort) void exchange(port, { action: "abort", offer }).catch(recordError);
      throw error;
    });
    let result;
    try {
      result = await exchange(port, { action: "placed", offer, tab: placement.fact });
    } catch (error) {
      await placement.undo();
      throw error;
    }
    if (result.status === "uncertain" && port === popupPort) {
      result = await exchange(port, { action: "check", offer }).catch(() => ({ status: "uncertain" }));
    }
    if (port !== popupPort) throw new Error(UNCERTAIN);
    if (result.status === "rejected") {
      await placement.undo();
      throw new Error("The tab or session changed. Ghostlight declined this handoff.");
    }
    if (result.status === "buffered") {
      await placement.current();
      if (port !== popupPort) throw new Error(UNCERTAIN);
      waitingTabs.add(tabId);
      return { tab_id: tabId, message: "Waiting for a Ghostlight session to claim this tab." };
    }
    if (result.status !== "accepted") throw new Error(UNCERTAIN);
    await placement.current();
    if (port !== popupPort) throw new Error(UNCERTAIN);
    await controlledTabs.manage(tabId);
    publishUiState();
    return { tab_id: tabId, message: "Tab shared." };
  } finally {
    lending.delete(tabId);
  }
}
async function releaseDebuggerSessions() {
  await buffers.settle(STOP_REASON.BROWSER_DETACHED);
  await lifecycle.detachAll();
}
const UPDATE_QUIET_MS = 5e3;
let updatePending = false;
let updateTimer = null;
let activeCalls = 0;
async function duringActivity(work) {
  if (updateTimer !== null) {
    clearTimeout(updateTimer);
    updateTimer = null;
  }
  activeCalls++;
  try {
    return await work();
  } finally {
    activeCalls--;
    scheduleUpdate();
  }
}
function updateBlocked() {
  return activeCalls > 0 || liveState.pending_approval !== null || waitingTabs.size > 0 || managedIds().length > 0 || lifecycle.attachedCount() > 0 || !recording.status().notFound || commandChunks.stats().active > 0 || outstanding.size > 0;
}
function scheduleUpdate() {
  if (!updatePending || activeCalls || updateTimer !== null) return;
  const timer = setTimeout(async () => {
    try {
      if (updateBlocked()) return;
      const popups = await chrome.runtime.getContexts({ contextTypes: ["POPUP"] });
      if (timer !== updateTimer || popups.length || updateBlocked()) return;
      chrome.runtime.reload();
      updatePending = false;
    } catch (error) {
      recordError(error);
    } finally {
      if (timer === updateTimer) {
        updateTimer = null;
        scheduleUpdate();
      }
    }
  }, UPDATE_QUIET_MS);
  updateTimer = timer;
}
chrome.runtime.onUpdateAvailable.addListener(() => {
  updatePending = true;
  scheduleUpdate();
});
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
  const waiting = waitingTabs.delete(details.tabId);
  if (!state && !waiting && !lending.has(details.tabId)) return;
  sendEvent({ event: EVENT.DOCUMENT_COMMITTED, tab_id: details.tabId, url: shared.bounded(details.url, protocol.URL_CHARS) });
  if (state === CONTROL.RELEASED) {
    controlled.delete(details.tabId);
    persistControlled();
  }
});
chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (details.frameId === 0) buffers.beforeNavigate(details.tabId);
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.status) return;
  sendControlledEvent({ event: EVENT.READINESS_CHANGED, tab_id: tabId, readiness: shared.readinessForStatus(changeInfo.status) });
  if (changeInfo.status === "complete" && controlled.get(tabId) === CONTROL.MANAGED) {
    world.ambientAll(tabId).then(() => notice.flush(tabId)).catch(() => {
    });
  }
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  notice.flush(tabId).catch(() => {
  });
});
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  sendEvent({ event: EVENT.ATTENDED });
  notice.flushWindow(windowId).catch(() => {
  });
});
chrome.tabs.onRemoved.addListener((tabId) => {
  const closing = { event: EVENT.TAB_CLOSED, tab_id: tabId };
  if (waitingTabs.delete(tabId) || lending.has(tabId)) sendEvent(closing);
  else sendControlledEvent(closing);
  buffers.tabDetached(tabId);
  lifecycle.forget(tabId);
  world.dropTab(tabId);
  input.cancelDragInterception(tabId);
  if (controlled.delete(tabId)) persistControlled();
  if (presentationQueue.forget(tabId)) persistPresentationQueue().then(publishUiState).catch(() => {
  });
});
chrome.debugger.onEvent.addListener((source, method, params) => {
  const tabId = source.tabId;
  if (!tabId) return;
  if (method === DEBUGGER_EVENT.DIALOG_OPENING) {
    const type = params.type || protocol.UNKNOWN_DIALOG_TYPE;
    const sessionId = source.sessionId ?? null;
    if (!lifecycle.openDialog(tabId, { type, message: params.message, defaultPrompt: params.defaultPrompt, url: params.url, sessionId })) return;
    sendControlledEvent({ event: EVENT.DIALOG_CHANGED, tab_id: tabId, present: true, dialog_type: type });
    tabs.acceptBeforeUnload(tabId, { type, sessionId }).catch(() => {
    });
    return;
  }
  if (method === DEBUGGER_EVENT.DIALOG_CLOSED) {
    lifecycle.closeDialog(tabId).catch(() => {
    });
    sendDialogClosed(tabId);
    return;
  }
  if (method === DEBUGGER_EVENT.DRAG_INTERCEPTED) {
    input.dragIntercepted(tabId, params.data).catch(() => {
    });
    return;
  }
  if (method === DEBUGGER_EVENT.SCREENCAST_FRAME) {
    if (!source.sessionId) buffers.screencastFrame(tabId, params).catch(recordError);
    return;
  }
  const feed = Object.prototype.hasOwnProperty.call(DIAGNOSTIC_EVENTS, method) ? DIAGNOSTIC_EVENTS[method] : void 0;
  if (feed) diagnostics[feed](tabId, params);
});
chrome.debugger.onDetach.addListener((source) => {
  const tabId = source.tabId;
  if (!tabId) return;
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
async function handleUiMessage(message, sender) {
  if ((message?.kind === MESSAGE.APPROVAL_DECISION || message?.kind === MESSAGE.SHARE_TAB) && (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html"))) {
    throw new Error("Use the Ghostlight popup for this action.");
  }
  switch (message?.kind) {
    case MESSAGE.UI_SNAPSHOT:
      return await uiSnapshot();
    case MESSAGE.GET_PREFERENCES:
      return preferences;
    case MESSAGE.SET_PREFERENCES:
      preferences = stateApi.preferences(message.preferences);
      await chrome.storage.local.set(stateApi.preferencesForStorage(preferences));
      await connectionLog.setEnabled(preferences.diagnostics);
      connectionLog.record(connectionEvents.PREFERENCES_CHANGED);
      broadcastAmbient().catch(() => {
      });
      return preferences;
    case MESSAGE.RUNTIME_CONTROL:
      requestRuntimeControl(message.intent);
      return { queued: true };
    case MESSAGE.APPROVAL_DECISION:
      return await sendApprovalDecision(message.approval_id, message.choice);
    case MESSAGE.SHARE_TAB:
      return await shareActiveTab(message.workspace);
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
  if (message?.target === globalThis.GhostlightMessages.OFFSCREEN.TARGET) return false;
  duringActivity(() => handleUiMessage(message, sender)).then((value) => sendResponse({ ok: true, value })).catch((error) => sendResponse({ ok: false, error: errorText(error) }));
  return true;
});
link.connect();
