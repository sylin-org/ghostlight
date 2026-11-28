"use strict";

// The popup page script, run over a fake document: what it draws from the worker's answers and
// the messages it sends back.

const test = require("node:test");
const assert = require("node:assert/strict");
const shared = require("../lib/shared.js");
const { runPage, settle } = require("./dom-fakes.js");

const SHOW = "show_ghostlight";
const APPROVAL_DECISION = "approval_decision";

function snapshot(patch = {}) {
  return {
    connected: true,
    compatible: true,
    control_state: "active",
    link_state: shared.LINK_CONNECTED,
    attached_tabs: 0,
    recording_tabs: 0,
    activity: [],
    pending_approval: null,
    ...patch
  };
}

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
  assert.equal(page.byId("settings").hidden, true);
  page.byId("show").click();
  page.byId("settings").click();
  await settle();
  assert.equal(page.sent.some((message) => message.kind === SHOW), false);
});

test("the popup Settings link sends show_ghostlight while connected", async () => {
  const page = runPage("popup.js", { ui_snapshot: snapshot(), [SHOW]: { queued: true } });
  await settle();
  const settings = page.byId("settings");
  assert.equal(settings.hidden, false);
  assert.equal(settings.textContent, "Settings");
  settings.click();
  await settle();
  assert.deepEqual(page.sent.filter((message) => message.kind === SHOW), [{ kind: SHOW }]);
});

test("the popup draws the Step-Up Ask approval card and dispatches decisions", async () => {
  let pending = {
    id: "approval_42",
    agent: "Claude Code",
    host: "accounts.example",
    summary: "Enter password on login form"
  };
  const page = runPage("popup.js", {
    ui_snapshot: () => snapshot({ pending_approval: pending }),
    [APPROVAL_DECISION]: () => { pending = null; return { queued: true }; }
  });
  await settle();
  const card = page.byId("approval");
  assert.equal(card.hidden, false);
  assert.equal(page.byId("approval-meta").textContent, "Claude Code - accounts.example");
  assert.equal(page.byId("approval-summary").textContent, "Enter password on login form");

  page.byId("approval-allow-once").click();
  await settle();
  assert.deepEqual(page.sent.filter((message) => message.kind === APPROVAL_DECISION), [
    { kind: APPROVAL_DECISION, approval_id: "approval_42", choice: "allow_once" }
  ]);
  assert.equal(card.hidden, true);

  for (const [id, choice] of [
    ["approval-allow-session", "allow_session"],
    ["approval-deny", "deny"]
  ]) {
    pending = { id: `approval_${choice}`, agent: "Cursor", host: "pay.example", summary: "Submit payment" };
    const next = runPage("popup.js", {
      ui_snapshot: () => snapshot({ pending_approval: pending }),
      [APPROVAL_DECISION]: () => { pending = null; return { queued: true }; }
    });
    await settle();
    next.byId(id).click();
    await settle();
    assert.deepEqual(next.sent.filter((message) => message.kind === APPROVAL_DECISION), [
      { kind: APPROVAL_DECISION, approval_id: `approval_${choice}`, choice }
    ]);
    assert.equal(next.byId("approval").hidden, true);
  }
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
  assert.deepEqual(readers.sort(), ["offscreen.html", "popup.html"]);
});

test("popup.html exposes the accessible approval region without retired page links", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "..", "popup.html"), "utf8");
  assert.match(html, /<section[^>]+id="approval"[^>]+role="region"[^>]+aria-label="Approval required"[^>]+hidden/);
  assert.match(html, /id="approval-summary"/);
  assert.match(html, /id="approval-allow-once"[^>]*>Allow once</);
  assert.match(html, /id="approval-allow-session"[^>]*>Allow 15m</);
  assert.match(html, /id="approval-deny"[^>]*>Deny</);
  assert.equal(html.includes("options.html"), false);
  assert.equal(html.includes("setup.html"), false);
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
  const createdTabs = [];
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
    commands: { getAll: async () => [{ name: "toggle-hold", shortcut: "Alt+Shift+P" }] },
    storage: {
      local: { get: async () => ({}), set: async () => {} },
      onChanged: { addListener: (fn) => storageListeners.push(fn) }
    },
    tabs: { create: async (props) => { createdTabs.push(JSON.parse(JSON.stringify(props))); return {}; } },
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
    createdTabs,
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

test("popup.js uses event-driven updates with zero setInterval polling", async () => {
  let currentSnap = snapshot({ connected: false, link_state: shared.LINK_HOST_ABSENT });
  const page = runEventPage("popup.js", {
    ui_snapshot: () => currentSnap
  });
  await settle();
  assert.equal(page.intervals.length, 0, "no polling interval is started");
  assert.equal(page.byId("title").textContent, "Not connected");

  const [setupBtn] = page.byId("actions").children;
  assert.equal(setupBtn.textContent, "Set up this computer");
  setupBtn.dispatch("click");
  await settle();
  assert.deepEqual(page.createdTabs, [{ url: "https://sylin.org/ghostlight/" }]);

  currentSnap = snapshot({
    pending_approval: { id: "approval_9", agent: "Claude Code", host: "example.com", summary: "Submit form" }
  });
  page.emitMessage({ kind: "ui_state_changed" });
  await settle();
  assert.equal(page.byId("title").textContent, "Ready");
  assert.equal(page.byId("approval").hidden, false);

  currentSnap = snapshot({ pending_approval: null });
  page.emitStorage({ pending_approval: { newValue: null } }, "session");
  await settle();
  assert.equal(page.byId("approval").hidden, true);
});

test("kit.css scales #setup-root min-height under .text-large to avoid 100vh overflow", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "..", "kit.css"), "utf8");
  assert.match(css, /\.text-large\s+#setup-root[^{]*\{\s*min-height:\s*calc\(100vh\s*\/\s*1\.15\)\s*;?\s*\}/);
});

