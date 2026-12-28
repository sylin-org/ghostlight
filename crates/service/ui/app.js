"use strict";

/*
 * Ghostlight workbench -- the composition root.
 *
 * The orchestrator is the only authority. This surface holds a cache it can always prove is
 * current: every change arrives with a monotonic sequence, and a gap means the cache is thrown
 * away and rebuilt from a fresh snapshot. Nothing here is ever the source of truth.
 *
 * This file composes these parts and owns nothing itself:
 *
 *   Words      the fixed vocabulary and its number formatting  (pure)
 *   Entries    the shape one row of the monitor takes          (pure)
 *   Transport  the only thing that talks to the orchestrator   (no document, no state)
 *   Store      the cache, and the only thing that may change it (no document)
 *   View       everything that touches the document            (cannot fetch, cannot mutate)
 *   SetupView  the setup view that stands in for the tabs      (cannot fetch, decides nothing)
 *   Icons      the agents' images, drawn once fetched           (cannot fetch itself, decides nothing)
 *
 * Data flows one way: transport brings a snapshot, the store folds it in and announces what
 * changed from a closed list of kinds, and the view draws what it is handed. A view that cannot
 * fetch can never fail on a missing snapshot, and a store that never sees the document cannot be
 * corrupted by a rendering fault.
 *
 * The page asks the service first what it may do, and renders what it is told. It speaks to the
 * service over loopback, with the key the shell hands to its own page and a browser tab never
 * has.
 */

const {
  POLICY_CHANGED_ELSEWHERE, WINDOW_FAULT, NO_ANSWER, COPY_FAILED, COPIED_SETUP, COPIED_COMMAND,
  WATCHING_TURNED_ON, WATCHING_TURNED_OFF, TEST_NOTIFICATION_SENT, UPDATE_CHECKING, ADDRESS_COPIED, CONNECTION_ID_COPIED, SETTINGS, DEFAULT_VIEW,
  SETUP_ADDRESS, SETUP, AGENTS, APPROVAL, parseAddress, addressOf, screenState, byteSize
} = globalThis.GhostlightWords;

/** How long an act waits for the change it caused to reach this page, before it asks again. */
const SEQ_WAIT_MS = 2000;

/** How long the search waits after the last key before it asks. */
const SEARCH_DEBOUNCE_MS = 140;

/** How often the running card's elapsed time moves. */
const ELAPSED_TICK_MS = 100;

/** How often the ages of settled work move. */
const AGES_TICK_MS = 15_000;

/** The most changes kept while the first snapshot is on its way. Past it the replay meets a gap and rebuilds. */
const EARLY_CHANGES = 200;

const { ACT, CONTEXT, SETUP_PART, GET_CHROME, CONNECT_ACT, OPENER_SERVICE, COPY_KIND } = globalThis.GhostlightTransport;
const { RESULT } = globalThis.GhostlightStore;
const { STAGE } = globalThis.GhostlightSetupView;

const transport = globalThis.GhostlightTransport.overHttp({
  fetch: window.fetch.bind(window),
  clipboard: navigator.clipboard,
  bearer: globalThis.GhostlightAccess?.bearer
});

/*
 * Nothing in this window is allowed to fail quietly.
 *
 * A surface that throws where nobody is looking is indistinguishable from a surface that is
 * merely slow, and the person waiting has no way to tell which. Every failure gets a visible
 * notice in the window's own words; the exception's text goes to the console, where a person
 * debugging the window reads it. Identical failures are stated once so a repeating fault does not
 * bury the screen.
 */
let lastFailure = null;
function reportFailure(what, error) {
  if (!logFailure(what, error)) return;
  if (view?.el.alert) view.toast(WINDOW_FAULT, true);
}

/** Write a failure to the console once. Answers whether it was new. */
function logFailure(what, error) {
  const detail = `${what}: ${error?.message ?? error}`;
  if (lastFailure === detail) return false;
  lastFailure = detail;
  // The console is the last channel that still works when the surface itself is broken, so a
  // failure goes there whether or not there is anything left to render a notice with.
  console.error(detail, error);
  return true;
}

/**
 * What a person reads for a request that failed: the service's own sentence when it refused, and
 * the window's when it did not answer. An exception's text is never shown.
 */
const failureWords = (error) => (globalThis.GhostlightTransport.isRefusal(error) ? error.message : NO_ANSWER);

/** Say that a request failed, until the person dismisses it. */
const sayFailure = (error) => view.toast(failureWords(error), true);

/** Say that this screen's clipboard refused a copy; the console keeps why. */
function copyFailed(error) {
  logFailure("copying", error);
  view.toast(COPY_FAILED, true);
}

/** Run one fallible step. Report what went wrong, and tell the caller it did not happen. */
function attempt(what, step) {
  try {
    step();
    return true;
  } catch (error) {
    reportFailure(what, error);
    return false;
  }
}

const store = globalThis.GhostlightStore.create({ announce: (kind, detail) => draw(kind, detail) });
const view = globalThis.GhostlightView.create({
  sessionFor: (workspace) => store.sessionFor(workspace),
  coverageFor: (invocation) => store.snapshot()?.document_coverage?.find((item) => item.invocation === invocation),
  onFailure: reportFailure
});

