// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- ARIA combobox/listbox widget choreography.

import { AssetError, ERROR_CODES } from "./errors";
import { shared, type WorldCallContext } from "./shared";
import type { SemanticsApi } from "./semantics";

export interface MatchEntry<T> {
  option: T;
  keys: string[];
}

export type MatchEntriesFn = <T extends { keys: string[] }>(
  entries: T[],
  value: string
) => { hits: T[]; tier: "exact" | "normalized" };

export interface WidgetFieldProblems {
  readonly optionMissing: string;
  readonly optionAmbiguous: string;
  readonly optionDisabled: string;
  readonly multipleValues: string;
  readonly wrongTool: string;
}

export interface WidgetDeps {
  readonly semantics: SemanticsApi;
  readonly fieldProblems: WidgetFieldProblems;
}

const POPUP_OPEN_POLL_MS = 25;
const POPUP_OPEN_TIMEOUT_MS = 300;

const lastSelectedComboboxText = new WeakMap<Element, string>();
const lastSelectedComboboxValue = new WeakMap<Element, string>();
const lastBeforeComboboxText = new WeakMap<Element, string>();

function isVisibleInComposedTree(element: Element, semantics: SemanticsApi): boolean {
  if (!element.isConnected) return false;
  for (let node: Node | null = element; node; node = semantics.composedParent(node)) {
    if (node.nodeType === 1 && !semantics.isComposedVisible(node as Element)) {
      return false;
    }
  }
  return true;
}

function resolveControlledById(trigger: Element, id: string): Element | null {
  const root = trigger.getRootNode?.() as { getElementById?: (id: string) => Element | null } | null;
  return root?.getElementById?.(id) ?? document.getElementById(id);
}

function collectOptionsFrom(
  container: Element,
  seen: Set<HTMLElement>,
  out: HTMLElement[],
  semantics: SemanticsApi
): void {
  if (!isVisibleInComposedTree(container, semantics)) return;
  for (const candidate of semantics.queryAll('[role="option"]', container, true)) {
    if (candidate instanceof HTMLElement && !seen.has(candidate) && isVisibleInComposedTree(candidate, semantics)) {
      seen.add(candidate);
      out.push(candidate);
    }
  }
}

function readOptionLabel(option: HTMLElement, semantics: SemanticsApi): string {
  return semantics.oneLine(
    semantics.accessibleName(option) || option.textContent || option.getAttribute("data-value") || ""
  );
}

function readOptionKeys(option: HTMLElement, semantics: SemanticsApi): string[] {
  const name = semantics.oneLine(semantics.accessibleName(option));
  const text = semantics.oneLine(option.textContent ?? "");
  const dataValue = String(option.getAttribute("data-value") ?? "");
  return [name, text, dataValue].filter((key) => key !== "");
}

function readTriggerValueText(trigger: Element, semantics: SemanticsApi): string {
  return (
    semantics.oneLine(trigger.textContent ?? "") ||
    semantics.oneLine(semantics.plainText(trigger, semantics.VALUE_MAX).text)
  );
}

function clickElement(element: HTMLElement): void {
  if (typeof element.click === "function") {
    element.click();
  } else {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
  }
}

export function isComboboxWidget(element: Element, semantics: SemanticsApi): boolean {
  if (semantics.roleFor(element) !== "combobox") return false;
  return !(
    element instanceof HTMLSelectElement ||
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    Boolean((element as HTMLElement).isContentEditable)
  );
}

export function findPopupOptions(trigger: Element, semantics: SemanticsApi): HTMLElement[] {
  const out: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  const idTokens = [trigger.getAttribute("aria-controls"), trigger.getAttribute("aria-owns")]
    .filter((value): value is string => Boolean(value))
    .flatMap((value) => value.trim().split(/\s+/))
    .filter(Boolean);
  for (const id of idTokens) {
    const controlled = resolveControlledById(trigger, id);
    if (controlled) collectOptionsFrom(controlled, seen, out, semantics);
  }
  if (trigger.getAttribute("aria-expanded") === "true") {
    for (const listbox of semantics.queryAll('[role="listbox"]', document)) {
      collectOptionsFrom(listbox, seen, out, semantics);
    }
  }
  return out;
}

