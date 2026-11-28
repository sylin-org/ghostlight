(function installGhostlightSessions(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? { protocol: require("./protocol.js") } : { protocol: root.GhostlightProtocol });
  root.GhostlightSessions = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightSessionsApi(deps) {
  "use strict";
  const { protocol } = deps;
  const CDP = Object.freeze({
    PAGE_ENABLE: "Page.enable",
    PAGE_GET_FRAME_TREE: "Page.getFrameTree",
    PAGE_ADD_SCRIPT_TO_EVALUATE_ON_NEW_DOCUMENT: "Page.addScriptToEvaluateOnNewDocument",
    PAGE_REMOVE_SCRIPT_TO_EVALUATE_ON_NEW_DOCUMENT: "Page.removeScriptToEvaluateOnNewDocument",
    PAGE_CREATE_ISOLATED_WORLD: "Page.createIsolatedWorld",
    PAGE_GET_LAYOUT_METRICS: "Page.getLayoutMetrics",
    PAGE_CAPTURE_SCREENSHOT: "Page.captureScreenshot",
    PAGE_HANDLE_JAVASCRIPT_DIALOG: "Page.handleJavaScriptDialog",
    PAGE_START_SCREENCAST: "Page.startScreencast",
    PAGE_STOP_SCREENCAST: "Page.stopScreencast",
    PAGE_SCREENCAST_FRAME_ACK: "Page.screencastFrameAck",
    PAGE_GET_NAVIGATION_HISTORY: "Page.getNavigationHistory",
    PAGE_NAVIGATE_TO_HISTORY_ENTRY: "Page.navigateToHistoryEntry",
    RUNTIME_EVALUATE: "Runtime.evaluate",
    RUNTIME_CALL_FUNCTION_ON: "Runtime.callFunctionOn",
    RUNTIME_RELEASE_OBJECT: "Runtime.releaseObject",
    RUNTIME_RELEASE_OBJECT_GROUP: "Runtime.releaseObjectGroup",
    RUNTIME_RUN_IF_WAITING_FOR_DEBUGGER: "Runtime.runIfWaitingForDebugger",
    RUNTIME_TERMINATE_EXECUTION: "Runtime.terminateExecution",
    RUNTIME_ENABLE: "Runtime.enable",
    RUNTIME_DISABLE: "Runtime.disable",
    NETWORK_ENABLE: "Network.enable",
    NETWORK_DISABLE: "Network.disable",
    TARGET_SET_AUTO_ATTACH: "Target.setAutoAttach",
    DOM_GET_FRAME_OWNER: "DOM.getFrameOwner",
    DOM_RESOLVE_NODE: "DOM.resolveNode",
    INPUT_DISPATCH_MOUSE_EVENT: "Input.dispatchMouseEvent",
    INPUT_DISPATCH_KEY_EVENT: "Input.dispatchKeyEvent",
    INPUT_INSERT_TEXT: "Input.insertText",
    INPUT_DISPATCH_DRAG_EVENT: "Input.dispatchDragEvent",
    INPUT_SET_INTERCEPT_DRAGS: "Input.setInterceptDrags",
    INPUT_CANCEL_DRAGGING: "Input.cancelDragging",
    EMULATION_SET_FOCUS_EMULATION_ENABLED: "Emulation.setFocusEmulationEnabled",
    ACCESSIBILITY_GET_FULL_AX_TREE: "Accessibility.getFullAXTree",
    ACCESSIBILITY_QUERY_AX_TREE: "Accessibility.queryAXTree"
  });
  const CDP_ALLOW = Object.freeze(Object.values(CDP));
  const SESSION_UNKNOWN = "Session with given id not found";
  const SESSION_UNKNOWN_TEXT = new RegExp(SESSION_UNKNOWN, "i");
  const SESSION_ENDED = "frame's debugger session ended";
  const SESSION_ENDED_MESSAGE = `The ${SESSION_ENDED}.`;
  const SESSION_ENDED_TEXT = new RegExp(`${SESSION_UNKNOWN}|${SESSION_ENDED}`, "i");
  const SESSION_LOST_TEXT = new RegExp(`Debugger is not attached|Detached while handling command|Target closed|No session with given id|debugger session was released|${SESSION_ENDED_TEXT.source}`, "i");
  const allowed = new Set(CDP_ALLOW);
  const EVENT_ATTACHED = "Target.attachedToTarget";
  const EVENT_DETACHED = "Target.detachedFromTarget";
  const TARGET_IFRAME = "iframe";
  const DEFAULT_CHILD_SETUP_TIMEOUT_MS = 5e3;
  const iframeAutoAttach = Object.freeze({
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
    filter: Object.freeze([{ type: TARGET_IFRAME, exclude: false }])
  });
  function errorMessage(error) {
    if (error && typeof error === "object" && "message" in error) {
      return String(error.message ?? error);
    }
    return String(error);
  }
  function create(debuggerApi, {
    installer,
    onRelease = null,
    onSessionGone = null,
    protocolVersion = "1.3",
    childSetupTimeoutMs = DEFAULT_CHILD_SETUP_TIMEOUT_MS
  } = {}) {
    if (!debuggerApi?.attach || !debuggerApi?.detach || !debuggerApi?.sendCommand || !debuggerApi?.onEvent?.addListener) {
      throw new TypeError("debugger sessions require the Chrome debugger API");
    }
    if (typeof installer !== "function") {
      throw new TypeError("debugger sessions require an installer");
    }
    const tabs = /* @__PURE__ */ new Map();
    let focusEmulationEnabled = false;
    function cdp(target, method, params) {
      if (!allowed.has(method)) {
        return Promise.reject(protocol.failure(protocol.RECEIPT_FAILURE.BROWSER_REFUSED, `CDP method ${method} is not allowed`));
      }
      const record = target?.sessionId ? tabs.get(target.tabId)?.children.get(target.sessionId) : void 0;
      if (!record) return debuggerApi.sendCommand(target, method, params);
      let sent;
      try {
        sent = Promise.resolve(debuggerApi.sendCommand(target, method, params));
      } catch (error) {
        sent = Promise.reject(error);
      }
      return untilEnded(record, sent, (error) => {
        const current = target.sessionId ? tabs.get(target.tabId)?.children.get(target.sessionId) : void 0;
        if (current === record && target.sessionId && SESSION_UNKNOWN_TEXT.test(errorMessage(error))) {
          endSession(target.tabId, target.sessionId);
        }
      });
    }
    function untilEnded(record, work, afterRejection) {
      return new Promise((resolve, reject) => {
        const ended = () => reject(new Error(SESSION_ENDED_MESSAGE));
        record.waiters.add(ended);
        work.then(
          (value) => {
            record.waiters.delete(ended);
            resolve(value);
          },
          (error) => {
            record.waiters.delete(ended);
            reject(error);
            afterRejection?.(error);
          }
        );
      });
    }
    function tabState(tabId) {
      let state = tabs.get(tabId);
      if (!state) {
        state = {
          leases: 0,
          retained: false,
          retainVersion: 0,
          attached: false,
          prepared: false,
          pending: Promise.resolve(),
          pendingCount: 0,
          closing: false,
          generation: 0,
          focusEmulated: false,
          focusAttempted: false,
          dialog: null,
          dialogWaiters: /* @__PURE__ */ new Set(),
          domains: /* @__PURE__ */ new Set(),
          root: { target: Object.freeze({ tabId }), targetId: null, identifiers: [] },
          // Child session id -> { session, parent, waiters, setup, settled, failure }. `parent` is
          // the id of the session that announced the child, null for the root. `waiters` reject the
          // work pending on the child when it ends. `failure` is the error of its own setup.
          children: /* @__PURE__ */ new Map()
        };
        tabs.set(tabId, state);
      }
      return state;
    }
    function prune(tabId, state) {
      if (tabs.get(tabId) === state && !state.retained && !state.attached && state.pendingCount === 0 && state.leases === 0 && !state.dialog) {
        tabs.delete(tabId);
      }
    }
    function createSignal({ isCancelled, watchCancel, timeoutMs } = {}) {
      const hasTimeout = typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs >= 0;
      if (typeof isCancelled !== "function" && typeof watchCancel !== "function" && !hasTimeout) return null;
      let abortedError = null;
      const listeners = /* @__PURE__ */ new Set();
      let unwatch = null;
      let timer = null;
      const cancelledError = () => protocol.failure(protocol.RECEIPT_FAILURE.CANCELLED, "The request was cancelled.");
      const timeoutError = () => protocol.failure(protocol.RECEIPT_FAILURE.TIMEOUT, `The debugger session wait timed out after ${timeoutMs} ms.`);
      function cleanup() {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (typeof unwatch === "function") {
          try {
            unwatch();
          } catch (_error) {
          }
          unwatch = null;
        }
      }
      function abort(error) {
        if (abortedError) return;
        abortedError = error;
        cleanup();
        for (const listener of Array.from(listeners)) {
          try {
            listener(error);
          } catch (_error) {
          }
        }
        listeners.clear();
      }
      if (isCancelled?.()) {
        abortedError = cancelledError();
      } else {
        if (typeof watchCancel === "function") {
          unwatch = watchCancel(() => abort(cancelledError()));
          if (!abortedError && isCancelled?.()) abort(cancelledError());
        }
        if (hasTimeout && !abortedError) {
          timer = setTimeout(() => abort(timeoutError()), timeoutMs);
        }
      }
      return {
        get error() {
          return abortedError;
        },
        check() {
          if (!abortedError && isCancelled?.()) abort(cancelledError());
          if (abortedError) throw abortedError;
        },
        race(work) {
          if (!abortedError && isCancelled?.()) abort(cancelledError());
          if (abortedError) {
            Promise.resolve(work).catch(() => {
            });
            return Promise.reject(abortedError);
          }
          return new Promise((resolve, reject) => {
            const onAbort = (error) => reject(error);
            listeners.add(onAbort);
            Promise.resolve(work).then(
              (value) => {
                listeners.delete(onAbort);
                resolve(value);
              },
              (error) => {
                listeners.delete(onAbort);
                reject(error);
              }
            );
          });
        },
        cleanup
      };
    }
    function enqueue(tabId, state, action, signal = null) {
      signal?.check();
      state.pendingCount += 1;
      const turn = state.pending.then(() => {
        if (signal?.error) return void 0;
        signal?.check();
        return action(signal);
      }).finally(() => {
        state.pendingCount -= 1;
        prune(tabId, state);
      });
      state.pending = turn.catch(() => {
      });
      return signal ? signal.race(turn) : turn;
    }
    function answeredBeforeDialog(state, sent) {
      let wake;
      const shown = state.dialog ? Promise.resolve() : new Promise((resolve) => {
        wake = () => resolve();
        state.dialogWaiters.add(wake);
      });
      return Promise.race([sent.then(() => true), shown.then(() => false)]).finally(() => {
        if (wake) state.dialogWaiters.delete(wake);
      });
    }
    function watchDialog(tabId) {
      const state = tabState(tabId);
      let wake;
      const opened = state.dialog ? Promise.resolve(state.dialog.type) : new Promise((resolve) => {
        wake = resolve;
        state.dialogWaiters.add(wake);
      });
      return Object.freeze({
        opened,
        forget: () => {
          if (wake) state.dialogWaiters.delete(wake);
        }
      });
    }
    function requireNoDialog(tabId) {
      if (tabs.get(tabId)?.dialog) throw protocol.dialogOpen();
    }
    function clearAttachment(state) {
      state.attached = false;
      state.prepared = false;
      state.focusEmulated = false;
      state.focusAttempted = false;
      state.generation += 1;
      state.domains.clear();
      state.root.identifiers.length = 0;
      const records = Array.from(state.children.values());
      state.children.clear();
      for (const record of records) settlePending(record);
      if (state.dialog) state.dialog.sessionId = null;
    }
    function settlePending(record) {
      for (const ended of Array.from(record.waiters)) ended();
    }
    function endSession(tabId, sessionId) {
      const state = tabs.get(tabId);
      if (!state || !sessionId) return;
      const ending = /* @__PURE__ */ new Set([sessionId]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const [id, record] of state.children) {
          if (!ending.has(id) && record.parent !== null && ending.has(record.parent)) {
            ending.add(id);
            grew = true;
          }
        }
      }
      const ended = Array.from(state.children).filter(([id]) => ending.has(id));
      if (ended.length === 0) return;
      for (const [id] of ended) state.children.delete(id);
      const dialogSession = state.dialog && state.dialog.sessionId !== null && ending.has(state.dialog.sessionId) ? state.dialog.sessionId : null;
      if (dialogSession !== null) dropDialog(tabId, state).catch(() => {
      });
      for (const [id, record] of ended) {
        settlePending(record);
        try {
          onSessionGone?.(tabId, id, id === dialogSession);
        } catch (_error) {
        }
      }
    }
    async function waitForChildren(state, signalOrOptions = null) {
      const isSignal = (value) => value !== null && typeof value.race === "function";
      const ownSignal = signalOrOptions && !isSignal(signalOrOptions) ? createSignal(signalOrOptions) : null;
      const signal = ownSignal ?? (isSignal(signalOrOptions) ? signalOrOptions : null);
      try {
        for (; ; ) {
          signal?.check();
          const pending = Array.from(state.children.values()).filter((record) => !record.settled);
          if (pending.length === 0) break;
          const all = Promise.all(pending.map((record) => record.setup));
          const wait = signal ? signal.race(all) : all;
          if (!await answeredBeforeDialog(state, wait)) return;
        }
        for (const record of state.children.values()) {
          if (record.failure) throw record.failure;
        }
      } finally {
        ownSignal?.cleanup();
      }
    }
    async function setUpChild(record, sendResume) {
      const child = record.session;
      try {
        await cdp(child.target, CDP.PAGE_ENABLE);
        await installer(child);
        await cdp(child.target, CDP.TARGET_SET_AUTO_ATTACH, iframeAutoAttach);
      } finally {
        const resumed = sendResume();
        if (resumed) await resumed;
      }
    }
    function recordChild(tabId, state, parent, params) {
      const sessionId = params.sessionId;
      endSession(tabId, sessionId);
      const record = {
        session: {
          target: Object.freeze({ tabId, sessionId }),
          targetId: params.targetInfo?.targetId ?? null,
          identifiers: []
        },
        parent,
        waiters: /* @__PURE__ */ new Set(),
        setup: null,
        settled: false,
        failure: null
      };
      state.children.set(sessionId, record);
      const waitingForDebugger = Boolean(params.waitingForDebugger);
      let resumeSent = false;
      const sendResume = () => {
        if (!waitingForDebugger || resumeSent || state.children.get(sessionId) !== record) return null;
        resumeSent = true;
        return cdp(record.session.target, CDP.RUNTIME_RUN_IF_WAITING_FOR_DEBUGGER);
      };
      let timer = null;
      const timedOut = new Promise((resolve) => {
        if (!Number.isFinite(childSetupTimeoutMs) || childSetupTimeoutMs < 0) return;
        timer = setTimeout(() => {
          timer = null;
          if (state.children.get(sessionId) === record) {
            const resumed = sendResume();
            if (resumed) resumed.catch(() => {
            });
            endSession(tabId, sessionId);
          }
          resolve();
        }, childSetupTimeoutMs);
      });
      const setupWork = untilEnded(record, setUpChild(record, sendResume)).catch((error) => {
        if (state.children.get(sessionId) !== record) return;
        if (SESSION_LOST_TEXT.test(errorMessage(error))) {
          endSession(tabId, sessionId);
          return;
        }
        record.failure = error;
      }).finally(() => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      });
      record.setup = Promise.race([setupWork, timedOut]).then(() => {
        record.settled = true;
      });
    }
    debuggerApi.onEvent.addListener((source, method, params) => {
      const state = source?.tabId === void 0 ? void 0 : tabs.get(source.tabId);
      if (!state?.attached || !params?.sessionId || source.tabId === void 0) return;
      if (method === EVENT_ATTACHED && params.targetInfo?.type === TARGET_IFRAME) {
        recordChild(source.tabId, state, source.sessionId ?? null, { ...params, sessionId: params.sessionId });
      } else if (method === EVENT_DETACHED) {
        endSession(source.tabId, params.sessionId);
      }
    });
    async function detachSession(tabId, state) {
      if (!state.attached) return;
      try {
        await answeredBeforeDialog(state, Promise.resolve(onRelease?.(tabId)));
      } catch (_error) {
      }
      if (state.focusEmulated || state.focusAttempted) {
        try {
          if (await answeredBeforeDialog(state, cdp({ tabId }, CDP.EMULATION_SET_FOCUS_EMULATION_ENABLED, { enabled: false }))) {
            state.focusEmulated = false;
            state.focusAttempted = false;
          }
        } catch (_error) {
        }
      }
      try {
        await debuggerApi.detach({ tabId });
      } catch (error) {
        if (state.attached) throw error;
      }
      clearAttachment(state);
    }
    async function syncFocus(tabId, state) {
      while (state.attached) {
        const enabled = focusEmulationEnabled && state.retained && !state.closing;
        if (state.focusEmulated === enabled && !state.focusAttempted) return;
        if (state.dialog) return;
        const generation = state.generation;
        state.focusAttempted = true;
        let answered;
        try {
          answered = await answeredBeforeDialog(state, cdp({ tabId }, CDP.EMULATION_SET_FOCUS_EMULATION_ENABLED, { enabled }));
        } catch (error) {
          await detachSession(tabId, state);
          throw error;
        }
        if (!answered || state.generation !== generation) return;
        state.focusEmulated = enabled;
        state.focusAttempted = false;
      }
    }
    async function ensureAttached(tabId, state, signal = null) {
      if (state.closing) throw new Error("The debugger session was released.");
      signal?.check();
      const race = (work) => signal ? signal.race(work) : Promise.resolve(work);
      try {
        if (!state.attached) {
          const attaching = debuggerApi.attach({ tabId }, protocolVersion);
          attaching.then(() => {
            if (signal?.error && !state.attached && !state.retained && state.leases === 0 && !state.dialog) {
              debuggerApi.detach({ tabId }).catch(() => {
              });
            }
          }, () => {
          });
          await race(attaching);
          state.attached = true;
          await race(cdp(state.root.target, CDP.PAGE_ENABLE));
          state.domains.add("Page");
        }
        if (!state.prepared) {
          const generation = state.generation;
          await race(Promise.resolve().then(() => installer(state.root)));
          await race(cdp(state.root.target, CDP.TARGET_SET_AUTO_ATTACH, iframeAutoAttach));
          if (state.generation !== generation) throw new Error("The debugger session was released during setup.");
          state.prepared = true;
        }
        await waitForChildren(state, signal);
        await race(syncFocus(tabId, state));
        if (!state.attached || state.closing) throw new Error("The debugger session was released during setup.");
      } catch (error) {
        if (error !== signal?.error || !state.prepared) {
          await detachSession(tabId, state);
        }
        throw error;
      }
    }
    async function settle(tabId, state) {
      if (!state.retained && state.leases === 0 && !state.dialog) await detachSession(tabId, state);
    }
    async function acquire(tabId, options) {
      const signal = createSignal(options);
      signal?.check();
      const state = tabState(tabId);
      state.leases += 1;
      let givenBack = false;
      const giveBack = () => {
        if (givenBack) return;
        givenBack = true;
        state.leases = Math.max(0, state.leases - 1);
        prune(tabId, state);
      };
      try {
        await enqueue(tabId, state, (activeSignal) => ensureAttached(tabId, state, activeSignal), signal);
      } catch (error) {
        giveBack();
        if (error === signal?.error && state.attached && !state.retained && state.leases === 0 && !state.dialog) {
          enqueue(tabId, state, () => settle(tabId, state)).catch(() => {
          });
        }
        throw error;
      } finally {
        signal?.cleanup();
      }
    }
    async function withLease(tabId, work, options) {
      await acquire(tabId, options);
      try {
        return await work();
      } finally {
        await release(tabId);
      }
    }
    async function retain(tabId, options) {
      const signal = createSignal(options);
      signal?.check();
      const state = tabState(tabId);
      const wasRetained = state.retained;
      const mark = state.retainVersion + 1;
      state.retainVersion = mark;
      state.retained = true;
      try {
        await enqueue(tabId, state, (activeSignal) => ensureAttached(tabId, state, activeSignal), signal);
      } catch (error) {
        if (error === signal?.error && state.retainVersion === mark && !wasRetained) {
          state.retained = false;
          prune(tabId, state);
          if (state.attached && state.leases === 0 && !state.dialog) {
            enqueue(tabId, state, () => settle(tabId, state)).catch(() => {
            });
          }
        }
        throw error;
      } finally {
        signal?.cleanup();
      }
    }
    async function unretain(tabId) {
      const state = tabs.get(tabId);
      if (!state) return;
      state.retainVersion += 1;
      state.retained = false;
      await enqueue(tabId, state, async () => {
        await syncFocus(tabId, state);
        await settle(tabId, state);
      });
    }
    async function setFocusEmulationEnabled(enabled) {
      focusEmulationEnabled = Boolean(enabled);
      const results = await Promise.allSettled(Array.from(tabs, ([tabId, state]) => enqueue(tabId, state, () => syncFocus(tabId, state))));
      const errors = results.filter((result) => result.status === "rejected").map((result) => result.reason);
      if (errors.length) throw new AggregateError(errors, "Could not update controlled-tab focus.");
    }
    async function release(tabId) {
      const state = tabs.get(tabId);
      if (!state || state.leases === 0) return;
      state.leases -= 1;
      await enqueue(tabId, state, () => settle(tabId, state));
    }
    function openDialog(tabId, { type, message = "", defaultPrompt = "", url = "", sessionId = null } = {}) {
      if (sessionId !== null && !tabs.get(tabId)?.children.has(sessionId)) return false;
      const state = tabState(tabId);
      state.dialog = { type: type || protocol.UNKNOWN_DIALOG_TYPE, message, defaultPrompt, url, sessionId };
      for (const wake of state.dialogWaiters) wake(state.dialog.type);
      return true;
    }
    function dropDialog(tabId, state) {
      state.dialog = null;
      return enqueue(tabId, state, async () => {
        await syncFocus(tabId, state).catch(() => {
        });
        await settle(tabId, state);
      });
    }
    async function closeDialog(tabId) {
      const state = tabs.get(tabId);
      if (!state) return;
      await dropDialog(tabId, state);
    }
    function currentDialog(tabId) {
      const dialog = tabs.get(tabId)?.dialog;
      return dialog ? { ...dialog } : null;
    }
    async function enableDomain(tabId, domain) {
      const state = tabState(tabId);
      return enqueue(tabId, state, async () => {
        await ensureAttached(tabId, state);
        if (state.domains.has(domain)) return false;
        await cdp(state.root.target, `${domain}.enable`);
        state.domains.add(domain);
        return true;
      });
    }
    async function disableDomain(tabId, domain) {
      const state = tabs.get(tabId);
      if (!state || domain === "Page") return;
      await enqueue(tabId, state, async () => {
        if (!state.attached || !state.domains.has(domain)) return;
        try {
          await answeredBeforeDialog(state, cdp(state.root.target, `${domain}.disable`));
        } finally {
          state.domains.delete(domain);
        }
      });
    }
    function detached(tabId) {
      const state = tabs.get(tabId);
      if (!state) return;
      clearAttachment(state);
      prune(tabId, state);
    }
    function forget(tabId) {
      const state = tabs.get(tabId);
      if (state) {
        state.retainVersion += 1;
        state.closing = true;
        clearAttachment(state);
      }
      tabs.delete(tabId);
    }
    async function detachAll() {
      const results = await Promise.allSettled(Array.from(tabs, async ([tabId, state]) => {
        state.retainVersion += 1;
        state.retained = false;
        state.closing = true;
        state.leases = 0;
        try {
          await enqueue(tabId, state, () => detachSession(tabId, state));
        } finally {
          state.dialog = null;
          if (!state.attached && tabs.get(tabId) === state) tabs.delete(tabId);
        }
      }));
      const errors = results.filter((result) => result.status === "rejected").map((result) => result.reason);
      if (errors.length) throw new AggregateError(errors, "Could not release every debugger session.");
    }
    function attachedCount() {
      return Array.from(tabs.values()).filter((state) => state.attached).length;
    }
    function rootSession(tabId) {
      const state = tabs.get(tabId);
      return state?.attached ? state.root : null;
    }
    function childSessions(tabId) {
      const state = tabs.get(tabId);
      return state?.attached ? Array.from(state.children.values(), (record) => record.session) : [];
    }
    async function forEachSession(visit) {
      const results = await Promise.allSettled(Array.from(tabs, ([tabId, state]) => state.attached ? enqueue(tabId, state, async () => {
        const errors2 = [];
        for (const record of [null, ...state.children.values()]) {
          if (state.dialog) break;
          if (record && state.children.get(record.session.target.sessionId ?? "") !== record) continue;
          const session = record ? record.session : state.root;
          try {
            await answeredBeforeDialog(state, Promise.resolve().then(() => visit(session)));
          } catch (error) {
            errors2.push(error);
          }
        }
        if (errors2.length) throw new AggregateError(errors2, "Could not visit every debugger session.");
      }) : Promise.resolve()));
      const errors = results.filter((result) => result.status === "rejected").flatMap((result) => {
        const reason = result.reason;
        return reason?.errors ?? [result.reason];
      });
      if (errors.length) throw new AggregateError(errors, "Could not visit every debugger session.");
    }
    return Object.freeze({
      cdp,
      acquire,
      withLease,
      retain,
      unretain,
      setFocusEmulationEnabled,
      release,
      openDialog,
      closeDialog,
      currentDialog,
      watchDialog,
      requireNoDialog,
      enableDomain,
      disableDomain,
      detached,
      endSession,
      forget,
      detachAll,
      attachedCount,
      rootSession,
      childSessions,
      forEachSession
    });
  }
  return Object.freeze({ create, CDP, CDP_ALLOW, SESSION_LOST_TEXT, SESSION_ENDED_TEXT });
});
