// Policy Schema 5 (`ask`) authoring and Step-Up Approval banner tests.
//
// Run with: node --test tests/workbench-policy.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { test } from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ui = join(resolve(import.meta.dirname, ".."), "crates", "service", "ui");
const Words = require(join(ui, "lib", "words.js"));
const Transport = require(join(ui, "lib", "transport.js"));
require(join(ui, "lib", "entries.js"));
require(join(ui, "kit", "settings.js"));
require(join(ui, "lib", "agents-view.js"));
require(join(ui, "lib", "policy-view.js"));
const View = require(join(ui, "lib", "view.js"));

const markup = readFileSync(join(ui, "index.html"), "utf8");
const VOID = new Set(["meta", "link", "img", "input", "br", "hr", "source", "wbr"]);

class Element {
  constructor(tag, attributes = {}) {
    this.tag = tag;
    this.id = attributes.id ?? "";
    this.hidden = "hidden" in attributes;
    this.disabled = "disabled" in attributes;
    this.checked = "checked" in attributes;
    this.value = attributes.value ?? "";
    this.textContent = "";
    this.title = "";
    this.scrollTop = 0;
    this.parent = null;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.style = { setProperty() {} };
    this._innerHTML = "";
    this.classes = new Set(String(attributes.class ?? "").split(/\s+/).filter(Boolean));
    for (const [name, value] of Object.entries(attributes)) {
      if (["aria-current", "aria-expanded", "aria-hidden", "aria-label", "aria-labelledby",
        "aria-describedby", "role", "open", "src", "title", "type"].includes(name)) {
        this.attributes[name] = value;
      }
      if (!name.startsWith("data-")) continue;
      this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
    }
    this.classList = {
      toggle: (name, on) => {
        if (on === undefined ? !this.classes.has(name) : on) this.classes.add(name);
        else this.classes.delete(name);
      },
      contains: (name) => this.classes.has(name),
      add: (name) => this.classes.add(name),
      remove: (...names) => names.forEach((name) => this.classes.delete(name))
    };
  }

  get className() {
    return [...this.classes].join(" ");
  }

  set className(value) {
    this.classes = new Set(String(value).split(/\s+/).filter(Boolean));
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(value) {
    this._innerHTML = String(value);
    const parsed = parse(this._innerHTML, { text: true });
    this.textContent = parsed.textContent;
    this.replaceChildren(...parsed.children);
  }

  addEventListener(type, handler) {
    (this.listeners[type] ??= []).push(handler);
  }

  removeEventListener() {}

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector) {
    return [...this.descendants()].filter((node) => node.matches(selector));
  }

