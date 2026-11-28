// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- composed-tree walkers, ARIA semantics, geometry, and scrolling.
//
// Everything here is a closure binding: the page cannot see, call, or replace it. Reads
// AREA_WORDS from content.ts at call time and delegates value formatting and locator subject
// resolution to `identity` at call time.

import { AssetError, ERROR_CODES } from "./errors";
import { shared, type ActionSubject, type ViewportRect, type WorldCallContext } from "./shared";

export interface SemanticsView {
  areas: Map<Node, string | null>;
  forms: Map<Element, number> | null;
}

export interface OutwardValueResult {
  value: string | string[];
  chars?: number;
  placeholder?: string;
  line?: string;
  options?: unknown[];
  optionsTotal?: number;
}

export interface SemanticsIdentityBridge {
  outwardValue(
    element: Element,
    options?: { limit?: number; listing?: "item" | "read" | null; readable?: boolean }
  ): OutwardValueResult | null;
  actionSubject(element: Element, ctx?: WorldCallContext): ActionSubject;
}

export type ScrollDirection = "up" | "down" | "left" | "right";

export interface ScrollResult {
  x: number;
  y: number;
  direction: ScrollDirection;
  moved: number;
  at_end: boolean;
  subject: null;
}

export interface ElementLike extends HTMLElement {
  disabled?: boolean;
  checked?: boolean;
  selected?: boolean;
  required?: boolean;
  readOnly?: boolean;
  multiple?: boolean;
  type?: string;
  value?: string;
  form?: HTMLFormElement | null;
  labels?: NodeListOf<HTMLLabelElement> | null;
  validity?: ValidityState;
  validationMessage?: string;
}

export interface SemanticsDeps {
  readonly areaWords: readonly string[];
  readonly getIdentity: () => SemanticsIdentityBridge;
}

export interface SemanticsApi {
  readonly ACTIONABLE_SELECTOR: string;
  readonly TEXT_FIND_SELECTOR: string;
  readonly TEXT_INPUT_TYPES: ReadonlySet<string>;
  readonly DOCUMENT_TREE_VISIT_LIMIT: number;
  readonly MASKED_VALUE: string;
  readonly VALUE_MAX: number;
  readonly VALUE_LIST_MAX: number;
  readonly OPTIONS_MAX: number;
  readonly OPTION_TEXT_MAX: number;
  readonly HINT_MAX: number;
  readonly GROUP_MAX: number;
  readonly ERROR_MAX: number;
  readonly LIMIT_MAX: number;
  readonly RICH_VALUE_READ_MAX: number;
  readonly OBSERVE_POLL_MS: number;
  atEntry<T>(ctx: T): () => T | undefined;
  throwIfCancelled(ctx: WorldCallContext): void;
  sleep(ms: number): Promise<void>;
  oneLine(value: unknown): string;
  tagOf(element: Element | Node | null | undefined): string;
  inputType(element: Element): string;
  isHiddenInput(element: Element): boolean;
  isEmbed(element: Element | { tagName?: string }): boolean;
  isActionableElement(element: Element | Node | null | undefined): boolean;
  isComposedVisible(element: Element): boolean;
  composedChildren(node: Node): Node[];
  composedParent(node: Node): Node | null;
  closestAcrossBoundaries(start: Node | null, selector: string): Element | null;
  composedContains(ancestor: Node, node: Node | null): boolean;
  queryAll(selector: string, scopeRoot?: Document | Element | DocumentFragment, includeSelf?: boolean): Element[];
  candidates(kind: "controls" | "structure" | "all", scopeRoot?: Element | Document | null): Element[];
  composedVisibleText(root: Node, maxChars: number, options?: { values?: boolean }): { text: string; truncated: boolean };
  plainText(root: Node, maxChars: number): { text: string; truncated: boolean };
  declaredName(element: Element): string | null;
  accessibleName(element: Element): string;
  explicitRole(element: Element): string;
  roleFor(element: Element): string;
  isDisabled(element: Element): boolean;
  isInvalid(element: Element): boolean;
  stateFor(element: Element): string[];
  credentialClass(element: Element): boolean;
  credentialAuthorizationError(element: Element): AssetError;
  landmarkRole(element: Element): string | null;
  pageArea(element: Element, view: SemanticsView): string | null;
  formOwner(element: Element): Element | null;
  formOrdinal(element: Element, view: SemanticsView): number;
  formCount(view: SemanticsView): number;
  deepestActiveElement(): Element | null;
  focusedControl(): Element;
  documentHasPageFocus(): boolean;
  deepestElementFromPoint(root: Document | ShadowRoot, x: number, y: number): Element | null;
  pageScroll(direction?: string | null, amount?: string | null): ScrollResult;
  contentBox(element: Element): ViewportRect;
  viewportRectangle(element: Element): ViewportRect;
  subjectAtViewportPoint(x: number, y: number): ActionSubject | null;
}

