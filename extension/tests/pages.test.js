"use strict";

// The popup and the options page scripts, run over a fake document: what they draw from the
// worker's answers and the messages they send back.

const test = require("node:test");
const assert = require("node:assert/strict");
const shared = require("../lib/shared.js");
const { runPage, settle } = require("./dom-fakes.js");

const SHOW = "show_ghostlight";

function snapshot(patch = {}) {
  return {
    connected: true,
    compatible: true,
    control_state: "active",
    link_state: shared.LINK_CONNECTED,
    attached_tabs: 0,
    recording_tabs: 0,
    activity: [],
    ...patch
  };
}

const PREFERENCES = Object.freeze({ effects: true, captions: true, diagnostics: false, preserveTabs: true });

test("the popup draws each connected state with its own lantern", async () => {
  const states = {
    idle: {},
    browsing: { activity: [{ client_label: "Claude Code", label: "Reading" }] },
    held: { control_state: "held" },
    ended: { control_state: "ended" }
  };
  const lights = {};
  for (const [name, patch] of Object.entries(states)) {
    const page = runPage("popup.js", { ui_snapshot: snapshot(patch) });
    await settle();
    lights[name] = page.byId("pop").dataset.light;
  }
  assert.deepEqual(lights, { idle: "waiting", browsing: "lit", held: "held", ended: "held" });
});

test("the popup's ended state offers Start a new session as its primary step", async () => {
  const page = runPage("popup.js", { ui_snapshot: snapshot({ control_state: "ended" }) });
  await settle();
  const [start, ...rest] = page.byId("actions").children;
  assert.equal(start.textContent, "Start a new session");
  assert.equal(start.className, "gl-btn gl-btn--primary");
  assert.deepEqual(rest, []);
});

test("the popup's Open Ghostlight link sends show_ghostlight", async () => {
  const page = runPage("popup.js", { ui_snapshot: snapshot(), [SHOW]: { queued: true } });
  await settle();
  const show = page.byId("show");
  assert.equal(show.hidden, false);
  assert.equal(show.textContent, "Open Ghostlight");
  show.click();
  await settle();
  assert.deepEqual(page.sent.filter((message) => message.kind === SHOW), [{ kind: SHOW }]);
});

test("the popup offers no window link while Ghostlight is not connected", async () => {
  const page = runPage("popup.js", {
    ui_snapshot: snapshot({ connected: false, link_state: shared.LINK_UNREACHABLE })
  });
  await settle();
  assert.equal(page.byId("show").hidden, true);
  page.byId("show").click();
  await settle();
  assert.equal(page.sent.some((message) => message.kind === SHOW), false);
});

test("the options page keeps captions available with effects off", async () => {
  const saved = [];
  const page = runPage("options.js", {
    get_preferences: { ...PREFERENCES, effects: false },
    ui_snapshot: snapshot(),
    set_preferences: (message) => { saved.push(message.preferences); return null; }
  });
  await settle();
  const effects = page.byId("effects");
  const captions = page.byId("captions");
  assert.equal(effects.checked, false);
  assert.equal(captions.checked, true);
  assert.equal(captions.disabled, false);

  effects.checked = true;
  effects.dispatch("change");
  await settle();
  effects.checked = false;
  effects.dispatch("change");
  await settle();
  assert.equal(captions.disabled, false);
  assert.deepEqual(saved.at(-1), { ...PREFERENCES, effects: false });
});

test("the options page's Open Ghostlight link sends show_ghostlight while connected", async () => {
  const page = runPage("options.js", { get_preferences: PREFERENCES, ui_snapshot: snapshot(), [SHOW]: { queued: true } });
  await settle();
  const show = page.byId("show-window");
  assert.equal(show.hidden, false);
  assert.equal(show.textContent, "Open Ghostlight");
  show.click();
  await settle();
  assert.deepEqual(page.sent.filter((message) => message.kind === SHOW), [{ kind: SHOW }]);

  const away = runPage("options.js", {
    get_preferences: PREFERENCES,
    ui_snapshot: snapshot({ connected: false, link_state: shared.LINK_HOST_ABSENT })
  });
  await settle();
  assert.equal(away.byId("show-window").hidden, true);
});

test("the manifest declares the commands messages.js names", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const messages = require("../lib/messages.js");
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest.commands).sort(), Object.values(messages.COMMAND).sort());
});

