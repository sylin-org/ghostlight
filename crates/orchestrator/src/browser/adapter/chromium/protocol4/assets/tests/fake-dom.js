"use strict";

// Test helper: a small fake DOM in a vm context, enough to run the protocol-4 page bundle.
//
// It provides what the isolated-world runtime needs: a manual timer queue, a mutation observer
// registry, element trees with classes, styles and removal, and shadow roots the test can reach. Setting `innerHTML` throws, the way a Trusted Types page does.

const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/** Whether `:disabled` matches: the control is disabled itself or sits inside a disabled fieldset. */
function matchesDisabled(element) {
  if (element.disabled === true) return true;
  for (let node = element.parentNode; node; node = node.parentNode) {
    if (String(node.tagName ?? "").toLowerCase() === "fieldset" && node.getAttribute?.("disabled") !== null) return true;
  }
  return false;
}

function selectorMatches(element, selector) {
  const tag = String(element.tagName ?? "").toLowerCase();
  return selector.split(",").map((part) => part.trim()).some((part) => {
    if (part === "*") return true;
    if (part === ":user-invalid") return element.userInvalid === true;
    if (part === ":disabled") return matchesDisabled(element);
    if (part === ":modal") return element.modal === true;
    if (part.startsWith("#")) return element.id === part.slice(1);
    if (part === tag || part.startsWith(`${tag}[`)) return true;
    const attribute = /^\[([^=\]]+)(?:=['"]?([^'"\]]+)['"]?)?\]$/.exec(part);
    if (!attribute) return false;
    const value = element.getAttribute?.(attribute[1]);
    return attribute[2] === undefined ? value !== null : value === attribute[2];
  });
}

/** The tags whose elements have a form owner. */
const FORM_ASSOCIATED = new Set(["BUTTON", "FIELDSET", "INPUT", "OBJECT", "OUTPUT", "SELECT", "TEXTAREA"]);

const DATE_PARTS = /^(\d{4,})-(\d{2})-(\d{2})$/;
const TIME_PARTS = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/;
const NUMBER_SHAPE = /^-?(?:\d+|\d*\.\d+)(?:[eE][-+]?\d+)?$/;

function validDate(text) {
  const parts = DATE_PARTS.exec(text);
  if (!parts) return false;
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(Number(parts[1]), month, 0)).getUTCDate();
}

function validTime(text) {
  const parts = TIME_PARTS.exec(text);
  return Boolean(parts) && Number(parts[1]) < 24 && Number(parts[2]) < 60 && Number(parts[3] ?? 0) < 60;
}

/**
 * The value a browser keeps when a script assigns `text` to an input of `type`: the text when it
 * has the type's shape, an empty value for the date and time types and a number, and the type's
 * default for a color. A range clamps to its bounds and snaps to its step, except that the step
 * keyword "any" clamps without snapping.
 */
function sanitizedValue(type, text, attribute) {
  switch (type) {
    case "date": return validDate(text) ? text : "";
    case "time": return validTime(text) ? text : "";
    case "datetime-local": {
      const [date, time, ...rest] = text.split("T");
      return rest.length === 0 && validDate(date) && validTime(time ?? "") ? text : "";
    }
    case "month": return /^\d{4,}-(?:0[1-9]|1[0-2])$/.test(text) ? text : "";
    case "week": return /^\d{4,}-W(?:0[1-9]|[1-4]\d|5[0-3])$/.test(text) ? text : "";
    case "number": return NUMBER_SHAPE.test(text) ? text : "";
    case "color": return /^#[0-9a-fA-F]{6}$/.test(text) ? text.toLowerCase() : "#000000";
    case "range": {
      const least = Number(attribute("min") ?? 0);
      const most = Number(attribute("max") ?? 100);
      const declared = String(attribute("step") ?? 1).trim().toLowerCase();
      const step = Number(declared);
      if (!NUMBER_SHAPE.test(text)) return String(least + (most - least) / 2);
      const snapped = declared === "any" ? Number(text) : least + Math.round((Number(text) - least) / step) * step;
      return String(Math.min(most, Math.max(least, snapped)));
    }
    default: return text;
  }
}

function descendantsOf(root, selector) {
  const found = [];
  for (const node of root.childNodes ?? []) {
    if (node.nodeType !== 1) continue;
    if (selectorMatches(node, selector)) found.push(node);
    found.push(...descendantsOf(node, selector));
  }
  return found;
}

/**
 * Build a fake page and its vm context.
 *
 * @param {{top?: boolean}} [options] `top: false` makes the window a frame inside another window.
 */