/*
 * The agents' images.
 *
 * The view leaves an image without a source where an agent's image belongs. This asks the service
 * for it with the page's key and fills the image in, after every redraw. An image that cannot be
 * had stays on its neutral tile; the agent's name beside it still says who it is.
 */
const icons = globalThis.GhostlightIcons.create({
  scope: document,
  load: (address) => transport.image(address)
});
new MutationObserver((mutations) => {
  for (const mutation of mutations) {
    for (const node of mutation.addedNodes) {
      if (node.nodeType === 1) {
        icons.settle();
        return;
      }
    }
  }
}).observe(document.body, { childList: true, subtree: true });

/*
 * The setup view.
 *
 * While setup is under way it stands in for the tabs. The service composes what it says; this file
 * only decides whether it is on screen, carries out what a click on it asks for, and takes the
 * person away from it when they skip it or it has finished.
 */
const setupScreen = globalThis.GhostlightSetupView.create({
  document,
  words: SETUP,
  schedule: (work, ms) => setTimeout(work, ms),
  cancel: (handle) => clearTimeout(handle),
  now: () => Date.now(),
  hasFocus: () => document.hasFocus(),
  reducedMotion: motionIsReduced,
  onAction: setupAction,
  onSkip: () => go(DEFAULT_VIEW),
  copyText: (text) => transport.copyText(text),
  bringForward: () => continueInWindow(SETUP_ADDRESS),
  onFinished: () => go(DEFAULT_VIEW),
  onFailure: reportFailure
});

/*
 * Settings.
 *
 * It is drawn from the controls part of the snapshot and acts through the functions below, so it
 * holds no transport of its own. Its personal settings are kept in this browser when it lets us.
 */
function personalStorage() {
  try {
    return window.localStorage ?? null;
  } catch (error) {
    return null;
  }
}

const settings = globalThis.GhostlightSettings.create({
  document,
  words: { ...SETTINGS, screenState, byteSize, addressOf },
  storage: personalStorage(),
  applyIntent,
  setWatching,
  setDiagnostics,
  revealDiagnostics,
  testNotification,
  continueInWindow,
  quit: quitGhostlight,
  mayQuit: () => allowed(ACT.quit),
  copyText: copyAddress,
  onFailure: reportFailure
});

/* The controls part last painted, so a collection that did not change it repaints nothing. */
let paintedControls = null;

/** Draw the controls part in Settings, and the band's chip from the context it names. */
function paintControls(part) {
  if (!part) return;
  const signature = JSON.stringify(part);
  if (signature === paintedControls) return;
  const painted = attempt("painting Settings", () => {
    settings.render(part);
    if (part.you) view.chip(part.you);
  });
  if (painted) paintedControls = signature;
}

/* What the service said this page may do. Nothing is offered until it has said. */
let context = null;
const allowed = (act) => context?.acts?.[act]?.available ?? true;
const showsData = () => context !== null && context.context !== CONTEXT.closed;

/**
 * The one place a change becomes a picture.
 *
 * Exhaustive on the store's vocabulary on purpose: a new kind of change must be given a drawing
 * here, and an unknown one is reported rather than ignored, because silently drawing nothing is
 * how a window ends up lying about what happened.
 */
function draw(kind, detail) {
  const { CHANGE } = store;
  switch (kind) {
    case CHANGE.Feed:
      view.rebuildFeed(store.feed());
      break;
    case CHANGE.Promoted:
      view.promote(detail.entry, detail.previous, store.feed());
      break;
    case CHANGE.Hero:
      view.hero(detail.entry, false);
      break;
    case CHANGE.Row:
      view.row(detail.entry);
      break;
    case CHANGE.Dropped:
      view.drop(detail.entry);
      break;
    case CHANGE.Band:
      view.attempt("painting the band", () => view.band(store.band()));
      break;
    case CHANGE.Collections:
      view.collections(detail.snapshot, store.pending());
      paintControls(detail.snapshot.controls);
      break;
    default:
      reportFailure("drawing a change", new Error(`unknown change ${kind}`));
  }
}

/* ------------------------------ synchronizing --------------------------- */

/* Changes that arrived before the first snapshot, in the order they arrived. */
const early = [];

/* The sequence the first hello of the live stream named, until a snapshot has caught up with it. */
let helloSeq = null;
let helloSeen = false;

/* Acts waiting for the change they caused to reach this page. */
const waiters = new Set();

/**
 * Read a fresh snapshot into the cache. Answers whether the service answered. One the person asked
 * for (`quiet` false) that cannot be read says so on Status, in place of what it would have shown.
 */
async function resync({ rebuildFeed = false, quiet = true } = {}) {
  if (!transport.available) {
    store.setConnected(false);
    return false;
  }
  let snapshot;
  try {
    snapshot = await transport.snapshot();
  } catch (error) {
    // Losing the orchestrator is an ordinary condition with a state of its own to show.
    store.setConnected(false);
    if (!quiet) view.loadFailed("status");
    return false;
  }
  store.setConnected(true);
  view.loaded("status");
  // A surface that failed to draw is not a surface that lost its connection. One catch around
  // both said "Not connected" for either, which sends the reader looking at the wrong thing.
  attempt("rendering the snapshot", () =>
    store.applySnapshot(snapshot, rebuildFeed || store.needsRebuild(snapshot)));
  caughtUp();
  return true;
}

