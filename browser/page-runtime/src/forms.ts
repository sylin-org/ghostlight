// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- form validation, native/controlled editing, text input, uploads, and fill retention.
//
// Everything here is a closure binding: the page cannot see, call, or replace it. Parameterized
// by the closed problem and route vocabularies owned by content.ts.

import { AssetError, ERROR_CODES } from "./errors";
import { shared, type ActionSubject, type WorldCallContext } from "./shared";
import type { ElementLike, SemanticsApi } from "./semantics";
import type { ChoiceEntry, IdentityApi, OptionGroupListing } from "./identity";
import {
  beforeTextFor,
  expectedFor,
  expectedValueFor,
  fillCombobox,
  hasPopupCapability,
  isComboboxWidget
} from "./widgets";

export interface FieldProblemsVocab {
  readonly optionMissing: string;
  readonly optionAmbiguous: string;
  readonly optionDisabled: string;
  readonly multipleValues: string;
  readonly notBoolean: string;
  readonly format: string;
  readonly wrongTool: string;
  readonly reverted: string;
}

export interface WrongToolRoutesVocab {
  readonly file: string;
  readonly button: string;
  readonly widget: string;
}

export interface FillFieldSpec {
  locator: string;
  value: unknown;
  credential_class?: boolean;
}

export interface PrepareFillSpec {
  fields: FillFieldSpec[];
  allow_credentials?: boolean;
  submit_locator?: string | null;
  settle_ms?: number;
  visual_settle?: boolean;
}

export interface VerifyFillRetainedSpec {
  fields: FillFieldSpec[];
  allow_credentials?: boolean;
  stable_ms?: number;
  poll_ms?: number;
  limit_ms: number;
}

export interface FilePayload {
  name: string;
  media_type: string;
  data: string;
  size: number;
}

export interface FormsDeps {
  readonly semantics: SemanticsApi;
  readonly identity: IdentityApi;
  readonly FIELD_PROBLEMS: FieldProblemsVocab;
  readonly WRONG_TOOL_ROUTES: WrongToolRoutesVocab;
}

interface FieldProblemRecord {
  problem: string;
  field?: number;
  route?: string;
  type?: string;
  expected?: string;
  limits?: Record<string, string>;
  options?: Array<ChoiceEntry | OptionGroupListing>;
  options_total?: number;
  containing?: string[];
  group?: string;
  value_index?: number;
  now?: string | string[];
}

interface ResolvedChoice {
  normalized: boolean;
  element: Element;
  apply(): void;
  holds(): boolean;
  reading(): string;
  picked?(): { label: string; group: string } | undefined;
}

interface FillStandingEntry {
  index: number;
  element: Element;
  choice?: ResolvedChoice;
  state: "held" | "reformatted" | "changed";
  reacted?: boolean;
}

export interface FormsApi {
  inputSubject(field: Pick<FillFieldSpec, "locator" | "credential_class">, ctx?: WorldCallContext): Element;
  clearText(element: Element, allowCredentials?: boolean): { cleared: boolean; subject: ActionSubject };
  prepareBrowserText(element: Element, allowCredentials: boolean | undefined, ctx: WorldCallContext): { subject: ActionSubject };
  verifyBrowserTextFocus(element: Element | null, allowCredentials?: boolean): { focused: boolean };
  typeText(element: Element, text: string, clearFirst: boolean, allowCredentials: boolean | undefined, ctx?: WorldCallContext): { typed: boolean; subject: ActionSubject };
  validateFillElement(element: Element, value: unknown, allowCredentials?: boolean): ResolvedChoice | null;
  prepareFill(spec: PrepareFillSpec, ctx?: WorldCallContext): { elements: Element[]; submitElement: Element | null; fieldKinds: Array<"browser_text" | "local"> };
  prepareStableFill(spec: PrepareFillSpec, ctx: WorldCallContext): Promise<{ elements: Element[]; submitElement: Element | null; fieldKinds: Array<"browser_text" | "local"> }>;
  verifyFillRetained(spec: VerifyFillRetainedSpec, ctx: WorldCallContext): Promise<{ retained: boolean; fields: Array<Record<string, unknown>> }>;
  isTextual(element: Element): boolean;
  fillLocalElement(element: Element, value: unknown, allowCredentials?: boolean, ctx?: WorldCallContext): Promise<void>;
  requireActionable(element: Element, intent: string): Element;
  decodeFile(file: FilePayload): File;
  requireUploadTarget(element: Element): HTMLInputElement;
  uploadFiles(element: Element, files: FilePayload[]): { uploaded_count: number; uploaded_bytes: number };
}