test("every page whose script reads GhostlightMessages loads messages.js before it", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const extension = path.join(__dirname, "..");
  const pages = fs.readdirSync(extension).filter((name) => name.endsWith(".html"));
  const readers = [];
  for (const page of pages) {
    const scripts = [...fs.readFileSync(path.join(extension, page), "utf8").matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    const reader = scripts.findIndex((script) => script !== "lib/messages.js"
      && fs.readFileSync(path.join(extension, script), "utf8").includes("GhostlightMessages"));
    if (reader === -1) continue;
    readers.push(page);
    const loaded = scripts.indexOf("lib/messages.js");
    assert.ok(loaded !== -1 && loaded < reader, `${page} loads lib/messages.js before ${scripts[reader]}`);
  }
  assert.deepEqual(readers.sort(), ["offscreen.html", "options.html", "popup.html", "setup.html"]);
});

function runEventPage(script, answers, { hidden = false } = {}) {
  const { readFileSync } = require("node:fs");
  const { join } = require("node:path");
  const vm = require("node:vm");
  const ROOT = join(__dirname, "..");
  const docListeners = new Map();
  const winListeners = new Map();
  const msgListeners = [];
  const storageListeners = [];
  const intervals = [];
  const clearedIntervals = [];
  const byId = new Map();
  const makeEl = (tag) => {
    const elListeners = new Map();
    const classes = new Set();
    const node = {
      tagName: tag.toUpperCase(),
      textContent: "",
      hidden: false,
      disabled: false,
      checked: false,
      type: "",
      href: "",
      dataset: {},
      attributes: {},
      children: [],
      offsetWidth: 0,
      get className() { return [...classes].join(" "); },
      set className(v) { classes.clear(); for (const n of String(v).split(/\s+/)) if (n) classes.add(n); },
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        toggle: (n, on = !classes.has(n)) => { if (on) classes.add(n); else classes.delete(n); return on; },
        contains: (n) => classes.has(n)
      },
      setAttribute(n, v) { node.attributes[n] = String(v); },
      removeAttribute(n) { delete node.attributes[n]; },
      append(...c) { node.children.push(...c); },
      replaceChildren(...c) { node.children = [...c]; },
      querySelector: () => makeEl("span"),
      addEventListener(type, fn) {
        if (!elListeners.has(type)) elListeners.set(type, []);
        elListeners.get(type).push(fn);
      },
      dispatch(type) { return (elListeners.get(type) ?? []).map((fn) => fn({ type, target: node, preventDefault() {} })); }
    };
    if (tag === "template") {
      const content = { firstElementChild: null };
      Object.defineProperty(node, "innerHTML", { set() { content.firstElementChild = makeEl("svg"); } });
      node.content = content;
    }
    return node;
  };
  const stepperDiscs = [makeEl("span"), makeEl("span"), makeEl("span")];
  const stepperSegs = [makeEl("span"), makeEl("span")];
  const stepperNames = [makeEl("li"), makeEl("li"), makeEl("li")];
  const stepperTitles = [makeEl("span"), makeEl("span"), makeEl("span")];
  const document = {
    hidden,
    get visibilityState() { return document.hidden ? "hidden" : "visible"; },
    getElementById(id) {
      if (!byId.has(id)) byId.set(id, Object.assign(makeEl("div"), { id }));
      return byId.get(id);
    },
    createElement: makeEl,
    querySelectorAll: (selector) => {
      if (selector === ".gl-stepper__disc") return stepperDiscs;
      if (selector === ".gl-stepper__seg") return stepperSegs;
      if (selector === ".gl-stepper__names > li") return stepperNames;
      if (selector === ".gl-stepper__t") return stepperTitles;
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    }
  };
  const sent = [];
  const chrome = {
    runtime: {
      id: "ghostlight-extension",
      getURL: (p) => `chrome-extension://ghostlight-extension/${p}`,
      async sendMessage(msg) {
        const copy = JSON.parse(JSON.stringify(msg));
        sent.push(copy);
        const ans = answers[copy.kind];
        const value = typeof ans === "function" ? await ans(copy) : (ans ?? null);
        return { ok: true, value };
      },
      getPlatformInfo: async () => ({ os: "win" }),
      onMessage: { addListener: (fn) => msgListeners.push(fn) }
    },
    storage: {
      local: { get: async () => ({}), set: async () => {} },
      onChanged: { addListener: (fn) => storageListeners.push(fn) }
    },
    tabs: { create: async () => ({}) },
    downloads: { download: async () => 1 }
  };
  let nextInterval = 1;
  const context = vm.createContext({
    document,
    chrome,
    navigator: { userAgentData: { brands: [{ brand: "Google Chrome", version: "130" }] } },
    setTimeout,
    clearTimeout,
    setInterval: (fn, ms) => { const id = nextInterval++; intervals.push({ id, fn, ms }); return id; },
    clearInterval: (id) => { clearedIntervals.push(id); },
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    GhostlightMessages: require("../lib/messages.js"),
    GhostlightShared: require("../lib/shared.js"),
    GhostlightPopupView: require("../lib/popup-view.js"),
    GhostlightSetupView: require("../lib/setup-view.js")
  });
  vm.runInContext(readFileSync(join(ROOT, script), "utf8"), context, { filename: script });
  return {
    document,
    sent,
    intervals,
    clearedIntervals,
    byId: (id) => document.getElementById(id),
    emitMessage: (msg) => msgListeners.forEach((fn) => fn(msg)),
    emitStorage: (changes, area = "local") => storageListeners.forEach((fn) => fn(changes, area)),
    emitVisibility: (isHidden) => {
      document.hidden = isHidden;
      (docListeners.get("visibilitychange") ?? []).forEach((fn) => fn());
    },
    emitFocus: () => (winListeners.get("focus") ?? []).forEach((fn) => fn())
  };
}

