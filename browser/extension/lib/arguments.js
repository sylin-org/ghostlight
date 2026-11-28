(function installGhostlightArguments(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? { protocol: require("./protocol.js"), shared: require("./shared.js") } : { protocol: root.GhostlightProtocol, shared: root.GhostlightShared });
  root.GhostlightArguments = api;
  if (node) module.exports = api;
})(globalThis, function createGhostlightArgumentsApi(deps) {
  "use strict";
  const { protocol, shared } = deps;
  const { INVALID_REQUEST, TAB_MISSING } = protocol.RECEIPT_FAILURE;
  const ID_CHARS = 128;
  const MESSAGE_CHARS = 500;
  function invalid(message) {
    return protocol.failure(INVALID_REQUEST, message);
  }
  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function absent(value) {
    return value === void 0 || value === null;
  }
  function requireArgs(args) {
    if (!isObject(args)) throw invalid("The request arguments must be an object.");
  }
  function requireInteger(value, name, { minimum = 0, maximum = Number.MAX_SAFE_INTEGER } = {}) {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
      throw invalid(maximum === Number.MAX_SAFE_INTEGER ? `${name} must be a whole number of at least ${minimum}.` : `${name} must be a whole number from ${minimum} to ${maximum}.`);
    }
    return value;
  }
  function requireTabId(value, name = "tab_id") {
    return requireInteger(value, name, { minimum: 1 });
  }
  function requireFinite(value, name) {
    if (typeof value !== "number" || !Number.isFinite(value)) throw invalid(`${name} must be a number.`);
    return value;
  }
  function requireBoolean(value, name) {
    if (typeof value !== "boolean") throw invalid(`${name} must be true or false.`);
    return value;
  }
  function characters(text) {
    return [...text].length;
  }
  function requireText(value, name, maximum, { empty = false } = {}) {
    if (typeof value !== "string" || !empty && value.length === 0 || value.length > maximum && characters(value) > maximum) {
      throw invalid(`${name} must be text of at most ${maximum} characters.`);
    }
    return value;
  }
  function requireId(value, name) {
    return requireText(value, name, ID_CHARS);
  }
  function requireFrameRef(ref, name = "frame") {
    if (!isObject(ref)) throw invalid(`${name} must name a frame and its loader.`);
    requireId(ref.frame_id, `${name}.frame_id`);
    requireId(ref.loader_id, `${name}.loader_id`);
    return ref;
  }
  function requireDocument(document, name) {
    requireFrameRef(document, name);
    const doc = document;
    requireText(doc.url, `${name}.url`, protocol.URL_CHARS, { empty: true });
    return document;
  }
  function optionalGuard(guard, name = "guard") {
    if (absent(guard)) return;
    if (!isObject(guard)) throw invalid(`${name} must be an object.`);
    if (!Array.isArray(guard.documents) || guard.documents.length > protocol.MAX_WORLD_CALLS) {
      throw invalid(`${name}.documents must list at most ${protocol.MAX_WORLD_CALLS} documents.`);
    }
    guard.documents.forEach((document, index) => requireDocument(document, `${name}.documents[${index}]`));
    requireBoolean(guard.exact, `${name}.exact`);
    if (!absent(guard.unseen)) requireInteger(guard.unseen, `${name}.unseen`);
  }
  function requireWorldCall(call, name = "call") {
    if (!isObject(call)) throw invalid(`${name} must be an object.`);
    if (!absent(call.frame)) requireFrameRef(call.frame, `${name}.frame`);
    if (!isObject(call.message) || typeof call.message.kind !== "string" || call.message.kind.length === 0) {
      throw invalid(`${name}.message must be an object with a kind.`);
    }
    if (!absent(call.owner_of)) requireId(call.owner_of, `${name}.owner_of`);
    return call;
  }
  async function requireTab(tabsApi, tabId) {
    try {
      return await tabsApi.get(tabId);
    } catch (error) {
      const message = typeof error === "object" && error !== null ? error.message : void 0;
      throw protocol.failure(TAB_MISSING, shared.bounded(message ?? `No tab with id: ${tabId}.`, MESSAGE_CHARS));
    }
  }
  function handler({
    validate,
    run,
    addresses,
    tabOf = (args) => args.tab_id
  }) {
    return Object.freeze({
      validate,
      run,
      addresses: typeof addresses === "function" ? addresses : () => addresses,
      tabOf
    });
  }
  return Object.freeze({
    handler,
    invalid,
    isObject,
    absent,
    requireArgs,
    requireInteger,
    requireTabId,
    requireFinite,
    requireBoolean,
    requireText,
    requireId,
    requireFrameRef,
    requireDocument,
    optionalGuard,
    requireWorldCall,
    requireTab
  });
});