  append(...nodes) {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  prepend(...nodes) {
    for (const node of nodes) node.parent = this;
    this.children.unshift(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }

  insertAdjacentElement() {}

  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
  }

  contains(node) {
    for (let at = node; at; at = at.parent) if (at === this) return true;
    return false;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: 1, height: 1 };
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  focus() {}

  matches(selector) {
    for (const part of selector.split(",").map((s) => s.trim())) {
      if (matchSimple(this, part)) return true;
    }
    return false;
  }

  closest(selector) {
    for (let node = this; node; node = node.parent) {
      if (node.matches(selector)) return node;
    }
    return null;
  }

  *descendants() {
    for (const child of this.children) {
      yield child;
      yield* child.descendants();
    }
  }
}

function matchSimple(node, selector) {
  if (!selector) return false;
  if (selector === "[id]") return node.id !== "";
  if (selector.startsWith("#")) return node.id === selector.slice(1);
  if (selector.startsWith(".")) return node.classes.has(selector.slice(1));
  if (/^[a-z]+$/.test(selector)) return node.tag === selector;
  const attr = /^\[data-([a-z-]+)(?:="([^"]*)")?\]$/.exec(selector);
  if (attr) {
    const key = attr[1].replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (!(key in node.dataset)) return false;
    return attr[2] === undefined || node.dataset[key] === attr[2];
  }
  return false;
}

function parse(html, { text = false } = {}) {
  const root = new Element("root");
  const stack = [root];
  let at = 0;
  for (const found of html.matchAll(/<(\/?)([a-z0-9]+)((?:[^>"]|"[^"]*")*)>/g)) {
    const [whole, closing, tag, rest] = found;
    if (text) for (const open of stack) open.textContent += html.slice(at, found.index);
    at = found.index + whole.length;
    if (closing) {
      stack.pop();
      continue;
    }
    const attributes = {};
    for (const [, name, value] of rest.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) attributes[name] = value ?? "";
    const element = new Element(tag, attributes);
    element.parent = stack.at(-1);
    stack.at(-1).children.push(element);
    if (!VOID.has(tag) && !rest.trimEnd().endsWith("/")) stack.push(element);
  }
  if (text && at < html.length) for (const open of stack) open.textContent += html.slice(at);
  return root;
}

function makePage() {
  const root = parse(markup.slice(markup.indexOf("<body")));
  const everything = [...root.descendants()];
  const byId = new Map(everything.filter((node) => node.id).map((node) => [node.id, node]));
  const body = everything.find((node) => node.tag === "body");
  const listeners = new Map();
  const document = {
    body,
    activeElement: null,
    hasFocus: () => true,
    createElement: (tag) => new Element(tag),
    createDocumentFragment: () => new Element("#fragment"),
    getElementById: (id) => byId.get(id) ?? null,
    querySelector: (selector) => everything.find((node) => node.matches(selector)) ?? null,
    querySelectorAll: (selector) => everything.filter((node) => node.matches(selector)),
    addEventListener: (type, handler) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    removeEventListener: (type, handler) => {
      listeners.set(type, (listeners.get(type) ?? []).filter((each) => each !== handler));
    }
  };
  const address = { hash: "", replaced: [], pushed: [] };
  const window = {
    location: address,
    history: {
      replaceState: (_state, _title, url) => {
        address.replaced.push(url);
        address.hash = url;
      },
      pushState: () => {}
    }
  };
  const el = (id) => {
    const found = byId.get(id);
    assert.ok(found, `missing #${id}`);
    return found;
  };
  const dispatch = (type, event) => {
    for (const handler of [...(listeners.get(type) ?? [])]) handler(event);
  };
  return {
    document, window, body, el, dispatch,
    click: (target) => dispatch("click", { target })
  };
}

function createView() {
  const shown = makePage();
  globalThis.document = shown.document;
  globalThis.window = shown.window;
  const view = View.create({});
  return { ...shown, view };
}

function compiledPolicy(rules) {
  return {
    headline: "Your rules apply.",
    organization: null,
    capabilities: [],
    ceilings: [],
    layers: rules ? [{
      kind: "user",
      title: "Your rules",
      policy_name: "Your rules",
      version: "2026-11-27",
      path: null,
      document: "{}",
      settings: [],
      rules
    }] : [],
    user_layer: {
      source: rules ? "workbench" : "none",
      editable: true,
      path: "/home/test/.ghostlight/policy.json",
      blocked_reason: null
    }
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("policy editor authors ask capabilities as schema 5 and round-trips cleanly from draftFrom", () => {
  const shown = createView();
  shown.view.policy(compiledPolicy([{
    id: "rule-1",
    allow: ["bank.example"],
    deny: [],
    allowed: ["read", "write"],
    description: ""
  }]));

  // Existing allowed-only rules stay on schema 4 without emitting `ask`.
  let doc = JSON.parse(shown.view.draftDocument());
  assert.equal(doc.schema, 4);
  assert.deepEqual(doc.grants[0].allowed, ["read", "write"]);
  assert.equal("ask" in doc.grants[0], false);

  // Open the rule and verify mode toggle buttons render only for checked capabilities.
  shown.view.toggleRule("mine:0");
  const modeButtons = shown.el("rule-list").querySelectorAll("[data-capability-mode]");
  assert.deepEqual(modeButtons.map((b) => [b.dataset.capabilityMode, b.textContent]), [
    ["read", "Allow"],
    ["write", "Allow"]
  ]);

  // Switch `write` from Allow to Ask -> schema 5 with `ask: ["write"]` and summary mentions ask.
  shown.view.toggleCapabilityMode(0, "write");
  doc = JSON.parse(shown.view.draftDocument());
  assert.equal(doc.schema, 5);
  assert.deepEqual(doc.grants[0].allowed, ["read"]);
  assert.deepEqual(doc.grants[0].ask, ["write"]);
  assert.match(shown.el("rule-list").textContent, /ask: fill in forms/);

  // Round-tripping compiled Schema 5 policy preserves both `allowed` and `ask`.
  shown.view.policy(compiledPolicy([{
    id: "rule-1",
    allow: ["bank.example"],
    deny: [],
    allowed: ["read"],
    ask: ["write", "execute"],
    description: "Bank ask"
  }]));
  shown.view.toggleRule("mine:0");
  const roundTrip = JSON.parse(shown.view.draftDocument());
  assert.equal(roundTrip.schema, 5);
  assert.deepEqual(roundTrip.grants[0].allowed, ["read"]);
  assert.deepEqual(roundTrip.grants[0].ask, ["write", "execute"]);

  // Toggling Ask back to Allow drops `ask` once empty and returns to schema 4.
  shown.view.toggleCapabilityMode(0, "write");
  shown.view.toggleCapabilityMode(0, "execute");
  const backToAllow = JSON.parse(shown.view.draftDocument());
  assert.equal(backToAllow.schema, 4);
  assert.deepEqual(backToAllow.grants[0].allowed, ["read", "write", "execute"]);
  assert.equal("ask" in backToAllow.grants[0], false);

  // Unchecking removes a capability from `ask` too.
  shown.view.toggleCapabilityMode(0, "write");
  assert.equal(JSON.parse(shown.view.draftDocument()).schema, 5);
  shown.view.toggleCapability(0, "write", false);
  const unchecked = JSON.parse(shown.view.draftDocument());
  assert.equal(unchecked.schema, 4);
  assert.deepEqual(unchecked.grants[0].allowed, ["read", "execute"]);
  assert.equal("ask" in unchecked.grants[0], false);
});

test("policy editor shadowing accounts for allowed vs ask rules accurately", () => {
  const shown = createView();
  // An earlier rule with `ask: ["write"]` covers a later rule with `ask: ["write"]`,
  // but does NOT shadow a later rule that grants `allowed: ["write"]`.
  shown.view.policy(compiledPolicy([
    { id: "r1", allow: ["*.example.com"], deny: [], allowed: [], ask: ["write"], description: "" },
    { id: "r2", allow: ["app.example.com"], deny: [], allowed: ["write"], ask: [], description: "" },
    { id: "r3", allow: ["sub.example.com"], deny: [], allowed: [], ask: ["write"], description: "" }
  ]));
  const cards = shown.el("rule-list").querySelectorAll(".rule");
  assert.equal(cards[1].classes.has("rule-inert"), false);
  assert.equal(cards[2].classes.has("rule-inert"), true);
});

test("approval banner renders pending step-up requests in Control only and posts decisions on click", async () => {
  const shown = makePage();
  const requests = [];
  const sent = [];
  const windowListeners = {};
  const controlContext = {
    context: "control",
    word: "Shared",
    sentence: "Others on this computer can watch this view in a browser.",
    instance: "instance_1",
    opener: "service",
    acts: Object.fromEntries(Object.values(Transport.ACT).map((act) => [act, { available: true, why_not: null }])),
    product: { version: "3.0.0", license: "Apache-2.0 OR MIT" },
    links: {}
  };
  const pending = [{
    id: "approval_req_1",
    workspace: "ws_1",
    agent: "Claude Code",
    host: "bank.example",
    tool: "browser_fill_form",
    summary: "Fill password field",
    capabilities: ["write"],
    is_credential: true,
    created_at_ms: 1000,
    expires_at_ms: 61000
  }];
  const snapshot = {
    seq: 5,
    instance: "instance_1",
    parts: {
      status: {
        service: { version: "3.0.0", started_at_ms: 1, runtime_state: "active" },
        readiness: { state: "ready", word: "Ready", detail: "Ready", tone: "quiet", invites_control: true },
        audit_health: { state: "saved" },
        audit_notice: "",
        configuration: {
          policy: { tone: "applied", detail: "Your rules apply." },
          managed_policy: { configured: false },
          organization: { identity: null, title: "Your rules", in_sentence: "you" }
        },
        pending_approvals: pending
      },
      connections: {
        sessions: [], browsers: [], harnesses_in_use: [],
        counts: { agents: 0, mcp_clients: 0, command_line: 0, browsers: 0 }
      },
      activity: { operations: [], history: [], document_coverage: [] },
      integrations: { harnesses: [] },
      diagnostics: { diagnostics: [] },
      controls: {
        watching: { label: "Others can watch", watch: false, url: "http://127.0.0.1:41000/", word: "Off", acts: {} },
        diagnostics: { label: "Process diagnostics", on: false, layer: "off", used_bytes: 0, folder: "", word: "Off", acts: {} },
        runtime: { label: "Browser work", state: "active", word: "Running", note: null, offers: ["hold"], acts: {} },
        notifications: { label: "Notifications", state: "On", word: "Send one", acts: {} },
        browser: { set_in: "Set in the browser", effects: { label: "E", word: "W" }, captions: { label: "C", word: "W" } },
        service: { word: "Running" },
        you: { context: "control", word: null, sentence: "Only this window." }
      }
    }
  };

  const fetchImpl = async (path, init = {}) => {
    requests.push(path);
    if (path === "/api/events") return new Promise(() => {});
    if (init.body) sent.push({ path, body: JSON.parse(init.body) });
    const payload = path === "/api/context"
      ? controlContext
      : path.startsWith("/api/snapshot?parts=setup")
        ? { seq: 5, parts: {} }
        : path.startsWith("/api/snapshot")
          ? snapshot
          : { decided: true };
    return {
      ok: true,
      status: 200,
      headers: { get: (name) => (name.toLowerCase() === "ghostlight-seq" ? "5" : null) },
      text: async () => JSON.stringify(payload)
    };
  };

  const sandbox = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    document: shown.document,
    window: {
      ...shown.window,
      GhostlightAccess: { bearer: "test-bearer" },
      fetch: fetchImpl,
      addEventListener: (type, handler) => (windowListeners[type] ??= []).push(handler),
      matchMedia: () => ({ matches: false })
    },
    navigator: {},
    fetch: fetchImpl,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    AbortController, TextDecoder, TextEncoder, URL, MutationObserver: class { observe() {} }
  });
  sandbox.window.document = shown.document;
  for (const file of ["lib/words.js", "lib/entries.js", "lib/transport.js", "lib/setup-view.js",
    "lib/icons.js", "lib/agents-view.js", "lib/policy-view.js", "lib/store.js", "lib/view.js",
    "kit/settings.js", "app.js"]) {
    vm.runInContext(readFileSync(join(ui, file), "utf8"), sandbox);
  }
  for (let i = 0; i < 6; i += 1) await settle();

  const banner = shown.el("approval-banner");
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /Approval required/);
  assert.match(banner.textContent, /fill form/i);
  assert.match(banner.textContent, /on bank\.example/);
  assert.match(banner.textContent, /Credential entry/);

  const buttons = banner.querySelectorAll("[data-approval-choice]");
  assert.deepEqual(
    buttons.map((b) => [b.dataset.approvalId, b.dataset.approvalChoice, b.textContent]),
    [
      ["approval_req_1", "allow_once", "Allow once"],
      ["approval_req_1", "allow_session", "Allow 15m"],
      ["approval_req_1", "deny", "Deny"]
    ]
  );

  // Clicking Allow 15m posts to /api/approvals/decide with allow_session.
  shown.click(buttons[1]);
  for (let i = 0; i < 5; i += 1) await settle();
  assert.deepEqual(
    sent.filter((r) => r.path === "/api/approvals/decide"),
    [{ path: "/api/approvals/decide", body: { id: "approval_req_1", choice: "allow_session" } }]
  );

  // Clearing pending_approvals hides and clears the banner.
  vm.runInContext("view.collections({ ...store.snapshot(), pending_approvals: [] }, store.pending());", sandbox);
  assert.equal(banner.hidden, true);
  assert.equal(banner.innerHTML, "");

  // In Watch context (decide_approval unavailable), the banner stays hidden even if data exists.
  vm.runInContext(`
    view.context({
      ...context,
      context: "watch",
      acts: { ...context.acts, decide_approval: { available: false, why_not: "Change this in the Ghostlight window." } }
    });
    view.collections(store.snapshot(), store.pending());
  `, sandbox);
  assert.equal(banner.hidden, true);
  assert.equal(banner.innerHTML, "");
});