/** A snapshot is in: replay what arrived while it was on its way, and wake the acts that waited. */
function caughtUp() {
  for (const event of early.splice(0)) receiveChange(event);
  if (helloSeq !== null && helloSeq > store.seq()) {
    helloSeq = null;
    resync({ rebuildFeed: true });
  }
  reached();
}

function receiveChange(event) {
  if (!store.snapshot()) {
    if (early.length < EARLY_CHANGES) early.push(event);
    return;
  }
  // A gap means this cache can no longer be trusted. Rebuild rather than guess.
  const change = store.applyChange(event);
  if (change === RESULT.gap) resync({ rebuildFeed: true });
  else if (change === RESULT.refresh) resync();
  else if (change === RESULT.hinted) hinted(event.change);
  reached();
}

/** Resolve every act whose change has reached the cache. */
function reached() {
  for (const waiter of [...waiters]) {
    if (store.seq() < waiter.seq) continue;
    clearTimeout(waiter.timer);
    waiters.delete(waiter);
    waiter.resolve(true);
  }
}

/** Wait, for a short while, until the cache has the change numbered `seq`. */
function reaches(seq) {
  if (store.seq() >= seq) return Promise.resolve(true);
  return new Promise((resolve) => {
    const waiter = { seq, resolve, timer: null };
    waiter.timer = setTimeout(() => {
      waiters.delete(waiter);
      resolve(false);
    }, SEQ_WAIT_MS);
    waiters.add(waiter);
  });
}

/**
 * Bring the cache up to date after an act.
 *
 * An act that names the change it caused is waited for, because the live stream delivers that
 * change and asking again would be a second copy of it. An act that names none, or whose change
 * does not arrive, is followed by a snapshot.
 */
async function settled(result) {
  const seq = globalThis.GhostlightTransport.seqOf(result);
  if (seq !== undefined && await reaches(seq)) return;
  await resync();
}

/*
 * A part that is read on demand has changed.
 *
 * The orchestrator says which part and gives its tag. A part this window shows is read again; one
 * it does not show is remembered as out of date and read when the person opens it. A tag already
 * acted on is not acted on twice. Rules the person has edited and not applied are theirs: the
 * policy is not read over them, and it stays out of date until they apply or discard the edits.
 */
const HINT_VIEWS = Object.freeze({ integrations: "integrations", policy: "policy", diagnostics: "status" });
const hintTags = new Map();
const outdated = new Set();

function reread(part) {
  // The snapshot carries integrations and diagnostics; the policy is its own read.
  if (part === "policy") rereadPolicy();
  else resync();
}

function rereadPolicy() {
  // The person's own write reads the policy when it is done, so a hint about it says nothing new.
  if (policyWriting) return;
  if (view.draftIsDirty()) {
    outdated.add("policy");
    view.editorStatus(POLICY_CHANGED_ELSEWHERE);
    return;
  }
  loadPolicy();
}

function discardPolicyDraft() {
  view.discardDraft();
  if (outdated.has("policy")) loadPolicy();
}

function hinted({ part, etag }) {
  if (part === SETUP_PART) {
    refreshSetup();
    return;
  }
  if (!HINT_VIEWS[part]) return;
  if (etag !== undefined && hintTags.get(part) === etag) return;
  hintTags.set(part, etag);
  if (view.showing() === HINT_VIEWS[part]) reread(part);
  else outdated.add(part);
}

/**
 * Bring up to date whatever the person is about to see.
 *
 * Opening the clients looks for them again, once. Anything else that changed while it was out of
 * sight is read again.
 */
function openedView(name) {
  if (!showsData()) return;
  if (name === "integrations" && allowed(ACT.rescan)) {
    outdated.delete("integrations");
    lookForAgents();
    return;
  }
  for (const part of [...outdated]) {
    if (HINT_VIEWS[part] !== name) continue;
    outdated.delete(part);
    reread(part);
  }
}

/** Look for the supported clients again, and bring the cache up to date. */
async function rescan() {
  await settled(await transport.refreshHarnesses());
}

/**
 * Look for the agents for Integrations. Answers whether the look was made; one that could not be
 * made says so on Integrations, with Try again.
 */
async function lookForAgents() {
  try {
    await rescan();
  } catch (error) {
    logFailure("looking for agents", error);
    view.loadFailed("integrations");
    return false;
  }
  view.loaded("integrations");
  return true;
}

/* --------------------------------- policy ------------------------------- */

/* The tag of the rules the Policy destination was drawn from, which a write must quote. */
let policyEtag;
let policyWriting = false;

/*
 * The Policy destination is fetched rather than carried in every snapshot.
 *
 * It changes when somebody changes a policy, which is rare, and it carries the exact documents.
 * Pulling it on arrival and on demand keeps the safety pull small.
 */
async function loadPolicy({ keepDraft = false } = {}) {
  if (!transport.available) return false;
  let compiled;
  try {
    compiled = await transport.policy();
  } catch (error) {
    // The page says so in place of its loading line, with Try again; the console keeps the cause.
    logFailure("reading the policy", error);
    view.loadFailed("policy");
    return false;
  }
  view.loaded("policy");
  policyEtag = compiled.etag;
  if (!attempt("drawing the policy", () => view.policy(compiled, { keepDraft }))) return false;
  outdated.delete("policy");
  return true;
}

