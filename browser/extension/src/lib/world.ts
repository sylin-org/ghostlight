// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- the isolated world of adapter protocol 4, extension side.

import type {
  Call,
  CallAnswer,
  CallFailure,
  Called,
  DocumentGuard,
  FrameFact,
  FrameRef,
  NoticeSignal,
  RuntimeControlState,
  WorldCall,
  WorldReply
} from "../../../protocol/protocol.d.ts";

export interface CdpTarget {
  readonly tabId: number;
  readonly sessionId?: string;
}

export interface CdpSession {
  target: CdpTarget;
  targetId: string | null;
  identifiers: string[];
}

export interface WorldAssets {
  readonly id: string;
  readonly source: string;
}

export interface WorldHandle {
  readonly session: CdpTarget;
  readonly global: string;
  readonly ref: FrameRef;
}

export interface InflightEntry {
  session: CdpTarget;
  global: string;
  token: string;
}

export interface LocalFacts {
  preferences: {
    effects: boolean;
    captions: boolean;
  };
  managed: boolean;
  recording: boolean;
  runtime: RuntimeControlState | "disconnected";
  hidden: boolean;
}

export interface LocalFactsSource {
  preferences?: () => { effects?: boolean; captions?: boolean } | null | undefined;
  managed?: (tabId: number) => boolean;
  recording?: (tabId: number) => boolean;
  runtime?: () => RuntimeControlState | "disconnected";
}

export interface FrameOwnerEntry {
  session: CdpTarget;
  loaderId: string;
  fact: FrameFact;
}

export interface InventorySnapshot {
  owner: Map<string, FrameOwnerEntry>;
  complete: boolean;
  unseen: string[];
  top: FrameRef | null;
}

export interface WorldCallContext {
  correlation: string;
  token: string;
  deadline: number;
  snap: InventorySnapshot;
  attachment: unknown;
}

export interface MappedCallError {
  code: CallFailure;
  started: boolean;
  dropHandle: boolean;
}

export interface PageGeometry {
  devicePixelRatio?: number;
  innerWidth?: number;
  innerHeight?: number;
}

export interface WorldFx {
  dispatched: boolean;
  watch: (tabId: number) => void;
}

export interface WorldLifecycle {
  cdp: <T = any>(target: CdpTarget, method: string, params?: Record<string, unknown>) => Promise<T>;
  withLease: <T>(tabId: number, work: () => Promise<T> | T) => Promise<T>;
  rootSession: (tabId: number) => CdpSession | null;
  childSessions: (tabId: number) => CdpSession[];
  currentDialog: (tabId: number) => unknown;
  watchDialog: (tabId: number) => { readonly opened: Promise<string>; readonly forget: () => void };
  forEachSession: (visit: (session: CdpSession) => Promise<void> | void) => Promise<void>;
}

export interface WorldInventory {
  snapshot: (tabId: number) => Promise<InventorySnapshot>;
  topSnapshot: (tabId: number) => Promise<InventorySnapshot>;
  checkGuard: (guard: DocumentGuard | null | undefined, snap: InventorySnapshot) => void;
  currentLoader: (target: CdpTarget, frameId: string) => Promise<string | null>;
}

