// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- locator registry, control observation, repeat disambiguation, and stale-locator recovery.
//
// Everything here is a closure binding: the page cannot see, call, or replace it. Control
// identity records never leave the page.

import { AssetError, ERROR_CODES } from "./errors";
import { shared, type ActionSubject, type WorldCallContext, type WorldEnv } from "./shared";
import type { ElementLike, OutwardValueResult, SemanticsApi, SemanticsView } from "./semantics";

export interface ItemLabel {
  text: string;
  declared: boolean;
}

export interface RowControl {
  element: Element;
  role: string;
  name: string;
}

export interface ObservationView extends SemanticsView {
  labels: Map<Element, ItemLabel>;
  links: Map<string, Set<Element | symbol>> | null | undefined;
  itemCounts: Map<string, number> | null | undefined;
  controls: Map<Element, RowControl[]>;
  followed: Map<Element, string> | undefined;
}

export interface IdentityRecord {
  role: string;
  name: string;
  credential: boolean;
  context: string;
  itemKind: string | null;
  itemDeclared: string | null;
  itemUnique: boolean;
  anchor: string | null;
  view: string;
  inDialog: boolean;
  nth: number | null;
  count: number | null;
}

interface LocatorEntry {
  element: Element | null;
  gone: boolean;
  record: IdentityRecord | null;
}

export interface SelectChoice {
  option: HTMLOptionElement;
  text: string;
  value: string;
  disabled: boolean;
  group: Element | null;
}

export type ChoiceEntry = string | { text: string; value?: string; disabled?: boolean };

export interface OptionGroupListing {
  group: string;
  options: ChoiceEntry[];
}

export interface SelectChoicesResult {
  placeholder: string;
  line?: string;
  options?: Array<ChoiceEntry | OptionGroupListing>;
  optionsTotal?: number;
}

export interface DescribedControl {
  role: string;
  name: string;
  state: string[];
  credential_class: boolean;
  area?: string;
  form?: number;
  value?: string | string[];
  value_chars?: number;
  options?: Array<ChoiceEntry | OptionGroupListing>;
  options_total?: number;
  type?: string;
  limits?: Record<string, string | boolean>;
  hint?: string;
  group?: string;
  error?: string;
  context?: string;
  nth?: number;
}

export interface ControlObservation extends DescribedControl {
  locator: string;
}

export interface IdentityApi {
  observationView(): ObservationView;
  observation(element: Element, view?: ObservationView): ControlObservation;
  describeControl(element: Element, view: ObservationView): DescribedControl;
  outwardValue(
    element: Element,
    options?: { limit?: number; listing?: "item" | "read" | null; readable?: boolean }
  ): OutwardValueResult | null;
  selectPlaceholder(select: HTMLSelectElement): HTMLOptionElement | null;
  selectChoiceList(select: HTMLSelectElement): SelectChoice[];
  selectChoices(select: HTMLSelectElement, listing: "item" | "read"): SelectChoicesResult;
  choiceEntry(choice: { text: string; value: string; disabled: boolean }, duplicated: boolean): ChoiceEntry;
  optionDisabled(option: HTMLOptionElement): boolean;
  controlGroup(element: Element): string;
  annotateRepeats(observed: DescribedControl[], elements: Element[]): DescribedControl[];
  releaseGoneLocators(): void;
  resolve(locator: string, ctx?: WorldCallContext): Element;
  heldElement(locator: string): Element | undefined;
  presentedElement(locator: string): Element | null;
  removedElementError(element: Element): AssetError;
  actionSubject(element: Element, ctx?: WorldCallContext): ActionSubject;
}