export function hasPopupCapability(trigger: Element, semantics: SemanticsApi): boolean {
  return (
    findPopupOptions(trigger, semantics).length > 0 ||
    trigger.getAttribute("aria-haspopup") !== null ||
    trigger.getAttribute("aria-controls") !== null ||
    trigger.getAttribute("aria-owns") !== null ||
    trigger.getAttribute("aria-expanded") !== null
  );
}

export function expectedFor(element: Element): string | undefined {
  return lastSelectedComboboxText.get(element);
}

export function expectedValueFor(element: Element): string | undefined {
  return lastSelectedComboboxValue.get(element);
}

export function beforeTextFor(element: Element): string | undefined {
  return lastBeforeComboboxText.get(element);
}

export async function fillCombobox(
  trigger: HTMLElement,
  value: unknown,
  matchEntries: MatchEntriesFn,
  deps: WidgetDeps,
  ctx?: WorldCallContext
): Promise<void> {
  const { semantics, fieldProblems } = deps;
  if (Array.isArray(value)) {
    throw new AssetError(ERROR_CODES.notFillable, "target is not fillable (takes one value, not a list)", {
      problems: [{ field: 0, problem: fieldProblems.multipleValues }]
    });
  }
  const beforeText = readTriggerValueText(trigger, semantics);
  let options = findPopupOptions(trigger, semantics);
  if (options.length === 0 && trigger.getAttribute("aria-expanded") !== "true") {
    trigger.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    clickElement(trigger);
    options = findPopupOptions(trigger, semantics);
    const deadline = performance.now() + POPUP_OPEN_TIMEOUT_MS;
    while (options.length === 0 && performance.now() < deadline) {
      if (ctx) semantics.throwIfCancelled(ctx);
      await semantics.sleep(Math.min(POPUP_OPEN_POLL_MS, Math.max(1, deadline - performance.now())));
      options = findPopupOptions(trigger, semantics);
    }
  }
  if (options.length === 0) {
    throw new AssetError(ERROR_CODES.notFillable, "target is not fillable", {
      problems: [{ field: 0, problem: fieldProblems.wrongTool, route: "widget" }]
    });
  }
  const entries: MatchEntry<HTMLElement>[] = options.map((option) => ({
    option,
    keys: readOptionKeys(option, semantics)
  }));
  const { hits } = matchEntries(entries, String(value));
  if (hits.length === 0) {
    const available = options
      .slice(0, semantics.OPTIONS_MAX)
      .map((opt) => shared.bounded(readOptionLabel(opt, semantics), semantics.OPTION_TEXT_MAX));
    const problem: { field: number; problem: string; options: string[]; options_total?: number } = {
      field: 0,
      problem: fieldProblems.optionMissing,
      options: available
    };
    if (options.length > semantics.OPTIONS_MAX) {
      problem.options_total = options.length;
    }
    throw new AssetError(ERROR_CODES.optionMissing, "select option not found", {
      problems: [problem]
    });
  }
  if (hits.length > 1) {
    const ambiguous = hits
      .slice(0, semantics.OPTIONS_MAX)
      .map((hit) => shared.bounded(readOptionLabel(hit.option, semantics), semantics.OPTION_TEXT_MAX));
    throw new AssetError(ERROR_CODES.optionMissing, "select option not found (option is ambiguous)", {
      problems: [{ field: 0, problem: fieldProblems.optionAmbiguous, options: ambiguous }]
    });
  }
  const chosen = hits[0].option;
  if (semantics.isDisabled(chosen)) {
    throw new AssetError(ERROR_CODES.optionMissing, "select option not found (option is disabled)", {
      problems: [{ field: 0, problem: fieldProblems.optionDisabled }]
    });
  }
  const selectedLabel = readOptionLabel(chosen, semantics) || String(value);
  lastBeforeComboboxText.set(trigger, beforeText);
  lastSelectedComboboxText.set(trigger, selectedLabel);
  lastSelectedComboboxValue.set(trigger, String(value));
  chosen.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  clickElement(chosen);
}
