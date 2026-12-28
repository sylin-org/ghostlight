(function installGhostlightTabs(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? {
    protocol: require("./protocol.js"),
    sessions: require("./sessions.js"),
    shared: require("./shared.js"),
    state: require("./state.js"),
    args: require("./arguments.js")
  } : {
    protocol: root.GhostlightProtocol,
    sessions: root.GhostlightSessions,
    shared: root.GhostlightShared,
    state: root.GhostlightState,
    args: root.GhostlightArguments
  });
  root.GhostlightTabs = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightTabsApi(deps) {
  "use strict";
  const protocol = deps.protocol;
  const sessions = deps.sessions;
  const shared = deps.shared;
  const state = deps.state;
  const check = deps.args;
  const { CDP } = sessions;
  const invalid = check.invalid;
  const isObject = check.isObject;
  const requireTabId = check.requireTabId;
  const requireText = check.requireText;
  const requireInteger = check.requireInteger;
  const requireArgs = check.requireArgs;
  const GROUPS_KEY = "ghostlight.groups";
  const GROUP_COLOR = "blue";
  const NO_GROUP = -1;
  const GROUP_KEY_CHARS = 200;
  const MESSAGE_CHARS = 500;
  const READY_POLL_MS = 100;
  const HISTORY_SETTLE_MS = 75;
  const BLANK_URL = "about:blank";
  const STATUS_LOADING = "loading";
  const STATUS_COMPLETE = "complete";
  const BEFORE_UNLOAD = "beforeunload";
  const TARGET = Object.freeze({ URL: "url", BACK: "back", FORWARD: "forward", RELOAD: "reload" });
  const FAILURE = protocol.RECEIPT_FAILURE;
  const NO_ENTRY_MESSAGE = Object.freeze({
    back: "The tab has no earlier page in its history.",
    forward: "The tab has no later page in its history."
  });
  const INTERLOCK_MESSAGE = "Ghostlight is preserving controlled tabs by local browser choice.";
  const WIDTH_LIMITS = protocol.vocabulary.limits.resize_width;
  const HEIGHT_LIMITS = protocol.vocabulary.limits.resize_height;
  function requireOptionalBoolean(value, name) {
    if (value !== void 0 && typeof value !== "boolean") throw invalid(`${name} must be true or false.`);
  }
  function tabFact(tab) {
    return {
      tab_id: tab.id,
      title: shared.bounded(tab.title, protocol.TITLE_CHARS),
      url: shared.bounded(tab.url || tab.pendingUrl || BLANK_URL, protocol.URL_CHARS),
      active: Boolean(tab.active),
      readiness: shared.readinessForStatus(tab.status)
    };
  }
  function sortedUnique(ids) {
    return Array.from(new Set(ids)).sort((left, right) => left - right);
  }
  function byGroupId(left, right) {
    return left.id - right.id;
  }
  function errorMessage(error) {
    if (error && typeof error === "object" && "message" in error) {
      const msg = error.message;
      return typeof msg === "string" ? msg : String(msg ?? error);
    }
    return void 0;
  }
  function create({
    chromeApi = globalThis.chrome,
    lifecycle,
    controlled,
    isCancelled = () => false,
    now = () => Date.now(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  } = {}) {
    if (!chromeApi?.tabs || !chromeApi?.windows || !chromeApi?.tabGroups || !chromeApi?.storage) {
      throw new TypeError("the tab primitives require the Chrome tabs, windows, tabGroups and storage APIs");
    }
    if (!lifecycle?.cdp || !controlled?.manage || !controlled?.release) {
      throw new TypeError("the tab primitives require debugger sessions and the controlled-tab hook");
    }
    const groups = /* @__PURE__ */ new Map();
    const beforeUnloadTabs = /* @__PURE__ */ new Map();
    let loaded = null;
    let queue = Promise.resolve();
    function refuseCancelled(correlation) {
      if (isCancelled(correlation)) throw protocol.failure(FAILURE.CANCELLED, "The request was cancelled.");
    }
    function serialized(task, correlation) {
      const turn = () => {
        if (correlation !== void 0) refuseCancelled(correlation);
        return task();
      };
      const result = queue.then(turn, turn);
      queue = result.catch(() => {
      });
      return result;
    }
    function loadGroups() {
      loaded ??= (async () => {
        try {
          const stored = (await chromeApi.storage.session.get(GROUPS_KEY))[GROUPS_KEY];
          for (const entryPair of Array.isArray(stored) ? stored : []) {
            if (!Array.isArray(entryPair)) continue;
            const [key, entry] = entryPair;
            if (typeof key === "string" && typeof entry?.groupId === "number" && Number.isSafeInteger(entry.groupId)) {
              groups.set(key, { groupId: entry.groupId, title: String(entry.title ?? "") });
            }
          }
        } catch (_error) {
        }
      })();
      return loaded;
    }
    async function persistGroups() {
      await chromeApi.storage.session.set({ [GROUPS_KEY]: Array.from(groups) });
    }
    async function mergeDuplicates(title, canonical) {
      const titles = [title, ...protocol.legacyGroupTitles(title)];
      const duplicates = (await chromeApi.tabGroups.query({})).filter((group) => typeof group.title === "string" && titles.includes(group.title) && group.id !== canonical.id).sort(byGroupId);
      for (const duplicate of duplicates) {
        try {
          const strays = await chromeApi.tabs.query({ groupId: duplicate.id });
          const tabIds = strays.map((tab) => tab.id).filter((id) => id !== void 0);
          if (tabIds.length > 0) await chromeApi.tabs.group({ groupId: canonical.id, tabIds });
        } catch (_error) {
        }
      }
    }
    async function renamedLegacyGroup(live, title) {
      const legacy = protocol.legacyGroupTitles(title);
      const group = live.filter((candidate) => typeof candidate.title === "string" && legacy.includes(candidate.title)).sort(byGroupId)[0];
      if (!group) return void 0;
      await chromeApi.tabGroups.update(group.id, { title });
      return { ...group, title };
    }
    async function canonicalGroup(key, title) {
      const entry = groups.get(key);
      if (entry) {
        try {
          const stored = await chromeApi.tabGroups.get(entry.groupId);
          if (stored.title === title) {
            await mergeDuplicates(title, stored);
            return stored;
          }
        } catch (_error) {
        }
        groups.delete(key);
      }
      const live = await chromeApi.tabGroups.query({});
      const found = live.filter((group) => group.title === title).sort(byGroupId)[0] ?? await renamedLegacyGroup(live, title);
      if (!found) return void 0;
      groups.set(key, { groupId: found.id, title });
      await mergeDuplicates(title, found);
      return found;
    }
    async function ownGroupWindow() {
      for (const [key, entry] of Array.from(groups).sort((left, right) => left[1].groupId - right[1].groupId)) {
        try {
          return (await chromeApi.tabGroups.get(entry.groupId)).windowId;
        } catch (_error) {
          groups.delete(key);
        }
      }
      return void 0;
    }
    async function placeInGroup(tabId, key, title, group) {
      let tab = await chromeApi.tabs.get(tabId);
      if (group && tab.windowId !== group.windowId) {
        await chromeApi.tabs.move(tabId, { windowId: group.windowId, index: -1 });
        tab = await chromeApi.tabs.get(tabId);
      }
      const groupId = await chromeApi.tabs.group(group ? { groupId: group.id, tabIds: [tabId] } : { tabIds: [tabId] });
      await chromeApi.tabGroups.update(groupId, { title, color: GROUP_COLOR, collapsed: false });
      groups.set(key, { groupId, title });
      await persistGroups();
      return tab;
    }
    function requireCreated(tab) {
      if (tab?.id === void 0) throw protocol.failure(FAILURE.OTHER, "Ghostlight could not observe the tab created by Chromium.");
      return tab;
    }
    async function createGroupedTab(args, fx, correlation) {
      return serialized(async () => {
        await loadGroups();
        const group = await canonicalGroup(args.group_key, args.group_title);
        const windowId = group?.windowId ?? await ownGroupWindow();
        fx.dispatched = true;
        let tab;
        if (windowId !== void 0) {
          tab = requireCreated(await chromeApi.tabs.create({ url: args.url, active: true, windowId }));
        } else {
          const created = await chromeApi.windows.create({ url: args.url, focused: args.focus_window, type: "normal" });
          const opened = created?.tabs ?? (created?.id === void 0 ? [] : await chromeApi.tabs.query({ windowId: created.id }));
          tab = requireCreated(opened.find((candidate) => candidate.id !== void 0));
        }
        fx.watch(tab.id);
        await placeInGroup(tab.id, args.group_key, args.group_title, group);
        if (args.focus_window && windowId !== void 0) await chromeApi.windows.update(tab.windowId, { focused: true });
        return tab;
      }, correlation);
    }
    function inOwnGroup(tab) {
      return Array.from(groups.values()).some((entry) => entry.groupId === tab.groupId);
    }
    async function adoptGroupedTab(tabId, args, fx, correlation) {
      return serialized(async () => {
        fx.dispatched = true;
        await loadGroups();
        const group = await canonicalGroup(args.group_key, args.group_title);
        const tab = await chromeApi.tabs.get(tabId);
        if (typeof tab.groupId === "number" && Number.isInteger(tab.groupId) && tab.groupId !== NO_GROUP && tab.groupId !== group?.id && !inOwnGroup(tab)) {
          return tab;
        }
        return placeInGroup(tabId, args.group_key, args.group_title, group);
      }, correlation);
    }
    async function leaveOwnGroup(tabId) {
      return serialized(async () => {
        try {
          await loadGroups();
          if (inOwnGroup(await chromeApi.tabs.get(tabId))) await chromeApi.tabs.ungroup(tabId);
        } catch (_error) {
        }
      });
    }
    function requireTab(tabId) {
      return check.requireTab(chromeApi.tabs, tabId);
    }
    function leaseOptions(correlation) {
      return {
        isCancelled: () => isCancelled(correlation),
        watchCancel: typeof isCancelled.watch === "function" ? (listener) => isCancelled.watch(correlation, listener) : void 0
      };
    }
    async function raceCancelled(correlation, work) {
      refuseCancelled(correlation);
      if (typeof isCancelled.watch !== "function") return await work;
      const cleanup = {};
      const cancelled = new Promise((_resolve, reject) => {
        cleanup.unwatch = isCancelled.watch(correlation, () => {
          reject(protocol.failure(FAILURE.CANCELLED, "The request was cancelled."));
        });
      });
      Promise.resolve(work).catch(() => {
      });
      try {
        return await Promise.race([work, cancelled]);
      } finally {
        cleanup.unwatch?.();
      }
    }
    async function settleNavigation(tabId, targetUrl, correlation) {
      const onUpdated = chromeApi.tabs.onUpdated;
      if (!onUpdated?.addListener || !onUpdated?.removeListener) {
        await sleep(HISTORY_SETTLE_MS);
        return;
      }
      let listener;
      const cleanup = {};
      const updated = new Promise((resolve) => {
        listener = (id, changeInfo, tab) => {
          if (id !== tabId) return;
          if (changeInfo.status === STATUS_LOADING || changeInfo.url === targetUrl || tab?.status === STATUS_COMPLETE && tab?.url === targetUrl) {
            resolve();
          }
        };
        onUpdated.addListener(listener);
      });
      const racers = [sleep(HISTORY_SETTLE_MS), updated];
      if (typeof isCancelled.watch === "function") {
        racers.push(new Promise((resolve) => {
          cleanup.unwatch = isCancelled.watch(correlation, resolve);
        }));
      }
      const dialog = lifecycle.watchDialog?.(tabId) ?? null;
      if (dialog) racers.push(dialog.opened);
      try {
        await Promise.race(racers);
      } finally {
        onUpdated.removeListener(listener);
        cleanup.unwatch?.();
        dialog?.forget();
      }
    }
    async function waitForReady(tabId, timeoutMs, correlation) {
      const deadline = now() + timeoutMs;
      const dialog = lifecycle.watchDialog?.(tabId) ?? null;
      let openedType = null;
      let dialogReady = false;
      let onDialog = dialog ? dialog.opened.then((type) => {
        dialogReady = true;
        openedType = type;
        return { kind: "dialog", type };
      }) : null;
      const cleanup = {};
      const cancelled = typeof isCancelled.watch === "function" ? new Promise((resolve) => {
        cleanup.unwatch = isCancelled.watch(correlation, () => resolve({ kind: "cancelled" }));
      }) : null;
      const ignoreDialog = (type) => beforeUnloadTabs.has(tabId) && type === BEFORE_UNLOAD;
      try {
        for (; ; ) {
          refuseCancelled(correlation);
          const tab = await requireTab(tabId);
          if (tab.status === STATUS_COMPLETE) return tab;
          if (tab.status !== STATUS_LOADING && (tab.url || tab.pendingUrl)) return tab;
          if (dialogReady) {
            dialogReady = false;
            onDialog = null;
            if (!ignoreDialog(openedType)) return tab;
          }
          if (now() >= deadline) throw protocol.failure(FAILURE.TIMEOUT, `The tab did not become ready in ${timeoutMs} ms.`);
          const racers = [sleep(READY_POLL_MS).then(() => ({ kind: "poll" }))];
          if (onDialog) racers.push(onDialog);
          if (cancelled) racers.push(cancelled);
          const woke = await Promise.race(racers);
          if (woke.kind === "cancelled") refuseCancelled(correlation);
          if (woke.kind === "dialog") {
            dialogReady = false;
            onDialog = null;
            if (!ignoreDialog(woke.type)) return await requireTab(tabId);
          }
        }
      } finally {
        dialog?.forget();
        cleanup.unwatch?.();
      }
    }
    async function preserveTabsEnabled() {
      const stored = await chromeApi.storage.local.get(state.PRESERVE_TABS_KEY);
      return stored[state.PRESERVE_TABS_KEY] !== false;
    }
    const listTabs = check.handler({
      addresses: false,
      validate(args) {
        requireArgs(args);
        if (args.tab_ids === void 0 || args.tab_ids === null) return;
        if (!Array.isArray(args.tab_ids)) throw invalid("tab_ids must be a list of tab ids.");
        for (const id of args.tab_ids) requireTabId(id, "tab_ids entry");
      },
      /** Resolves `Tabs`: the named tabs and the tabs they opened, or every tab. Reads only: no debugger, no custody. */
      async run(args) {
        const named = Array.isArray(args.tab_ids) ? new Set(args.tab_ids) : null;
        const all = await chromeApi.tabs.query({});
        return {
          tabs: all.filter((tab) => !named || tab.id !== void 0 && named.has(tab.id) || tab.openerTabId !== void 0 && named.has(tab.openerTabId)).map(tabFact)
        };
      }
    });
    const openTab = check.handler({
      addresses: false,
      validate(args) {
        requireArgs(args);
        if (args.adopt_tab_id !== void 0) requireTabId(args.adopt_tab_id, "adopt_tab_id");
        if (args.adopt_tab_id === void 0 && args.url === void 0) throw invalid("open_tab requires a url unless it adopts a tab.");
        if (args.url !== void 0) requireText(args.url, "url", protocol.URL_CHARS);
        requireText(args.group_key, "group_key", GROUP_KEY_CHARS);
        requireText(args.group_title, "group_title", protocol.GROUP_TITLE_CHARS);
        if (typeof args.focus_window !== "boolean") throw invalid("focus_window must be true or false.");
        requireInteger(args.ready_timeout_ms, "ready_timeout_ms");
      },
      /**
       * Resolves `TabOpened`. Adopts the named tab (moving it into the group, unless the person put it
       * in a group of their own) or creates a tab in the group's window, then marks the tab
       * controlled and waits for it to be ready.
       */
      async run(args, fx, correlation) {
        let tab;
        if (args.adopt_tab_id !== void 0) {
          const existing = await requireTab(args.adopt_tab_id);
          const existingId = existing.id;
          fx.watch(existingId);
          const placed = await adoptGroupedTab(existingId, args, fx, correlation);
          const updated = await chromeApi.tabs.update(existingId, args.url ? { url: args.url, active: true } : { active: true });
          if (args.focus_window) await chromeApi.windows.update(placed.windowId, { focused: true });
          if (args.url && updated?.status === STATUS_COMPLETE && updated?.url !== args.url) {
            await settleNavigation(existingId, args.url, correlation);
          }
          tab = existing;
        } else {
          tab = await createGroupedTab(args, fx, correlation);
        }
        const tabId = tab.id;
        await raceCancelled(correlation, controlled.manage(tabId));
        refuseCancelled(correlation);
        const ready = await waitForReady(tabId, args.ready_timeout_ms, correlation);
        return { tab: tabFact(ready), adopted: args.adopt_tab_id !== void 0 };
      }
    });
    async function traverseHistory(tabId, direction, fx, correlation) {
      await lifecycle.withLease(tabId, async () => {
        const history = await lifecycle.cdp({ tabId }, CDP.PAGE_GET_NAVIGATION_HISTORY);
        const step = direction === TARGET.BACK ? -1 : 1;
        const entry = Array.isArray(history?.entries) && typeof history.currentIndex === "number" && Number.isSafeInteger(history.currentIndex) ? history.entries[history.currentIndex + step] : void 0;
        if (typeof entry?.id !== "number" || !Number.isSafeInteger(entry.id)) {
          throw protocol.failure(FAILURE.NO_HISTORY_ENTRY, NO_ENTRY_MESSAGE[direction]);
        }
        fx.dispatched = true;
        await lifecycle.cdp({ tabId }, CDP.PAGE_NAVIGATE_TO_HISTORY_ENTRY, { entryId: entry.id });
      }, leaseOptions(correlation));
    }
    const navigate = check.handler({
      addresses: true,
      validate(args) {
        requireArgs(args);
        requireTabId(args.tab_id);
        if (!isObject(args.to) || !protocol.isKnown("navigation_targets", args.to.to)) throw invalid("to must name a navigation target.");
        if (args.to.to === TARGET.URL) requireText(args.to.url, "to.url", protocol.URL_CHARS);
        requireOptionalBoolean(args.to.bypass_cache, "to.bypass_cache");
        requireOptionalBoolean(args.discard_beforeunload, "discard_beforeunload");
        requireInteger(args.ready_timeout_ms, "ready_timeout_ms");
      },
      /**
       * Resolves `Navigated`. Loads a url, or goes back, forward or reloads, then waits for the tab.
       * With `discard_beforeunload` the tab is attached for the duration so its beforeunload dialog
       * is accepted instead of blocking.
       */
      async run(args, fx, correlation) {
        await requireTab(args.tab_id);
        fx.watch(args.tab_id);
        const discard = args.discard_beforeunload === true;
        if (discard) {
          await lifecycle.acquire(args.tab_id, leaseOptions(correlation));
          beforeUnloadTabs.set(args.tab_id, (beforeUnloadTabs.get(args.tab_id) ?? 0) + 1);
        }
        try {
          if (args.to.to === TARGET.URL) {
            fx.dispatched = true;
            const updated = await chromeApi.tabs.update(args.tab_id, { url: args.to.url, active: true });
            if (updated?.status === STATUS_COMPLETE && updated?.url !== args.to.url) {
              await settleNavigation(args.tab_id, args.to.url, correlation);
            }
          } else if (args.to.to === TARGET.BACK || args.to.to === TARGET.FORWARD) {
            await traverseHistory(args.tab_id, args.to.to, fx, correlation);
            await sleep(HISTORY_SETTLE_MS);
          } else {
            fx.dispatched = true;
            await chromeApi.tabs.reload(args.tab_id, { bypassCache: Boolean(args.to.bypass_cache) });
            await sleep(HISTORY_SETTLE_MS);
          }
          return { tab: tabFact(await waitForReady(args.tab_id, args.ready_timeout_ms, correlation)) };
        } finally {
          if (discard) {
            const remaining = (beforeUnloadTabs.get(args.tab_id) ?? 1) - 1;
            if (remaining > 0) beforeUnloadTabs.set(args.tab_id, remaining);
            else beforeUnloadTabs.delete(args.tab_id);
            await lifecycle.release(args.tab_id);
          }
        }
      }
    });
    const focusTab = check.handler({
      addresses: true,
      validate(args) {
        requireArgs(args);
        requireTabId(args.tab_id);
      },
      /** Resolves `TabFocused`: makes the tab active in its window and focuses the window. */
      async run(args, fx) {
        await requireTab(args.tab_id);
        fx.watch(args.tab_id);
        fx.dispatched = true;
        const tab = await chromeApi.tabs.update(args.tab_id, { active: true });
        const win = await chromeApi.windows.update(tab.windowId, { focused: true });
        return { tab_id: args.tab_id, active: Boolean(tab.active), window_focused: Boolean(win.focused) };
      }
    });
    const closeTab = check.handler({
      addresses: false,
      validate(args) {
        requireArgs(args);
        requireTabId(args.tab_id);
        requireOptionalBoolean(args.released, "released");
      },
      /**
       * Resolves `TabClosed`. The person's preserve-tabs choice vetoes the close with
       * `local_interlock`; a released close that is vetoed still ends Ghostlight's control of the tab
       * and takes it out of Ghostlight's group.
       */
      async run(args, fx) {
        if (await preserveTabsEnabled()) {
          if (args.released === true) {
            await controlled.release(args.tab_id);
            await leaveOwnGroup(args.tab_id);
          }
          throw protocol.failure(FAILURE.LOCAL_INTERLOCK, INTERLOCK_MESSAGE);
        }
        await requireTab(args.tab_id);
        fx.dispatched = true;
        await chromeApi.tabs.remove(args.tab_id);
        return { tab_id: args.tab_id };
      }
    });
    const setZoom = check.handler({
      addresses: true,
      validate(args) {
        requireArgs(args);
        requireTabId(args.tab_id);
        if (typeof args.zoom !== "number" || !Number.isFinite(args.zoom) || args.zoom < 0) throw invalid("zoom must be a number of at least 0.");
      },
      /** Resolves `Zoomed` with the zoom the browser settled on. Chrome's own range check is `browser_refused`. */
      async run(args, fx) {
        await requireTab(args.tab_id);
        fx.watch(args.tab_id);
        fx.dispatched = true;
        try {
          await chromeApi.tabs.setZoom(args.tab_id, args.zoom);
        } catch (error) {
          throw protocol.failure(FAILURE.BROWSER_REFUSED, shared.bounded(errorMessage(error) ?? "The browser refused the zoom level.", MESSAGE_CHARS));
        }
        return { tab_id: args.tab_id, zoom: await chromeApi.tabs.getZoom(args.tab_id) };
      }
    });
    const resizeWindow = check.handler({
      addresses: true,
      validate(args) {
        requireArgs(args);
        requireTabId(args.tab_id);
        if (typeof args.width !== "number" || !Number.isSafeInteger(args.width) || args.width < WIDTH_LIMITS.min || args.width > WIDTH_LIMITS.max) {
          throw invalid(`Window width must be between ${WIDTH_LIMITS.min} and ${WIDTH_LIMITS.max}.`);
        }
        if (typeof args.height !== "number" || !Number.isSafeInteger(args.height) || args.height < HEIGHT_LIMITS.min || args.height > HEIGHT_LIMITS.max) {
          throw invalid(`Window height must be between ${HEIGHT_LIMITS.min} and ${HEIGHT_LIMITS.max}.`);
        }
      },
      /** Resolves `WindowResized`: the window's size afterwards and every tab that shares it. */
      async run(args, fx) {
        const tab = await requireTab(args.tab_id);
        fx.watch(args.tab_id);
        fx.dispatched = true;
        const resized = await chromeApi.windows.update(tab.windowId, { width: args.width, height: args.height });
        const inWindow = await chromeApi.tabs.query({ windowId: tab.windowId });
        return {
          tab_id: args.tab_id,
          width: typeof resized?.width === "number" && Number.isSafeInteger(resized.width) ? resized.width : args.width,
          height: typeof resized?.height === "number" && Number.isSafeInteger(resized.height) ? resized.height : args.height,
          affected_tab_ids: sortedUnique([...inWindow.map((item) => item.id).filter((id) => typeof id === "number" && Number.isSafeInteger(id)), args.tab_id])
        };
      }
    });
    async function acceptBeforeUnload(tabId, dialog) {
      if (!beforeUnloadTabs.has(tabId) || dialog?.type !== BEFORE_UNLOAD) return false;
      const target = dialog.sessionId ? { tabId, sessionId: dialog.sessionId } : { tabId };
      await lifecycle.cdp(target, CDP.PAGE_HANDLE_JAVASCRIPT_DIALOG, { accept: true });
      return true;
    }
    async function shareTab(original, key, title) {
      return serialized(async () => {
        const tabId = original.id;
        const read = () => requireTab(tabId);
        const unchanged = (tab) => tab.active && tab.windowId === original.windowId && tab.url === original.url && tab.pendingUrl === original.pendingUrl;
        let ownGroup;
        let expectedGroup = original.groupId;
        let titled = false;
        async function current() {
          if (ownGroup !== void 0 && (await chromeApi.tabGroups.get(ownGroup)).title !== title) {
            throw new Error("The selected tab group changed.");
          }
          const tab = await read();
          if (!unchanged(tab) || tab.groupId !== expectedGroup) throw new Error("The selected tab changed.");
          return tabFact(tab);
        }
        async function undo() {
          if (ownGroup === void 0) return;
          const tab = await read().catch(() => null);
          if (!tab || tab.windowId !== original.windowId || tab.groupId !== ownGroup) return;
          const group = await chromeApi.tabGroups.get(ownGroup);
          if (group.title !== title && (titled || group.title)) return;
          await chromeApi.tabs.ungroup(tabId);
        }
        try {
          if (key !== null && title !== null && (expectedGroup === void 0 || expectedGroup === NO_GROUP)) {
            requireText(key, "group_key", GROUP_KEY_CHARS);
            requireText(title, "group_title", protocol.GROUP_TITLE_CHARS);
            const group = (await chromeApi.tabGroups.query({})).filter((item) => item.windowId === original.windowId && item.title === title).sort(byGroupId)[0];
            await current();
            ownGroup = await chromeApi.tabs.group({ ...group ? { groupId: group.id } : {}, tabIds: [tabId] });
            expectedGroup = ownGroup;
            if (!group) await chromeApi.tabGroups.update(ownGroup, { title, color: GROUP_COLOR, collapsed: false });
            titled = true;
          }
          return { fact: await current(), current, undo };
        } catch (error) {
          await undo();
          throw error;
        }
      });
    }
    return Object.freeze({ listTabs, openTab, navigate, focusTab, closeTab, setZoom, resizeWindow, acceptBeforeUnload, shareTab });
  }
  return Object.freeze({ create, tabFact, GROUPS_KEY });
});