export function createIdentity(world: WorldEnv, semantics: SemanticsApi): IdentityApi {
  // How far up the composed tree the row of a control is looked for, and how many nodes a row
  // is searched for its heading or first link.
  const ITEM_DEPTH_MAX = 25;
  const ITEM_VISIT_MAX = 200;
  // The identity record and the stale lookup (ADR-0198 decision 28). One read indexes at most
  // LINK_INDEX_MAX links and past that finds no row link. A row tries its first OWN_LINK_TRIES
  // links as its own link, and one read counts at most ITEM_COUNT_MAX rows to tell whether a row
  // label is unique. A stale lookup scans at most STALE_SCAN_MAX controls, counts at most
  // STALE_MATCH_MAX matches, names at most STALE_CANDIDATES_MAX of them, and stops after
  // STALE_LOOKUP_MS milliseconds.
  const LINK_INDEX_MAX = 2000;
  const OWN_LINK_TRIES = 8;
  const ITEM_COUNT_MAX = 1000;
  const STALE_SCAN_MAX = 3000;
  const STALE_MATCH_MAX = 50;
  const STALE_CANDIDATES_MAX = 3;
  const STALE_LOOKUP_MS = 50;
  // Every element that can be a row, before isItem decides which are.
  const ITEM_SELECTOR = "li,tr,article,fieldset,[role]";
  // Stands for "outside every row" in the index of where a link occurs.
  const OUTSIDE_ROW = Symbol("outside every row");

  // Input types whose kind an agent cannot guess from the role, so the item says it.
  const TYPED_INPUT_TYPES = new Set([
    "date", "time", "datetime-local", "month", "week", "number", "range", "color", "file",
    "email", "url", "tel"
  ]);
  // Input types that hold no typed value of their own: buttons name themselves, checkables
  // report their state, a file input would only echo a local path, and hidden is not a control.
  const VALUELESS_INPUT_TYPES = new Set([
    "button", "submit", "reset", "image", "checkbox", "radio", "file", "hidden"
  ]);
  // The constraint attributes a control reports when the page declares them.
  const LIMIT_ATTRIBUTES = ["min", "max", "step", "minlength", "maxlength", "pattern", "accept"];
  // Roles that name a place where the person enters or picks something.
  const FIELD_ROLES = new Set([
    "textbox", "combobox", "searchbox", "checkbox", "radio", "switch", "spinbutton", "slider", "listbox"
  ]);
  const GROUP_ROLES = new Set(["radiogroup", "group"]);
  // What makes an ancestor the row a control sits in. A group is a row only when the
  // page names it.
  const ITEM_ROLES = new Set(["row", "listitem", "article", "treeitem"]);
  const ITEM_TAGS = new Set(["li", "tr", "article"]);

  const LOCATOR_PREFIX = `locator_${world.EPOCH}_`;
  // How many live locators, and how many remembered gone ones, the registry keeps. Past the live
  // limit the oldest locator is dropped and later reads as unknown. Past the gone limit the oldest
  // removed locator is dropped the same way.
  const MAX_LOCATORS = 500;
  // locator -> { element, gone, record }. A gone entry holds no element, so a removed node is never
  // pinned, and keeps the identity record of the control it named. The record never leaves the
  // page. The Map keeps mint order, so the first entry of a kind is the oldest.
  const locators = new Map<string, LocatorEntry>();
  const reverse = new WeakMap<Element, string>();
  let nextLocator = 1;
  let liveCount = 0;
  let goneCount = 0;

  // Drop the oldest entries of one kind until at most `limit` of them remain.
  function trimLocators(gone: boolean, limit: number): void {
    let count = gone ? goneCount : liveCount;
    for (const [locator, entry] of locators) {
      if (count <= limit) break;
      if (entry.gone !== gone) continue;
      if (!gone && entry.element) reverse.delete(entry.element);
      locators.delete(locator);
      count -= 1;
    }
    if (gone) goneCount = count; else liveCount = count;
  }

  // A live entry whose element left the document keeps its locator and loses the element.
  function retireLocator(entry: LocatorEntry): void {
    if (entry.element) reverse.delete(entry.element);
    entry.element = null;
    entry.gone = true;
    liveCount -= 1;
    goneCount += 1;
    trimLocators(true, MAX_LOCATORS);
  }

  // Run at the start of every read that mints or describes locators, so a detached node is held
  // no longer than the next read.
  function releaseGoneLocators(): void {
    for (const entry of locators.values()) {
      if (!entry.gone && (!entry.element || !entry.element.isConnected)) retireLocator(entry);
    }
  }

  // Point a locator at a node the page proved is the control it named (ADR-0198 decision 17). A
  // gone entry comes back to life, and an entry is the youngest again, so the oldest are the
  // ones trimmed.
  function repoint(locator: string, entry: LocatorEntry, element: Element): void {
    if (entry.element) reverse.delete(entry.element);
    if (entry.gone) {
      entry.gone = false;
      goneCount -= 1;
      liveCount += 1;
    }
    entry.element = element;
    reverse.set(element, locator);
    locators.delete(locator);
    locators.set(locator, entry);
    trimLocators(false, MAX_LOCATORS);
  }

  // The locator of an element, minted when it has none. A node that is the control a gone locator
  // named, by proof, takes that locator back instead of a new one. Every observation refreshes
  // the identity record, so the latest view the agent saw is the one the record describes.
  function locatorFor(element: Element, view: ObservationView, role: string, name: string): string {
    let locator = reverse.get(element);
    // A node a list recycled for another row is no longer the control its locator named: that
    // locator refuses as removed, and the node is a new control with a new locator.
    const existing = locator ? locators.get(locator) : undefined;
    if (existing && recycled(existing)) {
      retireLocator(existing);
      locator = undefined;
    }
    if (!locator) locator = readopt(element, view);
    if (!locator) {
      locator = `${LOCATOR_PREFIX}${nextLocator++}`;
      reverse.set(element, locator);
      locators.set(locator, { element, gone: false, record: null });
      liveCount += 1;
      trimLocators(false, MAX_LOCATORS);
    }
    const entry = locators.get(locator);
    if (entry) entry.record = identityOf(element, view, role, name);
    return locator;
  }

  // The two words a page can give: the element left the document, or the locator is not one this
  // page holds (another world, never minted, or dropped from the registry). A removed locator
  // also carries what the page found when it looked for the control again.
  function staleLocator(word: string, lookup?: Record<string, unknown>): AssetError {
    return new AssetError(ERROR_CODES.staleLocator, "stale browser locator", lookup ? { stale: word, ...lookup } : { stale: word });
  }

  // The refusal for a locator whose control left the page, with the lookup its record allows.
  function removedError(record: IdentityRecord | null | undefined): AssetError {
    return staleLocator("removed", record ? staleLookup(record) : undefined);
  }

  // The refusal for a held element that left the document while an action used it.
  function removedElementError(element: Element): AssetError {
    const locator = reverse.get(element);
    const entry = locator ? locators.get(locator) : undefined;
    if (entry && !entry.gone) retireLocator(entry);
    return removedError(entry?.record);
  }

  // A locator minted by another world (a rebuilt page runtime) never aliases a new element. A
  // locator whose node left the document follows its control when the page proves the control
  // rendered again (ADR-0198 decision 17): the call passes `ctx` to allow that, and the locator
  // joins `ctx.rebound`. Without `ctx` nothing is followed. A connected element whose row no
  // longer holds the recorded link or declared name was recycled for another row, so its locator
  // is removed too.
  function resolve(locator: string, ctx?: WorldCallContext): Element {
    if (typeof locator !== "string" || !locator.startsWith(LOCATOR_PREFIX)) throw staleLocator("unknown");
    const entry = locators.get(locator);
    if (!entry) throw staleLocator("unknown");
    if (entry.gone || !entry.element || !entry.element.isConnected) {
      const followed = ctx ? follow(locator, entry) : null;
      if (followed) {
        ctx!.rebound.push(locator);
        return followed;
      }
      if (!entry.gone) retireLocator(entry);
      throw removedError(entry.record);
    }
    if (recycled(entry)) {
      retireLocator(entry);
      throw removedError(entry.record);
    }
    return entry.element;
  }

  // The element a locator still holds, connected or not. A gone or unknown locator holds none.
  function heldElement(locator: string): Element | undefined {
    return locators.get(locator)?.element ?? undefined;
  }

  // The element a locator names right now, for drawing only: connected, and still in the row its
  // record describes. Nothing is retired, followed or re-pointed, so a node that was re-rendered
  // draws nothing and the next call that uses the locator still follows it.
  function presentedElement(locator: string): Element | null {
    const entry = locators.get(locator);
    if (!entry || entry.gone || !entry.element || !entry.element.isConnected || recycled(entry)) return null;
    return entry.element;
  }

  // The role and name of the element an action used. `rebound` appears, true, when the call
  // reached the element by following its locator through a re-render.
  function actionSubject(element: Element, ctx?: WorldCallContext): ActionSubject {
    const subject: ActionSubject = {
      role: semantics.roleFor(element),
      name: semantics.accessibleName(element)
    };
    const locator = reverse.get(element);
    if (locator && ctx?.rebound.includes(locator)) subject.rebound = true;
    return subject;
  }

  // What one read remembers about the page so each element is placed once: the area of every
  // element already walked, the ordinal of each form, the label of each row, the controls of each
  // row, the document's links and row-label counts, and which node each gone locator's control
  // is now. The forms, links, counts and followed nodes are built on first use.
  function observationView(): ObservationView {
    return { areas: new Map(), forms: null, labels: new Map(), links: undefined, itemCounts: undefined, controls: new Map(), followed: undefined };
  }

  function observation(element: Element, view: ObservationView = observationView()): ControlObservation {
    const described = describeControl(element, view);
    return { locator: locatorFor(element, view, described.role, described.name), ...described };
  }

  // What the page tells about one control, without minting its locator.
  function describeControl(element: Element, view: ObservationView): DescribedControl {
    const observed: DescribedControl = {
      role: semantics.roleFor(element),
      name: semantics.accessibleName(element),
      state: semantics.stateFor(element),
      credential_class: semantics.credentialClass(element)
    };
    const area = semantics.pageArea(element, view);
    if (area) observed.area = area;
    const form = semantics.formOrdinal(element, view);
    if (form) observed.form = form;
    return Object.assign(observed, controlFacts(element, observed.role, observed.name));
  }

  // What kind of value a control holds: typed text, a chosen option, or rich text. Null when the
  // element holds none, such as a button, a link or a checkbox.
  function valueKind(element: Element, readable: boolean): "text" | "select" | "rich" | null {
    const tag = semantics.tagOf(element);
    if (tag === "input") return !readable && VALUELESS_INPUT_TYPES.has(semantics.inputType(element)) ? null : "text";
    if (tag === "textarea") return "text";
    if (tag === "select") return "select";
    const declared = element.getAttribute("contenteditable");
    if ((element as HTMLElement).isContentEditable && declared !== null && declared !== "false") return "rich";
    return null;
  }

  // The one reader of a control's value, selected text and options for output. A credential-class
  // control shows the masked marker when set and nothing when empty, never its length, options or
  // placeholder. `listing` asks for the options too: "item" bounded as item keys, "read" as the
  // full line a targeted read ends with. A read (`readable`) also shows the value of a button or
  // a file input, which an item does not carry. Null when the element holds no value.
  function outwardValue(
    element: Element,
    { limit = semantics.VALUE_MAX, listing = null, readable = false }: { limit?: number; listing?: "item" | "read" | null; readable?: boolean } = {}
  ): OutwardValueResult | null {
    const kind = valueKind(element, readable);
    if (!kind) return null;
    const secret = semantics.credentialClass(element);
    if (kind === "select") return selectValue(element as HTMLSelectElement, secret, limit, secret ? null : listing);
    let full: string;
    if (kind === "rich") {
      full = secret ? semantics.oneLine(element.textContent) : semantics.composedVisibleText(element, semantics.RICH_VALUE_READ_MAX).text;
    } else {
      full = String((element as ElementLike).value ?? "");
    }
    if (secret) return { value: full ? semantics.MASKED_VALUE : "" };
    const chars = shared.characters(full);
    if (chars <= limit) return { value: full };
    // A rich editor read up to its cap has no known full length, so it reports none.
    const sized = kind !== "rich" || chars < semantics.RICH_VALUE_READ_MAX;
    return { value: shared.bounded(full, limit), chars: sized ? chars : 0 };
  }

  // The placeholder of a native select: its first option when that option's value is empty. Only
  // that option reads as an empty choice; any other option, even one with an empty value, is a
  // real choice and reads as its own text.
  function selectPlaceholder(select: HTMLSelectElement): HTMLOptionElement | null {
    const first = select.options?.[0];
    return first && first.value === "" ? first : null;
  }

  function selectValue(
    element: HTMLSelectElement,
    secret: boolean,
    limit: number,
    listing: "item" | "read" | null
  ): OutwardValueResult {
    const placeholder = selectPlaceholder(element);
    const texts = Array.from(element.selectedOptions ?? [])
      .filter((option) => option !== placeholder)
      .map((option) => semantics.oneLine(option.text));
    const answer: OutwardValueResult = { value: "" };
    if (secret) {
      answer.value = texts.length ? semantics.MASKED_VALUE : "";
    } else if (element.multiple === true) {
      answer.value = texts.slice(0, semantics.VALUE_LIST_MAX).map((text) => shared.bounded(text, limit));
    } else {
      const text = texts[0] ?? "";
      answer.value = shared.bounded(text, limit);
      if (text.length > limit) answer.chars = text.length;
    }
    if (listing) Object.assign(answer, selectChoices(element, listing));
    return answer;
  }

  function optionDisabled(option: HTMLOptionElement): boolean {
    const parent = option.parentNode as (Node & { disabled?: boolean }) | null;
    return option.disabled === true || (Boolean(parent) && semantics.tagOf(parent) === "optgroup" && parent?.disabled === true);
  }

  // The options of a native select in document order, the placeholder set apart. A disabled
  // optgroup disables its options.
  function selectChoiceList(select: HTMLSelectElement): SelectChoice[] {
    const placeholder = selectPlaceholder(select);
    return Array.from(select.options ?? []).filter((option) => option !== placeholder).map((option) => {
      const parent = option.parentNode;
      const group = parent && semantics.tagOf(parent) === "optgroup" ? (parent as Element) : null;
      return {
        option,
        text: semantics.oneLine(option.text),
        value: String(option.value ?? ""),
        disabled: optionDisabled(option),
        group
      };
    });
  }

  // An option is its bare text unless that text alone would not pick it out or would be refused.
  function choiceEntry(choice: { text: string; value: string; disabled: boolean }, duplicated: boolean): ChoiceEntry {
    const text = shared.bounded(choice.text, semantics.OPTION_TEXT_MAX);
    if (!duplicated && !choice.disabled) return text;
    const entry: { text: string; value?: string; disabled?: boolean } = { text };
    if (duplicated) entry.value = shared.bounded(choice.value, semantics.OPTION_TEXT_MAX);
    if (choice.disabled) entry.disabled = true;
    return entry;
  }

  // The choices as an observed item lists them, or as the line a targeted read ends with.
  function selectChoices(select: HTMLSelectElement, listing: "item" | "read"): SelectChoicesResult {
    const placeholder = selectPlaceholder(select);
    const choices = selectChoiceList(select);
    const found: SelectChoicesResult = { placeholder: placeholder ? semantics.oneLine(placeholder.text) : "" };
    if (listing === "read") {
      const names = choices.map((choice) => (choice.disabled ? `${choice.text} (disabled)` : choice.text));
      found.line = names.length ? `Options: ${names.join("; ")}` : "";
      return found;
    }
    const counts = new Map<string, number>();
    for (const choice of choices) counts.set(choice.text, (counts.get(choice.text) ?? 0) + 1);
    const options: Array<ChoiceEntry | OptionGroupListing> = [];
    let open: { node: Element; listing: OptionGroupListing } | null = null;
    for (const choice of choices.slice(0, semantics.OPTIONS_MAX)) {
      const entry = choiceEntry(choice, (counts.get(choice.text) ?? 0) > 1);
      if (!choice.group) {
        open = null;
        options.push(entry);
        continue;
      }
      if (!open || open.node !== choice.group) {
        const groupEl = choice.group as Element & { label?: string };
        const groupLabel: string = groupEl.label ?? choice.group.getAttribute?.("label") ?? "";
        open = { node: choice.group, listing: { group: shared.bounded(semantics.oneLine(groupLabel), semantics.OPTION_TEXT_MAX), options: [] } };
        options.push(open.listing);
      }
      open.listing.options.push(entry);
    }
    found.options = options;
    if (choices.length > semantics.OPTIONS_MAX) found.optionsTotal = choices.length;
    return found;
  }

  // The keys an observed control carries beyond its identity. A key appears only when it applies.
  // A credential-class control carries its masked value and nothing else.
  function controlFacts(element: Element, role: string, name: string): Partial<DescribedControl> {
    const secret = semantics.credentialClass(element);
    const out = outwardValue(element, { listing: "item" });
    const facts: Partial<DescribedControl> = {};
    if (out) {
      facts.value = out.value;
      if (out.chars) facts.value_chars = out.chars;
    }
    if (secret) return facts;
    if (out?.options) {
      facts.options = out.options as Array<ChoiceEntry | OptionGroupListing>;
      if (out.optionsTotal) facts.options_total = out.optionsTotal;
    }
    const type = semantics.inputType(element);
    if (TYPED_INPUT_TYPES.has(type)) facts.type = type;
    const limits = controlLimits(element);
    if (Object.keys(limits).length) facts.limits = limits;
    if (FIELD_ROLES.has(role) || valueKind(element, false) === "rich") {
      const hint = controlHint(element, name, out?.placeholder);
      if (hint) facts.hint = hint;
    }
    if (role === "radio" || role === "checkbox") {
      const group = controlGroup(element);
      if (group) facts.group = group;
    }
    if (semantics.isInvalid(element)) facts.error = controlError(element);
    return facts;
  }

  function controlLimits(element: Element): Record<string, string | boolean> {
    const tag = semantics.tagOf(element);
    const limits: Record<string, string | boolean> = {};
    if (tag !== "input" && tag !== "textarea" && tag !== "select") return limits;
    for (const attribute of LIMIT_ATTRIBUTES) {
      const declared = element.getAttribute(attribute);
      if (declared !== null && declared !== "") limits[attribute] = shared.bounded(semantics.oneLine(declared), semantics.LIMIT_MAX);
    }
    if ((element as HTMLSelectElement).multiple === true || element.getAttribute("multiple") !== null) limits.multiple = true;
    return limits;
  }

  // Text the page gives for a field beyond its name: a placeholder that says something else, the
  // description it points to, or the empty first option of a select.
  function controlHint(element: Element, name: string, placeholderOption: string | undefined): string {
    const placeholder = semantics.oneLine(element.getAttribute("placeholder"));
    if (placeholder && placeholder !== semantics.oneLine(name)) return shared.bounded(placeholder, semantics.HINT_MAX);
    const described = describedText(element);
    if (described) return described;
    return shared.bounded(placeholderOption ?? "", semantics.HINT_MAX);
  }

  function describedText(element: Element): string {
    const ids = String(element.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    if (!ids.length) return "";
    const root = element.getRootNode() as { getElementById?: (id: string) => Element | null };
    const text = ids
      .map((id) => root.getElementById?.(id))
      .filter((described): described is Element => Boolean(described))
      .map((described) => semantics.oneLine(semantics.plainText(described, semantics.HINT_MAX).text))
      .join(" ")
      .trim();
    return shared.bounded(text, semantics.HINT_MAX);
  }

  // The name of the fieldset or labelled group a radio or checkbox belongs to.
  function controlGroup(element: Element): string {
    for (let node: Node | null = semantics.composedParent(element); node; node = semantics.composedParent(node)) {
      if (node.nodeType !== 1) continue;
      const el = node as Element;
      let name = "";
      if (semantics.tagOf(el) === "fieldset") {
        const legend = Array.from(el.children ?? []).find((child) => semantics.tagOf(child) === "legend");
        name = legend ? semantics.oneLine(semantics.plainText(legend, semantics.GROUP_MAX).text) : "";
      } else if (GROUP_ROLES.has(el.getAttribute("role") ?? "")) {
        name = semantics.oneLine(semantics.declaredName(el));
      }
      if (name) return shared.bounded(name, semantics.GROUP_MAX);
    }
    return "";
  }

  // The name the page declares for an element through aria-labelledby or aria-label, read as page
  // text only: a referenced field or editable content contributes nothing, so a row named by a
  // field never carries what the field holds. Null when the page declared none.
  function declaredLabel(element: Element): string | null {
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      const root = element.getRootNode() as { getElementById?: (id: string) => Element | null };
      const text = semantics.oneLine(labelledBy.split(/\s+/).map((id) => {
        const referenced = root.getElementById?.(id);
        return referenced ? semantics.plainText(referenced, semantics.GROUP_MAX).text : "";
      }).join(" "));
      if (text) return shared.bounded(text, semantics.GROUP_MAX);
    }
    const aria = semantics.oneLine(element.getAttribute("aria-label"));
    return aria ? shared.bounded(aria, semantics.GROUP_MAX) : null;
  }

  // Whether an ancestor ends the walk for a row: a landmark, a main or region, a form the page
  // names, or a dialog. A row is never looked for outside the region that holds the control.
  function bordersRegion(node: Element): boolean {
    if (semantics.landmarkRole(node)) return true;
    const role = semantics.explicitRole(node);
    const tag = semantics.tagOf(node);
    if (role === "main" || role === "region" || tag === "main") return true;
    return tag === "form" && declaredLabel(node) !== null;
  }

  // The legend a fieldset shows, or an empty string.
  function legendText(fieldset: Element): string {
    const legend = Array.from(fieldset.children ?? []).find((child) => semantics.tagOf(child) === "legend");
    return legend ? shared.bounded(semantics.oneLine(semantics.plainText(legend, semantics.GROUP_MAX).text), semantics.GROUP_MAX) : "";
  }

  // Whether an element is a row, list item, article, tree item, a group the page names, or a
  // fieldset with a legend.
  function isItem(node: Element): boolean {
    const role = semantics.explicitRole(node);
    if (GROUP_ROLES.has(role) && declaredLabel(node) !== null) return true;
    if (ITEM_ROLES.has(role)) return true;
    const tag = semantics.tagOf(node);
    if (tag === "fieldset") return legendText(node) !== "";
    return ITEM_TAGS.has(tag);
  }

  // The nearest composed ancestor of an element that is a row, or null. The walk ends, with null, at
  // a landmark, a dialog or the body, so a row is always nearer than the region that holds it.
  function itemOf(element: Element): Element | null {
    let node: Node | null = semantics.composedParent(element);
    for (let depth = 0; node && depth < ITEM_DEPTH_MAX; depth += 1, node = semantics.composedParent(node)) {
      if (node.nodeType !== 1) continue;
      const el = node as Element;
      if (semantics.tagOf(el) === "body" || bordersRegion(el)) return null;
      if (isItem(el)) return el;
    }
    return null;
  }

  // The first descendant of a row, in document order, that `matches`, or null. The search stops
  // after ITEM_VISIT_MAX nodes.
  function firstWithin(item: Element, matches: (el: Element) => boolean): Element | null {
    const stack = semantics.composedChildren(item).slice().reverse();
    for (let visits = 0; stack.length && visits < ITEM_VISIT_MAX; visits += 1) {
      const node = stack.pop()!;
      if (node.nodeType !== 1 || !semantics.isComposedVisible(node as Element)) continue;
      const el = node as Element;
      if (matches(el)) return el;
      stack.push(...semantics.composedChildren(el).slice().reverse());
    }
    return null;
  }

  function isHeading(node: Element): boolean {
    return /^h[1-6]$/.test(semantics.tagOf(node)) || semantics.explicitRole(node) === "heading";
  }

  function isLink(node: Element): boolean {
    return semantics.tagOf(node) === "a" && node.getAttribute("href") !== null;
  }

  // What a row calls itself: the name the page declared, a fieldset's legend, its first heading,
  // else the name of its first link. `declared` is false only for the link, which a page may reuse
  // across rows. The text is one bounded line of page text, never of a field's value.
  function itemLabel(item: Element): ItemLabel {
    const line = (text: string) => shared.bounded(semantics.oneLine(text), semantics.GROUP_MAX);
    const named = declaredLabel(item) ?? (semantics.tagOf(item) === "fieldset" ? legendText(item) : "");
    if (named) return { text: line(named), declared: true };
    const heading = firstWithin(item, isHeading);
    const headed = heading ? line(semantics.plainText(heading, semantics.GROUP_MAX).text) : "";
    if (headed) return { text: headed, declared: true };
    const link = firstWithin(item, isLink);
    return { text: link ? line(declaredLabel(link) ?? semantics.plainText(link, semantics.GROUP_MAX).text) : "", declared: false };
  }

  // The name of the nearest named landmark, region or tab panel around an element, or an empty
  // string. A dialog ends the search, named or not.
  function regionName(element: Element): string {
    let node: Node | null = semantics.composedParent(element);
    for (let depth = 0; node && depth < ITEM_DEPTH_MAX; depth += 1, node = semantics.composedParent(node)) {
      if (node.nodeType !== 1) continue;
      const el = node as Element;
      const dialog = semantics.landmarkRole(el) === "dialog";
      if (dialog || bordersRegion(el) || semantics.explicitRole(el) === "tabpanel") {
        const name = declaredLabel(el);
        if (name || dialog) return name ?? "";
      }
    }
    return "";
  }

  // What a row calls itself, read once per row: `labels` keeps the label of each row already read.
  function labelOf(item: Element, labels: Map<Element, ItemLabel>): ItemLabel {
    let label = labels.get(item);
    if (!label) {
      label = itemLabel(item);
      labels.set(item, label);
    }
    return label;
  }

  // Where a control sits, in the page's own words: its row's label, else its group, else the
  // region around it, else an empty string. A credential-class control has no context.
  function contextOf(element: Element, labels: Map<Element, ItemLabel> = new Map()): string {
    if (semantics.credentialClass(element)) return "";
    return contextWithin(element, itemOf(element), labels);
  }

  // The context of a control whose row, or none, is already known.
  function contextWithin(element: Element, item: Element | null, labels: Map<Element, ItemLabel>): string {
    if (item) {
      const text = labelOf(item, labels).text;
      if (text) return text;
    }
    return controlGroup(element) || regionName(element);
  }

  // Tells apart controls whose role and name repeat among the observations of one answer
  // (ADR-0198 rule 1). Such a control carries `context`, where it sits, when that adds to its
  // group; those that still share a place carry `nth`, their position among them in document
  // order. A unique control and a credential-class control carry neither. `observed[i]` is the
  // observation of `elements[i]`.
  function annotateRepeats<T extends DescribedControl>(observed: T[], elements: Element[]): T[] {
    const repeats = new Map<string, number[]>();
    observed.forEach((entry, index) => {
      if (entry.credential_class) return;
      const key = `${entry.role}\n${entry.name}`;
      const list = repeats.get(key);
      if (list) list.push(index);
      else repeats.set(key, [index]);
    });
    const labels = new Map<Element, ItemLabel>();
    for (const members of repeats.values()) {
      if (members.length < 2) continue;
      const places = new Map<string, T[]>();
      for (const index of members) {
        const entry = observed[index];
        const context = contextOf(elements[index], labels);
        if (context && context !== entry.group) entry.context = context;
        const place = entry.context ?? entry.group ?? "";
        const samePlace = places.get(place);
        if (samePlace) samePlace.push(entry);
        else places.set(place, [entry]);
      }
      for (const same of places.values()) {
        if (same.length >= 2) same.forEach((entry, position) => { entry.nth = position + 1; });
      }
    }
    return observed;
  }

  // Why the control is invalid, in words Ghostlight chooses. The browser's own message is read
  // only for a custom error, because it can quote the value or its length.
  function controlError(element: Element): string {
    const messageId = element.getAttribute("aria-errormessage");
    if (messageId) {
      const root = element.getRootNode() as { getElementById?: (id: string) => Element | null };
      const target = root.getElementById?.(messageId);
      const text = target ? semantics.oneLine(semantics.plainText(target, semantics.ERROR_MAX).text) : "";
      if (text) return shared.bounded(text, semantics.ERROR_MAX);
    }
    return validityPhrase(element) || "is invalid";
  }

  function validityPhrase(element: Element): string {
    const el = element as ElementLike;
    const validity = el.validity;
    if (!validity || validity.valid) return "";
    const type = semantics.inputType(element);
    const declared = (attribute: string) => shared.bounded(semantics.oneLine(element.getAttribute(attribute)), 40);
    if (validity.valueMissing) return "is required";
    if (validity.typeMismatch) {
      if (type === "email") return "is not a valid email address";
      return type === "url" ? "is not a valid URL" : "is not valid";
    }
    if (validity.tooShort) {
      const least = declared("minlength");
      return /^\d+$/.test(least) ? `is too short (at least ${least} characters)` : "is too short";
    }
    if (validity.tooLong) return "is too long";
    if (validity.rangeUnderflow) {
      const least = declared("min");
      return least ? `is below the minimum (min ${least})` : "is below the minimum";
    }
    if (validity.rangeOverflow) {
      const most = declared("max");
      return most ? `is above the maximum (max ${most})` : "is above the maximum";
    }
    if (validity.stepMismatch) return "does not match the allowed step";
    if (validity.patternMismatch) return "does not match the required format";
    if (validity.badInput) return `is not a valid ${type || "value"}`;
    if (validity.customError) return shared.bounded(semantics.oneLine(el.validationMessage), semantics.ERROR_MAX);
    return "";
  }

  // ---- identity records and the stale lookup (ADR-0198 decision 28) ----
  //
  // Every routine here is value-free: names come from declaredLabel or plainText, never from a
  // field's value, and walks cross open shadow roots through composedParent. What a record holds
  // never leaves the page.

  // The document's own address without its fragment, as links are compared, and its origin.
  function documentBase(): { href: string; self: string; origin: string } {
    const own = new URL(location.href);
    own.hash = "";
    return { href: location.href, self: own.href, origin: own.origin };
  }

  // The address a link points to without its fragment, or null when it cannot name a row: not
  // http or https, another origin, the site root, or the document itself.
  function linkAddress(link: Element, base: { href: string; self: string; origin: string }): string | null {
    let url: URL;
    try {
      url = new URL(link.getAttribute("href") ?? "", base.href);
    } catch {
      return null;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.origin !== base.origin || url.pathname === "/") return null;
    url.hash = "";
    return url.href === base.self ? null : url.href;
  }

  // The links in a row's composed subtree, in document order, at most `maximum` of them. The
  // search stops after ITEM_VISIT_MAX nodes.
  function linksWithin(item: Element, maximum: number): Element[] {
    const links: Element[] = [];
    const stack = semantics.composedChildren(item).slice().reverse();
    for (let visits = 0; stack.length && links.length < maximum && visits < ITEM_VISIT_MAX; visits += 1) {
      const node = stack.pop()!;
      if (node.nodeType !== 1) continue;
      const el = node as Element;
      if (isLink(el)) links.push(el);
      stack.push(...semantics.composedChildren(el).slice().reverse());
    }
    return links;
  }

  // Where each usable link address occurs in the document: the set of rows that hold it, with
  // OUTSIDE_ROW standing for an occurrence in no row. Built once per read. Null when the document
  // holds more than LINK_INDEX_MAX links, so no row has a link of its own in that read.
  function linkIndex(view: ObservationView): Map<string, Set<Element | symbol>> | null {
    if (view.links !== undefined) return view.links;
    const links = semantics.queryAll("a[href]");
    if (links.length > LINK_INDEX_MAX) {
      view.links = null;
      return null;
    }
    const base = documentBase();
    const index = new Map<string, Set<Element | symbol>>();
    for (const link of links) {
      const address = linkAddress(link, base);
      if (!address) continue;
      let holders = index.get(address);
      if (!holders) {
        holders = new Set();
        index.set(address, holders);
      }
      holders.add(itemOf(link) ?? OUTSIDE_ROW);
    }
    view.links = index;
    return index;
  }

  // The address of the first of a row's first links that occurs in this row and nowhere else on
  // the page: the row's own link, which a now-playing bar or a sidebar copy can never be. Null
  // when the row has none.
  function ownLink(item: Element, view: ObservationView): string | null {
    const index = linkIndex(view);
    if (!index) return null;
    const base = documentBase();
    for (const link of linksWithin(item, OWN_LINK_TRIES)) {
      const address = linkAddress(link, base);
      const holders = address ? index.get(address) : undefined;
      if (holders && holders.size === 1 && holders.has(item)) return address;
    }
    return null;
  }

  // How many rows of the document carry each declared label, counted once per read. Null when the
  // document holds more than ITEM_COUNT_MAX rows, so no label counts as unique in that read.
  function itemLabelCounts(view: ObservationView): Map<string, number> | null {
    if (view.itemCounts !== undefined) return view.itemCounts;
    const counts = new Map<string, number>();
    let rows = 0;
    for (const node of semantics.queryAll(ITEM_SELECTOR)) {
      if (!isItem(node)) continue;
      rows += 1;
      if (rows > ITEM_COUNT_MAX) {
        view.itemCounts = null;
        return null;
      }
      const label = labelOf(node, view.labels);
      if (label.declared && label.text) counts.set(label.text, (counts.get(label.text) ?? 0) + 1);
    }
    view.itemCounts = counts;
    return counts;
  }

  // Whether exactly one row of the document carries this declared label.
  function labelIsUnique(text: string, view: ObservationView): boolean {
    return itemLabelCounts(view)?.get(text) === 1;
  }

  // The controls inside a row, in document order, each with its role and name, read once per row
  // per read. The search stops after ITEM_VISIT_MAX nodes.
  function controlsWithin(item: Element, view: ObservationView): RowControl[] {
    const cached = view.controls.get(item);
    if (cached) return cached;
    const found: RowControl[] = [];
    const stack = semantics.composedChildren(item).slice().reverse();
    for (let visits = 0; stack.length && visits < ITEM_VISIT_MAX; visits += 1) {
      const node = stack.pop()!;
      if (node.nodeType !== 1) continue;
      const el = node as Element;
      if (semantics.isActionableElement(el) && !semantics.isHiddenInput(el)) {
        found.push({ element: el, role: semantics.roleFor(el), name: semantics.accessibleName(el) });
      }
      stack.push(...semantics.composedChildren(el).slice().reverse());
    }
    view.controls.set(item, found);
    return found;
  }

  // Where an element sits on the page: the key of the nearest landmark, region, tab panel or
  // dialog around it, and whether any dialog holds it.
  function placeOf(element: Element): { regionKey: string; inDialog: boolean } {
    let regionKey: string | null = null;
    let inDialog = false;
    for (let node: Node | null = semantics.composedParent(element); node; node = semantics.composedParent(node)) {
      if (node.nodeType !== 1) continue;
      const el = node as Element;
      if (semantics.landmarkRole(el) === "dialog") inDialog = true;
      if (regionKey === null && (bordersRegion(el) || semantics.explicitRole(el) === "tabpanel")) {
        regionKey = `${semantics.roleFor(el)}\n${declaredLabel(el) ?? ""}`;
      }
    }
    return { regionKey: regionKey ?? "", inDialog };
  }

  // The view an agent saw a control in: the document's address without its fragment, its title
  // and the region around the control. Compared only inside the page.
  function viewKey(regionKey: string): string {
    return `${location.href.split("#")[0]}\n${document.title}\n${regionKey}`;
  }

  // What the page remembers about a control so it can later say whether a node is the same
  // control: its role, exact name and credential class, where it sat (the label of its row, else
  // its group, else its region), the row's kind and declared name, whether that name was unique
  // among rows when no link was recorded, the row's own link, the view, whether a dialog held
  // it, and its place among the row's controls of the same role and name. A credential-class control
  // records no place, because it is never followed or named as a replacement.
  function identityOf(element: Element, view: ObservationView, role: string, name: string): IdentityRecord {
    const credential = semantics.credentialClass(element);
    const place = placeOf(element);
    const record: IdentityRecord = {
      role,
      name,
      credential,
      context: "",
      itemKind: null,
      itemDeclared: null,
      itemUnique: false,
      anchor: null,
      view: viewKey(place.regionKey),
      inDialog: place.inDialog,
      nth: null,
      count: null
    };
    if (credential) return record;
    const item = itemOf(element);
    record.context = contextWithin(element, item, view.labels);
    if (!item) return record;
    record.itemKind = itemKindOf(item);
    const label = labelOf(item, view.labels);
    if (label.declared && label.text) record.itemDeclared = label.text;
    record.anchor = ownLink(item, view);
    if (record.anchor === null && record.itemDeclared !== null) record.itemUnique = labelIsUnique(record.itemDeclared, view);
    const same = controlsWithin(item, view).filter((control) => control.role === role && control.name === name);
    const position = same.findIndex((control) => control.element === element);
    if (position >= 0) {
      record.nth = position + 1;
      record.count = same.length;
    }
    return record;
  }

  // What kind of row an item is: the role the page gave it, else its tag.
  function itemKindOf(item: Element): string {
    return semantics.explicitRole(item) || semantics.tagOf(item);
  }

  // The node the page proves is the control a record describes, or null (ADR-0198 decision 17).
  // The proof is one conjunction. The record has the row's own link, the row's declared name and
  // the control's place in the row, and is no credential-class control and no control in a
  // dialog. In a fresh index of links, that link lies in exactly one row and nowhere outside it.
  // That row has the recorded kind and declared name. The row holds as many controls of the
  // recorded role and exact name as before, and the one at the recorded position is a control no
  // locator names yet, outside every dialog, in an unchanged view. Position alone is never
  // proof: it only picks among the controls of a row the link and the name have already proved.
  function proveSame(record: IdentityRecord | null, view: ObservationView): Element | null {
    if (!record || record.credential || record.inDialog) return null;
    if (record.anchor === null || record.itemDeclared === null || record.itemKind === null || record.nth === null) return null;
    const holders = linkIndex(view)?.get(record.anchor);
    if (!holders || holders.size !== 1) return null;
    const [item] = holders;
    if (item === OUTSIDE_ROW || typeof item === "symbol" || itemKindOf(item as Element) !== record.itemKind) return null;
    const row = item as Element;
    const label = labelOf(row, view.labels);
    if (!label.declared || label.text !== record.itemDeclared) return null;
    const same = controlsWithin(row, view).filter((control) => control.role === record.role && control.name === record.name);
    if (same.length !== record.count) return null;
    const element = same[record.nth - 1].element;
    if (reverse.has(element) || semantics.credentialClass(element)) return null;
    const place = placeOf(element);
    return !place.inDialog && viewKey(place.regionKey) === record.view ? element : null;
  }

  // Point a locator whose node left the document at the node that is its control, when the page
  // proves it, and refresh the record from the node. Null when it does not.
  function follow(locator: string, entry: LocatorEntry): Element | null {
    const view = observationView();
    const element = proveSame(entry.record, view);
    if (!element) return null;
    repoint(locator, entry, element);
    entry.record = identityOf(element, view, entry.record!.role, entry.record!.name);
    return element;
  }

  // The locator a node takes back when it is the control of a gone locator, else undefined. The
  // proof of every gone locator is made once per read, oldest first, and a node is taken by the
  // oldest locator that proves it.
  function readopt(element: Element, view: ObservationView): string | undefined {
    if (view.followed === undefined) {
      view.followed = new Map();
      for (const [locator, entry] of locators) {
        if (!entry.gone && entry.element?.isConnected) continue;
        const proven = proveSame(entry.record, view);
        if (proven && !view.followed.has(proven)) view.followed.set(proven, locator);
      }
    }
    const locator = view.followed.get(element);
    const entry = locator ? locators.get(locator) : undefined;
    if (!entry || (!entry.gone && entry.element?.isConnected)) return undefined;
    repoint(locator!, entry, element);
    return locator;
  }

  // Whether a connected element no longer sits in the row its record describes: the row lost the
  // recorded link, or its declared name changed. A list that recycles its nodes for other rows
  // does this, and acting on such a node would act on another row. A record with neither a link
  // nor a declared row name says nothing about the row.
  function recycled(entry: LocatorEntry): boolean {
    const record = entry.record;
    if (!record || (record.anchor === null && record.itemDeclared === null)) return false;
    if (!entry.element) return true;
    const item = itemOf(entry.element);
    if (!item) return true;
    if (record.itemDeclared !== null) {
      const label = itemLabel(item);
      if (!label.declared || label.text !== record.itemDeclared) return true;
    }
    if (record.anchor !== null) {
      const base = documentBase();
      return !linksWithin(item, OWN_LINK_TRIES).some((link) => linkAddress(link, base) === record.anchor);
    }
    return false;
  }

  // Whether a node is the control a record describes, by one conjunction: its context equals the
  // recorded one, the view and the dialog are unchanged, and the row proves itself. A row proves
  // itself by its own link when the record has one, else by its declared name when that was
  // unique when recorded and is unique now. A control that sat in no row, or in a row with
  // neither proof, is never the same control: a name alone is not proof. Position is never part
  // of the test. The caller has already matched role, name and class.
  function matchesRecord(record: IdentityRecord, element: Element, view: ObservationView): boolean {
    if (record.credential) return false;
    const place = placeOf(element);
    if (place.inDialog !== record.inDialog || viewKey(place.regionKey) !== record.view) return false;
    const item = itemOf(element);
    if (contextWithin(element, item, view.labels) !== record.context) return false;
    if (record.anchor !== null) return item !== null && ownLink(item, view) === record.anchor;
    if (!item || record.itemDeclared === null || !record.itemUnique) return false;
    const label = labelOf(item, view.labels);
    return label.declared && label.text === record.itemDeclared && labelIsUnique(label.text, view);
  }

  // Look in this document for the control a record describes, in the failing call itself: no
  // painting, no effect, at most STALE_LOOKUP_MS of work. Counts the connected controls with the
  // same role, exact name and credential class (`matched`, up to STALE_MATCH_MAX), how many of
  // them are the same control by the conjunction (`same_count`), and names up to
  // STALE_CANDIDATES_MAX of them, the same ones first and then in document order, each with a
  // fresh locator, its context, and its nth when its context repeats. `truncated` says a cap or
  // the time limit cut the lookup short.
  function staleLookup(record: IdentityRecord): Record<string, unknown> {
    const started = performance.now();
    const late = () => performance.now() - started > STALE_LOOKUP_MS;
    const view = observationView();
    const pool = semantics.candidates("controls");
    let truncated = pool.length > STALE_SCAN_MAX;
    const matches: Element[] = [];
    for (const element of pool.slice(0, STALE_SCAN_MAX)) {
      if (late()) {
        truncated = true;
        break;
      }
      if (!element.isConnected || semantics.roleFor(element) !== record.role) continue;
      if (semantics.credentialClass(element) !== record.credential || semantics.accessibleName(element) !== record.name) continue;
      if (matches.length === STALE_MATCH_MAX) {
        truncated = true;
        break;
      }
      matches.push(element);
    }
    const described: DescribedControl[] = [];
    const same: boolean[] = [];
    for (const element of matches) {
      if (late()) {
        truncated = true;
        break;
      }
      described.push(describeControl(element, view));
      same.push(matchesRecord(record, element, view));
    }
    const counted = matches.slice(0, described.length);
    annotateRepeats(described, counted);
    // A candidate says where it sits even when it is the only one left, because the agent picks
    // among candidates by their rows.
    described.forEach((entry, index) => {
      if (entry.credential_class || entry.context) return;
      const context = contextOf(counted[index], view.labels);
      if (context && context !== entry.group) entry.context = context;
    });
    const order = counted.map((_, index) => index).sort((a, b) => Number(same[b]) - Number(same[a]) || a - b);
    return {
      matched: matches.length,
      same_count: same.filter(Boolean).length,
      truncated,
      candidates: order.slice(0, STALE_CANDIDATES_MAX).map((index) => ({
        target: { locator: locatorFor(counted[index], view, described[index].role, described[index].name), ...described[index] },
        same: same[index]
      }))
    };
  }

  world.onDispose(() => {
    locators.clear();
    liveCount = 0;
    goneCount = 0;
  });

  return Object.freeze({
    observationView,
    observation,
    describeControl,
    outwardValue,
    selectPlaceholder,
    selectChoiceList,
    selectChoices,
    choiceEntry,
    optionDisabled,
    controlGroup,
    annotateRepeats,
    releaseGoneLocators,
    resolve,
    heldElement,
    presentedElement,
    removedElementError,
    actionSubject
  });
}