/** What Try again reads once more, by the destination that could not be read. */
const RETRY = Object.freeze({
  policy: () => loadPolicy({ keepDraft: view.draftIsDirty() }),
  status: () => resync({ quiet: false }),
  integrations: () => lookForAgents()
});

async function checkPolicy() {
  const draft = view.draftDocument();
  if (!draft) return;
  try {
    view.previewResult(await transport.previewPolicy(draft));
  } catch (error) {
    view.previewCleared();
    view.editorStatus(failureWords(error));
  }
}

/** Write the person's rules, or take them to where the write is made. */
async function writePolicy(write, refused) {
  policyWriting = true;
  try {
    const result = await write();
    view.toast(result.message);
    view.previewCleared();
    await loadPolicy();
    await settled(result);
  } catch (error) {
    if (error?.code === globalThis.GhostlightTransport.STALE) {
      // Rules that moved on are read again, and the person's draft stays exactly as it is.
      sayFailure(error);
      await loadPolicy({ keepDraft: true });
    } else {
      refused(error);
    }
  } finally {
    policyWriting = false;
  }
}

async function applyPolicy() {
  const draft = view.draftDocument();
  if (!draft) return;
  // A refused document changed nothing, so the draft stays exactly as the person left it.
  await writePolicy(() => transport.applyPolicy(draft, policyEtag), (error) => view.editorStatus(failureWords(error)));
}

async function removePolicy() {
  if (!(await view.confirmPolicyRemoval())) return;
  await writePolicy(() => transport.removePolicy(policyEtag), sayFailure);
}

async function applyGuardrailsPreset() {
  if ((view.hasAppliedUserPolicy() || view.draftIsDirty()) && !(await view.confirmGuardrailsReplace())) {
    return;
  }
  const doc = view.guardrailsDocument();
  await writePolicy(() => transport.applyPolicy(doc, policyEtag), sayFailure);
}

/* -------------------------------- intents ------------------------------- */

async function applyIntent(intent) {
  if (!transport.available) return;
  try {
    const result = await transport.applyIntent(intent);
    view.toast(result.message);
    await settled(result);
  } catch (error) {
    sayFailure(error);
  }
}

/**
 * Bring the Ghostlight application forward, where the change this page cannot make is made, at
 * `address` when the caller knows the place, and otherwise at the screen this page is showing.
 */
async function continueInWindow(address = addressOf(view.showing(), view.showingSection())) {
  try {
    await transport.continueInWindow(address);
  } catch (error) {
    sayFailure(error);
  }
}

/** Turn "Others can watch" on or off. Settings draws the part the service answers with. */
async function setWatching(watch) {
  if (!transport.available) return;
  try {
    const part = await transport.setWatching(watch);
    view.toast(watch ? WATCHING_TURNED_ON : WATCHING_TURNED_OFF);
    await settled(part);
  } catch (error) {
    sayFailure(error);
    await resync();
  }
}

// The person's diagnostics controls: set the shared marker, or open its folder through the
// service. Both live behind closed commands, like every other act in this window.
async function setDiagnostics(turningOn) {
  if (!transport.available) return;
  try {
    const report = await transport.setDiagnostics(turningOn);
    view.toast(`Process diagnostics are ${report.layer === "off" ? "off" : `on (${report.layer})`}.`);
    await settled(report);
  } catch (error) {
    sayFailure(error);
    await resync();
  }
}

async function revealDiagnostics() {
  if (!transport.available) return;
  try {
    await transport.revealDiagnostics();
  } catch (error) {
    sayFailure(error);
  }
}

/** Prove the notification path end to end. */
async function testNotification() {
  if (!transport.available) return;
  try {
    await transport.testNotification();
    view.toast(TEST_NOTIFICATION_SENT);
  } catch (error) {
    sayFailure(error);
  }
}

/**
 * Quit Ghostlight, as the tray does. The service answers before it ends, and the band then says
 * so in place of "Reconnecting", which is what its lost stream would otherwise read as.
 */
async function quitGhostlight() {
  if (!transport.available) return;
  const answer = await transport.quit();
  view.leaving(answer?.message ?? "");
}

/**
 * Ask GitHub for a newer release, because the person clicked (ADR-0206). The service answers what
 * it found; a newer release shows its notes and an Install button, which is a second click.
 */
async function checkForUpdate() {
  if (!transport.available || !allowed(ACT.checkUpdate)) return;
  const el = view.el;
  const say = (text) => {
    el["update-result"].textContent = text;
    el["update-result"].hidden = !text;
  };
  el["check-update"].disabled = true;
  el["install-update"].hidden = true;
  el["update-notes"].hidden = true;
  el["update-warning"].hidden = true;
  say(UPDATE_CHECKING);
  try {
    const found = await transport.checkUpdate();
    say(found.sentence);
    if (found.notes) {
      el["update-notes"].textContent = found.notes;
      el["update-notes"].hidden = false;
    }
    if (found.install && allowed(ACT.installUpdate)) {
      el["install-update"].textContent = found.install;
      el["install-update"].hidden = false;
      el["update-warning"].textContent = found.warning ?? "";
      el["update-warning"].hidden = !found.warning;
    }
  } catch (error) {
    say(failureWords(error));
  } finally {
    el["check-update"].disabled = false;
  }
}