export function createForms({ semantics, identity, FIELD_PROBLEMS, WRONG_TOOL_ROUTES }: FormsDeps): FormsApi {
  // The problems that make a fill refuse with the option code; any other refuses as not fillable.
  const OPTION_PROBLEMS = new Set([FIELD_PROBLEMS.optionMissing, FIELD_PROBLEMS.optionAmbiguous, FIELD_PROBLEMS.optionDisabled]);
  // What a refusal says when the service cannot read its detail. The prefix follows the code, so
  // a service that predates the detail reads the failure the same way. A lone problem adds its
  // own words after the prefix.
  const OPTION_MESSAGE = "select option not found";
  const NOT_FILLABLE_MESSAGE = "target is not fillable";
  const PROBLEM_WORDS: Record<string, string> = Object.freeze({
    [FIELD_PROBLEMS.optionAmbiguous]: "option is ambiguous",
    [FIELD_PROBLEMS.optionDisabled]: "option is disabled",
    [FIELD_PROBLEMS.multipleValues]: "takes one value, not a list",
    [FIELD_PROBLEMS.notBoolean]: "takes true or false"
  });
  // The shape each typed input takes, as a refusal tells the agent. The browser sanitizes any other
  // shape to an empty value, or to its default, so a fill checks the value against a detached
  // input of the same type before it edits anything.
  const TYPED_FORMATS: Record<string, string> = Object.freeze({
    date: "YYYY-MM-DD",
    time: "HH:MM",
    "datetime-local": "YYYY-MM-DDTHH:MM",
    month: "YYYY-MM",
    week: "YYYY-Www",
    number: "a number",
    range: "a number",
    color: "#rrggbb"
  });
  // The attributes a typed input's check and its refusal carry, because they bound the value.
  const TYPED_LIMIT_ATTRIBUTES = ["min", "max", "step"];
  // The bounds and step a range input applies when the page declares none. A range always clamps
  // to its bounds and snaps to its step, so its refusal always reports the ones in force.
  const RANGE_DEFAULT_LIMITS = Object.freeze({ min: 0, max: 100, step: 1 });
  // The step keyword that lets a range take any number inside its bounds.
  const RANGE_FREE_STEP = "any";
  // The input types that are buttons, which a click presses and a fill never sets.
  const BUTTON_INPUT_TYPES = new Set(["submit", "button", "reset", "image"]);
  // The roles of a page widget that is not a form control. A fill cannot choose in one.
  const WIDGET_ROLES = new Set(["combobox", "listbox"]);
  // How a fill value matched a choice when it was not the exact text, value or label.
  const MATCH_NORMALIZED = "normalized";
  // The words a checkbox or radio takes besides the booleans, compared without case.
  const BOOLEAN_WORDS = new Map<string, boolean>([
    ["true", true], ["yes", true], ["on", true], ["1", true], ["checked", true],
    ["false", false], ["no", false], ["off", false], ["0", false], ["unchecked", false]
  ]);
  // How many options that contain the refused value a refusal lists when the select is long.
  const CONTAINING_MAX = 8;
  // Input types whose retained value a fill reads back whether or not it matches what was given.
  const ECHOED_INPUT_TYPES = new Set(["date", "time", "datetime-local", "month", "week", "number", "range", "color"]);
  // What an input mask adds or moves without changing what was typed: white space, brackets, hyphens
  // and slashes. A point or a comma stays significant, so 10.5 never matches 105.
  const FORMATTING_CHARACTERS = /[\s()\-/]/g;
  // The largest serialized detail a refusal carries. Options go first when it is over.
  const PROBLEM_DETAIL_MAX = 4096;

  const FILL_STABLE_MS = 750;
  const FILL_RECHECK_MS = 50;
  const FILL_RETAINED_STABLE_MS = 250;
  const FILL_RETAINED_POLL_MS = 25;
  const FILL_SETTLE_POLL_MS = 50;

  function setNativeValue(element: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(element, value); else element.value = value;
  }

  function setNativeChecked(element: HTMLInputElement, value: boolean): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked")?.set;
    if (setter) setter.call(element, value); else element.checked = value;
  }

  function requireActionable(element: Element, intent: string): Element {
    if (!element.isConnected) throw identity.removedElementError(element);
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === "none" || element.getAttribute("aria-hidden") === "true" || style.visibility === "hidden" || Number(style.opacity) === 0 || rect.width <= 0 || rect.height <= 0) {
      // Naming the exact predicate is the difference between a dead end and a decision: the
      // driver can scroll, reopen, or report instead of guessing what "not visible" meant.
      const reason =
        style.display === "none" ? "display:none"
        : element.getAttribute("aria-hidden") === "true" ? "aria-hidden"
        : style.visibility === "hidden" ? "visibility:hidden"
        : Number(style.opacity) === 0 ? "opacity:0"
        : "zero-size";
      throw new AssetError(ERROR_CODES.notVisible, `target is not visible for ${intent} (${reason})`);
    }
    if (semantics.isDisabled(element) || semantics.closestAcrossBoundaries(element, "[inert]")) {
      throw new AssetError(ERROR_CODES.disabled, `target is disabled for ${intent}`);
    }
    if (["fill", "type"].includes(intent) && ((element as ElementLike).readOnly || element.getAttribute("aria-readonly") === "true")) {
      throw new AssetError(ERROR_CODES.readOnly, `target is read-only for ${intent}`);
    }
    return element;
  }

  function clearText(element: Element, allowCredentials = false): { cleared: boolean; subject: ActionSubject } {
    const result = typeText(element, "", true, allowCredentials);
    return { cleared: true, subject: result.subject };
  }

  function validateTextEditElement(element: Element | null, allowCredentials = false): asserts element is Element {
    if (!element) throw new AssetError(ERROR_CODES.noFocusedControl, "no editable control is focused");
    requireActionable(element, "type");
    if (semantics.credentialClass(element) && allowCredentials !== true) throw semantics.credentialAuthorizationError(element);
    if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || (element as HTMLElement).isContentEditable)) {
      throw new AssetError(ERROR_CODES.notEditable, "target is not text-editable");
    }
    if (element instanceof HTMLInputElement && !semantics.TEXT_INPUT_TYPES.has(element.type)) {
      throw new AssetError(ERROR_CODES.notEditable, "target is not text-editable");
    }
  }

  function prepareBrowserText(element: Element, allowCredentials: boolean | undefined, ctx: WorldCallContext): { subject: ActionSubject } {
    validateTextEditElement(element, allowCredentials);
    const subject = identity.actionSubject(element, ctx);
    element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    (element as HTMLElement).focus({ preventScroll: true });
    verifyBrowserTextFocus(element, allowCredentials);
    return { subject };
  }

  function verifyBrowserTextFocus(element: Element | null, allowCredentials = false): { focused: boolean } {
    validateTextEditElement(element, allowCredentials);
    if (semantics.deepestActiveElement() !== element) throw new AssetError(ERROR_CODES.focusLost, "target did not retain browser input focus");
    return { focused: true };
  }

  function prepareTextEdit(
    element: Element,
    clearFirst: boolean,
    allowCredentials: boolean | undefined,
    ctx?: WorldCallContext
  ): { subject: ActionSubject } {
    validateTextEditElement(element, allowCredentials);
    const subject = identity.actionSubject(element, ctx);
    element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    (element as HTMLElement).focus({ preventScroll: true });
    validateTextEditElement(element, allowCredentials);
    if (semantics.deepestActiveElement() !== element) throw new AssetError(ERROR_CODES.focusLost, "target did not retain input focus");
    if (clearFirst) {
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) element.select();
      else {
        const root = element.getRootNode() as { getSelection?: () => Selection | null };
        const selection = root.getSelection?.() ?? document.getSelection();
        if (!selection) throw new AssetError(ERROR_CODES.pageException, "editable target has no selection");
        const range = document.createRange();
        range.selectNodeContents(element);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }
    validateTextEditElement(element, allowCredentials);
    if (semantics.deepestActiveElement() !== element) throw new AssetError(ERROR_CODES.focusLost, "target did not retain input focus");
    return { subject };
  }

  function typeText(
    element: Element,
    text: string,
    clearFirst: boolean,
    allowCredentials: boolean | undefined,
    ctx?: WorldCallContext
  ): { typed: boolean; subject: ActionSubject } {
    const prepared = prepareTextEdit(element, clearFirst, allowCredentials, ctx);
    if (!text && !clearFirst) return { typed: true, subject: prepared.subject };
    if (!text && clearFirst && !((element as HTMLInputElement).value ?? element.textContent)) return { typed: true, subject: prepared.subject };
    if (!document.execCommand(text ? "insertText" : "delete", false, text)) {
      throw new AssetError(ERROR_CODES.pageException, "browser could not type into editable target");
    }
    return { typed: true, subject: prepared.subject };
  }

  function normalizedChoice(value: unknown): string {
    return semantics.oneLine(String(value).normalize("NFC")).toLowerCase();
  }

  // The entries a fill value names, each entry holding the strings it answers to. Tier one is
  // exact on any of them. Only when tier one finds none does tier two compare both sides after
  // NFC, trimming, white space collapse and case folding. Never a prefix, a substring or the
  // closest. An empty value names nothing here: callers that give it a meaning handle it first.
  function matchEntries<T extends { keys: string[] }>(
    entries: T[],
    value: string
  ): { hits: T[]; tier: "exact" | "normalized" } {
    if (value === "") return { hits: [], tier: "exact" };
    const exact = entries.filter((entry) => entry.keys.includes(value));
    if (exact.length) return { hits: exact, tier: "exact" };
    const needle = normalizedChoice(value);
    if (!needle) return { hits: [], tier: MATCH_NORMALIZED };
    return { hits: entries.filter((entry) => entry.keys.some((key) => normalizedChoice(key) === needle)), tier: MATCH_NORMALIZED };
  }

  // Whether a fill value is a boolean or one of the closed words for one. Undefined otherwise.
  function booleanOf(value: unknown): boolean | undefined {
    return typeof value === "boolean" ? value : BOOLEAN_WORDS.get(String(value).toLowerCase());
  }

  function isMultipleSelect(element: Element): boolean {
    return element instanceof HTMLSelectElement && (element.multiple === true || element.getAttribute("multiple") !== null);
  }

  // What an option answers to: its value, its text and its label.
  function selectKeys(option: HTMLOptionElement): string[] {
    const label = typeof option.label === "string" ? option.label : "";
    return [String(option.value ?? ""), String(option.text ?? ""), label].filter((key) => key !== "");
  }

  // The enabled options whose text contains the refused value, for a select too long to list.
  function optionsContaining(select: HTMLSelectElement, value: string): string[] {
    const needle = normalizedChoice(value);
    if (!needle) return [];
    return identity.selectChoiceList(select)
      .filter((choice) => !choice.disabled && normalizedChoice(choice.text).includes(needle))
      .slice(0, CONTAINING_MAX)
      .map((choice) => shared.bounded(choice.text, semantics.OPTION_TEXT_MAX));
  }

  // Why a select cannot take a value, in a form that lists what would work. The refused value is
  // never echoed back, and a credential-class select lists nothing.
  function selectProblem(
    select: HTMLSelectElement,
    kind: string,
    value: string,
    hits: Array<{ option: HTMLOptionElement }> = []
  ): FieldProblemRecord {
    const problem: FieldProblemRecord = { problem: kind };
    if (semantics.credentialClass(select) || kind === FIELD_PROBLEMS.optionDisabled) return problem;
    if (kind === FIELD_PROBLEMS.optionAmbiguous) {
      const choices = identity.selectChoiceList(select);
      problem.options = hits.map((hit) => {
        const matched = choices.find((choice) => choice.option === hit.option)!;
        return identity.choiceEntry(matched, true);
      });
      return problem;
    }
    const listed = identity.selectChoices(select, "item");
    problem.options = listed.options;
    if (listed.optionsTotal) {
      problem.options_total = listed.optionsTotal;
      const containing = optionsContaining(select, value);
      if (containing.length) problem.containing = containing;
    }
    return problem;
  }

  // The option one string names in a select, or the problem that says why none. An empty string
  // names the empty placeholder and no other text does.
  function resolveOption(
    select: HTMLSelectElement,
    value: string
  ): { option: HTMLOptionElement; normalized?: boolean; problem?: undefined } | { problem: FieldProblemRecord; option?: undefined } {
    const placeholder = identity.selectPlaceholder(select);
    if (value === "") {
      if (!placeholder) return { problem: selectProblem(select, FIELD_PROBLEMS.optionMissing, value) };
      return identity.optionDisabled(placeholder) ? { problem: selectProblem(select, FIELD_PROBLEMS.optionDisabled, value) } : { option: placeholder };
    }
    const entries = Array.from(select.options ?? [])
      .filter((option) => option !== placeholder)
      .map((option) => ({ option, keys: selectKeys(option) }));
    const { hits, tier } = matchEntries(entries, value);
    if (hits.length > 1) return { problem: selectProblem(select, FIELD_PROBLEMS.optionAmbiguous, value, hits) };
    if (!hits.length) return { problem: selectProblem(select, FIELD_PROBLEMS.optionMissing, value) };
    if (identity.optionDisabled(hits[0].option)) return { problem: selectProblem(select, FIELD_PROBLEMS.optionDisabled, value) };
    return { option: hits[0].option, normalized: tier === MATCH_NORMALIZED };
  }

  type ChoiceResolution = ResolvedChoice | { problem: FieldProblemRecord };

  // What a fill value does to a select: the set of options it names, exactly. A single select
  // takes one string, a multiple select an array of them or one string for just that option.
  function resolveSelect(select: HTMLSelectElement, value: unknown): ChoiceResolution {
    const multiple = isMultipleSelect(select);
    const listed = Array.isArray(value);
    const chosen: HTMLOptionElement[] = [];
    let normalized = false;
    const items = listed ? value : [value];
    for (const [index, item] of items.entries()) {
      const found = resolveOption(select, String(item));
      if (found.problem) return { problem: listed ? { ...found.problem, value_index: index } : found.problem };
      chosen.push(found.option);
      normalized = normalized || found.normalized === true;
    }
    const wanted = new Set(chosen);
    const placeholder = identity.selectPlaceholder(select);
    const cleared = chosen.length === 1 && chosen[0] === placeholder;
    const holds = (): boolean => {
      const held = Array.from(select.selectedOptions ?? []);
      return held.length === wanted.size && held.every((option) => wanted.has(option));
    };
    return {
      normalized,
      element: select,
      apply() {
        if (multiple) for (const option of Array.from(select.options)) option.selected = wanted.has(option);
        else chosen[0].selected = true;
      },
      holds,
      reading() {
        if (cleared && holds()) return "";
        const texts = Array.from(select.selectedOptions ?? []).map((option) => semantics.oneLine(option.text));
        return shared.bounded(texts.join(", "), semantics.VALUE_MAX);
      }
    };
  }

  // What a fill value does to a checkbox: it sets the box, never toggles it.
  function resolveCheckbox(box: HTMLInputElement, value: unknown): ChoiceResolution {
    const wanted = booleanOf(value);
    if (wanted === undefined) return { problem: { problem: FIELD_PROBLEMS.notBoolean } };
    return {
      normalized: false,
      element: box,
      apply() { setNativeChecked(box, wanted); },
      holds() { return box.checked === wanted; },
      reading() { return box.checked ? "checked" : "unchecked"; }
    };
  }

  // The radios that share this one's group: the same name, form owner and root.
  function radioGroup(radio: HTMLInputElement): HTMLInputElement[] {
    const name = radio.getAttribute("name");
    if (!name) return [radio];
    const owner = radio.form ?? null;
    const root = radio.getRootNode() as { querySelectorAll?: (selector: string) => Iterable<Element> };
    const members = Array.from(root.querySelectorAll?.("input") ?? [])
      .filter((member): member is HTMLInputElement =>
        semantics.inputType(member) === "radio" && member.getAttribute("name") === name && ((member as HTMLInputElement).form ?? null) === owner);
    return members.includes(radio) ? members : [radio, ...members];
  }

  // Why no radio of a group answers to a value: the group and the labels that would.
  function radioProblem(
    radio: HTMLInputElement,
    members: HTMLInputElement[],
    kind: string,
    hits: Array<{ element: HTMLInputElement }> = []
  ): FieldProblemRecord {
    const problem: FieldProblemRecord = { problem: kind };
    if (semantics.credentialClass(radio) || kind === FIELD_PROBLEMS.optionDisabled) return problem;
    const shown = (kind === FIELD_PROBLEMS.optionAmbiguous ? hits.map((hit) => hit.element) : members).slice(0, semantics.OPTIONS_MAX);
    problem.options = shown.map((member) => identity.choiceEntry({ text: semantics.oneLine(semantics.accessibleName(member)), value: "", disabled: semantics.isDisabled(member) }, false));
    if (kind === FIELD_PROBLEMS.optionMissing && members.length > semantics.OPTIONS_MAX) problem.options_total = members.length;
    const group = identity.controlGroup(radio);
    if (group) problem.group = group;
    return problem;
  }

  // What a fill value does to a radio. A JSON boolean applies to this radio. A string names the
  // radio of the group whose label it matches, and that radio is the one set, focused and told of
  // the change; a string that names none but is a boolean word applies to this radio.
  function resolveRadio(radio: HTMLInputElement, value: unknown): ChoiceResolution {
    let target = radio;
    let wanted: boolean | undefined = typeof value === "boolean" ? value : true;
    let normalized = false;
    if (typeof value !== "boolean") {
      const members = radioGroup(radio);
      const labelled = members.map((member) => ({ element: member, keys: [semantics.oneLine(semantics.accessibleName(member))].filter(Boolean) }));
      const { hits, tier } = matchEntries(labelled, String(value));
      if (hits.length > 1) return { problem: radioProblem(radio, members, FIELD_PROBLEMS.optionAmbiguous, hits) };
      if (hits.length === 1) {
        target = hits[0].element;
        normalized = tier === MATCH_NORMALIZED;
        if (semantics.isDisabled(target)) return { problem: radioProblem(radio, members, FIELD_PROBLEMS.optionDisabled) };
      } else {
        wanted = booleanOf(value);
        if (wanted === undefined) return { problem: radioProblem(radio, members, FIELD_PROBLEMS.optionMissing) };
      }
    }
    const finalWanted = Boolean(wanted);
    return {
      normalized,
      element: target,
      apply() { setNativeChecked(target, finalWanted); },
      holds() { return target.checked === finalWanted; },
      // What the addressed radio holds. A radio picked through a sibling's label is not the one
      // that changed, so its own reading never claims the sibling's label.
      reading() { return radio.checked ? "checked" : "unchecked"; },
      // The sibling picked in the addressed radio's place and the group, once the page holds it.
      picked() {
        if (target === radio || !target.checked) return undefined;
        return { label: shared.bounded(semantics.oneLine(semantics.accessibleName(target)), semantics.OPTION_TEXT_MAX), group: identity.controlGroup(radio) };
      }
    };
  }

  // What a fill value does to a native choice control, or null for a control that is not one.
  // One function backs the check before a fill, the fill itself and the check that the page kept
  // it, so they cannot disagree. A result with a `problem` changes nothing. Its `element` is the
  // control the fill changes: a sibling when a radio is picked by another radio's label.
  function resolveChoice(element: Element, value: unknown): ChoiceResolution | null {
    const kind = element instanceof HTMLSelectElement ? "select"
      : element instanceof HTMLInputElement && element.type === "checkbox" ? "checkbox"
      : element instanceof HTMLInputElement && element.type === "radio" ? "radio"
      : null;
    if (!kind) return null;
    if (Array.isArray(value) && !isMultipleSelect(element)) return { problem: { problem: FIELD_PROBLEMS.multipleValues } };
    if (kind === "select") return resolveSelect(element as HTMLSelectElement, value);
    return kind === "checkbox" ? resolveCheckbox(element as HTMLInputElement, value) : resolveRadio(element as HTMLInputElement, value);
  }

  // The control a fill is the wrong tool for, with the tool it is left to: a file input is
  // attached with an upload, a button or a submit, reset or image input is pressed with a click,
  // and a page widget with a combobox or listbox role that is not a form control is opened with a
  // click. The route comes from the element, never from the role the control reads as.
  function wrongToolProblem(element: Element): FieldProblemRecord | null {
    const tag = semantics.tagOf(element);
    const type = semantics.inputType(element);
    const refused = (route: string): FieldProblemRecord => ({ problem: FIELD_PROBLEMS.wrongTool, route });
    if (tag === "input" && type === "file") return refused(WRONG_TOOL_ROUTES.file);
    if (isComboboxWidget(element, semantics) && hasPopupCapability(element, semantics)) return null;
    const formControl = tag === "input" || tag === "textarea" || tag === "select" || (element as HTMLElement).isContentEditable;
    const role = semantics.explicitRole(element);
    if (!formControl && WIDGET_ROLES.has(role)) return refused(WRONG_TOOL_ROUTES.widget);
    if (tag === "button" || (tag === "input" && BUTTON_INPUT_TYPES.has(type))) return refused(WRONG_TOOL_ROUTES.button);
    return null;
  }

  // A number attribute of a range input, or the fallback when it is missing or not a number.
  function rangeAttribute(element: Element, name: string, fallback: number): number {
    const declared = element.getAttribute(name);
    const number = declared === null || declared.trim() === "" ? Number.NaN : Number(declared);
    return Number.isFinite(number) ? number : fallback;
  }

  // The bounds and step a range input applies, as the refusal reports them. A bound that is
  // missing or not a number is the default, a maximum below the minimum is the minimum, and a step
  // that is missing, not a number or not above zero is the default step. The keyword "any" is no
  // step at all: the browser clamps such a range to its bounds and never snaps it, so the limits
  // leave the step out.
  function rangeLimits(element: Element): Record<string, string> {
    const min = rangeAttribute(element, "min", RANGE_DEFAULT_LIMITS.min);
    const max = Math.max(min, rangeAttribute(element, "max", RANGE_DEFAULT_LIMITS.max));
    const limits: Record<string, string> = { min: String(min), max: String(max) };
    if (element.getAttribute("step")?.trim().toLowerCase() === RANGE_FREE_STEP) return limits;
    const declaredStep = rangeAttribute(element, "step", RANGE_DEFAULT_LIMITS.step);
    limits.step = String(declaredStep > 0 ? declaredStep : RANGE_DEFAULT_LIMITS.step);
    return limits;
  }

  // Whether the value a detached input kept is the value given. A color keeps its value in lower
  // case, and a range writes a number back in its own form, so those compare as the browser
  // reads them. Every other type must come back as given.
  function keptAsGiven(type: string, held: string, given: string): boolean {
    if (type === "color") return held.toLowerCase() === given.toLowerCase();
    if (type === "range") return given.trim() !== "" && Number(held) === Number(given);
    return held === given;
  }

  // Why a typed input cannot take a value, or null when it can. The browser sanitizes a value it
  // does not understand to an empty one (or to its default for a color or a range), so the value is
  // assigned to a detached input of the same type with the same bounds and read back. It must come
  // back as given and inside the declared range. A range also clamps to its bounds and snaps to
  // its step, so a value it moved is refused with the bounds and step in force. The refusal says
  // the shape and the limits, never the value.
  function typedProblem(element: Element, value: unknown): FieldProblemRecord | null {
    const type = semantics.inputType(element);
    const expected = TYPED_FORMATS[type];
    if (!expected) return null;
    const given = String(value);
    const limits: Record<string, string> = {};
    const probe = document.createElement("input");
    probe.setAttribute("type", type);
    for (const attribute of TYPED_LIMIT_ATTRIBUTES) {
      const declared = element.getAttribute(attribute);
      if (declared === null || declared === "") continue;
      probe.setAttribute(attribute, declared);
      limits[attribute] = shared.bounded(semantics.oneLine(declared), semantics.LIMIT_MAX);
    }
    setNativeValue(probe, given);
    const outside = probe.validity?.rangeUnderflow === true || probe.validity?.rangeOverflow === true;
    if (keptAsGiven(type, String(probe.value), given) && !outside) return null;
    const problem: FieldProblemRecord = { problem: FIELD_PROBLEMS.format, type, expected };
    const reported = type === "range" ? rangeLimits(element) : limits;
    if (Object.keys(reported).length) problem.limits = reported;
    return problem;
  }

  // How a fill value lands on a control: the choice it resolves to, or the problem that says why
  // it cannot. A control that is not a native choice has neither, unless a list was given to it.
  // Before an edit (`beforeEdit`) the control must also be one a fill is the right tool for, and a
  // typed input must be able to hold the value. After the edit neither is asked again, because the
  // page may have moved a bound since.
  function checkFillElement(
    element: Element,
    value: unknown,
    allowCredentials = false,
    beforeEdit = false
  ): { choice: ResolvedChoice | null; problem: FieldProblemRecord | null } {
    const wrongTool = beforeEdit ? wrongToolProblem(element) : null;
    if (wrongTool) return { choice: null, problem: wrongTool };
    requireActionable(element, "fill");
    if (semantics.credentialClass(element) && allowCredentials !== true) throw semantics.credentialAuthorizationError(element);
    if (!(element instanceof HTMLSelectElement || element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || (element as HTMLElement).isContentEditable || isComboboxWidget(element, semantics))) {
      throw new AssetError(ERROR_CODES.notFillable, NOT_FILLABLE_MESSAGE);
    }
    const resolved = resolveChoice(element, value);
    if (resolved && !("problem" in resolved) && resolved.element !== element) requireActionable(resolved.element, "fill");
    if (resolved) {
      return "problem" in resolved
        ? { choice: null, problem: resolved.problem }
        : { choice: resolved, problem: null };
    }
    if (Array.isArray(value)) return { choice: null, problem: { problem: FIELD_PROBLEMS.multipleValues } };
    return { choice: null, problem: beforeEdit ? typedProblem(element, value) : null };
  }

  // How many options a listing holds, option groups flattened.
  function listedOptionCount(options: Array<ChoiceEntry | OptionGroupListing>): number {
    return options.reduce<number>(
      (total, option) => total + (typeof option === "object" && option !== null && "options" in option ? listedOptionCount(option.options) : 1),
      0
    );
  }

  // The detail within its size cap: options go first, then the lists of near matches. A problem
  // that loses its options still says how many there were, so the service never reads a dropped
  // list as an empty select.
  function boundedDetail(problems: FieldProblemRecord[]): { problems: FieldProblemRecord[] } {
    const detail = { problems: problems.map((problem) => ({ ...problem })) };
    const fits = () => JSON.stringify(detail).length <= PROBLEM_DETAIL_MAX;
    for (const key of ["options", "containing"] as const) {
      if (fits()) break;
      for (const problem of detail.problems) {
        if (key === "options" && problem.options?.length && problem.options_total === undefined) {
          problem.options_total = listedOptionCount(problem.options);
        }
        delete problem[key];
      }
    }
    return detail;
  }

  // The refusal for one or more fields that cannot take their values. The detail is what the
  // service turns into a sentence: it never holds the value the caller gave.
  function fieldProblemsError(problems: FieldProblemRecord[], withDetail: boolean): AssetError {
    const options = problems.every((problem) => OPTION_PROBLEMS.has(problem.problem));
    let message = options ? OPTION_MESSAGE : NOT_FILLABLE_MESSAGE;
    const words = problems.length > 1 ? `${problems.length} fields refused` : PROBLEM_WORDS[problems[0].problem];
    if (words) message += ` (${words})`;
    return new AssetError(options ? ERROR_CODES.optionMissing : ERROR_CODES.notFillable, message, withDetail ? boundedDetail(problems) : undefined);
  }

  function validateFillElement(element: Element, value: unknown, allowCredentials = false): ResolvedChoice | null {
    const { choice, problem } = checkFillElement(element, value, allowCredentials, true);
    if (problem) throw fieldProblemsError([problem], false);
    return choice;
  }

  // An ordinary field in a mixed fill cannot borrow a sibling's credential assent.
  function inputSubject(field: Pick<FillFieldSpec, "locator" | "credential_class">, ctx?: WorldCallContext): Element {
    const element = identity.resolve(field.locator, ctx);
    if (field.credential_class !== undefined && field.credential_class !== semantics.credentialClass(element)) {
      throw new AssetError(ERROR_CODES.staleLocator, "the approved field changed", { stale: "removed" });
    }
    return element;
  }

  // This is a read-only plan. Every known invalid field and submit target must be found
  // before an earlier field can be edited, including when the worker is preparing several frames.
  // Every field whose value cannot be taken is reported together, with what would be accepted.
  function prepareFill(
    spec: PrepareFillSpec,
    ctx?: WorldCallContext
  ): { elements: Element[]; submitElement: Element | null; fieldKinds: Array<"browser_text" | "local"> } {
    const elements = spec.fields.map((field) => inputSubject(field, ctx));
    const problems: FieldProblemRecord[] = [];
    elements.forEach((element, index) => {
      const { problem } = checkFillElement(element, spec.fields[index].value, spec.allow_credentials, true);
      if (problem) problems.push({ field: index, ...problem });
    });
    if (problems.length) throw fieldProblemsError(problems, true);
    let submitElement: Element | null = null;
    if (spec.submit_locator) {
      submitElement = requireActionable(identity.resolve(spec.submit_locator, ctx), "activate");
      const owner = elements[0] ? semantics.formOwner(elements[0]) : null;
      if (!owner || semantics.formOwner(submitElement) !== owner) throw new AssetError(ERROR_CODES.submitOutsideForm, "submit control is not contained in the resolved form");
    }
    return { elements, submitElement, fieldKinds: elements.map((element) => isTextual(element) ? "browser_text" : "local") };
  }

  function fillControlValue(element: Element): unknown {
    if (element instanceof HTMLInputElement && ["checkbox", "radio"].includes(element.type)) return element.checked;
    if (isMultipleSelect(element)) return JSON.stringify(Array.from((element as HTMLSelectElement).selectedOptions ?? []).map((option) => option.value));
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return element.value;
    if ((element as HTMLElement).isContentEditable) return element.textContent ? ((element as HTMLElement).innerText ?? element.textContent) : "";
    return element.textContent ?? "";
  }

  function fillStateSignature(elements: Element[]): string {
    return JSON.stringify(elements.map((element) => fillControlValue(element)));
  }

  // What a text or typed control holds once the value is in. A native choice is checked by its
  // resolution instead.
  function expectedFillValue(element: Element, value: unknown): string {
    // A color input holds its value in lower case whatever case it was given in.
    if (semantics.inputType(element) === "color") return String(value).toLowerCase();
    // A range input writes a number back in its own form: 5.0 is held as 5.
    if (semantics.inputType(element) === "range" && String(value).trim() !== "" && Number.isFinite(Number(value))) return String(Number(value));
    // The textarea API and contenteditable innerText normalize both CRLF and lone CR to LF.
    return (element instanceof HTMLTextAreaElement || (element as HTMLElement).isContentEditable)
      ? String(value).replace(/\r\n?/g, "\n")
      : String(value);
  }

  // Whether the fill reads this control's value back: a choice or a typed control always, free
  // text only when the page changed its formatting.
  function echoedControl(element: Element): boolean {
    if (element instanceof HTMLSelectElement || isComboboxWidget(element, semantics)) return true;
    return element instanceof HTMLInputElement
      && (element.type === "checkbox" || element.type === "radio" || ECHOED_INPUT_TYPES.has(element.type));
  }

  function foldedFormat(value: unknown): string {
    return String(value).replace(FORMATTING_CHARACTERS, "").toLowerCase();
  }

  function comboboxObservedText(element: Element): string {
    const outward = identity.outwardValue(element)?.value;
    if (typeof outward === "string" && outward.trim()) return outward.trim();
    const raw = element.textContent?.trim();
    if (raw) return raw;
    return semantics.oneLine(semantics.plainText(element, semantics.VALUE_MAX).text);
  }

  // What the page holds in a filled control, in words that can be said. Undefined for a
  // credential-class control, which never shows what it holds.
  function heldNow(element: Element, choice?: ResolvedChoice): string | string[] | undefined {
    if (semantics.credentialClass(element)) return undefined;
    if (choice) return choice.reading();
    if (isComboboxWidget(element, semantics)) {
      const observed = comboboxObservedText(element);
      const expected = expectedFor(element);
      if (observed && (!expected || normalizedChoice(observed) === normalizedChoice(expected))) {
        return shared.bounded(observed, semantics.VALUE_MAX);
      }
      if (expected) return shared.bounded(expected, semantics.VALUE_MAX);
      return observed ? shared.bounded(observed, semantics.VALUE_MAX) : undefined;
    }
    return identity.outwardValue(element)?.value;
  }

  // How each filled field stands against what was given: held as given, held in another format
  // (text only, never a credential-class control), or changed by the page.
  function fillStanding(fields: FillFieldSpec[], allowCredentials = false): FillStandingEntry[] {
    return fields.map((field, index) => {
      const element = inputSubject(field);
      const { choice, problem } = checkFillElement(element, field.value, allowCredentials);
      if (problem) return { index, element, state: "changed", reacted: true };
      if (choice) return { index, element, choice, state: choice.holds() ? "held" : "changed" };
      if (isComboboxWidget(element, semantics)) {
        const observed = comboboxObservedText(element);
        const expected = expectedFor(element);
        const expectedValue = expectedValueFor(element);
        const before = beforeTextFor(element);
        const wanted = normalizedChoice(field.value);
        const matchesWanted = (candidate: string | undefined) => Boolean(candidate) && normalizedChoice(candidate) === wanted;
        const acceptedGiven = matchesWanted(expected) || matchesWanted(expectedValue);
        const retained = matchesWanted(observed)
          || (acceptedGiven && Boolean(expected) && normalizedChoice(observed) === normalizedChoice(expected))
          || (acceptedGiven && (!observed || (before !== undefined && normalizedChoice(observed) === normalizedChoice(before))));
        return { index, element, state: retained ? "held" : "changed" };
      }
      const held = fillControlValue(element);
      const expected = expectedFillValue(element, field.value);
      if (held === expected) return { index, element, state: "held" };
      const reformatted = !semantics.credentialClass(element) && !echoedControl(element) && typeof held === "string" && foldedFormat(held) === foldedFormat(expected);
      return { index, element, state: reformatted ? "reformatted" : "changed" };
    });
  }

  // What a fill reports back once every value held: each choice and typed control with what it
  // holds, and each text field the page reformatted. Free text that equals what was given is not
  // echoed, and a credential-class control never is.
  function fillEchoes(standing: FillStandingEntry[]): Array<Record<string, unknown>> {
    const echoes: Array<Record<string, unknown>> = [];
    for (const { index, element, choice, state } of standing) {
      if (semantics.credentialClass(element) || (state === "held" && !echoedControl(element))) continue;
      const now = heldNow(element, choice);
      if (now === undefined) continue;
      const echo: Record<string, unknown> = { field: index, now };
      if (state === "reformatted") echo.tolerated = true;
      if (choice?.normalized) echo.matched = MATCH_NORMALIZED;
      const picked = choice?.picked?.();
      if (picked) {
        echo.picked = picked.label;
        if (picked.group) echo.group = picked.group;
      }
      echoes.push(echo);
    }
    return echoes;
  }

  // The failure of a fill whose values did not stay: every changed field and what it holds now.
  // A field the page reacted to by refusing the value it set holds nothing worth quoting.
  function revertedError(standing: FillStandingEntry[]): AssetError {
    const problems: FieldProblemRecord[] = standing
      .filter(({ state }) => state === "changed")
      .map(({ index, element, choice, reacted }) => {
        const now = reacted ? undefined : heldNow(element, choice);
        return now === undefined ? { field: index, problem: FIELD_PROBLEMS.reverted } : { field: index, problem: FIELD_PROBLEMS.reverted, now };
      });
    return new AssetError(ERROR_CODES.notRetained, "target did not retain filled value", problems.length ? { problems } : undefined);
  }

  // A browser document can be ready while a client-rendered form is still hydrating from an
  // API response. Editing during that window produces real trusted events and a temporary dirty
  // state, then the hydration result replaces the draft. Wait for a stable target set and ready
  // state, but only within the budget the call has left: visual_settle false skips the wait,
  // and a spent budget (settle_ms 0) with the agent's intent intact still rechecks the values
  // once. The final current target set remains usable when the budget expires.
  async function prepareStableFill(
    spec: PrepareFillSpec,
    ctx: WorldCallContext
  ): Promise<{ elements: Element[]; submitElement: Element | null; fieldKinds: Array<"browser_text" | "local"> }> {
    const entry = semantics.atEntry(ctx);
    if (spec.visual_settle === false) return prepareFill(spec, entry());
    const budget = spec.settle_ms ?? 0;
    if (budget <= 0) {
      prepareFill(spec, entry());
      await semantics.sleep(FILL_RECHECK_MS);
      semantics.throwIfCancelled(ctx);
      return prepareFill(spec, entry());
    }
    const started = performance.now();
    let stableSince = started;
    let signature: string | null = null;
    while (true) {
      semantics.throwIfCancelled(ctx);
      const prepared = prepareFill(spec, entry());
      const nextSignature = fillStateSignature(prepared.elements);
      const now = performance.now();
      if (nextSignature !== signature) {
        signature = nextSignature;
        stableSince = now;
      }
      const ready = document.readyState === "interactive" || document.readyState === "complete";
      if (ready && now - stableSince >= FILL_STABLE_MS) {
        return prepared;
      }
      if (now - started >= budget) {
        return prepareFill(spec, entry());
      }
      await semantics.sleep(Math.min(FILL_SETTLE_POLL_MS, budget - (now - started)));
    }
  }

  // The complete fill must be visible at the boundary the person sees: a later field can trigger
  // page code that rolls back or disables an earlier edit. Ok once every field has held its value
  // for stable_ms, with what the page now holds in the fields worth reading back; not_retained
  // when limit_ms passes first, naming each field that was changed.
  async function verifyFillRetained(
    spec: VerifyFillRetainedSpec,
    ctx: WorldCallContext
  ): Promise<{ retained: boolean; fields: Array<Record<string, unknown>> }> {
    const stableMs = spec.stable_ms ?? FILL_RETAINED_STABLE_MS;
    const pollMs = spec.poll_ms ?? FILL_RETAINED_POLL_MS;
    if (![stableMs, pollMs, spec.limit_ms].every((value) => Number.isFinite(value) && value >= 0)) {
      throw new AssetError(ERROR_CODES.invalidRequest, "fill verification requires a physical time budget");
    }
    const limit = performance.now() + spec.limit_ms;
    let stableSince: number | null = null;
    while (true) {
      semantics.throwIfCancelled(ctx);
      const now = performance.now();
      const standing = fillStanding(spec.fields, spec.allow_credentials);
      if (standing.every(({ state }) => state !== "changed")) {
        if (stableSince === null) stableSince = now;
        if (now - stableSince >= stableMs) return { retained: true, fields: fillEchoes(standing) };
      } else {
        stableSince = null;
      }
      if (now >= limit) throw revertedError(standing);
      await semantics.sleep(Math.max(1, Math.min(pollMs, limit - now)));
    }
  }

  function isTextual(element: Element): boolean {
    return element instanceof HTMLTextAreaElement
      || (element instanceof HTMLInputElement && semantics.TEXT_INPUT_TYPES.has(element.type))
      || (element as HTMLElement).isContentEditable;
  }

  // Controls that take no keystrokes: selects, checkboxes, radios and other non-text inputs. Text
  // controls are filled by the extension through the browser's trusted input after
  // focus_text_field, so this refuses them before it looks at anything else.
  async function fillLocalElement(
    element: Element,
    value: unknown,
    allowCredentials = false,
    ctx?: WorldCallContext
  ): Promise<void> {
    if (isTextual(element)) throw new AssetError(ERROR_CODES.invalidRequest, "text target requires browser input");
    const choice = validateFillElement(element, value, allowCredentials);
    if (isComboboxWidget(element, semantics)) {
      await fillCombobox(element as HTMLElement, value, matchEntries, { semantics, fieldProblems: FIELD_PROBLEMS }, ctx);
      return;
    }
    const changed = choice?.element ?? element;
    changed.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    (changed as HTMLElement).focus({ preventScroll: true });
    if (choice) choice.apply(); else setNativeValue(element as HTMLInputElement, String(value));
    changed.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    changed.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  }

  function decodeFile(file: FilePayload): File {
    let binary: string;
    try {
      binary = atob(file.data);
    } catch {
      throw new AssetError(ERROR_CODES.payloadMismatch, "file payload is not valid base64");
    }
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    if (bytes.byteLength !== file.size) throw new AssetError(ERROR_CODES.payloadMismatch, "file payload size mismatch");
    return new File([bytes], file.name, { type: file.media_type });
  }

  function requireUploadTarget(element: Element): HTMLInputElement {
    if (!element.isConnected) throw identity.removedElementError(element);
    if (!(element instanceof HTMLInputElement) || element.type !== "file") {
      throw new AssetError(ERROR_CODES.notFileInput, "target is not a file input");
    }
    if (semantics.isDisabled(element) || semantics.closestAcrossBoundaries(element, "[inert]")) {
      throw new AssetError(ERROR_CODES.disabled, "target is disabled for upload");
    }
    return element;
  }

  function uploadFiles(element: Element, files: FilePayload[]): { uploaded_count: number; uploaded_bytes: number } {
    const input = requireUploadTarget(element);
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(decodeFile(file));
    input.files = transfer.files;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    return { uploaded_count: transfer.files.length, uploaded_bytes: files.reduce((sum, file) => sum + file.size, 0) };
  }

  return Object.freeze({
    clearText,
    prepareBrowserText,
    verifyBrowserTextFocus,
    typeText,
    inputSubject,
    validateFillElement,
    prepareFill,
    prepareStableFill,
    verifyFillRetained,
    isTextual,
    fillLocalElement,
    requireActionable,
    decodeFile,
    requireUploadTarget,
    uploadFiles
  });
}