export interface WorldCreateOptions {
  lifecycle: WorldLifecycle;
  inventory: WorldInventory;
  subtle?: SubtleCrypto;
  isCancelled?: (correlation: string) => boolean;
  local?: LocalFactsSource;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface PrimitiveHandler<TArgs, TResult> {
  validate: (request: unknown) => void;
  run: (args: TArgs, fx: WorldFx, correlation: string) => Promise<TResult> | TResult;
  addresses: (args: TArgs) => boolean;
  tabOf: (args: TArgs) => number;
}

interface CdpExceptionDetails {
  text?: string;
  exception?: {
    description?: string;
  };
}

interface CdpEvaluateReply<T = unknown> {
  exceptionDetails?: CdpExceptionDetails;
  result?: {
    objectId?: string;
    value?: T;
  };
}

type CallFailureError = Error & { callCode: CallFailure; started: boolean };

interface ProtocolDep {
  WORLD_NAME: string;
  MAX_WORLD_CALLS: number;
  DIALOG_OPEN_MESSAGE: string;
  CALL_FAILURE: {
    readonly DOCUMENT_CHANGED: CallFailure;
    readonly FRAME_MISSING: CallFailure;
    readonly OWNER_MISSING: CallFailure;
    readonly DIALOG_OPEN: CallFailure;
    readonly TIMEOUT: CallFailure;
    readonly CANCELLED: CallFailure;
    readonly SESSION_LOST: CallFailure;
    readonly PAGE_EXCEPTION: CallFailure;
    readonly UNSERIALIZABLE: CallFailure;
    readonly OTHER: CallFailure;
  };
  RUNTIME_STATE: {
    readonly DISCONNECTED: "disconnected";
    readonly [key: string]: RuntimeControlState | "disconnected";
  };
  isKnown: (list: string, value: unknown) => boolean;
  failure: (code: CallFailure, message: string) => Error & { code: CallFailure };
}

interface SessionsDep {
  CDP: {
    readonly PAGE_REMOVE_SCRIPT_TO_EVALUATE_ON_NEW_DOCUMENT: string;
    readonly PAGE_ADD_SCRIPT_TO_EVALUATE_ON_NEW_DOCUMENT: string;
    readonly PAGE_CREATE_ISOLATED_WORLD: string;
    readonly RUNTIME_EVALUATE: string;
    readonly DOM_GET_FRAME_OWNER: string;
    readonly DOM_RESOLVE_NODE: string;
    readonly RUNTIME_RELEASE_OBJECT: string;
    readonly RUNTIME_CALL_FUNCTION_ON: string;
    readonly RUNTIME_RELEASE_OBJECT_GROUP: string;
    readonly [key: string]: string;
  };
  SESSION_ENDED_TEXT: RegExp;
  SESSION_LOST_TEXT: RegExp;
}

interface SharedDep {
  bounded: (value: unknown, maximum: number) => string;
}

interface ArgumentsDep {
  invalid: (message: string) => Error;
  requireArgs: (args: unknown) => asserts args is Record<string, unknown>;
  requireTabId: (value: unknown, name?: string) => number;
  requireInteger: (value: unknown, name: string, bounds?: { minimum?: number; maximum?: number }) => number;
  optionalGuard: (guard: unknown, name?: string) => void;
  requireWorldCall: (call: unknown, name?: string) => WorldCall;
  handler: <TArgs, TResult>(spec: {
    validate: (request: unknown) => void;
    run: (args: TArgs, fx: WorldFx, correlation: string) => Promise<TResult> | TResult;
    addresses: boolean | ((args: TArgs) => boolean);
    tabOf?: (args: TArgs) => number;
  }) => PrimitiveHandler<TArgs, TResult>;
}

interface WorldDeps {
  protocol: ProtocolDep;
  sessions: SessionsDep;
  shared: SharedDep;
  args: ArgumentsDep;
}

(function installGhostlightWorld(root: GlobalGhostlightRegistry, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node
    ? { protocol: require("./protocol.js"), sessions: require("./sessions.js"), shared: require("./shared.js"), args: require("./arguments.js") }
    : { protocol: root.GhostlightProtocol, sessions: root.GhostlightSessions, shared: root.GhostlightShared, args: root.GhostlightArguments });
  root.GhostlightWorld = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightWorldApi(deps: WorldDeps) {
  "use strict";

  const protocol: ProtocolDep = deps.protocol;
  const sessions: SessionsDep = deps.sessions;
  const shared: SharedDep = deps.shared;
  const check: ArgumentsDep = deps.args;
  const { CDP } = sessions;

  // The service's page assets run in the `ghostlight` isolated world of every document the
  // adapter touches. This module registers them in every debugger session, reaches each world
  // through an objectId handle of its global, and calls it with fixed shims. It never builds or
  // reads a world message: the message and the envelope that answers it are opaque here. Every CDP
  // call goes through the sessions cdp(). Runtime.enable is never sent, and Runtime.callFunctionOn
  // never carries an executionContextId: numeric context ids can be reused by another renderer
  // process, while an objectId fails closed in a foreign isolate.

  const WORLD = protocol.WORLD_NAME;
  const MESSAGE_CHARS = 500;
  const ASSET_ID = /^[0-9a-f]{64}$/;
  const RUNTIME_MISSING = "runtime_missing";

  // Fixed strings, compiled by the inspector and called on an objectId: no eval, no page CSP.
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
  } as const);

  const CALL = protocol.CALL_FAILURE;

  const ANSWER = Object.freeze({ RETURNED: "returned", FAILED: "failed", SKIPPED: "skipped" } as const);
  const MODE = Object.freeze({ SEQUENCE: "sequence", PARALLEL: "parallel", RACE: "race" } as const);
  const SKIPPED: CallAnswer = Object.freeze({ status: ANSWER.SKIPPED });

