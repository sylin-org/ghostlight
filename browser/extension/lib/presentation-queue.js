(function installGhostlightPresentationQueue(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.GhostlightPresentationQueue = api;
})(globalThis, function createGhostlightPresentationQueueApi() {
  "use strict";
  const DEFAULT_LIMIT = 16;
  const DEFAULT_TTL_MS = 6e5;
  function create({
    limit = DEFAULT_LIMIT,
    ttlMs = DEFAULT_TTL_MS,
    now = Date.now
  } = {}) {
    const entries = /* @__PURE__ */ new Map();
    function valid(value) {
      if (!value || typeof value !== "object") return false;
      const candidate = value;
      const sig = candidate.signal;
      return typeof candidate.tabId === "number" && Number.isInteger(candidate.tabId) && candidate.tabId > 0 && typeof candidate.expiresAt === "number" && Number.isFinite(candidate.expiresAt) && candidate.expiresAt > now() && Boolean(sig) && sig?.signal === "denial" && sig.tab_id === candidate.tabId && typeof sig.invocation === "string" && sig.invocation.length <= 100 && typeof sig.phase === "string" && sig.phase.length <= 100 && (sig.detail === void 0 || typeof sig.detail === "string" && sig.detail.length <= 240);
    }
    function prune() {
      for (const [tabId, entry] of entries) {
        if (entry.expiresAt <= now()) entries.delete(tabId);
      }
      while (entries.size > limit) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        entries.delete(oldest.value);
      }
    }
    function restore(value) {
      entries.clear();
      for (const entry of Array.isArray(value) ? value : []) {
        if (valid(entry)) entries.set(entry.tabId, entry);
      }
      prune();
    }
    function defer(tabId, signal) {
      const entry = { tabId, signal: { ...signal, tab_id: tabId }, expiresAt: now() + ttlMs };
      if (!valid(entry)) return false;
      entries.delete(tabId);
      entries.set(tabId, entry);
      prune();
      return true;
    }
    function get(tabId) {
      prune();
      return entries.get(tabId) || null;
    }
    function forget(tabId) {
      return entries.delete(tabId);
    }
    function size() {
      prune();
      return entries.size;
    }
    function snapshot() {
      prune();
      return Array.from(entries.values());
    }
    return Object.freeze({ restore, defer, get, forget, size, snapshot });
  }
  return Object.freeze({ DEFAULT_LIMIT, DEFAULT_TTL_MS, create });
});