test("options.js uses event-driven updates with no 1.5s interval and preserves toggles while saving", async () => {
  let resolveSave;
  let currentPrefs = { ...PREFERENCES, effects: false };
  let currentSnap = snapshot({ connected: false, link_state: shared.LINK_UNREACHABLE });
  const page = runEventPage("options.js", {
    get_preferences: () => currentPrefs,
    ui_snapshot: () => currentSnap,
    set_preferences: () => new Promise((resolve) => { resolveSave = resolve; })
  });
  await settle();
  assert.equal(page.intervals.length, 0, "no polling interval is started");
  const effects = page.byId("effects");
  assert.equal(effects.checked, false);

  // User toggles effects on; while save() is in flight, UI_STATE_CHANGED and storage.onChanged arrive.
  effects.checked = true;
  effects.dispatch("change");
  await settle();

  currentSnap = snapshot({ connected: true, link_state: shared.LINK_CONNECTED });
  page.emitMessage({ kind: "ui_state_changed" });
  page.emitStorage({ ghostlight_effects: { newValue: false } }, "local");
  await settle();

  assert.equal(effects.checked, true, "in-flight save keeps toggle state");
  assert.equal(page.byId("link-text").textContent, "Connected", "connection status still refreshes");

  resolveSave(null);
  await settle();
  assert.equal(page.byId("save-status").textContent, "Saved locally");

  const sendsBefore = page.sent.length;
  page.emitVisibility(true);
  await settle();
  assert.equal(page.sent.length, sendsBefore, "hidden tab does not refresh");
  page.emitVisibility(false);
  await settle();
  assert.ok(page.sent.length > sendsBefore, "visible tab refreshes");
});

test("setup.js only polls when visible and not yet connected, clearing polling when hidden or ready", async () => {
  let currentSnap = snapshot({ connected: false, link_state: shared.LINK_HOST_ABSENT });
  const page = runEventPage("setup.js", {
    ui_snapshot: () => currentSnap
  });
  await settle();
  assert.equal(page.intervals.length, 1, "starts fallback poll while visible and not connected");
  const firstPollId = page.intervals[0].id;

  // Becoming hidden clears the interval so the worker can suspend.
  page.emitVisibility(true);
  assert.deepEqual(page.clearedIntervals, [firstPollId]);

  // Returning to visible resumes polling while still not connected.
  page.emitVisibility(false);
  await settle();
  assert.equal(page.intervals.length, 2);
  const secondPollId = page.intervals[1].id;

  // Connecting via UI_STATE_CHANGED clears the fallback interval.
  currentSnap = snapshot({ connected: true, link_state: shared.LINK_CONNECTED });
  page.emitMessage({ kind: "ui_state_changed" });
  await settle();
  assert.ok(page.clearedIntervals.includes(secondPollId), "ready state clears polling interval");

  // Starting already connected creates no polling interval at all.
  const readyPage = runEventPage("setup.js", {
    ui_snapshot: snapshot({ connected: true, link_state: shared.LINK_CONNECTED })
  });
  await settle();
  assert.equal(readyPage.intervals.length, 0, "no interval started when already connected");

  // Window focus refreshes when visible.
  const beforeFocus = readyPage.sent.length;
  readyPage.emitFocus();
  await settle();
  assert.ok(readyPage.sent.length > beforeFocus);
});

test("kit.css scales #setup-root min-height under .text-large to avoid 100vh overflow", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "..", "kit.css"), "utf8");
  assert.match(css, /\.text-large\s+#setup-root[^{]*\{\s*min-height:\s*calc\(100vh\s*\/\s*1\.15\)\s*;?\s*\}/);
});