/** Install the newer release the check found. The service restarts, and the window reconnects. */
async function installUpdate() {
  if (!transport.available || !allowed(ACT.installUpdate)) return;
  const el = view.el;
  el["install-update"].disabled = true;
  el["check-update"].disabled = true;
  try {
    const answer = await transport.installUpdate();
    el["update-result"].textContent = answer?.message ?? "";
    el["update-warning"].hidden = true;
    el["install-update"].hidden = true;
  } catch (error) {
    el["update-result"].textContent = failureWords(error);
    el["install-update"].disabled = false;
    el["check-update"].disabled = false;
  }
}

/** Put the address of the watch view on the clipboard of this screen. */
async function copyAddress(address) {
  try {
    await transport.copyText(address);
    view.toast(ADDRESS_COPIED);
  } catch (error) {
    copyFailed(error);
  }
}

/** Put the ids of one of an agent's connections on the clipboard of this screen. */
async function copyConnectionId(ids) {
  try {
    await transport.copyText(ids);
    view.toast(CONNECTION_ID_COPIED);
  } catch (error) {
    copyFailed(error);
  }
}

/** The text a client's Copy button puts on the clipboard, from what this page already holds. */
function harnessText(id, kind) {
  const harness = store.snapshot()?.harnesses.find((item) => item.id === id);
  if (!harness) throw new Error(`no client ${id}`);
  return kind === COPY_KIND.command ? harness.connector_command : harness.manual_setup;
}

async function handleHarnessAction(button) {
  if (!transport.available || button.disabled) return;
  const { harness: id, harnessOperation: operation, harnessAction: action, harnessState: state,
    harnessName: name, harnessFile: file, harnessSessions: sessions, copyKind: copyKind } = button.dataset;
  if (operation === "manage" && action === "uninstall"
    && !(await view.confirmRemoval(name, file, Number(sessions ?? 0)))) return;
  if (operation === "manage" && action === "fix" && !(await view.confirmFix(name, file))) return;
  if (operation === "download") {
    try {
      await transport.openHarnessDownload(id);
      view.toast(`Opened the official ${name} download page.`);
    } catch (error) {
      sayFailure(error);
    }
    return;
  }
  if (operation === "copy") {
    try {
      await transport.copyText(harnessText(id, copyKind));
      view.toast(copyKind === COPY_KIND.command ? COPIED_COMMAND : COPIED_SETUP);
    } catch (error) {
      copyFailed(error);
    }
    return;
  }
  store.beginHarness(id);
  try {
    if (operation === "locate") {
      const result = await transport.locateHarness(id);
      if (result) view.toast(result.message);
      await settled(result);
    } else {
      const result = await transport.manageHarness(id, action, state);
      view.toast(result.message);
      await settled(result);
    }
  } catch (error) {
    // An agent that changed since it was drawn is not an agent that could not be set up. One that
    // could not is shown, with the entry to paste by hand.
    if (operation === "manage" && error?.code !== globalThis.GhostlightTransport.STALE) view.showAgent(id);
    sayFailure(error);
    await resync();
  } finally {
    store.endHarness(id);
  }
}

async function decideApproval(button) {
  const id = button.dataset.approvalId;
  const choice = button.dataset.approvalChoice;
  if (!id || !choice) return;
  const card = button.closest("[data-approval-card]");
  const buttons = card ? [...card.querySelectorAll("[data-approval-choice]")] : [button];
  for (const item of buttons) item.disabled = true;
  try {
    const result = await transport.decideApproval(id, choice);
    await settled(result);
    if (result?.saved && result.stopped) view.toast(APPROVAL.savedButStopped);
    else if (result?.decided === false) view.toast(APPROVAL.noLongerPending);
  } catch (error) {
    for (const item of buttons) item.disabled = false;
    sayFailure(error);
  }
}

/** Look for the agents again from a Re-check, in the page heading or inside the Integrations pane. */
async function recheckFrom(button) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (await lookForAgents()) view.toast(AGENTS.rechecked);
  } finally {
    button.disabled = false;
  }
}

let searchTurn = 0;

async function search(query) {
  const turn = ++searchTurn;
  const trimmed = query.trim();
  if (!trimmed) {
    view.clearSearchResults();
    return;
  }
  try {
    const hits = await transport.search(trimmed);
    if (turn !== searchTurn) return;
    view.searchResults(hits);
  } catch (error) {
    if (turn !== searchTurn) return;
    view.searchFailed(failureWords(error));
  }
}

/**
 * Every destination opens in the browser you already use, which is the one Ghostlight drives.
 *
 * The shell asks the service to open it. A browser tab opens the address the service listed, as
 * an ordinary link, and sends nothing: the page holds no address of its own.
 */
async function openDestination(destination) {
  if (context !== null && context.opener !== OPENER_SERVICE) {
    const address = context.links?.[destination];
    if (address) window.open(address, "_blank", "noopener,noreferrer");
    return;
  }
  try {
    await transport.openDestination(destination);
  } catch (error) {
    sayFailure(error);
  }
}

