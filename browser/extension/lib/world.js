(function installGhostlightWorld(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? { protocol: require("./protocol.js"), sessions: require("./sessions.js"), shared: require("./shared.js"), args: require("./arguments.js") } : { protocol: root.GhostlightProtocol, sessions: root.GhostlightSessions, shared: root.GhostlightShared, args: root.GhostlightArguments });
  root.GhostlightWorld = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightWorldApi(deps) {
  "use strict";
  const protocol = deps.protocol;
  const sessions = deps.sessions;
  const shared = deps.shared;
  const check = deps.args;
  const { CDP } = sessions;
  const WORLD = protocol.WORLD_NAME;
  const MESSAGE_CHARS = 500;
  const ASSET_ID = /^[0-9a-f]{64}$/;
  const RUNTIME_MISSING = "runtime_missing";
  const SHIMS = Object.freeze({
    CALL: `async function(id, message, local, token, attachment, owned) {
    const rt = globalThis.__ghostlightRuntime;
    if (!rt || rt.id !== id) return { ok: false, error: { code: "runtime_missing", message: "Ghostlight page code is not installed in this document." } };
    return await rt.call(message, { local, token, attachment, owner: owned ? this : null }); }`,
    CANCEL: "function(token) { return globalThis.__ghostlightRuntime?.cancel(token) ?? false; }",
    AMBIENT: "function(id, local) { const rt = globalThis.__ghostlightRuntime; return rt?.id === id ? rt.ambient(local) : false; }",
    PRESENT: "function(id, signal, local) { const rt = globalThis.__ghostlightRuntime; return rt?.id === id ? rt.present(signal, local) : false; }",
    DISPOSE: "function() { globalThis.__ghostlightRuntime?.dispose(); return true; }",
    DPR: "function() { return globalThis.devicePixelRatio; }",
    // How the page sits in its window: the device pixel ratio and the window's inner size, read together.
    GEOMETRY: "function() { return { devicePixelRatio: globalThis.devicePixelRatio, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight }; }",
    DOC: "function() { return document; }"
  });
  const CALL = protocol.CALL_FAILURE;
  const ANSWER = Object.freeze({ RETURNED: "returned", FAILED: "failed", SKIPPED: "skipped" });
  const MODE = Object.freeze({ SEQUENCE: "sequence", PARALLEL: "parallel", RACE: "race" });
  const SKIPPED = Object.freeze({ status: ANSWER.SKIPPED });
  const CALL_ERRORS = Object.freeze([
    {
      pattern: /Cannot find context with specified id|Could not find object with given id|No frame with given id found/i,
      code: CALL.DOCUMENT_CHANGED,
      started: false,
      dropHandle: true
    },
    {
      pattern: /Execution context was destroyed|Inspected target navigated or closed/i,
      code: CALL.DOCUMENT_CHANGED,
      started: true,
      dropHandle: true
    },
    { pattern: sessions.SESSION_ENDED_TEXT, code: CALL.DOCUMENT_CHANGED, started: true, dropHandle: true },
    { pattern: sessions.SESSION_LOST_TEXT, code: CALL.SESSION_LOST, started: true, dropHandle: true },
    { pattern: /Object couldn't be returned by value/i, code: CALL.UNSERIALIZABLE, started: true, dropHandle: false }
  ]);
  function wrap(source) {
    return `function(__ghostlightAssetId) {
${source}
}`;
  }
  function registration(assets) {
    return `(${wrap(assets.source)})(${JSON.stringify(assets.id)});`;
  }
  function callFailure(code, startedFlag, message) {
    return Object.assign(new Error(message ?? code), { callCode: code, started: startedFlag });
  }
  const CALL_CODES = new Set(Object.values(CALL));
  function errorMessage(error) {
    if (error && typeof error === "object" && "message" in error) {
      const msg = error.message;
      return typeof msg === "string" ? msg : String(msg ?? error);
    }
    return error === void 0 ? void 0 : String(error);
  }
  function mapCallError(error) {
    const err = error;
    if (err?.callCode) return { code: err.callCode, started: Boolean(err.started), dropHandle: false };
    if (err?.code && CALL_CODES.has(err.code)) return { code: err.code, started: true, dropHandle: false };
    const text = String(err?.message ?? error);
    const known = CALL_ERRORS.find((entry) => entry.pattern.test(text));
    if (known) return { code: known.code, started: known.started, dropHandle: known.dropHandle };
    return { code: CALL.OTHER, started: true, dropHandle: false };
  }
  function okAnswer(answer) {
    return answer?.status === ANSWER.RETURNED && answer.envelope?.ok === true;
  }
  function started(answer) {
    return answer?.status === ANSWER.RETURNED || answer?.status === ANSWER.FAILED && answer.started === true;
  }
  function failed(code, startedFlag, message) {
    return { status: ANSWER.FAILED, code, message: shared.bounded(message ?? "", MESSAGE_CHARS), started: startedFlag };
  }
  function describe(exceptionDetails) {
    return exceptionDetails?.exception?.description ?? exceptionDetails?.text ?? "The page threw an exception.";
  }
  async function sha256Hex(subtle, text) {
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  function create({
    lifecycle,
    inventory,
    subtle = globalThis.crypto?.subtle,
    isCancelled = () => false,
    local = {},
    now = () => Date.now(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  } = {}) {
    if (!lifecycle?.cdp || !inventory?.snapshot) throw new TypeError("the world requires debugger sessions and an inventory");
    if (!subtle?.digest) throw new TypeError("the world requires crypto.subtle");
    const cdp = lifecycle.cdp;
    let assets = null;
    const handles = /* @__PURE__ */ new Map();
    const inflight = /* @__PURE__ */ new Map();
    const cancelledTokens = /* @__PURE__ */ new Set();
    const hiddenHolds = /* @__PURE__ */ new Map();
    const handleKey = (tabId, ref) => `${tabId}|${ref.frame_id}|${ref.loader_id}`;
    const tabPrefix = (tabId) => `${tabId}|`;
    function tabHandles(tabId) {
      const prefix = tabPrefix(tabId);
      return Array.from(handles).filter(([key]) => key.startsWith(prefix));
    }
    function dropHandle(tabId, ref) {
      if (ref) handles.delete(handleKey(tabId, ref));
    }
    async function setAssets(next) {
      if (typeof next?.source !== "string" || typeof next?.id !== "string" || !ASSET_ID.test(next.id)) return false;
      if (await sha256Hex(subtle, next.source) !== next.id) return false;
      if (assets?.id === next.id) return true;
      assets = Object.freeze({ id: next.id, source: next.source });
      handles.clear();
      try {
        await lifecycle.forEachSession(register);
      } catch (_error) {
      }
      return true;
    }
    function assetsId() {
      return assets?.id ?? null;
    }
    async function register(session) {
      if (!assets) return;
      for (const identifier2 of session.identifiers.splice(0)) {
        await cdp(session.target, CDP.PAGE_REMOVE_SCRIPT_TO_EVALUATE_ON_NEW_DOCUMENT, { identifier: identifier2 }).catch(() => {
        });
      }
      const { identifier } = await cdp(
        session.target,
        CDP.PAGE_ADD_SCRIPT_TO_EVALUATE_ON_NEW_DOCUMENT,
        { source: registration(assets), worldName: WORLD, runImmediately: true }
      );
      session.identifiers.push(identifier);
    }
    async function worldHandle(tabId, ref, snap) {
      const target = ref ?? snap.top;
      if (!target) throw callFailure(CALL.FRAME_MISSING, false, "The tab has no top document.");
      const key = handleKey(tabId, target);
      const known = handles.get(key);
      if (known) return known;
      const owner = snap.owner.get(target.frame_id);
      if (!owner) throw callFailure(CALL.FRAME_MISSING, false, "The frame is not in the tab.");
      if (owner.loaderId !== target.loader_id) throw callFailure(CALL.DOCUMENT_CHANGED, false, "The frame holds another document.");
      const { executionContextId } = await cdp(owner.session, CDP.PAGE_CREATE_ISOLATED_WORLD, { frameId: target.frame_id, worldName: WORLD });
      const { result } = await cdp(
        owner.session,
        CDP.RUNTIME_EVALUATE,
        { expression: "globalThis", contextId: executionContextId, objectGroup: WORLD }
      );
      if (await inventory.currentLoader(owner.session, target.frame_id) !== target.loader_id) {
        throw callFailure(CALL.DOCUMENT_CHANGED, false, "The frame changed document while its world was created.");
      }
      const handle = Object.freeze({ session: owner.session, global: result.objectId, ref: target });
      handles.set(key, handle);
      return handle;
    }
    async function ownerObject(tabId, ref, childFrameId, snap) {
      const handle = await worldHandle(tabId, ref, snap);
      const { executionContextId } = await cdp(handle.session, CDP.PAGE_CREATE_ISOLATED_WORLD, { frameId: handle.ref.frame_id, worldName: WORLD });
      let owner;
      try {
        owner = await cdp(handle.session, CDP.DOM_GET_FRAME_OWNER, { frameId: childFrameId });
      } catch (_error) {
        throw callFailure(CALL.OWNER_MISSING, false, "The frame has no owner element in this document.");
      }
      const { object } = await cdp(
        handle.session,
        CDP.DOM_RESOLVE_NODE,
        { backendNodeId: owner.backendNodeId, executionContextId, objectGroup: WORLD }
      );
      if (await inventory.currentLoader(handle.session, handle.ref.frame_id) !== handle.ref.loader_id) {
        cdp(handle.session, CDP.RUNTIME_RELEASE_OBJECT, { objectId: object.objectId }).catch(() => {
        });
        throw callFailure(CALL.DOCUMENT_CHANGED, false, "The frame changed document while its owner was resolved.");
      }
      return { handle, objectId: object.objectId };
    }
    function track(correlation, entry) {
      let set = inflight.get(correlation);
      if (!set) {
        set = /* @__PURE__ */ new Set();
        inflight.set(correlation, set);
      }
      set.add(entry);
    }
    function untrack(correlation, entry) {
      const entries = inflight.get(correlation);
      if (!entries) return;
      entries.delete(entry);
      if (entries.size === 0) inflight.delete(correlation);
    }
    function inflightOf(correlation) {
      return Array.from(inflight.get(correlation) ?? []);
    }
    function cancelToken(entry) {
      cancelledTokens.add(entry.token);
      cdp(
        entry.session,
        CDP.RUNTIME_CALL_FUNCTION_ON,
        { objectId: entry.global, functionDeclaration: SHIMS.CANCEL, arguments: [{ value: entry.token }] }
      ).catch(() => {
      });
    }
    async function raceDialogAndDeadline(tabId, deadline, call, cancel) {
      call.catch(() => {
      });
      const dialog = lifecycle.watchDialog(tabId);
      let timer = null;
      const expired = new Promise((resolve) => {
        if (Number.isFinite(deadline)) timer = setTimeout(resolve, Math.max(0, deadline - now()));
      });
      try {
        const winner = await Promise.race([
          call.then((reply) => ({ kind: "reply", reply })),
          dialog.opened.then(() => ({ kind: "dialog" })),
          expired.then(() => ({ kind: "expired" }))
        ]);
        if (winner.kind === "dialog") throw callFailure(CALL.DIALOG_OPEN, true, "A JavaScript dialog opened during the call.");
        if (winner.kind === "expired") {
          cancel();
          throw callFailure(CALL.TIMEOUT, true, "The call did not finish before its deadline.");
        }
        return winner.reply;
      } finally {
        if (timer !== null) clearTimeout(timer);
        dialog.forget();
      }
    }
    function localFacts(tabId) {
      const preferences = local.preferences?.() ?? {};
      return {
        preferences: { effects: preferences.effects !== false, captions: preferences.captions !== false },
        managed: Boolean(local.managed?.(tabId)),
        recording: Boolean(local.recording?.(tabId)),
        runtime: local.runtime?.() ?? protocol.RUNTIME_STATE.DISCONNECTED,
        hidden: (hiddenHolds.get(tabId) ?? 0) > 0
      };
    }
    function holdHidden(tabId) {
      hiddenHolds.set(tabId, (hiddenHolds.get(tabId) ?? 0) + 1);
    }
    function releaseHidden(tabId) {
      const count = (hiddenHolds.get(tabId) ?? 0) - 1;
      if (count > 0) hiddenHolds.set(tabId, count);
      else hiddenHolds.delete(tabId);
    }
    async function withHidden(tabId, work) {
      holdHidden(tabId);
      try {
        await ambientAll(tabId);
        return await work();
      } finally {
        releaseHidden(tabId);
        await ambientAll(tabId).catch(() => {
        });
      }
    }
    async function callOne(tabId, call, ctx) {
      try {
        return await attemptCall(tabId, call, ctx);
      } finally {
        cancelledTokens.delete(ctx.token);
      }
    }
    async function attemptCall(tabId, call, ctx) {
      if (!assets) return failed(CALL.OTHER, false, "No page assets have been received.");
      if (lifecycle.currentDialog(tabId)) return failed(CALL.DIALOG_OPEN, false, protocol.DIALOG_OPEN_MESSAGE);
      let reinstalled = false;
      for (; ; ) {
        let handle;
        let target;
        try {
          if (call.owner_of) ({ handle, objectId: target } = await ownerObject(tabId, call.frame ?? null, call.owner_of, ctx.snap));
          else {
            handle = await worldHandle(tabId, call.frame ?? null, ctx.snap);
            target = handle.global;
          }
        } catch (error) {
          const mapped = mapCallError(error);
          if (mapped.dropHandle) dropHandle(tabId, call.frame ?? ctx.snap.top);
          return failed(mapped.code, false, errorMessage(error));
        }
        const entry = { session: handle.session, global: handle.global, token: ctx.token };
        track(ctx.correlation, entry);
        try {
          if (cancelledTokens.has(ctx.token) || isCancelled(ctx.correlation)) {
            return failed(CALL.CANCELLED, false, "The call was cancelled before it started.");
          }
          const sent = cdp(handle.session, CDP.RUNTIME_CALL_FUNCTION_ON, {
            objectId: target,
            functionDeclaration: SHIMS.CALL,
            awaitPromise: true,
            returnByValue: true,
            arguments: [assets.id, call.message, localFacts(tabId), ctx.token, ctx.attachment ?? null, Boolean(call.owner_of)].map((value) => ({ value }))
          });
          const reply = await raceDialogAndDeadline(tabId, ctx.deadline, sent, () => cancelToken(entry));
          if (reply?.exceptionDetails) return failed(CALL.PAGE_EXCEPTION, true, describe(reply.exceptionDetails));
          const envelope = reply?.result?.value ?? null;
          if (envelope && !envelope.ok && envelope.error?.code === RUNTIME_MISSING && !reinstalled) {
            reinstalled = true;
            try {
              await cdp(
                handle.session,
                CDP.RUNTIME_CALL_FUNCTION_ON,
                { objectId: handle.global, functionDeclaration: wrap(assets.source), arguments: [{ value: assets.id }] }
              );
            } catch (error) {
              const mapped = mapCallError(error);
              if (mapped.dropHandle) dropHandle(tabId, handle.ref);
              return failed(mapped.code, false, errorMessage(error));
            }
            continue;
          }
          return { status: ANSWER.RETURNED, envelope };
        } catch (error) {
          const mapped = mapCallError(error);
          if (mapped.dropHandle) dropHandle(tabId, handle.ref);
          return failed(mapped.code, mapped.started, errorMessage(error));
        } finally {
          untrack(ctx.correlation, entry);
          if (call.owner_of) cdp(handle.session, CDP.RUNTIME_RELEASE_OBJECT, { objectId: target }).catch(() => {
          });
        }
      }
    }
    async function race(tabId, calls, contexts) {
      const answers = new Array(calls.length).fill(void 0);
      if (calls.length === 0) return answers;
      let finish;
      const done = new Promise((resolve) => {
        finish = resolve;
      });
      let remaining = calls.length;
      calls.forEach((call, index) => {
        callOne(tabId, call, contexts[index]).catch((error) => failed(CALL.OTHER, true, errorMessage(error))).then((answer) => {
          if (answers[index] !== void 0) return;
          answers[index] = answer;
          remaining -= 1;
          if (okAnswer(answer) || remaining === 0) finish();
        });
      });
      await done;
      const losers = /* @__PURE__ */ new Set();
      answers.forEach((answer, index) => {
        if (answer !== void 0) return;
        answers[index] = SKIPPED;
        losers.add(contexts[index].token);
      });
      for (const token of losers) cancelledTokens.add(token);
      const pending = Array.from(inflight.values(), (entries) => Array.from(entries)).flat().filter((entry) => losers.has(entry.token));
      pending.forEach(cancelToken);
      return answers;
    }
    function pruneHandles(tabId, snap) {
      for (const [key, handle] of tabHandles(tabId)) {
        const current = snap?.owner.get(handle.ref.frame_id);
        if (!current || current.loaderId !== handle.ref.loader_id) handles.delete(key);
      }
    }
    async function callPrimitive(args, fx, correlation) {
      return lifecycle.withLease(args.tab_id, async () => {
        let snap = null;
        try {
          snap = await inventory.snapshot(args.tab_id);
          inventory.checkGuard(args.guard, snap);
          fx.watch(args.tab_id);
          const deadline = now() + args.timeout_ms;
          const contexts = args.calls.map((_call, index) => ({ correlation, token: `${correlation}:${index}`, deadline, snap, attachment: null }));
          let answers;
          if (args.mode === MODE.SEQUENCE) {
            answers = [];
            for (const [index, call] of args.calls.entries()) {
              const skip = answers.some((answer) => !okAnswer(answer)) || isCancelled(correlation);
              answers.push(skip ? SKIPPED : await callOne(args.tab_id, call, contexts[index]));
            }
          } else if (args.mode === MODE.PARALLEL) {
            answers = await Promise.all(args.calls.map((call, index) => callOne(args.tab_id, call, contexts[index])));
          } else {
            answers = await race(args.tab_id, args.calls, contexts);
          }
          fx.dispatched = answers.some(started);
          if (isCancelled(correlation)) throw protocol.failure(CALL.CANCELLED, "The request was cancelled.");
          if (args.settle_ms) await sleep(args.settle_ms);
          return { answers };
        } finally {
          pruneHandles(args.tab_id, snap);
        }
      });
    }
    async function topHandle(tabId) {
      if (!lifecycle.rootSession(tabId)) return null;
      return worldHandle(tabId, null, await inventory.topSnapshot(tabId));
    }
    async function callShim(handle, functionDeclaration, args, options = {}) {
      return cdp(handle.session, CDP.RUNTIME_CALL_FUNCTION_ON, {
        objectId: handle.global,
        functionDeclaration,
        arguments: args.map((value) => ({ value })),
        returnByValue: true,
        ...options
      });
    }
    async function ambientAll(tabId, patch = {}) {
      if (!assets || lifecycle.currentDialog(tabId)) return false;
      const facts = { ...localFacts(tabId), ...patch };
      const targets = new Map(tabHandles(tabId));
      try {
        const top = await topHandle(tabId);
        if (top) targets.set(handleKey(tabId, top.ref), top);
      } catch (_error) {
      }
      const activeAssets = assets;
      const results = await Promise.all(Array.from(targets.values(), (handle) => callShim(handle, SHIMS.AMBIENT, [activeAssets.id, facts]).then((reply) => reply?.result?.value === true, () => false)));
      return results.some(Boolean);
    }
    async function present(tabId, ref, signal) {
      if (!assets || !lifecycle.rootSession(tabId)) return false;
      try {
        const snap = ref ? await inventory.snapshot(tabId) : await inventory.topSnapshot(tabId);
        const handle = await worldHandle(tabId, ref, snap);
        const reply = await callShim(handle, SHIMS.PRESENT, [assets.id, signal, localFacts(tabId)]);
        return reply?.result?.value === true;
      } catch (_error) {
        return false;
      }
    }
    async function disposeTab(tabId) {
      for (const [key, handle] of tabHandles(tabId)) {
        await callShim(handle, SHIMS.DISPOSE, []).catch(() => {
        });
        handles.delete(key);
      }
      const rootSession = lifecycle.rootSession(tabId);
      for (const session of rootSession ? [rootSession, ...lifecycle.childSessions(tabId)] : []) {
        await cdp(session.target, CDP.RUNTIME_RELEASE_OBJECT_GROUP, { objectGroup: WORLD }).catch(() => {
        });
        for (const identifier of session.identifiers.splice(0)) {
          await cdp(session.target, CDP.PAGE_REMOVE_SCRIPT_TO_EVALUATE_ON_NEW_DOCUMENT, { identifier }).catch(() => {
          });
        }
      }
    }
    function dropTab(tabId) {
      for (const [key] of tabHandles(tabId)) handles.delete(key);
      hiddenHolds.delete(tabId);
    }
    function sessionGone(tabId, sessionId) {
      for (const [key, handle] of tabHandles(tabId)) {
        if (handle.session.sessionId === sessionId) handles.delete(key);
      }
    }
    async function topValue(tabId, shim) {
      const handle = await topHandle(tabId);
      if (!handle) throw protocol.failure(CALL.SESSION_LOST, "The debugger is not attached to this tab.");
      const reply = await callShim(handle, shim, []);
      return reply?.result?.value;
    }
    function devicePixelRatio(tabId) {
      return topValue(tabId, SHIMS.DPR);
    }
    function pageGeometry(tabId) {
      return topValue(tabId, SHIMS.GEOMETRY);
    }
    async function documentObject(tabId, ref, snap) {
      const handle = await worldHandle(tabId, ref, snap);
      const reply = await callShim(handle, SHIMS.DOC, [], { returnByValue: false, objectGroup: WORLD });
      return reply?.result?.objectId;
    }
    function validateCall(request) {
      check.requireArgs(request);
      check.requireTabId(request.tab_id);
      if (!protocol.isKnown("call_modes", request.mode)) throw check.invalid("mode must name a call mode.");
      if (!Array.isArray(request.calls) || request.calls.length < 1 || request.calls.length > protocol.MAX_WORLD_CALLS) {
        throw check.invalid(`calls must list from 1 to ${protocol.MAX_WORLD_CALLS} calls.`);
      }
      request.calls.forEach((call, index) => check.requireWorldCall(call, `calls[${index}]`));
      check.optionalGuard(request.guard);
      check.requireInteger(request.settle_ms, "settle_ms");
      check.requireInteger(request.timeout_ms, "timeout_ms", { minimum: 1 });
    }
    const callSpec = check.handler({ addresses: true, validate: validateCall, run: callPrimitive });
    return Object.freeze({
      callSpec,
      setAssets,
      assetsId,
      register,
      callOne,
      callPrimitive,
      inflight: inflightOf,
      cancelToken,
      ambientAll,
      present,
      disposeTab,
      dropTab,
      sessionGone,
      devicePixelRatio,
      pageGeometry,
      documentObject,
      localFacts,
      withHidden
    });
  }
  return Object.freeze({ create, SHIMS, wrap, registration, mapCallError, okAnswer, started, SKIPPED });
});
