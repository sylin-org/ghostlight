(function installGhostlightNotice(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? { shared: require("./shared.js"), protocol: require("./protocol.js") } : { shared: root.GhostlightShared, protocol: root.GhostlightProtocol });
  root.GhostlightNotice = api;
  if (node) module.exports = api;
})(globalThis, function createGhostlightNoticeApi(deps) {
  "use strict";
  const { shared, protocol } = deps;
  const SIGNAL = Object.freeze({
    COMPLETION: "completion",
    DENIAL: "denial"
  });
  const QUIET_ACTIVITY = "quiet";
  const DEFAULT_CLIENT_LABEL = "MCP client";
  const PHASE_CHARS = 80;
  const ACTIVITY_LIMIT = 8;
  const NO_GROUP = -1;
  function isTerminal(signal) {
    return signal === SIGNAL.COMPLETION || signal === SIGNAL.DENIAL;
  }
  function create({
    chromeApi = globalThis.chrome,
    worldCalls,
    inventory,
    queue,
    changed = () => {
    }
  } = {}) {
    if (!worldCalls?.present || !inventory?.snapshot || !queue?.defer) {
      throw new TypeError("notices require the world, the inventory and the presentation queue");
    }
    if (!chromeApi?.tabs || !chromeApi?.windows || !chromeApi?.tabGroups) {
      throw new TypeError("notices require the Chrome tabs, windows and tabGroups APIs");
    }
    const world = worldCalls;
    const inv = inventory;
    const presentationQueue = queue;
    const chromeRef = chromeApi;
    const activity = /* @__PURE__ */ new Map();
    async function groupTitleOf(tabId) {
      try {
        const tab = await chromeRef.tabs.get(tabId);
        if (!Number.isInteger(tab.groupId) || tab.groupId === NO_GROUP || tab.groupId === void 0) return "";
        return (await chromeRef.tabGroups.get(tab.groupId)).title ?? "";
      } catch (_error) {
        return "";
      }
    }
    async function tabIsVisible(tabId) {
      try {
        const tab = await chromeRef.tabs.get(tabId);
        if (!tab.active || !Number.isInteger(tab.windowId) || tab.windowId === void 0) return false;
        return Boolean((await chromeRef.windows.get(tab.windowId)).focused);
      } catch (_error) {
        return false;
      }
    }
    function activityName(signal) {
      if (typeof signal.label === "string" && signal.label !== "") return shared.bounded(signal.label, PHASE_CHARS);
      return shared.activityLabel(signal.activity);
    }
    function updateActivity(signal, groupTitle) {
      if (isTerminal(signal.signal)) {
        activity.delete(signal.invocation);
      } else {
        activity.set(signal.invocation, {
          invocation: signal.invocation,
          client_label: protocol.groupAgentName(groupTitle) || DEFAULT_CLIENT_LABEL,
          label: activityName(signal),
          phase: shared.bounded(signal.phase, PHASE_CHARS)
        });
      }
      changed();
    }
    function forget(tabId) {
      if (presentationQueue.forget(tabId)) changed();
    }
    function defer(tabId, frame, signal) {
      const detail = typeof signal.detail === "string" ? signal.detail : void 0;
      const stored = frame ? { ...signal, frame, detail } : { ...signal, detail };
      if (stored.detail === void 0) delete stored.detail;
      if (presentationQueue.defer(tabId, stored)) changed();
    }
    function queuedNotice(tabId) {
      const entry = presentationQueue.get(tabId);
      if (!entry) return null;
      const { frame = null, tab_id: _tabId, ...signal } = entry.signal;
      return { frame, signal };
    }
    async function frameIsCurrent(tabId, frame) {
      try {
        const snap = await inv.snapshot(tabId);
        return snap.owner.get(frame.frame_id)?.loaderId === frame.loader_id;
      } catch (_error) {
        return false;
      }
    }
    async function deliver({
      tab_id: tabId,
      frame = null,
      signal,
      defer_until_visible: deferUntilVisible = false
    } = {}) {
      if (typeof tabId !== "number" || !Number.isSafeInteger(tabId) || !signal || typeof signal !== "object") return false;
      updateActivity(signal, await groupTitleOf(tabId));
      if (deferUntilVisible && !await tabIsVisible(tabId)) {
        await world.present(tabId, frame, {
          ...signal,
          signal: SIGNAL.COMPLETION,
          activity: QUIET_ACTIVITY,
          phase: "",
          detail: null,
          locator: null,
          click: null
        });
        defer(tabId, frame, signal);
        return false;
      }
      const rendered = await world.present(tabId, frame, signal);
      if (rendered) forget(tabId);
      else if (deferUntilVisible) defer(tabId, frame, signal);
      return rendered;
    }
    async function flush(tabId) {
      const pending = queuedNotice(tabId);
      if (!pending || !await tabIsVisible(tabId)) return false;
      const current = pending.frame ? await frameIsCurrent(tabId, pending.frame) : false;
      const signal = current ? pending.signal : { ...pending.signal, locator: null };
      const rendered = await world.present(tabId, current ? pending.frame : null, signal);
      if (rendered) forget(tabId);
      return rendered;
    }
    async function flushWindow(windowId) {
      if (!Number.isInteger(windowId) || windowId < 0) return;
      const active = await chromeRef.tabs.query({ active: true, windowId });
      await Promise.all(active.map((tab) => flush(tab.id)));
    }
    function activityList() {
      return Array.from(activity.values()).slice(-ACTIVITY_LIMIT);
    }
    return Object.freeze({ deliver, flush, flushWindow, activityList });
  }
  return Object.freeze({ create });
});