/* ------------------------------ the setup view -------------------------- */

/** Where this window's setup flow stands. */
const setup = {
  /** The setup part last given: undefined before the first read, null when the service leaves it out (a watcher is shown the ordinary workbench), otherwise the part. */
  part: undefined,
  /** Whether the setup view is on screen. */
  shown: false,
  /** Whether this window was sent away from it, for the life of the window. */
  skipped: false,
  /** Whether the address asked for it before the first read. */
  requested: false,
  /** Whether the agents were looked for again as the view opened, which happens once. */
  rescanned: false,
  /** Whether setup is complete, after which nothing is asked. */
  complete: false,
  /** The number of the latest read, so an older answer is dropped. */
  turn: 0
};

/** Whether the person has turned motion off, in the system or in Settings. */
function motionIsReduced() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true
    || document.body?.classList?.contains?.(globalThis.GhostlightSettings.PERSONAL.motion.classes.reduced) === true;
}

/** Read the setup part, and take what the service says. Nothing is asked once setup is complete. */
async function refreshSetup() {
  if (!transport.available || !showsData() || setup.complete) return;
  try {
    await takeSetup(() => transport.setupPart());
  } catch (error) {
    logFailure("reading setup", error);
    sayFailure(error);
  }
}

/** Take the setup part `read` brings, unless a later read has been asked for since. */
async function takeSetup(read) {
  const turn = ++setup.turn;
  const part = await read();
  if (turn === setup.turn) attempt("drawing setup", () => receiveSetup(part));
}

/** Decide, from a new setup part, whether the window shows setup, keeps showing it, or stops. */
function receiveSetup(part) {
  const first = setup.part === undefined;
  setup.part = part ?? null;
  setup.complete = setup.complete || part?.stage === STAGE.retired || part?.stage === STAGE.done;
  if (first && setup.requested) {
    setup.requested = false;
    showSetup();
    return;
  }
  const show = globalThis.GhostlightSetupView.visible(setup.part, { skipped: setup.skipped, shown: setup.shown });
  if (show && setup.shown) setupScreen.update(setup.part);
  else if (show) openSetup();
  else if (setup.shown) closeSetup();
}

/** Put the setup view on screen in place of the tabs. */
function openSetup() {
  setup.shown = true;
  document.getElementById("app-shell").hidden = true;
  setupScreen.open(setup.part);
  view.writeAddress(SETUP_ADDRESS);
  // The agent rows are as fresh as the last look; look once more as the view opens.
  if (!setup.rescanned && allowed(ACT.rescan)) {
    setup.rescanned = true;
    rescan().catch(sayFailure);
  }
}

/** Take the setup view off the screen and give the tabs back. */
function closeSetup() {
  setup.shown = false;
  setupScreen.close();
  document.getElementById("app-shell").hidden = false;
}

/**
 * Show setup because the address names it. A reveal at #setup brings it back after a skip; an
 * address asked for before the first read waits for it; when there is nothing to do, the window
 * opens at its default place and the address says so.
 */
function showSetup() {
  if (setup.part === undefined) {
    setup.requested = true;
    return;
  }
  setup.skipped = false;
  if (globalThis.GhostlightSetupView.visible(setup.part, { skipped: false, shown: setup.shown })) {
    if (!setup.shown) openSetup();
    return;
  }
  go(DEFAULT_VIEW);
}

/** Carry out what a click on a row of the setup view asks for. */
async function setupAction(action, row) {
  const { ACTION } = globalThis.GhostlightSetupView;
  try {
    switch (action.kind) {
      case ACTION.addInBrowser:
      case ACTION.openBrowser:
        await takeSetup(() => transport.setupAct(action));
        break;
      case ACTION.getChrome:
        await openDestination(GET_CHROME);
        break;
      case ACTION.connectAgent:
        await connectAgent(action.agent);
        break;
      case ACTION.reviewAgent:
        go("integrations");
        break;
      case ACTION.copySetup:
        await transport.copyText(harnessText(action.agent, COPY_KIND.setup));
        view.toast(COPIED_SETUP);
        break;
      default:
        throw new Error(`unknown setup step ${action.kind}`);
    }
  } catch (error) {
    setupScreen.clearPending(row.id);
    sayFailure(error);
    await resync();
  }
}

/** Write Ghostlight's entry into one agent, as the Integrations tab does; setup then announces itself. */
async function connectAgent(id) {
  const harness = store.snapshot()?.harnesses.find((each) => each.id === id);
  const result = await transport.manageHarness(id, CONNECT_ACT, harness?.state);
  view.toast(result.message);
  await settled(result);
}

/* ------------------------------- navigating ----------------------------- */

/**
 * Show a destination, and for Settings one of its sections, and bring up to date what the person
 * is about to see. A tab, a rail entry and an address all arrive here. The setup address shows the
 * setup view instead, and any other place sends this window away from it.
 */
function go(name, section) {
  if (name === SETUP_ADDRESS) {
    showSetup();
    return;
  }
  // Going anywhere else is a skip, for the life of this window.
  setup.skipped = true;
  if (setup.shown) closeSetup();
  view.navigate(name, section);
  if (name === "policy" && showsData() && !view.draftIsDirty()) {
    outdated.delete("policy");
    loadPolicy();
  }
  openedView(name);
}