  // The closed mapping from CDP error text to a call failure, first match first. `started` says
  // whether the page may have run the message; `dropHandle` says the cached world handle is dead.
  // A frame whose own session ended lost its document while the tab stayed under control, so it
  // reads as a changed document; only the texts about the whole tab read as a lost session.
  const CALL_ERRORS: ReadonlyArray<{ pattern: RegExp; code: CallFailure; started: boolean; dropHandle: boolean }> = Object.freeze([
    { pattern: /Cannot find context with specified id|Could not find object with given id|No frame with given id found/i,
      code: CALL.DOCUMENT_CHANGED, started: false, dropHandle: true },
    { pattern: /Execution context was destroyed|Inspected target navigated or closed/i,
      code: CALL.DOCUMENT_CHANGED, started: true, dropHandle: true },
    { pattern: sessions.SESSION_ENDED_TEXT, code: CALL.DOCUMENT_CHANGED, started: true, dropHandle: true },
    { pattern: sessions.SESSION_LOST_TEXT, code: CALL.SESSION_LOST, started: true, dropHandle: true },
    { pattern: /Object couldn't be returned by value/i, code: CALL.UNSERIALIZABLE, started: true, dropHandle: false }
  ]);

  /** Wraps the asset source as the function the registration and the lazy installer call with the asset id. */
  function wrap(source: string): string {
    return `function(__ghostlightAssetId) {\n${source}\n}`;
  }

  /** Builds the registration script: the wrapped source applied to its own id. */
  function registration(assets: WorldAssets): string {
    return `(${wrap(assets.source)})(${JSON.stringify(assets.id)});`;
  }

  /** Builds a call failure: an Error carrying a protocol 4 call failure code and whether the call started. */
  function callFailure(code: CallFailure, startedFlag: boolean, message?: string): CallFailureError {
    return Object.assign(new Error(message ?? code), { callCode: code, started: startedFlag });
  }

  const CALL_CODES = new Set<string>(Object.values(CALL));

  function errorMessage(error: unknown): string | undefined {
    if (error && typeof error === "object" && "message" in error) {
      const msg = (error as { message?: unknown }).message;
      return typeof msg === "string" ? msg : String(msg ?? error);
    }
    return error === undefined ? undefined : String(error);
  }

  /**
   * Maps an error raised while calling a world to `{ code, started, dropHandle }` through the closed
   * CALL_ERRORS table. A call failure keeps its own code and start. A coded failure from
   * `protocol.failure` (such as the `dialog_open` a frame check throws) keeps its code when that
   * code is also a call failure, and counts as started like any failure that does not say;
   * anything else is `other`, started.
   */
  function mapCallError(error: unknown): MappedCallError {
    const err = error as { callCode?: CallFailure; started?: unknown; code?: string; message?: unknown } | null | undefined;
    if (err?.callCode) return { code: err.callCode, started: Boolean(err.started), dropHandle: false };
    if (err?.code && CALL_CODES.has(err.code)) return { code: err.code as CallFailure, started: true, dropHandle: false };
    const text = String(err?.message ?? error);
    const known = CALL_ERRORS.find((entry) => entry.pattern.test(text));
    if (known) return { code: known.code, started: known.started, dropHandle: known.dropHandle };
    return { code: CALL.OTHER, started: true, dropHandle: false };
  }

  /** True when a call answer is a returned envelope that says `ok: true`. */
  function okAnswer(answer: CallAnswer | null | undefined): boolean {
    return answer?.status === ANSWER.RETURNED && answer.envelope?.ok === true;
  }

  /** True when a call answer may have run page code: it returned, or it failed after it started. */
  function started(answer: CallAnswer | null | undefined): boolean {
    return answer?.status === ANSWER.RETURNED || (answer?.status === ANSWER.FAILED && answer.started === true);
  }

  function failed(code: CallFailure, startedFlag: boolean, message?: string): CallAnswer {
    return { status: ANSWER.FAILED, code, message: shared.bounded(message ?? "", MESSAGE_CHARS), started: startedFlag };
  }

  function describe(exceptionDetails: CdpExceptionDetails | undefined): string {
    return exceptionDetails?.exception?.description ?? exceptionDetails?.text ?? "The page threw an exception.";
  }

  async function sha256Hex(subtle: SubtleCrypto, text: string): Promise<string> {
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  /**
   * Creates the world registry.
   *
   * `lifecycle` is a GhostlightSessions instance and `inventory` a GhostlightInventory instance over
   * it. Pass `register` as the lifecycle installer, `disposeTab` as its onRelease and `sessionGone`
   * as its onSessionGone. `isCancelled(correlation)` reports a cancel frame. `local` supplies the
   * extension-owned facts: `preferences()`, `managed(tabId)`, `recording(tabId)` and `runtime()`.
   */
  function create({
    lifecycle,
    inventory,
    subtle = globalThis.crypto?.subtle,
    isCancelled = () => false,
    local = {},
    now = () => Date.now(),
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  }: WorldCreateOptions = {} as WorldCreateOptions) {
    if (!lifecycle?.cdp || !inventory?.snapshot) throw new TypeError("the world requires debugger sessions and an inventory");
    if (!subtle?.digest) throw new TypeError("the world requires crypto.subtle");
    const cdp = lifecycle.cdp;

    let assets: WorldAssets | null = null;
    const handles = new Map<string, WorldHandle>();
    const inflight = new Map<string, Set<InflightEntry>>();
    const cancelledTokens = new Set<string>();
    const hiddenHolds = new Map<number, number>();

    const handleKey = (tabId: number, ref: FrameRef): string => `${tabId}|${ref.frame_id}|${ref.loader_id}`;
    const tabPrefix = (tabId: number): string => `${tabId}|`;

    function tabHandles(tabId: number): Array<[string, WorldHandle]> {
      const prefix = tabPrefix(tabId);
      return Array.from(handles).filter(([key]) => key.startsWith(prefix));
    }

    function dropHandle(tabId: number, ref: FrameRef | null | undefined): void {
      if (ref) handles.delete(handleKey(tabId, ref));
    }

    /**
     * Stores the page assets from `hello_accepted` when `sha256(source)` equals `id`, then registers
     * them on every live session. Resolves false, and keeps the previous assets, on a checksum or
     * shape mismatch. The same id again is a no-op.
     */
    async function setAssets(next: { id?: unknown; source?: unknown } | null | undefined): Promise<boolean> {
      if (typeof next?.source !== "string" || typeof next?.id !== "string" || !ASSET_ID.test(next.id)) return false;
      if (await sha256Hex(subtle, next.source) !== next.id) return false;
      if (assets?.id === next.id) return true;
      assets = Object.freeze({ id: next.id, source: next.source });
      handles.clear();
      try {
        await lifecycle.forEachSession(register);
      } catch (_error) { /* a document this missed installs lazily on its first call */ }
      return true;
    }

    /** Returns the id of the stored assets, or null before the first `hello_accepted`. */
    function assetsId(): string | null {
      return assets?.id ?? null;
    }

    /**
     * The sessions installer: removes the session's superseded registrations, then registers the
     * current assets in the `ghostlight` world, running them at once in existing documents.
     * Does nothing before assets arrive.
     */
    async function register(session: CdpSession): Promise<void> {
      if (!assets) return;
      for (const identifier of session.identifiers.splice(0)) {
        await cdp(session.target, CDP.PAGE_REMOVE_SCRIPT_TO_EVALUATE_ON_NEW_DOCUMENT, { identifier }).catch(() => {});
      }
      const { identifier } = await cdp<{ identifier: string }>(session.target, CDP.PAGE_ADD_SCRIPT_TO_EVALUATE_ON_NEW_DOCUMENT,
        { source: registration(assets), worldName: WORLD, runImmediately: true });
      session.identifiers.push(identifier);
    }

    // The objectId of a document's world global. The numeric context id lives only between world
    // creation and the loader re-check that proves the document is still the one asked for.
    async function worldHandle(tabId: number, ref: FrameRef | null | undefined, snap: InventorySnapshot): Promise<WorldHandle> {
      const target = ref ?? snap.top;
      if (!target) throw callFailure(CALL.FRAME_MISSING, false, "The tab has no top document.");
      const key = handleKey(tabId, target);
      const known = handles.get(key);
      if (known) return known;
      const owner = snap.owner.get(target.frame_id);
      if (!owner) throw callFailure(CALL.FRAME_MISSING, false, "The frame is not in the tab.");
      if (owner.loaderId !== target.loader_id) throw callFailure(CALL.DOCUMENT_CHANGED, false, "The frame holds another document.");
      const { executionContextId } = await cdp<{ executionContextId: number }>(owner.session, CDP.PAGE_CREATE_ISOLATED_WORLD, { frameId: target.frame_id, worldName: WORLD });
      const { result } = await cdp<{ result: { objectId: string } }>(owner.session, CDP.RUNTIME_EVALUATE,
        { expression: "globalThis", contextId: executionContextId, objectGroup: WORLD });
      if (await inventory.currentLoader(owner.session, target.frame_id) !== target.loader_id) {
        throw callFailure(CALL.DOCUMENT_CHANGED, false, "The frame changed document while its world was created.");
      }
      const handle = Object.freeze({ session: owner.session, global: result.objectId, ref: target });
      handles.set(key, handle);
      return handle;
    }

    // The owner element of a child frame, resolved in the parent's world by exact frame identity.
    async function ownerObject(tabId: number, ref: FrameRef | null | undefined, childFrameId: string, snap: InventorySnapshot): Promise<{ handle: WorldHandle; objectId: string }> {
      const handle = await worldHandle(tabId, ref, snap);
      const { executionContextId } = await cdp<{ executionContextId: number }>(handle.session, CDP.PAGE_CREATE_ISOLATED_WORLD, { frameId: handle.ref.frame_id, worldName: WORLD });
      let owner: { backendNodeId: number };
      try {
        owner = await cdp<{ backendNodeId: number }>(handle.session, CDP.DOM_GET_FRAME_OWNER, { frameId: childFrameId });
      } catch (_error) {
        throw callFailure(CALL.OWNER_MISSING, false, "The frame has no owner element in this document.");
      }
      const { object } = await cdp<{ object: { objectId: string } }>(handle.session, CDP.DOM_RESOLVE_NODE,
        { backendNodeId: owner.backendNodeId, executionContextId, objectGroup: WORLD });
      if (await inventory.currentLoader(handle.session, handle.ref.frame_id) !== handle.ref.loader_id) {
        cdp(handle.session, CDP.RUNTIME_RELEASE_OBJECT, { objectId: object.objectId }).catch(() => {});
        throw callFailure(CALL.DOCUMENT_CHANGED, false, "The frame changed document while its owner was resolved.");
      }
      return { handle, objectId: object.objectId };
    }

    function track(correlation: string, entry: InflightEntry): void {
      let set = inflight.get(correlation);
      if (!set) {
        set = new Set();
        inflight.set(correlation, set);
      }
      set.add(entry);
    }

    function untrack(correlation: string, entry: InflightEntry): void {
      const entries = inflight.get(correlation);
      if (!entries) return;
      entries.delete(entry);
      if (entries.size === 0) inflight.delete(correlation);
    }

    /** Returns the in-flight world calls of a primitive as `{ session, global, token }` entries. */
    function inflightOf(correlation: string): InflightEntry[] {
      return Array.from(inflight.get(correlation) ?? []);
    }

    /**
     * Marks one in-flight entry's token cancelled, so a call that has not reached the page yet never
     * starts, and sends CANCEL best effort without waiting: a busy renderer may never answer it.
     */
    function cancelToken(entry: InflightEntry): void {
      cancelledTokens.add(entry.token);
      cdp(entry.session, CDP.RUNTIME_CALL_FUNCTION_ON,
        { objectId: entry.global, functionDeclaration: SHIMS.CANCEL, arguments: [{ value: entry.token }] }).catch(() => {});
    }

    // Races a started CDP call with the tab's dialog watch and the deadline. On the deadline the
    // cancel thunk fires and the call answers timeout at once; both outcomes count as started.
    async function raceDialogAndDeadline<T>(tabId: number, deadline: number, call: Promise<T>, cancel: () => void): Promise<T> {
      call.catch(() => {});
      const dialog = lifecycle.watchDialog(tabId);
      let timer: ReturnType<typeof setTimeout> | null = null;
      const expired = new Promise<void>((resolve) => {
        if (Number.isFinite(deadline)) timer = setTimeout(resolve, Math.max(0, deadline - now()));
      });
      try {
        type RaceOutcome = { kind: "reply"; reply: T } | { kind: "dialog" } | { kind: "expired" };
        const winner = await Promise.race<RaceOutcome>([
          call.then((reply): RaceOutcome => ({ kind: "reply", reply })),
          dialog.opened.then((): RaceOutcome => ({ kind: "dialog" })),
          expired.then((): RaceOutcome => ({ kind: "expired" }))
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

    /**
     * Returns the extension-owned facts every world call and AMBIENT carries: preferences, whether
     * the tab is managed, whether it is recording, the runtime control state, and whether a capture
     * hold hides Ghostlight's own presentation.
     */
    function localFacts(tabId: number): LocalFacts {
      const preferences = local.preferences?.() ?? {};
      return {
        preferences: { effects: preferences.effects !== false, captions: preferences.captions !== false },
        managed: Boolean(local.managed?.(tabId)),
        recording: Boolean(local.recording?.(tabId)),
        runtime: local.runtime?.() ?? protocol.RUNTIME_STATE.DISCONNECTED,
        hidden: (hiddenHolds.get(tabId) ?? 0) > 0
      };
    }

    /** Takes one capture hold on a tab: localFacts reports `hidden` while any hold exists. */
    function holdHidden(tabId: number): void {
      hiddenHolds.set(tabId, (hiddenHolds.get(tabId) ?? 0) + 1);
    }

    /** Gives back one capture hold taken by holdHidden. */
    function releaseHidden(tabId: number): void {
      const count = (hiddenHolds.get(tabId) ?? 0) - 1;
      if (count > 0) hiddenHolds.set(tabId, count);
      else hiddenHolds.delete(tabId);
    }

    /**
     * Runs `work()` with Ghostlight's presentation hidden on a tab, for a capture of page pixels.
     * The hold is told to the page before `work` runs, and the last hold's end shows the
     * presentation again however `work` ends: a dead service or a detached tab cannot leave it
     * hidden.
     */
    async function withHidden<T>(tabId: number, work: () => Promise<T> | T): Promise<T> {
      holdHidden(tabId);
      try {
        await ambientAll(tabId);
        return await work();
      } finally {
        releaseHidden(tabId);
        await ambientAll(tabId).catch(() => {});
      }
    }

    /**
     * Runs one world call and answers it as a call answer: `returned` with the unparsed envelope, or
     * `failed` with a call failure code and whether the page may have run it. A world without the
     * current runtime is installed lazily, exactly once, and the call is retried once.
     * `ctx` is `{ correlation, token, deadline, snap, attachment }`.
     */
    async function callOne(tabId: number, call: WorldCall, ctx: WorldCallContext): Promise<CallAnswer> {
      try {
        return await attemptCall(tabId, call, ctx);
      } finally {
        cancelledTokens.delete(ctx.token);
      }
    }

    async function attemptCall(tabId: number, call: WorldCall, ctx: WorldCallContext): Promise<CallAnswer> {
      if (!assets) return failed(CALL.OTHER, false, "No page assets have been received.");
      if (lifecycle.currentDialog(tabId)) return failed(CALL.DIALOG_OPEN, false, protocol.DIALOG_OPEN_MESSAGE);
      let reinstalled = false;
      for (;;) {
        let handle: WorldHandle;
        let target: string;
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
        const entry: InflightEntry = { session: handle.session, global: handle.global, token: ctx.token };
        track(ctx.correlation, entry);
        try {
          if (cancelledTokens.has(ctx.token) || isCancelled(ctx.correlation)) {
            return failed(CALL.CANCELLED, false, "The call was cancelled before it started.");
          }
          const sent = cdp<CdpEvaluateReply<WorldReply | null>>(handle.session, CDP.RUNTIME_CALL_FUNCTION_ON, {
            objectId: target,
            functionDeclaration: SHIMS.CALL,
            awaitPromise: true,
            returnByValue: true,
            arguments: [assets.id, call.message, localFacts(tabId), ctx.token, ctx.attachment ?? null, Boolean(call.owner_of)]
              .map((value) => ({ value }))
          });
          const reply = await raceDialogAndDeadline(tabId, ctx.deadline, sent, () => cancelToken(entry));
          if (reply?.exceptionDetails) return failed(CALL.PAGE_EXCEPTION, true, describe(reply.exceptionDetails));
          const envelope = reply?.result?.value ?? null;
          if (envelope && !envelope.ok && envelope.error?.code === RUNTIME_MISSING && !reinstalled) {
            reinstalled = true;
            try {
              await cdp(handle.session, CDP.RUNTIME_CALL_FUNCTION_ON,
                { objectId: handle.global, functionDeclaration: wrap(assets.source), arguments: [{ value: assets.id }] });
            } catch (error) {
              const mapped = mapCallError(error);
              if (mapped.dropHandle) dropHandle(tabId, handle.ref);
              return failed(mapped.code, false, errorMessage(error));
            }
            continue;
          }
          return { status: ANSWER.RETURNED, envelope: envelope as WorldReply };
        } catch (error) {
          const mapped = mapCallError(error);
          if (mapped.dropHandle) dropHandle(tabId, handle.ref);
          return failed(mapped.code, mapped.started, errorMessage(error));
        } finally {
          untrack(ctx.correlation, entry);
          if (call.owner_of) cdp(handle.session, CDP.RUNTIME_RELEASE_OBJECT, { objectId: target }).catch(() => {});
        }
      }
    }

    // Runs every call at once and completes at the first ok answer. Calls still pending then are
    // cancelled by token and reported skipped; their late answers are discarded.
    async function race(tabId: number, calls: WorldCall[], contexts: WorldCallContext[]): Promise<CallAnswer[]> {
      const answers: Array<CallAnswer | undefined> = new Array<CallAnswer | undefined>(calls.length).fill(undefined);
      if (calls.length === 0) return answers as CallAnswer[];
      let finish!: () => void;
      const done = new Promise<void>((resolve) => { finish = resolve; });
      let remaining = calls.length;
      calls.forEach((call, index) => {
        callOne(tabId, call, contexts[index])
          .catch((error) => failed(CALL.OTHER, true, errorMessage(error)))
          .then((answer) => {
            if (answers[index] !== undefined) return;
            answers[index] = answer;
            remaining -= 1;
            if (okAnswer(answer) || remaining === 0) finish();
          });
      });
      await done;
      const losers = new Set<string>();
      answers.forEach((answer, index) => {
        if (answer !== undefined) return;
        answers[index] = SKIPPED;
        losers.add(contexts[index].token);
      });
      for (const token of losers) cancelledTokens.add(token);
      const pending = Array.from(inflight.values(), (entries) => Array.from(entries)).flat()
        .filter((entry) => losers.has(entry.token));
      pending.forEach(cancelToken);
      return answers as CallAnswer[];
    }

    function pruneHandles(tabId: number, snap: InventorySnapshot | null): void {
      for (const [key, handle] of tabHandles(tabId)) {
        const current = snap?.owner.get(handle.ref.frame_id);
        if (!current || current.loaderId !== handle.ref.loader_id) handles.delete(key);
      }
    }

    /**
     * The `call` primitive: snapshot the tab, check the guard, then run the calls in `sequence`
     * (in order, skipping after the first answer that is not ok), `parallel` (all at once), or
     * `race` (first ok wins). `fx.dispatched` is true when any call started. A cancelled primitive
     * throws `cancelled` with those facts kept.
     */
    async function callPrimitive(args: Call, fx: WorldFx, correlation: string): Promise<Called> {
      return lifecycle.withLease(args.tab_id, async () => {
        let snap: InventorySnapshot | null = null;
        try {
          snap = await inventory.snapshot(args.tab_id);
          inventory.checkGuard(args.guard, snap);
          fx.watch(args.tab_id);
          const deadline = now() + args.timeout_ms;
          const contexts: WorldCallContext[] = args.calls.map((_call, index) =>
            ({ correlation, token: `${correlation}:${index}`, deadline, snap: snap!, attachment: null }));
          let answers: CallAnswer[];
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

    // The top world of an attached tab, or null. Never attaches.
    async function topHandle(tabId: number): Promise<WorldHandle | null> {
      if (!lifecycle.rootSession(tabId)) return null;
      return worldHandle(tabId, null, await inventory.topSnapshot(tabId));
    }

    async function callShim<T = unknown>(
      handle: WorldHandle,
      functionDeclaration: string,
      args: unknown[],
      options: Record<string, unknown> = {}
    ): Promise<CdpEvaluateReply<T>> {
      return cdp<CdpEvaluateReply<T>>(handle.session, CDP.RUNTIME_CALL_FUNCTION_ON, {
        objectId: handle.global,
        functionDeclaration,
        arguments: args.map((value) => ({ value })),
        returnByValue: true,
        ...options
      });
    }

    /**
     * Sends AMBIENT (the local facts, overlaid with `patch`) to the top world and every cached world
     * of a tab, best effort. Never attaches and never installs. Resolves true when any world took it.
     */
    async function ambientAll(tabId: number, patch: Partial<LocalFacts> & Record<string, unknown> = {}): Promise<boolean> {
      // A dialog blocks every world of the tab, so none can be told until it is handled.
      if (!assets || lifecycle.currentDialog(tabId)) return false;
      const facts = { ...localFacts(tabId), ...patch };
      const targets = new Map<string, WorldHandle>(tabHandles(tabId));
      try {
        const top = await topHandle(tabId);
        if (top) targets.set(handleKey(tabId, top.ref), top);
      } catch (_error) { /* the top world is best effort like the rest */ }
      const activeAssets = assets;
      const results = await Promise.all(Array.from(targets.values(), (handle) =>
        callShim<boolean>(handle, SHIMS.AMBIENT, [activeAssets.id, facts]).then((reply) => reply?.result?.value === true, () => false)));
      return results.some(Boolean);
    }

    /**
     * Sends PRESENT with `signal` to the world of `ref`, or of the top document when `ref` is null.
     * Never attaches and never installs: resolves false when the tab is not attached, the frame is
     * gone, or the world has no current runtime.
     */
    async function present(tabId: number, ref: FrameRef | null | undefined, signal: NoticeSignal): Promise<boolean> {
      if (!assets || !lifecycle.rootSession(tabId)) return false;
      try {
        const snap = ref ? await inventory.snapshot(tabId) : await inventory.topSnapshot(tabId);
        const handle = await worldHandle(tabId, ref, snap);
        const reply = await callShim<boolean>(handle, SHIMS.PRESENT, [assets.id, signal, localFacts(tabId)]);
        return reply?.result?.value === true;
      } catch (_error) {
        return false;
      }
    }

    /**
     * Releases a tab's page code before its debugger detaches (the sessions onRelease hook): DISPOSE
     * in every cached world, the `ghostlight` object group and the registrations of every session.
     * Best effort throughout.
     */
    async function disposeTab(tabId: number): Promise<void> {
      for (const [key, handle] of tabHandles(tabId)) {
        await callShim(handle, SHIMS.DISPOSE, []).catch(() => {});
        handles.delete(key);
      }
      const rootSession = lifecycle.rootSession(tabId);
      for (const session of rootSession ? [rootSession, ...lifecycle.childSessions(tabId)] : []) {
        await cdp(session.target, CDP.RUNTIME_RELEASE_OBJECT_GROUP, { objectGroup: WORLD }).catch(() => {});
        for (const identifier of session.identifiers.splice(0)) {
          await cdp(session.target, CDP.PAGE_REMOVE_SCRIPT_TO_EVALUATE_ON_NEW_DOCUMENT, { identifier }).catch(() => {});
        }
      }
    }

    /** Forgets every world handle of a tab whose debugger attachment ended. Sends nothing. */
    function dropTab(tabId: number): void {
      for (const [key] of tabHandles(tabId)) handles.delete(key);
      hiddenHolds.delete(tabId);
    }

    /**
     * Forgets the world handles that lived in a child session that ended (the sessions onSessionGone
     * hook). It is called once for each session that ended: on Chrome's detach event, with the
     * session that announced it, or on Chrome's answer that it no longer knows the session.
     */
    function sessionGone(tabId: number, sessionId: string): void {
      for (const [key, handle] of tabHandles(tabId)) {
        if (handle.session.sessionId === sessionId) handles.delete(key);
      }
    }

    // The value a fixed shim returns in the top isolated world, where the page cannot override what
    // the shim reads. Fails `session_lost` when the tab is not attached.
    async function topValue<T>(tabId: number, shim: string): Promise<T | undefined> {
      const handle = await topHandle(tabId);
      if (!handle) throw protocol.failure(CALL.SESSION_LOST, "The debugger is not attached to this tab.");
      const reply = await callShim<T>(handle, shim, []);
      return reply?.result?.value;
    }

    /**
     * Reads devicePixelRatio in the top isolated world, where the page cannot override it.
     * The caller holds a debugger lease.
     */
    function devicePixelRatio(tabId: number): Promise<number | undefined> {
      return topValue<number>(tabId, SHIMS.DPR);
    }

    /**
     * Reads how the top document sits in its window, in the top isolated world:
     * `{ devicePixelRatio, innerWidth, innerHeight }`. The sizes are CSS pixels and include the
     * scrollbars. A shim that could not run answers without the facts, so a caller checks each one
     * it uses. The caller holds a debugger lease.
     */
    function pageGeometry(tabId: number): Promise<PageGeometry | undefined> {
      return topValue<PageGeometry>(tabId, SHIMS.GEOMETRY);
    }

    /**
     * Returns a remote objectId for the `document` of `ref` (in the `ghostlight` object group), for
     * CDP methods that take a node. The caller holds a debugger lease.
     */
    async function documentObject(tabId: number, ref: FrameRef | null | undefined, snap: InventorySnapshot): Promise<string | undefined> {
      const handle = await worldHandle(tabId, ref, snap);
      const reply = await callShim(handle, SHIMS.DOC, [], { returnByValue: false, objectGroup: WORLD });
      return reply?.result?.objectId;
    }

    // The `call` primitive's spec: its arguments checked here, beside the code that runs it.
    function validateCall(request: unknown): void {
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

    const callSpec = check.handler<Call, Called>({ addresses: true, validate: validateCall, run: callPrimitive });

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

export {};
