// SPDX-License-Identifier: Apache-2.0 OR MIT
// Generated from browser/page-runtime/src/widgets.ts by scripts/build-browser (esbuild).
const widgets = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // browser/page-runtime/src/widgets.ts
  var widgets_exports = {};
  __export(widgets_exports, {
    beforeTextFor: () => beforeTextFor,
    expectedFor: () => expectedFor,
    expectedValueFor: () => expectedValueFor,
    fillCombobox: () => fillCombobox,
    findPopupOptions: () => findPopupOptions,
    hasPopupCapability: () => hasPopupCapability,
    isComboboxWidget: () => isComboboxWidget
  });
  var POPUP_OPEN_POLL_MS = 25;
  var POPUP_OPEN_TIMEOUT_MS = 300;
  var lastSelectedComboboxText = /* @__PURE__ */ new WeakMap();
  var lastSelectedComboboxValue = /* @__PURE__ */ new WeakMap();
  var lastBeforeComboboxText = /* @__PURE__ */ new WeakMap();
  function isVisibleInComposedTree(element) {
    if (!element.isConnected) return false;
    for (let node = element; node; node = semantics.composedParent(node)) {
      if (node.nodeType === 1 && !semantics.isComposedVisible(node)) {
        return false;
      }
    }
    return true;
  }
  function resolveControlledById(trigger, id) {
    const root = trigger.getRootNode?.();
    return root?.getElementById?.(id) ?? document.getElementById(id);
  }
  function collectOptionsFrom(container, seen, out) {
    if (!isVisibleInComposedTree(container)) return;
    for (const candidate of semantics.queryAll('[role="option"]', container, true)) {
      if (candidate instanceof HTMLElement && !seen.has(candidate) && isVisibleInComposedTree(candidate)) {
        seen.add(candidate);
        out.push(candidate);
      }
    }
  }
  function readOptionLabel(option) {
    return semantics.oneLine(
      semantics.accessibleName(option) || option.textContent || option.getAttribute("data-value") || ""
    );
  }
  function readOptionKeys(option) {
    const name = semantics.oneLine(semantics.accessibleName(option));
    const text = semantics.oneLine(option.textContent ?? "");
    const dataValue = String(option.getAttribute("data-value") ?? "");
    return [name, text, dataValue].filter((key) => key !== "");
  }
  function readTriggerValueText(trigger) {
    return semantics.oneLine(trigger.textContent ?? "") || semantics.oneLine(semantics.plainText(trigger, semantics.VALUE_MAX).text);
  }
  function clickElement(element) {
    if (typeof element.click === "function") {
      element.click();
    } else {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    }
  }
  function isComboboxWidget(element) {
    if (semantics.roleFor(element) !== "combobox") return false;
    return !(element instanceof HTMLSelectElement || element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || Boolean(element.isContentEditable));
  }
  function findPopupOptions(trigger) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    const idTokens = [trigger.getAttribute("aria-controls"), trigger.getAttribute("aria-owns")].filter((value) => Boolean(value)).flatMap((value) => value.trim().split(/\s+/)).filter(Boolean);
    for (const id of idTokens) {
      const controlled = resolveControlledById(trigger, id);
      if (controlled) collectOptionsFrom(controlled, seen, out);
    }
    if (trigger.getAttribute("aria-expanded") === "true") {
      for (const listbox of semantics.queryAll('[role="listbox"]', document)) {
        collectOptionsFrom(listbox, seen, out);
      }
    }
    return out;
  }
  function hasPopupCapability(trigger) {
    return findPopupOptions(trigger).length > 0 || trigger.getAttribute("aria-haspopup") !== null || trigger.getAttribute("aria-controls") !== null || trigger.getAttribute("aria-owns") !== null || trigger.getAttribute("aria-expanded") !== null;
  }
  function expectedFor(element) {
    return lastSelectedComboboxText.get(element);
  }
  function expectedValueFor(element) {
    return lastSelectedComboboxValue.get(element);
  }
  function beforeTextFor(element) {
    return lastBeforeComboboxText.get(element);
  }
  async function fillCombobox(trigger, value, matchEntries, ctx) {
    if (Array.isArray(value)) {
      throw new AssetError(ERROR_CODES.notFillable, "target is not fillable (takes one value, not a list)", {
        problems: [{ field: 0, problem: FIELD_PROBLEMS.multipleValues }]
      });
    }
    const beforeText = readTriggerValueText(trigger);
    let options = findPopupOptions(trigger);
    if (options.length === 0 && trigger.getAttribute("aria-expanded") !== "true") {
      trigger.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      clickElement(trigger);
      options = findPopupOptions(trigger);
      const deadline = performance.now() + POPUP_OPEN_TIMEOUT_MS;
      while (options.length === 0 && performance.now() < deadline) {
        if (ctx) semantics.throwIfCancelled(ctx);
        await semantics.sleep(Math.min(POPUP_OPEN_POLL_MS, Math.max(1, deadline - performance.now())));
        options = findPopupOptions(trigger);
      }
    }
    if (options.length === 0) {
      throw new AssetError(ERROR_CODES.notFillable, "target is not fillable", {
        problems: [{ field: 0, problem: FIELD_PROBLEMS.wrongTool, route: "widget" }]
      });
    }
    const entries = options.map((option) => ({
      option,
      keys: readOptionKeys(option)
    }));
    const { hits } = matchEntries(entries, String(value));
    if (hits.length === 0) {
      const available = options.slice(0, semantics.OPTIONS_MAX).map((opt) => shared.bounded(readOptionLabel(opt), semantics.OPTION_TEXT_MAX));
      const problem = {
        field: 0,
        problem: FIELD_PROBLEMS.optionMissing,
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
      const ambiguous = hits.slice(0, semantics.OPTIONS_MAX).map((hit) => shared.bounded(readOptionLabel(hit.option), semantics.OPTION_TEXT_MAX));
      throw new AssetError(ERROR_CODES.optionMissing, "select option not found (option is ambiguous)", {
        problems: [{ field: 0, problem: FIELD_PROBLEMS.optionAmbiguous, options: ambiguous }]
      });
    }
    const chosen = hits[0].option;
    if (semantics.isDisabled(chosen)) {
      throw new AssetError(ERROR_CODES.optionMissing, "select option not found (option is disabled)", {
        problems: [{ field: 0, problem: FIELD_PROBLEMS.optionDisabled }]
      });
    }
    const selectedLabel = readOptionLabel(chosen) || String(value);
    lastBeforeComboboxText.set(trigger, beforeText);
    lastSelectedComboboxText.set(trigger, selectedLabel);
    lastSelectedComboboxValue.set(trigger, String(value));
    chosen.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    clickElement(chosen);
  }
  return __toCommonJS(widgets_exports);
})();