/**
 * Open the page an address names.
 *
 * Text that is not an address opens the default destination and is replaced by its address. A
 * page that loads with no address stays as it is; one whose address was emptied opens the default.
 */
function openAddress(hash, loading) {
  const wanted = parseAddress(hash);
  if (wanted) go(wanted.view, wanted.section ?? undefined);
  else if (hash || !loading) go(DEFAULT_VIEW);
}

/* -------------------------------- wiring -------------------------------- */

/** Open the search palette, while the window shows data and setup is not standing in for it. */
function openSearch() {
  if (showsData() && !setup.shown) view.openPalette();
}

/**
 * Attach every listener the surface needs.
 *
 * Attach every listener in one isolated step, so a listener that fails to attach cannot stop the
 * first snapshot, the change subscription or the heartbeat.
 */
function wire() {
  const el = view.el;
  let searchTimer = null;

  /*
   * What a click does, by the nearest control it landed in. Every row that matches runs, in this
   * order, until one answers STOP: a confirmation that was answered, and a rule action, which
   * must not also toggle the rule it sits in.
   */
  const STOP = true;
  const CLICKS = [
    ["[data-confirm]", (node) => (view.answerConfirmation(node.dataset.confirm === "accept") ? STOP : undefined)],
    ["[data-approval-choice]", (node) => {
      if (node.disabled) return undefined;
      decideApproval(node);
      return STOP;
    }],
    ["[data-view]", (node) => { go(node.dataset.view); }],
    ["[data-settings-section]", (node) => { go("settings", node.dataset.settingsSection); }],
    ["[data-capability-mode]", (node) => {
      if (node.disabled) return undefined;
      view.toggleCapabilityMode(Number(node.dataset.rule), node.dataset.capabilityMode);
      return STOP;
    }],
    ["[data-rule-action]", (node) => {
      if (node.disabled) return undefined;
      view.ruleAction(Number(node.dataset.rule), node.dataset.ruleAction);
      return STOP;
    }],
    // Opening a rule is the whole interaction for one nobody may change, and the way in for one
    // they may.
    ["[data-rule-toggle]", (node) => { view.toggleRule(node.dataset.ruleToggle); }],
    // The wheel is the band's own control; Settings wires the buttons it holds.
    ["#wheel", (node) => { if (!node.disabled) applyIntent(node.dataset.intent); }],
    ["[data-harness-operation]", (node) => { handleHarnessAction(node); }],
    ["[data-agents-recheck]", (node) => { recheckFrom(node); }],
    ["[data-retry]", (node) => { RETRY[node.dataset.retry]?.(); }],
    ["[data-continue]", (node) => { continueInWindow(node.dataset.address || undefined); }],
    ["[data-destination]", (node) => { openDestination(node.dataset.destination); }],
    ["[data-copy-connection]", (node) => { copyConnectionId(node.dataset.copyConnection); }],
    // A hit goes where what it found is shown, and reveals the matching item where available.
    ["[data-search-view]", (node) => {
      const { searchView, searchId, searchKind, searchTitle } = node.dataset;
      const where = parseAddress(searchView) ?? parseAddress(DEFAULT_VIEW);
      go(where.view, where.section ?? undefined);
      view.closePalette();
      if (searchKind === "installation") {
        view.showAgent(searchId);
      } else if (searchKind === "session") {
        view.showGlanceAgent(searchId);
      } else if ((searchKind === "history" || searchKind === "action") && !view.showAction(searchId)) {
        const limit = globalThis.GhostlightWords?.FEED_LIMIT ?? 200;
        const label = searchTitle || "That action";
        view.toast(`${label} is older than the ${limit} recent actions shown here.`);
      }
    }],
    // A click on the palette's backdrop, not inside its box, closes it.
    ["#palette", (node, event) => { if (event.target === node) view.closePalette(); }],
    ["[data-open-search]", () => { openSearch(); }]
  ];

  document.addEventListener("click", (event) => {
    for (const [selector, run] of CLICKS) {
      const node = event.target.closest(selector);
      if (node && run(node, event) === STOP) return;
    }
  });

  window.addEventListener("hashchange", () => openAddress(window.location.hash, false));

  el["palette-query"].addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => search(view.paletteQuery()), SEARCH_DEBOUNCE_MS);
  });

  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (view.paletteOpen()) view.closePalette();
      else openSearch();
      return;
    }
    if (event.key === "Escape" && view.paletteOpen()) view.closePalette();
  });

  // The editor is one delegated listener per kind of change, so a rule list that redraws after
  // every edit never leaves a listener behind on a node that no longer exists.
  el["rule-list"].addEventListener("input", (event) => {
    const field = event.target.closest("[data-field]");
    if (field) view.editRule(Number(field.dataset.rule), field.dataset.field, field.value);
  });

  el["rule-list"].addEventListener("change", (event) => {
    const box = event.target.closest("[data-capability]");
    if (box) view.toggleCapability(Number(box.dataset.rule), box.dataset.capability, box.checked);
  });

  el["setting-groups"].addEventListener("change", (event) => {
    const choice = event.target.closest("[data-setting-choice]");
    if (choice) {
      view.setChoice(choice.dataset.settingChoice, choice.value);
      return;
    }
    const box = event.target.closest("[data-restriction]");
    // The checkbox is the permission as the person sees it: checked means allowed. setPermission
    // is the seam that turns that back into the tightening-only value the schema can express.
    if (box) view.setPermission(box.dataset.restriction, box.checked);
  });

  el["sacred-hosts"].addEventListener("input", (event) => view.setSacred(event.target.value));
  el["preset-guardrails"]?.addEventListener("click", () => applyGuardrailsPreset());
  el["add-rule"].addEventListener("click", () => view.addRule());
  el["check-policy"].addEventListener("click", () => checkPolicy());
  el["check-update"].addEventListener("click", () => checkForUpdate());
  el["install-update"].addEventListener("click", () => installUpdate());
  // Only a screen that may write the rules shows Apply; a watching page reads them.
  el["apply-policy"].addEventListener("click", () => applyPolicy());
  el["discard-policy"].addEventListener("click", () => discardPolicyDraft());
  el["remove-policy"].addEventListener("click", () => removePolicy());
  el["refresh-policy"].addEventListener("click", () => {
    loadPolicy().then((read) => { if (read) view.toast("Policy re-read."); });
  });

  el["refresh-status"].addEventListener("click", () => {
    resync({ quiet: false }).then((read) => { if (read) view.toast("Status refreshed."); });
  });

  el["clear-monitor"].addEventListener("click", () => {
    const cleared = store.clearCompleted();
    if (!cleared) return;
    view.toast(`Cleared ${cleared} ${cleared === 1 ? "entry" : "entries"} from this view. Audit history is unchanged.`);
  });

  el["refresh-integrations"].addEventListener("click", (event) => recheckFrom(event.currentTarget));

  el["setup-integrations"].addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const held = document.activeElement === button;
    button.disabled = true;
    try {
      const result = await transport.setupDetectedHarnesses();
      await settled(result);
      view.toast(result.message, result.failures.length > 0);
    } catch (error) {
      sayFailure(error);
    } finally {
      button.disabled = false;
      // Once nothing is left to set up the button is gone, so focus moves to Re-check beside it.
      if (held && button.hidden) el["refresh-integrations"].focus({ preventScroll: true });
    }
  });

  setInterval(() => {
    if (!document.hidden) view.tickElapsed(store.feed());
  }, ELAPSED_TICK_MS);
  setInterval(() => {
    if (!document.hidden) view.tickAges(store.feed());
  }, AGES_TICK_MS);
}