function createFakeDom({ top = true } = {}) {
  let clock = 0;
  let nextTimer = 1;
  const timers = new Map();
  const observers = new Set();
  const created = { namespaces: [] };
  const edits = [];
  let selectedRange = null;
  const selection = {
    removeAllRanges() { selectedRange = null; },
    addRange(range) { selectedRange = range; }
  };

  class TextNode {
    constructor(value) {
      this.nodeType = 3;
      this.nodeValue = value;
      this.parentNode = null;
      this.rendered = true;
    }
  }

  class DocumentFragment {
    constructor() {
      this.nodeType = 11;
      this.childNodes = [];
    }

    append(...nodes) {
      for (const node of nodes) {
        node.parentNode = this;
        this.childNodes.push(node);
      }
    }

    querySelectorAll(selector) { return descendantsOf(this, selector); }
  }

  class StyleDeclaration {
    setProperty(name, value, _priority) {
      this[name] = value;
    }
  }

  class HTMLElement {
    constructor(tagName = "DIV") {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.childNodes = [];
      this.children = [];
      this.attributes = new Map();
      this.hidden = false;
      this.isContentEditable = false;
      this.rendered = true;
      this.isConnected = true;
      this.clientLeft = 0;
      this.clientTop = 0;
      this.clientWidth = 100;
      this.clientHeight = 30;
      this.events = [];
      this.listeners = new Map();
      this.style = new StyleDeclaration();
      this.id = "";
      this.textContent = "";
      this.parentNode = null;
      this.shadow = null;
      this.classes = new Set();
      this.classList = {
        add: (...names) => names.forEach((name) => this.classes.add(name)),
        remove: (...names) => names.forEach((name) => this.classes.delete(name)),
        contains: (name) => this.classes.has(name),
        toggle: (name, force) => {
          const on = force ?? !this.classes.has(name);
          if (on) this.classes.add(name); else this.classes.delete(name);
          return on;
        }
      };
    }

    /**
     * The form that owns a form-associated control, as the browser answers it: the form its `form`
     * attribute names in the same tree, else the nearest form around it in the same tree. Null
     * when there is none, so a control in a shadow root never reaches a form outside it. A test
     * may assign a form to override the answer. Elements that cannot be form-associated have none.
     */
    get form() {
      if (!FORM_ASSOCIATED.has(this.tagName)) return undefined;
      const named = this.getAttribute("form");
      if (named !== null) {
        const target = descendantsOf(this.getRootNode(), "*").find((element) => element.id === named);
        return target && target.tagName === "FORM" ? target : null;
      }
      for (let node = this.parentNode; node; node = node.parentNode) if (node.tagName === "FORM") return node;
      return null;
    }

    set form(value) { Object.defineProperty(this, "form", { value, writable: true, configurable: true }); }

    get className() { return [...this.classes].join(" "); }
    set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
    set innerHTML(_value) { throw new Error("This document requires 'TrustedHTML' assignment."); }

    append(...nodes) {
      for (const node of nodes) {
        node.parentNode = this;
        this.childNodes.push(node);
        if (node.nodeType === 1) this.children.push(node);
      }
    }

    appendChild(node) {
      this.append(node);
      node.isConnected = true;
      return node;
    }

    replaceChildren(...nodes) {
      for (const child of this.childNodes) child.parentNode = null;
      this.childNodes = [];
      this.children = [];
      this.append(...nodes);
    }

    remove() {
      const parent = this.parentNode;
      if (parent) {
        parent.childNodes = parent.childNodes.filter((node) => node !== this);
        if (parent.children) parent.children = parent.children.filter((node) => node !== this);
      }
      this.parentNode = null;
      this.isConnected = false;
    }

    attachShadow() {
      this.shadow = new DocumentFragment();
      return this.shadow;
    }

    addEventListener(type, listener) { this.listeners.set(type, listener); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getClientRects() { return this.hidden || !this.rendered ? [] : [{ width: 1, height: 1 }]; }
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
    getRootNode() {
      let node = this;
      while (node.parentNode) node = node.parentNode;
      return node;
    }
    matches(selector) { return selectorMatches(this, selector); }
    getElementById(id) { return descendantsOf(this, "*").find((element) => element.id === id) ?? null; }
    closest(selector) {
      for (let node = this; node?.nodeType === 1; node = node.parentNode) if (node.matches(selector)) return node;
      return null;
    }
    contains(other) {
      for (let node = other; node; node = node.parentNode) if (node === this) return true;
      return false;
    }
    querySelectorAll(selector) { return descendantsOf(this, selector); }
    focus() { document.activeElement = this; }
    scrollIntoView() {}
    dispatchEvent(event) { this.events.push(event.type); return true; }
  }

  class HTMLInputElement extends HTMLElement {
    constructor() {
      super("INPUT");
      this.tagName = "INPUT";
      this.type = "file";
      this.id = "upload";
      this.isConnected = true;
      this.disabled = false;
      this.hidden = true;
      this.labels = [];
      this.files = [];
      this.events = [];
      this.value = "";
    }

    getAttribute(name) {
      if (name === "type") return this.type;
      if (name === "id") return this.id;
      return this.attributes.get(name) ?? null;
    }

    getRootNode() { return document; }
    getBoundingClientRect() { return { left: 0, top: 0, width: this.hidden ? 0 : 100, height: this.hidden ? 0 : 30 }; }
    closest() { return null; }
    matches(selector) {
      if (selector === ":disabled") return matchesDisabled(this);
      return selector === ":user-invalid" ? this.userInvalid === true : true;
    }
    click() { this.events.push("click"); }
    select() { selectedRange = { selected: this }; }
  }

  /**
   * A detached input made with `document.createElement("input")`: it sanitizes an assigned value
   * by its `type` attribute and reports whether the value is outside its `min` and `max`.
   */
  class ProbeInput extends HTMLElement {
    constructor() {
      super("INPUT");
      let held = "";
      Object.defineProperty(this, "value", {
        get: () => held,
        set: (text) => { held = sanitizedValue(this.getAttribute("type") ?? "text", String(text), (name) => this.getAttribute(name)); }
      });
    }

    get validity() {
      const type = this.getAttribute("type") ?? "text";
      const least = this.getAttribute("min");
      const most = this.getAttribute("max");
      const compare = (a, b) => (type === "number" || type === "range" ? Number(a) - Number(b) : (a < b ? -1 : a > b ? 1 : 0));
      const filled = this.value !== "";
      return {
        rangeUnderflow: filled && least !== null && compare(this.value, least) < 0,
        rangeOverflow: filled && most !== null && compare(this.value, most) > 0
      };
    }
  }

  class HTMLTextAreaElement extends HTMLElement {}
  class HTMLSelectElement extends HTMLElement {}
  class File {
    constructor(chunks, name, options) {
      this.name = name;
      this.type = options.type;
      this.size = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    }
  }

  class DataTransfer {
    constructor() {
      this.files = [];
      this.items = { add: (file) => this.files.push(file) };
    }
  }

  class Event {
    constructor(type) { this.type = type; }
  }

  class DragEvent extends Event {}

  class MutationObserver {
    constructor(callback) {
      this.callback = callback;
    }

    observe() { observers.add(this); }
    disconnect() { observers.delete(this); }
  }

  const input = new HTMLInputElement();
  const body = new HTMLElement("BODY");
  body.innerText = "nothing matching";
  body.append(new TextNode("nothing matching"));
  const documentElement = new HTMLElement("HTML");
  const document = {
    nodeType: 9,
    readyState: "complete",
    title: "Fixture",
    body,
    documentElement,
    activeElement: null,
    hidden: false,
    querySelectorAll(selector) {
      const found = [...new Set([...descendantsOf(this.documentElement, selector), ...descendantsOf(this.body, selector)])];
      if (selectorMatches(input, selector) && !found.includes(input)) found.unshift(input);
      return found;
    },
    createElement(tag) { return String(tag).toLowerCase() === "input" ? new ProbeInput() : new HTMLElement(tag); },
    createElementNS(namespace, tag) {
      created.namespaces.push(namespace);
      return new HTMLElement(tag);
    },
    createRange() {
      let selected = null;
      return {
        selectNodeContents(node) { selected = node; },
        get selected() { return selected; },
        getClientRects() { return selected?.rendered === false ? [] : [{ width: 1, height: 1 }]; },
        detach() {}
      };
    },
    getSelection() { return selection; },
    hasFocus() { return true; },
    execCommand(command, _showUi, value) {
      const element = selectedRange?.selected ?? document.activeElement;
      if (!element) return false;
      edits.push({ element, command, value });
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) element.value = command === "delete" ? "" : value;
      else element.textContent = command === "delete" ? "" : value;
      element.events.push("input");
      return true;
    },
    getElementById(id) {
      return descendantsOf(this.body, "*").find((element) => element.id === id) ?? null;
    }
  };
  input.getRootNode = () => document;

  function computedStyle(element) {
    const style = element?.hidden
      ? { display: "none", visibility: "hidden", contentVisibility: "hidden", opacity: "0", paddingLeft: "0", paddingRight: "0", paddingTop: "0", paddingBottom: "0" }
      : { display: "block", visibility: "visible", contentVisibility: "visible", opacity: "1", paddingLeft: "0", paddingRight: "0", paddingTop: "0", paddingBottom: "0" };
    return { ...style, ...element?.computedStyle };
  }

  function setTimeoutFake(callback, delay = 0) {
    const id = nextTimer++;
    timers.set(id, { at: clock + delay, callback });
    return id;
  }

  function clearTimeoutFake(id) { timers.delete(id); }

  const window = {
    scrollX: 0,
    scrollY: 0,
    getComputedStyle: computedStyle,
    addEventListener() {},
    removeEventListener() {}
  };
  window.self = window;
  window.top = top ? window : {};

  const context = {
    document,
    window,
    location: { href: "https://example.test/" },
    URL,
    HTMLElement,
    HTMLInputElement,
    HTMLTextAreaElement,
    HTMLSelectElement,
    File,
    DataTransfer,
    Event,
    DragEvent,
    MouseEvent: Event,
    MutationObserver,
    atob,
    crypto: webcrypto,
    performance: { now: () => clock },
    setTimeout: setTimeoutFake,
    clearTimeout: clearTimeoutFake,
    requestAnimationFrame: (callback) => setTimeoutFake(callback, 16),
    cancelAnimationFrame: clearTimeoutFake,
    getComputedStyle: computedStyle,
    innerWidth: 1024,
    innerHeight: 768,
    scrollX: 0,
    scrollY: 0,
    scrollBy() {},
    scrollTo() {}
  };
  vm.createContext(context);

  /** Run every timer due within `ms` of fake time, in order, then move the clock to the end. */
  function advance(ms) {
    const end = clock + ms;
    for (;;) {
      let next = null;
      for (const [id, timer] of timers) {
        if (timer.at <= end && (!next || timer.at < next.timer.at || (timer.at === next.timer.at && id < next.id))) next = { id, timer };
      }
      if (!next) break;
      timers.delete(next.id);
      clock = Math.max(clock, next.timer.at);
      next.timer.callback();
    }
    clock = end;
  }

  return {
    context,
    document,
    window,
    input,
    edits,
    advance,
    pendingTimers: () => timers.size,
    activeObservers: () => observers.size,
    /** Tell every live mutation observer that the page changed, as the browser would. */
    mutate() { for (const observer of [...observers]) observer.callback([], observer); },
    svgNamespacesCreated: () => created.namespaces.filter((namespace) => namespace === SVG_NAMESPACE).length,
    HTMLElement,
    HTMLInputElement,
    HTMLTextAreaElement,
    HTMLSelectElement,
    element(tagName) { return new HTMLElement(tagName); },
    /**
     * A select holding `options` (objects with value and text, and optionally `disabled`,
     * `selected` and `group`, an optgroup `{label, disabled}` shared by its options). The first is
     * selected unless a test sets `multiple` and marks options `selected`.
     */
    select(options) {
      const element = new HTMLSelectElement("SELECT");
      const groups = new Map();
      element.options = options.map((option) => {
        let parent = element;
        if (option.group) {
          if (!groups.has(option.group)) groups.set(option.group, { tagName: "OPTGROUP", nodeType: 1, ...option.group, parentNode: element });
          parent = groups.get(option.group);
        }
        return { tagName: "OPTION", nodeType: 1, ...option, group: undefined, parentNode: parent };
      });
      // A single select holds the option a test or a fill marked `selected`, else the first
      // option with the value it was given. Marking an option clears the others, and assigning a
      // value clears every mark, as the browser does.
      for (const option of element.options) {
        let marked = option.selected === true;
        Object.defineProperty(option, "selected", {
          enumerable: true,
          get: () => marked,
          set: (next) => {
            marked = Boolean(next);
            if (marked && element.multiple !== true) for (const other of element.options) if (other !== option) other.selected = false;
          }
        });
      }
      let held = options[0].value;
      const marked = () => element.options.find((option) => option.selected === true);
      Object.defineProperty(element, "value", {
        configurable: true,
        get: () => marked()?.value ?? held,
        set: (value) => {
          held = value;
          for (const option of element.options) option.selected = false;
        }
      });
      Object.defineProperty(element, "selectedOptions", {
        configurable: true,
        get: () => element.multiple === true
          ? element.options.filter((option) => option.selected === true)
          : [marked() ?? element.options.find((option) => option.value === held)].filter(Boolean)
      });
      return element;
    },
    text(value) { return new TextNode(value); },
    fragment() { return new DocumentFragment(); },
    setBody(value) { document.body = value; },
    /** Every top-level global the page script has defined, for the no-globals check. */
    globals() { return Object.keys(context); },
    /** Run a script in the page context. */
    run(script, filename = "script.js") { return vm.runInContext(script, context, { filename }); }
  };
}

/** Copy a value out of the vm realm so `assert.deepStrictEqual` can compare it. */
function plain(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

module.exports = { createFakeDom, plain, SVG_NAMESPACE };
