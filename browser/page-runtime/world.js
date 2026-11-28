// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- the isolated-world page runtime, adapter protocol 4.
//
// This file is the body of a function. The extension wraps it as
// `function(__ghostlightAssetId) { <this file> }` and runs it once per document in the
// `ghostlight` isolated world. The include marker below is replaced by the other protocol-4 page
// sources, so everything they define is a closure binding here and nothing is a page global. The
// only property left on the world's global is the frozen runtime object at the end.
"use strict";
const ID = __ghostlightAssetId;
const previous = globalThis.__ghostlightRuntime;
if (previous?.id === ID) return;
try { previous?.dispose(); } catch (_) {}
const IS_TOP = window.self === window.top;
const EPOCH = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");
const disposers = [];
const tokens = new Map();
const world = Object.freeze({ IS_TOP, EPOCH, onDispose: (fn) => disposers.push(fn) });
class AssetError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}
// The codes a page failure names. The service decodes the same closed list, and an error that
// carries any other code answers as page_exception.
const ERROR_CODES = Object.freeze({
  staleLocator: "stale_locator",
  notVisible: "not_visible",
  disabled: "disabled",
  readOnly: "read_only",
  notEditable: "not_editable",
  notFillable: "not_fillable",
  optionMissing: "option_missing",
  credentialAuthorizationRequired: "credential_authorization_required",
  submitOutsideForm: "submit_outside_form",
  notFileInput: "not_file_input",
  noFocusedControl: "no_focused_control",
  focusLost: "focus_lost",
  outsideViewport: "outside_viewport",
  noSubject: "no_subject",
  unknownKind: "unknown_kind",
  invalidRequest: "invalid_request",
  runtimeMissing: "runtime_missing",
  cancelled: "cancelled",
  unsatisfied: "unsatisfied",
  notRetained: "not_retained",
  payloadMismatch: "payload_mismatch",
  pageException: "page_exception"
});
/*@include page-shared.js sensor.js presentation-css.js presentation.js content-semantics.js content-identity.js content-widgets.js content-forms.js content.js*/
const failure = (e) => {
  const known = Object.values(ERROR_CODES).includes(e?.code);
  const error = { code: known ? e.code : ERROR_CODES.pageException, message: shared.bounded(e?.message ?? e, 500) };
  if (e instanceof AssetError && e.detail !== undefined) error.detail = e.detail;
  return { ok: false, error };
};
globalThis.__ghostlightRuntime = Object.freeze({
  id: ID,
  async call(message, { local, token, attachment, owner } = {}) {
    if (typeof message?.kind !== "string") return failure(new AssetError(ERROR_CODES.invalidRequest, "world call requires a kind"));
    const signal = { cancelled: false };
    // The locators this call followed to a node the page proved is their control.
    const rebound = [];
    if (token) tokens.set(token, signal);
    try {
      if (local) applyAmbient(local);
      const value = (await dispatch(message, { signal, attachment, owner, rebound })) ?? null;
      return rebound.length ? { ok: true, value, rebound } : { ok: true, value };
    } catch (e) {
      return failure(e);
    } finally {
      if (token) tokens.delete(token);
    }
  },
  cancel(token) {
    const s = tokens.get(token);
    if (s) s.cancelled = true;
    return Boolean(s);
  },
  ambient(local) {
    applyAmbient(local);
    return true;
  },
  present(signal, local) {
    return renderPresentation(signal, local?.preferences ?? {});
  },
  dispose() {
    for (const s of tokens.values()) s.cancelled = true;
    tokens.clear();
    for (const fn of disposers.splice(0).reverse()) {
      try { fn(); } catch (_) {}
    }
    if (globalThis.__ghostlightRuntime?.id === ID) delete globalThis.__ghostlightRuntime;
  }
});