/* ------------------------------- the stream ----------------------------- */

/** Watching turned off under a page that was watching: it shows what a closed page shows. */
async function becomeClosed(sentence) {
  stopStream?.();
  stopStream = null;
  let told = null;
  try {
    told = await transport.context();
  } catch (error) {
    told = null;
  }
  const base = told?.context === CONTEXT.closed ? told : { ...context, context: CONTEXT.closed };
  context = { ...base, sentence: sentence ?? base.sentence };
  view.closed(context);
  attempt("closing Settings", () => settings.closed(context.sentence));
}

const streamHandlers = {
  change: (message) => receiveChange(message.payload),
  hello(data) {
    const reconnected = helloSeen;
    helloSeen = true;
    // After a stream was lost the cache cannot be trusted. On the first hello it can be, unless
    // the snapshot was taken before the stream opened and changes lie between the two.
    if (reconnected || (store.snapshot() && data.seq > store.seq())) {
      resync({ rebuildFeed: true });
      refreshSetup();
      return;
    }
    helloSeq = data.seq;
  },
  reset: () => {
    resync({ rebuildFeed: true });
    refreshSetup();
  },
  closed: (data) => becomeClosed(data?.sentence),
  reconnecting: (on) => view.reconnecting(on)
};

let stopStream = null;

/*
 * Start the window, in the order that matters.
 *
 * The live surface starts first and decorative parts last, so a failure in a decorative part
 * cannot cost the window its connection.
 */
async function start() {
  try {
    context = await transport.context();
  } catch (error) {
    store.setConnected(false);
    logFailure("reading what this page may do", error);
    sayFailure(error);
    return;
  }
  if (context.context === CONTEXT.closed) {
    view.closed(context);
    attempt("closing Settings", () => settings.closed(context.sentence));
    attempt("opening the address", () => openAddress(window.location.hash, true));
    return;
  }
  attempt("telling the page what it may do", () => view.context(context));
  attempt("opening the address", () => openAddress(window.location.hash, true));
  attempt("subscribing to changes", () => {
    stopStream = transport.subscribe(streamHandlers);
  });
  attempt("first snapshot", () => resync({ rebuildFeed: true }));
  refreshSetup();
}

function boot() {
  // A page on the live stream has no heartbeat: the stream tells it when it was away.
  attempt("wiring the surface", wire);
  attempt("wiring Settings", () => settings.wire());
  attempt("starting", () => {
    start();
  });
  attempt("about card", () => view.armCard());
}

// Anything that escapes a listener or a promise still has to reach the person using the window.
window.addEventListener("error", (event) => reportFailure("surface", event.error ?? event.message));
window.addEventListener("unhandledrejection", (event) => reportFailure("surface", event.reason));

boot();