export function createSemantics(deps: SemanticsDeps): SemanticsApi {
  const BASE_ACTIONABLE_SELECTOR = "a[href],button,input,textarea,select,summary,[role]";
  const ACTIONABLE_SELECTOR = `${BASE_ACTIONABLE_SELECTOR},[contenteditable]`;
  const TEXT_FIND_SELECTOR = "a,button,input,textarea,select,[role],p,span,li,h1,h2,h3,h4,h5,h6,label,div,[draggable],[aria-label],[tabindex]";
  const TEXT_INPUT_TYPES = new Set(["text", "search", "tel", "url", "email", "number", "password"]);
  const TEXT_BLOCK_TAGS = new Set([
    "address", "article", "aside", "blockquote", "div", "dl", "fieldset", "figcaption",
    "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header",
    "hr", "li", "main", "nav", "ol", "p", "pre", "section", "table", "tr", "ul"
  ]);
  const TEXT_OMIT_TAGS = new Set(["input", "noscript", "option", "script", "select", "style", "template", "textarea"]);
  // Elements the outline walk may visit, kept or pruned, before it stops and reports truncation.
  const DOCUMENT_TREE_VISIT_LIMIT = 4000;
  // What a masked credential value reads as. One short marker keeps masking cheap to read.
  const MASKED_VALUE = "[hidden]";
  // Caps on what an observed control carries. The service bounds the same keys again.
  const VALUE_MAX = 80;
  const VALUE_LIST_MAX = 25;
  const OPTIONS_MAX = 25;
  const OPTION_TEXT_MAX = 60;
  const HINT_MAX = 120;
  const GROUP_MAX = 80;
  const ERROR_MAX = 120;
  const LIMIT_MAX = 120;
  // How much of a rich editor's text is read to size it.
  const RICH_VALUE_READ_MAX = 10000;
  const OBSERVE_POLL_MS = 100;
  const EMBED_TAGS = new Set(["iframe", "frame"]);

  // The area an explicit ARIA landmark role names.
  const LANDMARK_ROLE_AREAS = new Map<string, string>([
    ["banner", "header"],
    ["contentinfo", "footer"],
    ["navigation", "nav"],
    ["complementary", "aside"],
    ["dialog", "dialog"],
    ["alertdialog", "dialog"],
    ["search", "search"]
  ]);
  // The area a native element names when it has no role of its own.
  const LANDMARK_TAG_AREAS = new Map<string, string>([
    ["header", "header"],
    ["footer", "footer"],
    ["nav", "nav"],
    ["aside", "aside"],
    ["dialog", "dialog"],
    ["search", "search"]
  ]);
  // A header or footer inside one of these belongs to that section or dialog, not to the page
  // (HTML-AAM, with a dialog scoping its own header and footer).
  const SECTIONING_TAGS = new Set(["article", "aside", "dialog", "main", "nav", "section"]);
  const SECTIONING_ROLES = new Set(["alertdialog", "article", "complementary", "dialog", "main", "navigation", "region"]);
  // The role an input type has by HTML-AAM. Any type not listed reads as a textbox.
  const INPUT_ROLES = new Map<string, string>([
    ["checkbox", "checkbox"], ["radio", "radio"], ["button", "button"], ["submit", "button"],
    ["reset", "button"], ["image", "button"], ["range", "slider"], ["number", "spinbutton"],
    ["search", "searchbox"]
  ]);
  // The accessibility role an element has by its tag alone, beyond the control roles roleFor
  // names. A tag that is not in this table has no role of its own and reads as generic.
  const IMPLICIT_ROLES = new Map<string, string>([
    ["nav", "navigation"], ["main", "main"], ["header", "banner"], ["footer", "contentinfo"],
    ["aside", "complementary"], ["form", "form"], ["section", "region"], ["article", "article"],
    ["table", "table"], ["ul", "list"], ["ol", "list"], ["li", "listitem"],
    ["fieldset", "group"], ["img", "image"], ["summary", "button"]
  ]);

  const SCROLL_STEPS = { small: 0.25, medium: 0.5, large: 0.75, page: 0.95 } as const;
  const SCROLL_TO_END = 1e9;
  const SCROLL_SLACK = 1;
  const SCROLL_AXIS: Record<ScrollDirection, "x" | "y"> = { up: "y", down: "y", left: "x", right: "x" };

  function cancelledError(): AssetError {
    return new AssetError(ERROR_CODES.cancelled, "operation cancelled");
  }

  // The call's context the first time it is asked for and nothing after: a locator follows its
  // control at the start of a call, and a control that vanishes while the call waits is not
  // followed.
  function atEntry<T>(ctx: T): () => T | undefined {
    let pending: T | undefined = ctx;
    return () => {
      const entry = pending;
      pending = undefined;
      return entry;
    };
  }

  function throwIfCancelled(ctx: WorldCallContext): void {
    if (ctx.signal.cancelled) throw cancelledError();
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
  }

  function oneLine(value: unknown): string {
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function tagOf(element: Element | Node | null | undefined): string {
    return String((element as { tagName?: string } | null | undefined)?.tagName ?? "").toLowerCase();
  }

  function inputType(element: Element): string {
    return tagOf(element) === "input" ? String(element.getAttribute("type") ?? "").toLowerCase() : "";
  }

  // An input of type hidden holds page data, not a control anyone can use.
  function isHiddenInput(element: Element): boolean {
    return inputType(element) === "hidden";
  }

  function isEmbed(element: Element | { tagName?: string }): boolean {
    return EMBED_TAGS.has(String((element as { tagName?: string }).tagName ?? "").toLowerCase());
  }

  function isActionableElement(element: Element | Node | null | undefined): boolean {
    const el = element as Element | null | undefined;
    if (!el?.matches) return false;
    if (el.matches(BASE_ACTIONABLE_SELECTOR)) return true;
    const ce = el.getAttribute?.("contenteditable");
    return ce !== null && ce !== undefined && ce.toLowerCase() !== "false";
  }

  function renderedText(element: Element | Node | null | undefined): string {
    const htmlEl = element as HTMLElement | null | undefined;
    const rendered = typeof htmlEl?.innerText === "string" ? htmlEl.innerText : "";
    const fallback = typeof element?.textContent === "string" ? element.textContent : "";
    return (rendered || fallback).replace(/\s+/g, " ").trim();
  }

  function isComposedVisible(element: Element): boolean {
    const htmlEl = element as HTMLElement;
    if (htmlEl.hidden || element.getAttribute?.("aria-hidden") === "true") return false;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || style.contentVisibility === "hidden" || Number(style.opacity) === 0) return false;
    const rectangles = element.getClientRects?.();
    return !rectangles || rectangles.length > 0 || style.display === "contents";
  }

  function composedChildren(node: Node): Node[] {
    if (String((node as Element).tagName ?? "").toLowerCase() === "slot") {
      const assigned = (node as HTMLSlotElement).assignedNodes?.({ flatten: true }) ?? [];
      if (assigned.length) return assigned;
    }
    const el = node as Element;
    if (el.shadowRoot) return Array.from(el.shadowRoot.childNodes ?? []);
    return Array.from(node.childNodes ?? []);
  }

  // The parent in the composed tree: a slotted node's slot, else its parent, and a shadow
  // root's host, so an ancestor walk crosses open shadow boundaries instead of stopping there.
  function composedParent(node: Node): Node | null {
    const n = node as Node & { assignedSlot?: HTMLSlotElement | null; host?: Element | null };
    return n.assignedSlot ?? node.parentNode ?? n.host ?? null;
  }

  function nodeMatches(node: Node, selector: string): boolean {
    const el = node as ElementLike;
    if (selector === "[inert]") return el.inert === true || (el.getAttribute?.("inert") ?? null) !== null;
    if (selector === ACTIONABLE_SELECTOR) return isActionableElement(el);
    if (typeof el.matches === "function") return el.matches(selector);
    return typeof el.closest === "function" && el.closest(selector) === el;
  }

  // closest() stops at the shadow boundary and skips <slot> ancestors (ADR-0139): walk the
  // composed tree so slotted light DOM also finds enclosing shadow wrappers and [inert] hosts.
  function closestAcrossBoundaries(start: Node | null, selector: string): Element | null {
    const visited = new Set<Node>();
    for (let node: Node | null = start; node && !visited.has(node); ) {
      visited.add(node);
      if (node.nodeType === 1 && nodeMatches(node, selector)) return node as Element;
      const el = node as Partial<Element>;
      if (node.nodeType === undefined && typeof el.matches !== "function" && typeof el.closest === "function") {
        const hit = el.closest(selector);
        if (hit) return hit;
      }
      const next = composedParent(node);
      if (next) {
        node = next;
      } else {
        const root = node.getRootNode?.() as (Node & { host?: Element }) | undefined;
        node = root && root !== node && root.host ? root.host : null;
      }
    }
    return null;
  }

  // Whether `ancestor` holds `node` in the composed tree.
  function composedContains(ancestor: Node, node: Node | null): boolean {
    for (let current: Node | null = node; current; current = composedParent(current)) {
      if (current === ancestor) return true;
    }
    return false;
  }

  function roots(scopeRoot: Document | Element | DocumentFragment = document): Array<Document | Element | ShadowRoot | DocumentFragment> {
    const found: Array<Document | Element | ShadowRoot | DocumentFragment> = [scopeRoot];
    const scopeEl = scopeRoot as Element;
    if (scopeEl.shadowRoot) found.push(scopeEl.shadowRoot);
    for (let index = 0; index < found.length; index += 1) {
      for (const element of found[index].querySelectorAll?.("*") ?? []) {
        if (element.shadowRoot) found.push(element.shadowRoot);
      }
    }
    return found;
  }

  // The elements sorted into the order the page renders them. An open shadow root replaces its
  // host's light children, and a slot holds the nodes assigned to it. An element the composed
  // tree never reaches, such as an unslotted light child, goes last in its given order.
  function composedOrder(elements: Element[], scopeRoot: Document | Element | DocumentFragment = document): Element[] {
    const wanted = new Set<Node>(elements);
    const place = new Map<Node, number>();
    const seen = new Set<Node>();
    const stack: Node[] = scopeRoot && scopeRoot !== document
      ? [scopeRoot]
      : [document.body, document.documentElement].filter((node): node is HTMLElement => Boolean(node));
    while (stack.length) {
      const node = stack.pop()!;
      if (seen.has(node)) continue;
      seen.add(node);
      if (wanted.has(node)) place.set(node, place.size);
      const children = composedChildren(node);
      for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
    }
    const unplaced = place.size;
    return elements
      .map((element, index) => ({ element, key: place.get(element) ?? unplaced + index }))
      .sort((a, b) => a.key - b.key)
      .map(({ element }) => element);
  }

  // Matches in composed tree order. A shadow root's matches belong where its host sits, not
  // after the whole document's.
  function queryAll(
    selector: string,
    scopeRoot: Document | Element | DocumentFragment = document,
    includeSelf = false
  ): Element[] {
    const unique = new Set<Element>();
    if (includeSelf && scopeRoot && (scopeRoot as Node).nodeType === 1 && (scopeRoot as Element).matches?.(selector)) {
      unique.add(scopeRoot as Element);
    }
    const found = roots(scopeRoot);
    for (const root of found) {
      for (const element of root.querySelectorAll?.(selector) ?? []) unique.add(element);
    }
    return found.length > 1 ? composedOrder(Array.from(unique), scopeRoot) : Array.from(unique);
  }

  function candidates(kind: "controls" | "structure" | "all", scopeRoot: Element | Document | null = null): Element[] {
    const controls = ACTIONABLE_SELECTOR;
    const structure = "main,nav,header,footer,form,table,ul,ol,h1,h2,h3,h4,h5,h6,section,article";
    const selector = kind === "controls" ? controls : kind === "structure" ? structure : `${controls},${structure}`;
    const root = scopeRoot ?? document;
    return queryAll(selector, root, Boolean(scopeRoot)).filter((element) => {
      if (isHiddenInput(element)) return false;
      if (kind === "controls") return isActionableElement(element);
      if (kind === "all") return isActionableElement(element) || element.matches(structure);
      return true;
    });
  }

  // innerText stops at both iframe and shadow boundaries in Chromium. Frames are folded by
  // the service worker; this half walks the rendered composed tree inside one frame. An open
  // shadow root replaces its host's light children, while slots reinsert only assigned nodes.
  // Closed roots remain closed, and layout-less unslotted light children stay absent.
  // With values on (a read), form controls contribute their state: typed values, checked words,
  // and the masked marker for credential fields. With values off (names, find, text conditions),
  // controls and editable content contribute nothing, so what the agent typed never reads back.
  function composedVisibleText(
    root: Node,
    maxChars: number,
    { values = true }: { values?: boolean } = {}
  ): { text: string; truncated: boolean } {
    const limit = maxChars + 1;
    const visited = new Set<Node>();
    let output = "";
    let written = 0;
    let truncated = false;

    function append(value: unknown, separator = " "): void {
      const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
      if (!normalized) return;
      const joiner = output && !output.endsWith("\n") && !/^[,.;:!?)}\]]/.test(normalized)
        ? separator
        : "";
      const next = `${joiner}${normalized}`;
      const remaining = limit - written;
      if (remaining <= 0) {
        truncated = true;
        return;
      }
      const piece = shared.bounded(next, remaining);
      output += piece;
      written += shared.characters(piece);
      if (piece.length < next.length) truncated = true;
    }

    function lineBreak(): void {
      if (!output || output.endsWith("\n")) return;
      if (written >= limit) truncated = true;
      else {
        output += "\n";
        written += 1;
      }
    }

    function visit(node: Node | null | undefined): void {
      if (!node || visited.has(node) || written >= limit) {
        if (written >= limit) truncated = true;
        return;
      }
      visited.add(node);
      if (node.nodeType === 3) {
        const range = document.createRange?.();
        if (range) {
          range.selectNodeContents(node);
          const rendered = range.getClientRects().length > 0;
          if (!rendered) return;
        }
        append(node.nodeValue);
        return;
      }
      if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
      const el = node as ElementLike;
      const tag = String(el.tagName ?? "").toLowerCase();
      if (node.nodeType === 1) {
        if (!isComposedVisible(el)) return;
        if (!values && el.isContentEditable) return;
        if (values && (tag === "input" || tag === "textarea")) {
          const type = String(el.type ?? "").toLowerCase();
          if (type === "checkbox" || type === "radio") {
            append(el.checked ? "checked" : "unchecked");
          } else if (type !== "hidden") {
            // A placeholder is a hint, never a value. Every credential-class field is masked.
            const held = deps.getIdentity().outwardValue(el, { limit: Number.MAX_SAFE_INTEGER, readable: true });
            if (held?.value) append(held.value);
          }
        } else if (values && tag === "select") {
          const held = deps.getIdentity().outwardValue(el, { limit: Number.MAX_SAFE_INTEGER });
          if (held?.value) append(Array.isArray(held.value) ? held.value.join(", ") : held.value);
        }
        if (TEXT_OMIT_TAGS.has(tag)) return;
        if (tag === "br") {
          lineBreak();
          return;
        }
      }
      const block = TEXT_BLOCK_TAGS.has(tag);
      if (block) lineBreak();
      for (const child of composedChildren(node)) visit(child);
      if (block) lineBreak();
    }

    visit(root);
    const text = output.trim();
    return { text: shared.bounded(text, maxChars), truncated: truncated || shared.characters(text) > maxChars };
  }

  // The page's own text: composedVisibleText without any field value or editable content.
  function plainText(root: Node, maxChars: number): { text: string; truncated: boolean } {
    return composedVisibleText(root, maxChars, { values: false });
  }

  // The name the page declares for an element: aria-labelledby, aria-label, its labels, or its
  // alt, title or placeholder text. A field with no label of its own falls back to its
  // placeholder, as browsers do. Null when the page declared none; an empty string is a declared
  // empty label.
  function declaredName(element: Element): string | null {
    const el = element as ElementLike;
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      const root = element.getRootNode() as { getElementById?: (id: string) => Element | null };
      const text = labelledBy.split(/\s+/).map((id) => renderedText(root.getElementById?.(id))).join(" ").trim();
      if (text) return shared.bounded(text, 500);
    }
    const aria = element.getAttribute("aria-label");
    if (aria) return shared.bounded(aria, 500);
    if (el.labels?.length) return shared.bounded(Array.from(el.labels).map(renderedText).join(" ").trim(), 500);
    const tag = String(element.tagName ?? "").toLowerCase();
    const type = String(element.getAttribute("type") ?? "").toLowerCase();
    const buttonLikeInput = tag === "input" && ["button", "submit", "reset"].includes(type);
    const fixed = element.getAttribute("alt") || element.getAttribute("title") || element.getAttribute("placeholder") || (buttonLikeInput ? element.getAttribute("value") : "");
    return fixed ? shared.bounded(fixed, 500).trim() : null;
  }

  function accessibleName(element: Element): string {
    const declared = declaredName(element);
    if (declared !== null) return declared;
    const tag = String(element.tagName ?? "").toLowerCase();
    const editable = tag === "input" || tag === "textarea" || tag === "select" || (element as HTMLElement).isContentEditable;
    if (editable) return "";
    return shared.bounded(plainText(element, 500).text, 500);
  }

  // A select that shows its options as a list: one that takes several choices or is sized to
  // show more than one row. Every other native select is a dropdown.
  function isListSelect(select: Element): boolean {
    const rows = Number.parseInt(select.getAttribute("size") ?? "", 10);
    return (select as HTMLSelectElement).multiple === true || select.getAttribute("multiple") !== null || rows > 1;
  }

  // The first word of an element's role attribute, lower case, or an empty string.
  function explicitRole(element: Element): string {
    return String(element.getAttribute("role") ?? "").trim().split(/\s+/)[0].toLowerCase();
  }

  function roleFor(element: Element): string {
    const explicit = explicitRole(element);
    if (explicit) return shared.bounded(explicit, 100);
    const tag = element.tagName.toLowerCase();
    const type = String(element.getAttribute("type") ?? "").toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button") return "button";
    if (tag === "select") return isListSelect(element) ? "listbox" : "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") return INPUT_ROLES.get(type) ?? "textbox";
    if (/^h[1-6]$/.test(tag)) return "heading";
    return IMPLICIT_ROLES.get(tag) ?? "generic";
  }

  // Whether the control cannot be used: the browser's own :disabled, which also covers a control
  // inside a disabled fieldset, or the page's aria-disabled. An engine that does not know the
  // pseudo-class falls back to the disabled property.
  function isDisabled(element: Element): boolean {
    let native: boolean;
    try {
      native = element.matches(":disabled");
    } catch {
      native = (element as ElementLike).disabled === true;
    }
    return native || element.getAttribute("aria-disabled") === "true";
  }

  // Whether the page or the browser calls the control invalid: after the person touched it, or
  // by the page's own aria-invalid. A browser without :user-invalid reports only the page's word.
  function isInvalid(element: Element): boolean {
    try {
      if (element.matches(":user-invalid")) return true;
    } catch {
      // An engine that does not know the pseudo-class falls back to aria-invalid.
    }
    return element.getAttribute("aria-invalid") === "true";
  }

  function stateFor(element: Element): string[] {
    const el = element as ElementLike;
    const state: string[] = [];
    if (isDisabled(element)) state.push("disabled");
    if (el.checked || element.getAttribute("aria-checked") === "true") state.push("checked");
    if (element.getAttribute("aria-expanded") === "true") state.push("expanded");
    if (element.getAttribute("aria-expanded") === "false") state.push("collapsed");
    if (el.selected) state.push("selected");
    if (!isComposedVisible(element)) state.push("hidden");
    if (el.required === true || element.getAttribute("aria-required") === "true") state.push("required");
    if (el.readOnly === true || element.getAttribute("aria-readonly") === "true") state.push("readonly");
    if (isInvalid(element)) state.push("invalid");
    return state.slice(0, 8);
  }

  function credentialClass(element: Element): boolean {
    return shared.isCredentialMetadata({
      type: element.getAttribute("type"),
      autocomplete: element.getAttribute("autocomplete"),
      name: element.getAttribute("name"),
      id: element.id
    });
  }

  // The refusal names the exact control so a model can ask its human for one precise thing.
  function credentialAuthorizationError(element: Element): AssetError {
    const name = shared.bounded(accessibleName(element) || element.id || "", 80);
    return new AssetError(ERROR_CODES.credentialAuthorizationRequired, `credential-class target requires user authorization: the ${roleFor(element)}${name ? ` "${name}"` : ""}`);
  }

  // Whether a section or dialog contains the element, so a header or footer is not the page's.
  function insideSection(element: Element): boolean {
    for (let node: Node | null = composedParent(element); node; node = composedParent(node)) {
      if (node.nodeType !== 1) continue;
      const explicit = explicitRole(node as Element);
      if (explicit ? SECTIONING_ROLES.has(explicit) : SECTIONING_TAGS.has(tagOf(node))) return true;
    }
    return false;
  }

  // The area word an element names for itself, or null. An explicit role decides alone. A native
  // header or footer names an area only when no section contains it.
  function landmarkRole(element: Element): string | null {
    const explicit = explicitRole(element);
    if (explicit) return LANDMARK_ROLE_AREAS.get(explicit) ?? null;
    const area = LANDMARK_TAG_AREAS.get(tagOf(element)) ?? null;
    if ((area === "header" || area === "footer") && insideSection(element)) return null;
    return area;
  }

  // The area that holds an element: its own landmark, else the nearest enclosing one, across
  // shadow boundaries. Null for page content.
  function pageArea(element: Element, view: SemanticsView): string | null {
    const walked: Node[] = [];
    let area: string | null = null;
    for (let node: Node | null = element; node; node = composedParent(node)) {
      if (view.areas.has(node)) {
        area = view.areas.get(node) ?? null;
        break;
      }
      walked.push(node);
      const own = node.nodeType === 1 ? landmarkRole(node as Element) : null;
      if (own) {
        area = own;
        break;
      }
    }
    for (const node of walked) view.areas.set(node, area);
    return area && deps.areaWords.includes(area) ? area : null;
  }

  // The form that owns an element: the browser's own answer when it has one, which honors the
  // form attribute, else the nearest form around it in the composed tree, which reaches a
  // control inside a shadow root. The form element owns itself.
  function formOwner(element: Element): Element | null {
    if (tagOf(element) === "form") return element;
    const el = element as ElementLike;
    if (el.form) return el.form;
    for (let node: Node | null = composedParent(element); node; node = composedParent(node)) {
      if (node.nodeType === 1 && tagOf(node) === "form") return node as Element;
    }
    return null;
  }

  // The document's forms in composed order, each with its 1-based ordinal, counted on first use.
  function documentForms(view: SemanticsView): Map<Element, number> {
    if (!view.forms) {
      view.forms = new Map(queryAll("form").map((form, index) => [form, index + 1]));
    }
    return view.forms;
  }

  // The 1-based place of the element's form among the document's forms in composed order, or 0.
  function formOrdinal(element: Element, view: SemanticsView): number {
    const owner = formOwner(element);
    return owner ? documentForms(view).get(owner) ?? 0 : 0;
  }

  // How many forms the document holds, whatever the answer kept, so the service can number the
  // forms of the documents after this one page-wide.
  function formCount(view: SemanticsView): number {
    return documentForms(view).size;
  }

  // document.activeElement inside a component is the shadow host; the real focused
  // element hides one shadowRoot.activeElement hop per nesting level.
  function deepestActiveElement(): Element | null {
    let element: Element | null = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    return element;
  }

  function focusedControl(): Element {
    const element = deepestActiveElement();
    if (!element || element === document.body || element === document.documentElement) {
      throw new AssetError(ERROR_CODES.noFocusedControl, "no editable control is focused");
    }
    return element;
  }

  // True when the page itself, not an embedded frame, holds the browser's focus.
  function documentHasPageFocus(): boolean {
    return document.hasFocus() && !isEmbed(deepestActiveElement() ?? {});
  }

  function deepestElementFromPoint(root: Document | ShadowRoot, x: number, y: number): Element | null {
    let hit: Element | null = root.elementFromPoint?.(x, y) ?? null;
    while (hit?.shadowRoot?.elementFromPoint) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  }

  // A page scroll moves what actually scrolls: the document, or else the scrolling container
  // under the middle of the viewport, innermost first, as a wheel there would. Each is tried in
  // turn and the first that moves wins, so a document whose own scrolling is switched off (most
  // web applications) still scrolls. The answer says which way and how far it moved, and whether
  // that scroller is now at its end. With no direction it goes forward on the axis the page
  // scrolls on and never turns back (ADR-0205 Decisions 3 and 8).
  function pageScroller(): Element | null {
    return document.scrollingElement || document.documentElement || null;
  }

  function scrollPosition(scroller: Element | null, axis: "x" | "y"): number {
    if (scroller === null) return axis === "y" ? scrollY : scrollX;
    return axis === "y" ? scroller.scrollTop : scroller.scrollLeft;
  }

  /** How far `scroller` (null for the document) can still move toward `direction`, in pixels. */
  function scrollRoom(scroller: Element | null, direction: ScrollDirection): number {
    const axis = SCROLL_AXIS[direction];
    const box = scroller ?? pageScroller();
    if (!box) return 0;
    const size = scroller === null ? (axis === "y" ? innerHeight : innerWidth) : (axis === "y" ? box.clientHeight : box.clientWidth);
    const extent = (axis === "y" ? box.scrollHeight : box.scrollWidth) - size;
    const at = scrollPosition(scroller, axis);
    const room = direction === "down" || direction === "right" ? extent - at : at;
    return Number.isFinite(room) ? room : 0;
  }

  function scrollsOn(element: Element, axis: "x" | "y"): boolean {
    const style = getComputedStyle(element);
    const overflow = axis === "y" ? style.overflowY : style.overflowX;
    const extent = axis === "y" ? element.scrollHeight - element.clientHeight : element.scrollWidth - element.clientWidth;
    return /^(auto|scroll|overlay)$/.test(overflow ?? "") && extent > SCROLL_SLACK;
  }

  /** The containers under the middle of the viewport that scroll on `axis`, innermost first. */
  function centerScrollers(axis: "x" | "y"): Element[] {
    const found: Element[] = [];
    let node: Node | null = deepestElementFromPoint(document, innerWidth / 2, innerHeight / 2);
    while (node && node !== document && node !== document.documentElement && node !== document.body) {
      if ((node as Element).tagName && scrollsOn(node as Element, axis)) found.push(node as Element);
      node = composedParent(node);
    }
    return found;
  }

  function scrollDistance(amount: string | null | undefined, size: number): number {
    if (amount === "end") return SCROLL_TO_END;
    if (amount && Object.hasOwn(SCROLL_STEPS, amount)) {
      return size * SCROLL_STEPS[amount as keyof typeof SCROLL_STEPS];
    }
    const pixels = /^(\d+(?:\.\d+)?)px$/.exec(amount ?? "");
    if (pixels) return Number(pixels[1]);
    const percent = /^(\d+(?:\.\d+)?)%$/.exec(amount ?? "");
    if (percent) return size * Number(percent[1]) / 100;
    return size * SCROLL_STEPS.medium;
  }

  /** Scroll `scroller` (null for the document) toward `direction`; the pixels it moved. */
  function scrollOne(scroller: Element | null, direction: ScrollDirection, amount: string | null | undefined): number {
    const axis = SCROLL_AXIS[direction];
    const size = scroller === null ? (axis === "y" ? innerHeight : innerWidth) : (axis === "y" ? scroller.clientHeight : scroller.clientWidth);
    const signed = (direction === "up" || direction === "left" ? -1 : 1) * scrollDistance(amount, size);
    const delta = axis === "y" ? { left: 0, top: signed } : { left: signed, top: 0 };
    const before = scrollPosition(scroller, axis);
    if (scroller === null) scrollBy({ ...delta, behavior: "instant" });
    else scroller.scrollBy({ ...delta, behavior: "instant" });
    return Math.abs(scrollPosition(scroller, axis) - before);
  }

  function scrollToward(direction: ScrollDirection, amount: string | null | undefined): { scroller: Element | null; moved: number } | null {
    const axis = SCROLL_AXIS[direction];
    const candidatesList: Array<Element | null> = [null, ...centerScrollers(axis)];
    for (const scroller of candidatesList) {
      const box = scroller ?? pageScroller();
      const measured = scroller !== null || Number.isFinite(axis === "y" ? box?.scrollHeight : box?.scrollWidth);
      if (measured && scrollRoom(scroller, direction) <= SCROLL_SLACK) continue;
      const moved = scrollOne(scroller, direction, amount);
      if (Math.round(moved) > 0) return { scroller, moved };
    }
    return null;
  }

  function scrolledAnswer(scroller: Element | null, direction: ScrollDirection, moved: number): ScrollResult {
    return {
      x: scroller === null ? scrollX : scroller.scrollLeft,
      y: scroller === null ? scrollY : scroller.scrollTop,
      direction,
      moved: Math.round(moved),
      at_end: scrollRoom(scroller, direction) <= SCROLL_SLACK,
      subject: null
    };
  }

  function pageScroll(direction?: string | null, amount?: string | null): ScrollResult {
    if (direction) {
      const dir = direction as ScrollDirection;
      const done = scrollToward(dir, amount);
      return done ? scrolledAnswer(done.scroller, dir, done.moved) : { ...scrolledAnswer(null, dir, 0), at_end: true };
    }
    const down = scrollToward("down", amount);
    if (down) return scrolledAnswer(down.scroller, "down", down.moved);
    // Sideways only when nothing on the page scrolls up and down at all; a page at its bottom
    // stays there.
    const vertical = scrollRoom(null, "up") + scrollRoom(null, "down") > SCROLL_SLACK || centerScrollers("y").length > 0;
    const right = vertical ? null : scrollToward("right", amount);
    if (right) return scrolledAnswer(right.scroller, "right", right.moved);
    return { ...scrolledAnswer(null, "down", 0), at_end: true };
  }

  // The content box of an embed: its viewport origin plus border and padding, and the size left
  // inside them. This is where the child document's own viewport starts.
  function contentBox(element: Element): ViewportRect {
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const paddingRight = parseFloat(style.paddingRight) || 0;
    const paddingTop = parseFloat(style.paddingTop) || 0;
    const paddingBottom = parseFloat(style.paddingBottom) || 0;
    return {
      left: rect.left + element.clientLeft + paddingLeft,
      top: rect.top + element.clientTop + paddingTop,
      width: element.clientWidth - paddingLeft - paddingRight,
      height: element.clientHeight - paddingTop - paddingBottom
    };
  }

  function viewportRectangle(element: Element): ViewportRect {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }

  function subjectAtViewportPoint(x: number, y: number): ActionSubject | null {
    const hit = deepestElementFromPoint(document, x, y);
    if (!hit) return null;
    return deps.getIdentity().actionSubject(closestAcrossBoundaries(hit, ACTIONABLE_SELECTOR) || hit);
  }

  return Object.freeze({
    ACTIONABLE_SELECTOR,
    TEXT_FIND_SELECTOR,
    TEXT_INPUT_TYPES,
    DOCUMENT_TREE_VISIT_LIMIT,
    MASKED_VALUE,
    VALUE_MAX,
    VALUE_LIST_MAX,
    OPTIONS_MAX,
    OPTION_TEXT_MAX,
    HINT_MAX,
    GROUP_MAX,
    ERROR_MAX,
    LIMIT_MAX,
    RICH_VALUE_READ_MAX,
    OBSERVE_POLL_MS,
    atEntry,
    throwIfCancelled,
    sleep,
    oneLine,
    tagOf,
    inputType,
    isHiddenInput,
    isEmbed,
    isActionableElement,
    isComposedVisible,
    composedChildren,
    composedParent,
    closestAcrossBoundaries,
    composedContains,
    queryAll,
    candidates,
    composedVisibleText,
    plainText,
    declaredName,
    accessibleName,
    explicitRole,
    roleFor,
    isDisabled,
    isInvalid,
    stateFor,
    credentialClass,
    credentialAuthorizationError,
    landmarkRole,
    pageArea,
    formOwner,
    formOrdinal,
    formCount,
    deepestActiveElement,
    focusedControl,
    documentHasPageFocus,
    deepestElementFromPoint,
    pageScroll,
    contentBox,
    viewportRectangle,
    subjectAtViewportPoint
  });
}
