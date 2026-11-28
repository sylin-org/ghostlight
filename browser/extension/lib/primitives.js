(function installGhostlightPrimitives(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? {
    args: require("./arguments.js"),
    protocol: require("./protocol.js"),
    sessions: require("./sessions.js"),
    shared: require("./shared.js"),
    tabsApi: require("./tabs.js")
  } : {
    args: root.GhostlightArguments,
    protocol: root.GhostlightProtocol,
    sessions: root.GhostlightSessions,
    shared: root.GhostlightShared,
    tabsApi: root.GhostlightTabs
  });
  root.GhostlightPrimitives = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightPrimitivesApi(deps) {
  "use strict";
  const check = deps.args;
  const protocol = deps.protocol;
  const sessions = deps.sessions;
  const shared = deps.shared;
  const tabsApi = deps.tabsApi;
  const { CDP } = sessions;
  const CODE = protocol.RECEIPT_FAILURE;
  const CANCEL_TTL_MS = 6e4;
  const MESSAGE_CHARS = 500;
  const DIALOG_SETTLE_MS = 50;
  const DIALOG_PROMPT = "prompt";
  const NO_DIALOG = /No dialog is showing/;
  const AX_ROLE_CHARS = 100;
  const AX_TEXT_CHARS = 500;
  const AX_PROPERTIES = Object.freeze(/* @__PURE__ */ new Set(["checked", "disabled", "expanded", "focused", "required", "selected", "level"]));
  const DIALOG_OP = Object.freeze({ STATUS: "status", HANDLE: "handle" });
  const ERROR_PATTERNS = Object.freeze([
    { pattern: /No tab with (given )?id/i, code: CODE.TAB_MISSING },
    { pattern: sessions.SESSION_LOST_TEXT, code: CODE.SESSION_LOST },
    { pattern: /Cannot (attach|access)|(Another debugger|debugger) is already attached/i, code: CODE.DEBUGGER_UNAVAILABLE },
    { pattern: /^\s*\{\s*"code"\s*:\s*-?\d+/, code: CODE.BROWSER_REFUSED }
  ]);
  function failureCode(error) {
    const err = error;
    if (protocol.isKnown("receipt_failures", err?.code)) return err.code;
    const text = String(err?.message ?? error);
    const known = ERROR_PATTERNS.find((entry) => entry.pattern.test(text));
    if (known) return known.code;
    return Number.isInteger(err?.code) ? CODE.BROWSER_REFUSED : CODE.OTHER;
  }
  function createCancellations({ now = () => Date.now() } = {}) {
    const expiry = /* @__PURE__ */ new Map();
    const watchers = /* @__PURE__ */ new Map();
    function prune() {
      const current = now();
      for (const [correlation, until] of expiry) if (until <= current) expiry.delete(correlation);
    }
    function isCancelledBase(correlation) {
      const until = expiry.get(correlation);
      return until !== void 0 && until > now();
    }
    function watch(correlation, listener) {
      if (typeof listener !== "function") return () => {
      };
      if (isCancelledBase(correlation)) {
        try {
          listener();
        } catch (_error) {
        }
        return () => {
        };
      }
      let set = watchers.get(correlation);
      if (!set) {
        set = /* @__PURE__ */ new Set();
        watchers.set(correlation, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) watchers.delete(correlation);
      };
    }
    const isCancelled = Object.assign(isCancelledBase, { watch });
    return Object.freeze({
      /** Remembers a cancel for `correlation` and wakes any watchers waiting on it. */
      cancel(correlation) {
        prune();
        expiry.set(correlation, now() + CANCEL_TTL_MS);
        const set = watchers.get(correlation);
        if (!set) return;
        watchers.delete(correlation);
        for (const listener of set) {
          try {
            listener();
          } catch (_error) {
          }
        }
      },
      isCancelled,
      watch,
      /** Forgets the cancel for `correlation`: its primitive has ended. */
      forget(correlation) {
        expiry.delete(correlation);
        watchers.delete(correlation);
      }
    });
  }
  function validateTab(request) {
    check.requireArgs(request);
    check.requireTabId(request.tab_id);
  }
  function dialogUrl(dialog) {
    return dialog?.url ? { url: shared.bounded(dialog.url, protocol.URL_CHARS) } : {};
  }
  function validateDialog(request) {
    validateTab(request);
    if (!check.isObject(request.op) || !protocol.isKnown("dialog_ops", request.op.op)) throw check.invalid("op must name a dialog operation.");
    if (request.op.op === DIALOG_OP.HANDLE) {
      check.requireBoolean(request.op.accept, "op.accept");
      if (!check.absent(request.op.text) && typeof request.op.text !== "string") throw check.invalid("op.text must be text.");
    }
  }
  function validateAccessibility(request) {
    validateTab(request);
    check.requireFrameRef(request.frame);
    check.requireInteger(request.max_nodes, "max_nodes", { minimum: 1, maximum: protocol.MAX_AX_NODES });
    if (!check.absent(request.max_depth)) check.requireInteger(request.max_depth, "max_depth");
    if (!check.absent(request.query)) {
      if (!check.isObject(request.query)) throw check.invalid("query must be an object.");
      for (const field of ["role", "name"]) {
        if (!check.absent(request.query[field])) check.requireText(request.query[field], `query.${field}`, AX_TEXT_CHARS, { empty: true });
      }
    }
    check.optionalGuard(request.guard);
  }
  function axFact(node) {
    const fact = {
      node_id: String(node.nodeId),
      role: shared.bounded(node.role?.value, AX_ROLE_CHARS),
      name: shared.bounded(node.name?.value, AX_TEXT_CHARS)
    };
    if (node.parentId !== void 0) fact.parent_id = String(node.parentId);
    if (node.value?.value !== void 0) fact.value = shared.bounded(node.value.value, AX_TEXT_CHARS);
    const properties = (node.properties ?? []).filter((property) => AX_PROPERTIES.has(property.name) && property.value?.value !== void 0).map((property) => [property.name, String(property.value.value)]);
    if (properties.length > 0) fact.properties = properties;
    return fact;
  }
  function create({
    chromeApi = globalThis.chrome,
    send,
    controlled,
    cancellations,
    lifecycle,
    inventory,
    world,
    tabs,
    capture,
    input,
    buffers,
    evaluate,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  } = {}) {
    if (typeof send !== "function" || !controlled?.manage || !cancellations?.isCancelled) {
      throw new TypeError("the dispatcher requires a sender, the controlled-tab hook and the cancel registry");
    }
    if (!lifecycle?.cdp || !inventory?.snapshot || !world?.callSpec) {
      throw new TypeError("the dispatcher requires debugger sessions, an inventory and the world");
    }
    if (!chromeApi?.tabs?.get) throw new TypeError("the dispatcher requires chrome.tabs");
    const cdp = lifecycle.cdp;
    const inflight = /* @__PURE__ */ new Map();
    const watching = /* @__PURE__ */ new Map();
    function openEffects() {
      let tabId = null;
      const commits = [];
      const entry = { record: (url) => {
        commits.push(shared.bounded(url, protocol.URL_CHARS));
      } };
      const fx = {
        dispatched: false,
        /** Starts collecting the top-frame commits of a tab. A primitive follows one tab. */
        watch(id) {
          if (tabId === id) return;
          if (tabId !== null) throw new TypeError("an effect watch follows one tab");
          tabId = id;
          let set = watching.get(id);
          if (!set) {
            set = /* @__PURE__ */ new Set();
            watching.set(id, set);
          }
          set.add(entry);
        },
        /** Resolves `{ dispatched, committed_urls, tab? }`. The tab is read when something was dispatched against it. */
        async facts() {
          const facts = { dispatched: fx.dispatched, committed_urls: commits.slice() };
          if (fx.dispatched && tabId !== null) {
            try {
              facts.tab = tabsApi.tabFact(await chromeApi.tabs.get(tabId));
            } catch (_error) {
            }
          }
          return facts;
        },
        /** Ends the watch. */
        close() {
          if (tabId === null) return;
          const entries = watching.get(tabId);
          entries?.delete(entry);
          if (entries?.size === 0) watching.delete(tabId);
        }
      };
      return fx;
    }
    function leaseOptions(correlation) {
      return {
        isCancelled: () => cancellations.isCancelled(correlation),
        watchCancel: typeof cancellations.watch === "function" ? (listener) => cancellations.watch(correlation, listener) : void 0
      };
    }
    async function dialogStatus(request, correlation) {
      const tabId = request.tab_id;
      let dialog = lifecycle.currentDialog(tabId);
      if (!dialog) {
        dialog = await lifecycle.withLease(tabId, async () => {
          await sleep(DIALOG_SETTLE_MS);
          return lifecycle.currentDialog(tabId);
        }, leaseOptions(correlation));
      }
      return {
        present: Boolean(dialog),
        dialog_type: dialog?.type ?? protocol.UNKNOWN_DIALOG_TYPE,
        message: dialog ? shared.bounded(dialog.message, MESSAGE_CHARS) : void 0,
        // A prompt also says what its field holds: the text accept answers with.
        default_prompt: dialog?.type === DIALOG_PROMPT ? shared.bounded(dialog.defaultPrompt, MESSAGE_CHARS) : void 0,
        ...dialogUrl(dialog)
      };
    }
    function promptText(op, dialog) {
      return op.text ?? (op.accept && dialog?.type === DIALOG_PROMPT ? dialog.defaultPrompt : void 0);
    }
    async function dialogHandle(request, fx, correlation) {
      const tabId = request.tab_id;
      const op = request.op;
      return lifecycle.withLease(tabId, async () => {
        const dialog = lifecycle.currentDialog(tabId);
        try {
          fx.watch(tabId);
          fx.dispatched = true;
          const target = dialog?.sessionId ? { tabId, sessionId: dialog.sessionId } : { tabId };
          await cdp(target, CDP.PAGE_HANDLE_JAVASCRIPT_DIALOG, { accept: op.accept, promptText: promptText(op, dialog) });
          await lifecycle.closeDialog(tabId);
          return { present: true, dialog_type: dialog?.type ?? protocol.UNKNOWN_DIALOG_TYPE, handled: true, accepted: op.accept, ...dialogUrl(dialog) };
        } catch (error) {
          const cleared = Boolean(dialog) && !lifecycle.currentDialog(tabId);
          const msg = error && typeof error === "object" && "message" in error ? String(error.message) : "";
          if (!cleared && !NO_DIALOG.test(msg)) throw error;
          fx.dispatched = false;
          await lifecycle.closeDialog(tabId);
          return { present: false, dialog_type: protocol.UNKNOWN_DIALOG_TYPE, handled: false, accepted: false };
        }
      }, leaseOptions(correlation));
    }
    const dialogPrimitive = check.handler({
      addresses: true,
      validate: validateDialog,
      /**
       * Resolves `DialogFacts`. `status` reports the open dialog with its bounded message and, for a
       * prompt, the bounded text its field holds. `handle` accepts or dismisses it, with the prompt
       * text when given.
       */
      run(request, fx, correlation) {
        return request.op.op === DIALOG_OP.STATUS ? dialogStatus(request, correlation) : dialogHandle(request, fx, correlation);
      }
    });
    const accessibilityPrimitive = check.handler({
      addresses: true,
      validate: validateAccessibility,
      /**
       * Resolves `AxSnapshot`: the accessibility nodes of one frame, or the nodes matching a role
       * and name, at most `max_nodes`. The frame must still hold the loader the request named,
       * before and after the read.
       */
      async run(request, _fx, correlation) {
        const tabId = request.tab_id;
        return lifecycle.withLease(tabId, async () => {
          const snap = await inventory.snapshot(tabId);
          inventory.checkGuard(request.guard, snap);
          const owner = snap.owner.get(request.frame.frame_id);
          if (!owner || owner.loaderId !== request.frame.loader_id) {
            throw protocol.failure(CODE.DOCUMENT_CHANGED, "The frame changed since it was read.");
          }
          const raw = request.query ? await cdp(owner.session, CDP.ACCESSIBILITY_QUERY_AX_TREE, {
            objectId: await world.documentObject(tabId, request.frame, snap),
            role: request.query.role ?? void 0,
            accessibleName: request.query.name ?? void 0
          }) : await cdp(owner.session, CDP.ACCESSIBILITY_GET_FULL_AX_TREE, {
            frameId: request.frame.frame_id,
            depth: request.max_depth ?? void 0
          });
          if (await inventory.currentLoader(owner.session, request.frame.frame_id) !== request.frame.loader_id) {
            throw protocol.failure(CODE.DOCUMENT_CHANGED, "The frame changed while it was read.");
          }
          const nodes = (raw.nodes ?? []).filter((candidate) => !candidate.ignored);
          return { nodes: nodes.slice(0, request.max_nodes).map(axFact), truncated: nodes.length > request.max_nodes };
        }, leaseOptions(correlation));
      }
    });
    const handlers = Object.freeze({
      list_tabs: tabs.listTabs,
      open_tab: tabs.openTab,
      navigate: tabs.navigate,
      focus_tab: tabs.focusTab,
      close_tab: tabs.closeTab,
      set_zoom: tabs.setZoom,
      resize_window: tabs.resizeWindow,
      frames: inventory.framesSpec,
      call: world.callSpec,
      evaluate_main: evaluate.evaluateMain,
      view: capture.view,
      input: input.inputSpec,
      capture: capture.capture,
      dialog: dialogPrimitive,
      diagnostics: buffers.diagnostics,
      recording: buffers.recording,
      accessibility_snapshot: accessibilityPrimitive
    });
    for (const name of protocol.vocabulary.primitives) {
      if (!handlers[name]) throw new TypeError(`the primitive table has no handler for ${name}`);
    }
    function reply(correlation, receipt) {
      if (inflight.get(correlation)?.dropped) return;
      send({ kind: protocol.FRAME.RECEIPT, correlation, ...receipt });
    }
    function validated(spec, request) {
      try {
        spec.validate(request);
      } catch (error) {
        const err = error;
        throw protocol.isKnown("receipt_failures", err?.code) ? error : check.invalid(String(err?.message ?? error));
      }
    }
    function refuseCancelled(correlation) {
      if (cancellations.isCancelled(correlation)) throw protocol.failure(CODE.CANCELLED, "The request was cancelled.");
    }
    async function raceCancelled(correlation, work) {
      refuseCancelled(correlation);
      if (typeof cancellations.watch !== "function") return await work;
      const cleanup = {};
      const cancelled = new Promise((_resolve, reject2) => {
        cleanup.unwatch = cancellations.watch(correlation, () => {
          reject2(protocol.failure(CODE.CANCELLED, "The request was cancelled."));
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
    async function execute(correlation, spec, request) {
      const fx = openEffects();
      try {
        validated(spec, request);
        refuseCancelled(correlation);
        if (spec.addresses(request)) {
          await raceCancelled(correlation, controlled.manage(spec.tabOf(request)));
          refuseCancelled(correlation);
        }
        const ok = await spec.run(request, fx, correlation);
        return { ok, ...await fx.facts() };
      } catch (error) {
        const msg = error && typeof error === "object" && "message" in error ? error.message : error;
        const message = shared.bounded(msg, MESSAGE_CHARS);
        return { failure: failureCode(error), ...message ? { message } : {}, ...await fx.facts() };
      } finally {
        fx.close();
      }
    }
    async function run(correlation, primitive) {
      inflight.set(correlation, { dropped: false });
      try {
        const name = primitive?.name;
        const spec = typeof name === "string" && Object.hasOwn(handlers, name) ? handlers[name] : null;
        const receipt = spec ? await execute(correlation, spec, primitive?.args ?? {}) : { failure: CODE.UNSUPPORTED, dispatched: false, committed_urls: [] };
        reply(correlation, receipt);
      } finally {
        cancellations.forget(correlation);
        inflight.delete(correlation);
      }
    }
    function reject(correlation, code, reason) {
      cancellations.forget(correlation);
      reply(correlation, { failure: code, message: shared.bounded(reason, MESSAGE_CHARS), dispatched: false, committed_urls: [] });
    }
    function cancel(correlation) {
      cancellations.cancel(correlation);
      for (const entry of world.inflight(correlation)) world.cancelToken(entry);
    }
    function disconnect() {
      for (const [correlation, flight] of inflight) {
        flight.dropped = true;
        cancel(correlation);
      }
    }
    function committed(tabId, url) {
      for (const entry of watching.get(tabId) ?? []) entry.record(url);
    }
    return Object.freeze({
      run,
      reject,
      cancel,
      disconnect,
      committed,
      isCancelled: cancellations.isCancelled,
      handlers
    });
  }
  return Object.freeze({ create, createCancellations, failureCode, CODE });
});
