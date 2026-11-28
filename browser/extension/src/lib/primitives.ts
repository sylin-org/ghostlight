// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- the primitive dispatcher of adapter protocol 4.

import type {
  AccessibilitySnapshot,
  AxNode,
  AxSnapshot,
  Dialog,
  DialogFacts,
  DialogOp,
  Failure,
  FrameRef,
  Primitive,
  PrimitiveName,
  ReceiptFrame,
  TabFact
} from "../../../protocol/protocol.d.ts";

export interface CdpTarget {
  readonly tabId: number;
  readonly sessionId?: string;
}

export interface DialogRecord {
  type: string;
  message: string;
  defaultPrompt: string;
  url: string;
  sessionId: string | null;
}

export interface EffectFacts {
  dispatched: boolean;
  committed_urls: string[];
  tab?: TabFact;
}

export interface EffectWatch {
  dispatched: boolean;
  watch: (tabId: number) => void;
  facts: () => Promise<EffectFacts>;
  close: () => void;
}

export type IsCancelledFn = ((correlation: string) => boolean) & {
  watch?: (correlation: string, listener: () => void) => () => void;
};

export interface CancellationsRegistry {
  readonly cancel: (correlation: string) => void;
  readonly isCancelled: IsCancelledFn;
  readonly watch: (correlation: string, listener: () => void) => () => void;
  readonly forget: (correlation: string) => void;
}

export interface SignalOptions {
  isCancelled?: () => boolean;
  watchCancel?: ((listener: () => void) => (() => void) | void) | undefined;
}

export interface PrimitivesLifecycle {
  cdp: <T = any>(target: CdpTarget, method: string, params?: Record<string, unknown>) => Promise<T>;
  withLease: <T>(tabId: number, work: () => Promise<T> | T, options?: SignalOptions) => Promise<T>;
  currentDialog: (tabId: number) => DialogRecord | null;
  closeDialog: (tabId: number) => Promise<void>;
}

export interface FrameOwnerEntry {
  session: CdpTarget;
  loaderId: string;
}

export interface InventorySnapshot {
  owner: Map<string, FrameOwnerEntry>;
}

export interface PrimitivesInventory {
  snapshot: (tabId: number) => Promise<InventorySnapshot>;
  checkGuard: (guard: unknown, snap: InventorySnapshot) => void;
  currentLoader: (target: CdpTarget, frameId: string) => Promise<string | null>;
  framesSpec: PrimitiveHandler<any, unknown>;
}

export interface WorldInflightEntry {
  session: CdpTarget;
  global: string;
  token: string;
}

export interface PrimitivesWorld {
  callSpec: PrimitiveHandler<any, unknown>;
  documentObject: (tabId: number, ref: FrameRef, snap: InventorySnapshot) => Promise<string | undefined>;
  inflight: (correlation: string) => WorldInflightEntry[];
  cancelToken: (entry: WorldInflightEntry) => void;
}

export interface PrimitiveHandler<TArgs = any, TResult = unknown> {
  validate: (request: unknown) => void;
  run: (args: TArgs, fx: EffectWatch, correlation: string) => Promise<TResult> | TResult;
  addresses: (args: TArgs) => boolean;
  tabOf: (args: TArgs) => number;
}

export interface PrimitivesCreateOptions {
  chromeApi?: {
    tabs: {
      get: (tabId: number) => Promise<unknown>;
    };
  };
  send: (frame: ReceiptFrame) => void;
  controlled: {
    manage: (tabId: number) => Promise<void> | void;
  };
  cancellations: CancellationsRegistry;
  lifecycle: PrimitivesLifecycle;
  inventory: PrimitivesInventory;
  world: PrimitivesWorld;
  tabs: {
    listTabs: PrimitiveHandler<any, unknown>;
    openTab: PrimitiveHandler<any, unknown>;
    navigate: PrimitiveHandler<any, unknown>;
    focusTab: PrimitiveHandler<any, unknown>;
    closeTab: PrimitiveHandler<any, unknown>;
    setZoom: PrimitiveHandler<any, unknown>;
    resizeWindow: PrimitiveHandler<any, unknown>;
  };
  capture: {
    view: PrimitiveHandler<any, unknown>;
    capture: PrimitiveHandler<any, unknown>;
  };
  input: {
    inputSpec: PrimitiveHandler<any, unknown>;
  };
  buffers: {
    diagnostics: PrimitiveHandler<any, unknown>;
    recording: PrimitiveHandler<any, unknown>;
  };
  evaluate: {
    evaluateMain: PrimitiveHandler<any, unknown>;
  };
  sleep?: (ms: number) => Promise<void>;
}

interface CdpAxNode {
  nodeId: unknown;
  parentId?: unknown;
  ignored?: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  value?: { value?: unknown };
  properties?: Array<{ name: string; value?: { value?: unknown } }>;
}

interface ProtocolDep {
  URL_CHARS: number;
  MAX_AX_NODES: number;
  UNKNOWN_DIALOG_TYPE: string;
  FRAME: {
    readonly RECEIPT: "receipt";
    readonly [key: string]: string;
  };
  RECEIPT_FAILURE: {
    readonly UNSUPPORTED: Failure;
    readonly INVALID_REQUEST: Failure;
    readonly TAB_MISSING: Failure;
    readonly DEBUGGER_UNAVAILABLE: Failure;
    readonly DOCUMENT_CHANGED: Failure;
    readonly CANCELLED: Failure;
    readonly BROWSER_REFUSED: Failure;
    readonly SESSION_LOST: Failure;
    readonly OTHER: Failure;
    readonly [key: string]: Failure;
  };
  vocabulary: {
    primitives: readonly PrimitiveName[];
  };
  isKnown: (list: string, value: unknown) => boolean;
  failure: (code: Failure, message: string) => Error & { code: Failure };
}

interface SessionsDep {
  CDP: {
    readonly PAGE_HANDLE_JAVASCRIPT_DIALOG: string;
    readonly ACCESSIBILITY_QUERY_AX_TREE: string;
    readonly ACCESSIBILITY_GET_FULL_AX_TREE: string;
    readonly [key: string]: string;
  };
  SESSION_LOST_TEXT: RegExp;
}

interface SharedDep {
  bounded: (value: unknown, maximum: number) => string;
}

interface TabsApiDep {
  tabFact: (tab: any) => TabFact;
}

interface ArgumentsDep {
  invalid: (message: string) => Error & { code: Failure };
  isObject: (value: unknown) => value is Record<string, unknown>;
  absent: (value: unknown) => value is null | undefined;
  requireArgs: (args: unknown) => asserts args is Record<string, unknown>;
  requireTabId: (value: unknown, name?: string) => number;
  requireBoolean: (value: unknown, name: string) => boolean;
  requireInteger: (value: unknown, name: string, bounds?: { minimum?: number; maximum?: number }) => number;
  requireText: (value: unknown, name: string, maximum: number, opts?: { empty?: boolean }) => string;
  requireFrameRef: (ref: unknown, name?: string) => FrameRef;
  optionalGuard: (guard: unknown, name?: string) => void;
  handler: <TArgs, TResult>(spec: {
    validate: (request: unknown) => void;
    run: (args: TArgs, fx: EffectWatch, correlation: string) => Promise<TResult> | TResult;
    addresses: boolean | ((args: TArgs) => boolean);
    tabOf?: (args: TArgs) => number;
  }) => PrimitiveHandler<TArgs, TResult>;
}

interface PrimitivesDeps {
  args: ArgumentsDep;
  protocol: ProtocolDep;
  sessions: SessionsDep;
  shared: SharedDep;
  tabsApi: TabsApiDep;
}

(function installGhostlightPrimitives(root: GlobalGhostlightRegistry, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node
    ? {
      args: require("./arguments.js"),
      protocol: require("./protocol.js"),
      sessions: require("./sessions.js"),
      shared: require("./shared.js"),
      tabsApi: require("./tabs.js")
    }
    : {
      args: root.GhostlightArguments,
      protocol: root.GhostlightProtocol,
      sessions: root.GhostlightSessions,
      shared: root.GhostlightShared,
      tabsApi: root.GhostlightTabs
    });
  root.GhostlightPrimitives = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightPrimitivesApi(deps: PrimitivesDeps) {
  "use strict";

  const check: ArgumentsDep = deps.args;
  const protocol: ProtocolDep = deps.protocol;
  const sessions: SessionsDep = deps.sessions;
  const shared: SharedDep = deps.shared;
  const tabsApi: TabsApiDep = deps.tabsApi;
  const { CDP } = sessions;

  // Every request frame names one primitive and gets exactly one receipt. This module is the only
  // place that decides how: it looks the primitive up in a closed table (an unknown name is
  // `unsupported` and touches nothing), validates the arguments (a violation is `invalid_request`
  // and touches nothing), marks the tab managed for primitives that address one, runs the handler,
  // and builds the receipt from the handler's outcome and the effect facts it gathered.
  //
  // Effect facts are per primitive. Each running primitive owns a watch, kept in a per-tab set, so
  // two primitives on one tab both see every top-frame commit and neither clobbers the other. The
  // facts are `dispatched` (did the primitive send anything that can change the browser or the
  // page), `committed_urls`, and the tab as it stands afterwards when something was dispatched
  // against a tab. The handlers decide what counts as dispatched; this module only reports it.
  //
  // A cancel can arrive before its request has finished reassembling from chunks, so cancels are
  // remembered for a minute and checked when the request starts. The dialog and accessibility
  // snapshot primitives are small enough to live here.

  const CODE = protocol.RECEIPT_FAILURE;
  const CANCEL_TTL_MS = 60_000;
  const MESSAGE_CHARS = 500;
  const DIALOG_SETTLE_MS = 50;
  const DIALOG_PROMPT = "prompt";
  const NO_DIALOG = /No dialog is showing/;
  const AX_ROLE_CHARS = 100;
  const AX_TEXT_CHARS = 500;
  const AX_PROPERTIES = Object.freeze(new Set(["checked", "disabled", "expanded", "focused", "required", "selected", "level"]));
  const DIALOG_OP = Object.freeze({ STATUS: "status", HANDLE: "handle" } as const);

  // How a thrown error becomes a receipt failure when it does not carry a protocol code itself. The
  // patterns are closed and ordered; a CDP error (Chrome reports it as JSON with a numeric code)
  // that none of them claims is the browser refusing the call.
  const ERROR_PATTERNS: ReadonlyArray<{ pattern: RegExp; code: Failure }> = Object.freeze([
    { pattern: /No tab with (given )?id/i, code: CODE.TAB_MISSING },
    { pattern: sessions.SESSION_LOST_TEXT, code: CODE.SESSION_LOST },
    { pattern: /Cannot (attach|access)|(Another debugger|debugger) is already attached/i, code: CODE.DEBUGGER_UNAVAILABLE },
    { pattern: /^\s*\{\s*"code"\s*:\s*-?\d+/, code: CODE.BROWSER_REFUSED }
  ]);

  /**
   * The receipt failure code for a thrown error: its own code when it is a protocol receipt code,
   * else the first matching pattern, else `other`.
   */
  function failureCode(error: unknown): Failure {
    const err = error as { code?: unknown; message?: unknown } | null | undefined;
    if (protocol.isKnown("receipt_failures", err?.code)) return err!.code as Failure;
    const text = String(err?.message ?? error);
    const known = ERROR_PATTERNS.find((entry) => entry.pattern.test(text));
    if (known) return known.code;
    return Number.isInteger(err?.code) ? CODE.BROWSER_REFUSED : CODE.OTHER;
  }

  /**
   * Creates the cancel registry. A cancel is remembered for 60 seconds, whether or not the request it
   * names has started, so a cancel that beats a chunked request still counts. `now` is the clock.
   * Give `isCancelled` to the modules whose loops check for cancel, and the registry to `create`.
   */
  function createCancellations({ now = () => Date.now() }: { now?: () => number } = {}): CancellationsRegistry {
    const expiry = new Map<string, number>();
    const watchers = new Map<string, Set<() => void>>();

    function prune(): void {
      const current = now();
      for (const [correlation, until] of expiry) if (until <= current) expiry.delete(correlation);
    }

    /** True when a cancel for `correlation` was seen and has not expired. */
    function isCancelledBase(correlation: string): boolean {
      const until = expiry.get(correlation);
      return until !== undefined && until > now();
    }

    /**
     * Registers `listener` to run when `cancel(correlation)` fires, or runs it at once when
     * `correlation` is already cancelled. Returns an unwatch function.
     */
    function watch(correlation: string, listener: () => void): () => void {
      if (typeof listener !== "function") return () => {};
      if (isCancelledBase(correlation)) {
        try { listener(); } catch (_error) { /* a failing watcher never blocks cancellation */ }
        return () => {};
      }
      let set = watchers.get(correlation);
      if (!set) {
        set = new Set();
        watchers.set(correlation, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) watchers.delete(correlation);
      };
    }

    const isCancelled: IsCancelledFn = Object.assign(isCancelledBase, { watch });

    return Object.freeze({
      /** Remembers a cancel for `correlation` and wakes any watchers waiting on it. */
      cancel(correlation: string): void {
        prune();
        expiry.set(correlation, now() + CANCEL_TTL_MS);
        const set = watchers.get(correlation);
        if (!set) return;
        watchers.delete(correlation);
        for (const listener of set) {
          try { listener(); } catch (_error) { /* a failing watcher never blocks cancellation */ }
        }
      },
      isCancelled,
      watch,
      /** Forgets the cancel for `correlation`: its primitive has ended. */
      forget(correlation: string): void {
        expiry.delete(correlation);
        watchers.delete(correlation);
      }
    });
  }

  function validateTab(request: unknown): asserts request is Record<string, unknown> {
    check.requireArgs(request);
    check.requireTabId(request.tab_id);
  }

  // The url fact of a dialog: the bounded url of the frame that raised it, and nothing when the
  // browser did not say.
  function dialogUrl(dialog: DialogRecord | null | undefined): { url?: string } {
    return dialog?.url ? { url: shared.bounded(dialog.url, protocol.URL_CHARS) } : {};
  }

  function validateDialog(request: unknown): void {
    validateTab(request);
    if (!check.isObject(request.op) || !protocol.isKnown("dialog_ops", request.op.op)) throw check.invalid("op must name a dialog operation.");
    if (request.op.op === DIALOG_OP.HANDLE) {
      check.requireBoolean(request.op.accept, "op.accept");
      if (!check.absent(request.op.text) && typeof request.op.text !== "string") throw check.invalid("op.text must be text.");
    }
  }

  function validateAccessibility(request: unknown): void {
    validateTab(request);
    check.requireFrameRef(request.frame);
    check.requireInteger(request.max_nodes, "max_nodes", { minimum: 1, maximum: protocol.MAX_AX_NODES });
    if (!check.absent(request.max_depth)) check.requireInteger(request.max_depth, "max_depth");
    if (!check.absent(request.query)) {
      if (!check.isObject(request.query)) throw check.invalid("query must be an object.");
      for (const field of ["role", "name"] as const) {
        if (!check.absent(request.query[field])) check.requireText(request.query[field], `query.${field}`, AX_TEXT_CHARS, { empty: true });
      }
    }
    check.optionalGuard(request.guard);
  }

  // One accessibility node as the protocol reports it: bounded text, and only the properties the
  // service reads.
  function axFact(node: CdpAxNode): AxNode {
    const fact: AxNode = {
      node_id: String(node.nodeId),
      role: shared.bounded(node.role?.value, AX_ROLE_CHARS),
      name: shared.bounded(node.name?.value, AX_TEXT_CHARS)
    };
    if (node.parentId !== undefined) fact.parent_id = String(node.parentId);
    if (node.value?.value !== undefined) fact.value = shared.bounded(node.value.value, AX_TEXT_CHARS);
    const properties = (node.properties ?? [])
      .filter((property) => AX_PROPERTIES.has(property.name) && property.value?.value !== undefined)
      .map((property): [string, string] => [property.name, String(property.value!.value)]);
    if (properties.length > 0) fact.properties = properties;
    return fact;
  }

  /**
   * Creates the dispatcher.
   *
   * `send(frame)` writes a frame to the native port. `controlled.manage(tabId)` is the worker's
   * controlled-tab hook, called before any primitive that addresses a tab. `cancellations` is a
   * `createCancellations()` registry. `lifecycle`, `inventory` and `world` are the sessions,
   * inventory and world instances. `tabs`, `capture`, `input`, `buffers` and `evaluate` are the
   * modules whose handlers fill the table. `chromeApi` supplies `tabs.get` for the tab facts.
   * `sleep` defaults to a timer.
   */
  function create({
    chromeApi = (globalThis as { chrome?: unknown }).chrome as PrimitivesCreateOptions["chromeApi"],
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
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  }: PrimitivesCreateOptions = {} as PrimitivesCreateOptions) {
    if (typeof send !== "function" || !controlled?.manage || !cancellations?.isCancelled) {
      throw new TypeError("the dispatcher requires a sender, the controlled-tab hook and the cancel registry");
    }
    if (!lifecycle?.cdp || !inventory?.snapshot || !world?.callSpec) {
      throw new TypeError("the dispatcher requires debugger sessions, an inventory and the world");
    }
    if (!chromeApi?.tabs?.get) throw new TypeError("the dispatcher requires chrome.tabs");
    const cdp = lifecycle.cdp;
    const inflight = new Map<string, { dropped: boolean }>();
    // tab id -> the effect watches of the primitives running on that tab
    const watching = new Map<number, Set<{ record: (url: string) => void }>>();

    // ---- effect facts -------------------------------------------------------------------------

    // Opens one primitive's effect watch: the object handlers receive as `fx`.
    function openEffects(): EffectWatch {
      let tabId: number | null = null;
      const commits: string[] = [];
      const entry = { record: (url: string) => { commits.push(shared.bounded(url, protocol.URL_CHARS)); } };
      const fx: EffectWatch = {
        dispatched: false,
        /** Starts collecting the top-frame commits of a tab. A primitive follows one tab. */
        watch(id: number): void {
          if (tabId === id) return;
          if (tabId !== null) throw new TypeError("an effect watch follows one tab");
          tabId = id;
          let set = watching.get(id);
          if (!set) {
            set = new Set();
            watching.set(id, set);
          }
          set.add(entry);
        },
        /** Resolves `{ dispatched, committed_urls, tab? }`. The tab is read when something was dispatched against it. */
        async facts(): Promise<EffectFacts> {
          const facts: EffectFacts = { dispatched: fx.dispatched, committed_urls: commits.slice() };
          if (fx.dispatched && tabId !== null) {
            try {
              facts.tab = tabsApi.tabFact(await chromeApi!.tabs.get(tabId));
            } catch (_error) { /* a tab that is gone has no state to report */ }
          }
          return facts;
        },
        /** Ends the watch. */
        close(): void {
          if (tabId === null) return;
          const entries = watching.get(tabId);
          entries?.delete(entry);
          if (entries?.size === 0) watching.delete(tabId);
        }
      };
      return fx;
    }

    // ---- dialog and accessibility snapshot ----------------------------------------------------

    function leaseOptions(correlation: string): SignalOptions {
      return {
        isCancelled: () => cancellations.isCancelled(correlation),
        watchCancel: typeof cancellations.watch === "function"
          ? (listener) => cancellations.watch(correlation, listener)
          : undefined
      };
    }

    async function dialogStatus(request: Dialog, correlation: string): Promise<DialogFacts> {
      const tabId = request.tab_id;
      let dialog = lifecycle.currentDialog(tabId);
      if (!dialog) {
        // A dialog that was already open when the debugger attaches is announced just after.
        dialog = await lifecycle.withLease(tabId, async () => {
          await sleep(DIALOG_SETTLE_MS);
          return lifecycle.currentDialog(tabId);
        }, leaseOptions(correlation));
      }
      return {
        present: Boolean(dialog),
        dialog_type: dialog?.type ?? protocol.UNKNOWN_DIALOG_TYPE,
        message: dialog ? shared.bounded(dialog.message, MESSAGE_CHARS) : undefined,
        // A prompt also says what its field holds: the text accept answers with.
        default_prompt: dialog?.type === DIALOG_PROMPT ? shared.bounded(dialog.defaultPrompt, MESSAGE_CHARS) : undefined,
        ...dialogUrl(dialog)
      };
    }

    // The text a prompt is answered with. Given text is sent as it is, empty included. Accepting a
    // prompt without text answers with the text its field starts with, as OK does: the browser
    // would otherwise answer with an empty string and drop the page's default.
    function promptText(op: Extract<DialogOp, { op: "handle" }>, dialog: DialogRecord | null): string | undefined {
      return op.text ?? (op.accept && dialog?.type === DIALOG_PROMPT ? dialog.defaultPrompt : undefined);
    }

    // The dialog is answered on the session that raised it, so a dialog of an out-of-process frame
    // is answered too.
    async function dialogHandle(request: Dialog, fx: EffectWatch, correlation: string): Promise<DialogFacts> {
      const tabId = request.tab_id;
      const op = request.op as Extract<DialogOp, { op: "handle" }>;
      return lifecycle.withLease(tabId, async () => {
        const dialog = lifecycle.currentDialog(tabId);
        try {
          fx.watch(tabId);
          fx.dispatched = true;
          const target: CdpTarget = dialog?.sessionId ? { tabId, sessionId: dialog.sessionId } : { tabId };
          await cdp(target, CDP.PAGE_HANDLE_JAVASCRIPT_DIALOG, { accept: op.accept, promptText: promptText(op, dialog) });
          await lifecycle.closeDialog(tabId);
          return { present: true, dialog_type: dialog?.type ?? protocol.UNKNOWN_DIALOG_TYPE, handled: true, accepted: op.accept, ...dialogUrl(dialog) };
        } catch (error) {
          // A dialog whose raising session ended is cleared by the session registry as the answer fails.
          const cleared = Boolean(dialog) && !lifecycle.currentDialog(tabId);
          const msg = error && typeof error === "object" && "message" in error ? String((error as { message?: unknown }).message) : "";
          if (!cleared && !NO_DIALOG.test(msg)) throw error;
          // The dialog was already gone: nothing was handled, so nothing was dispatched.
          fx.dispatched = false;
          await lifecycle.closeDialog(tabId);
          return { present: false, dialog_type: protocol.UNKNOWN_DIALOG_TYPE, handled: false, accepted: false };
        }
      }, leaseOptions(correlation));
    }

    const dialogPrimitive = check.handler<Dialog, DialogFacts>({
      addresses: true,
      validate: validateDialog,
      /**
       * Resolves `DialogFacts`. `status` reports the open dialog with its bounded message and, for a
       * prompt, the bounded text its field holds. `handle` accepts or dismisses it, with the prompt
       * text when given.
       */
      run(request: Dialog, fx: EffectWatch, correlation: string): Promise<DialogFacts> {
        return request.op.op === DIALOG_OP.STATUS ? dialogStatus(request, correlation) : dialogHandle(request, fx, correlation);
      }
    });

    const accessibilityPrimitive = check.handler<AccessibilitySnapshot, AxSnapshot>({
      addresses: true,
      validate: validateAccessibility,
      /**
       * Resolves `AxSnapshot`: the accessibility nodes of one frame, or the nodes matching a role
       * and name, at most `max_nodes`. The frame must still hold the loader the request named,
       * before and after the read.
       */
      async run(request: AccessibilitySnapshot, _fx: EffectWatch, correlation: string): Promise<AxSnapshot> {
        const tabId = request.tab_id;
        return lifecycle.withLease(tabId, async () => {
          const snap = await inventory.snapshot(tabId);
          inventory.checkGuard(request.guard, snap);
          const owner = snap.owner.get(request.frame.frame_id);
          if (!owner || owner.loaderId !== request.frame.loader_id) {
            throw protocol.failure(CODE.DOCUMENT_CHANGED, "The frame changed since it was read.");
          }
          const raw = request.query
            ? await cdp<{ nodes?: CdpAxNode[] }>(owner.session, CDP.ACCESSIBILITY_QUERY_AX_TREE, {
              objectId: await world.documentObject(tabId, request.frame, snap),
              role: request.query.role ?? undefined,
              accessibleName: request.query.name ?? undefined
            })
            : await cdp<{ nodes?: CdpAxNode[] }>(owner.session, CDP.ACCESSIBILITY_GET_FULL_AX_TREE, {
              frameId: request.frame.frame_id,
              depth: request.max_depth ?? undefined
            });
          if (await inventory.currentLoader(owner.session, request.frame.frame_id) !== request.frame.loader_id) {
            throw protocol.failure(CODE.DOCUMENT_CHANGED, "The frame changed while it was read.");
          }
          const nodes = (raw.nodes ?? []).filter((candidate) => !candidate.ignored);
          return { nodes: nodes.slice(0, request.max_nodes).map(axFact), truncated: nodes.length > request.max_nodes };
        }, leaseOptions(correlation));
      }
    });

    // ---- the table ----------------------------------------------------------------------------

    const handlers: Record<PrimitiveName, PrimitiveHandler<any, unknown>> = Object.freeze({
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

    // ---- dispatch -----------------------------------------------------------------------------

    function reply(correlation: string, receipt: Omit<ReceiptFrame, "kind" | "correlation">): void {
      if (inflight.get(correlation)?.dropped) return;
      send({ kind: protocol.FRAME.RECEIPT, correlation, ...receipt });
    }

    function validated(spec: PrimitiveHandler<any, unknown>, request: unknown): void {
      try {
        spec.validate(request);
      } catch (error) {
        // A validator that fails on a malformed shape without naming a code is still the request's fault.
        const err = error as { code?: unknown; message?: unknown } | undefined;
        throw protocol.isKnown("receipt_failures", err?.code) ? error : check.invalid(String(err?.message ?? error));
      }
    }

    // A request the service cancelled ends before its effect, however long it waited for its turn.
    function refuseCancelled(correlation: string): void {
      if (cancellations.isCancelled(correlation)) throw protocol.failure(CODE.CANCELLED, "The request was cancelled.");
    }

    // Races custody acquisition against cancellation before the primitive handler begins.
    async function raceCancelled<T>(correlation: string, work: Promise<T> | T): Promise<T> {
      refuseCancelled(correlation);
      if (typeof cancellations.watch !== "function") return await work;
      const cleanup: { unwatch?: () => void } = {};
      const cancelled = new Promise<never>((_resolve, reject) => {
        cleanup.unwatch = cancellations.watch(correlation, () => {
          reject(protocol.failure(CODE.CANCELLED, "The request was cancelled."));
        });
      });
      Promise.resolve(work).catch(() => {});
      try {
        return await Promise.race([work, cancelled]);
      } finally {
        cleanup.unwatch?.();
      }
    }

    async function execute(correlation: string, spec: PrimitiveHandler<any, unknown>, request: unknown): Promise<Omit<ReceiptFrame, "kind" | "correlation">> {
      const fx = openEffects();
      try {
        validated(spec, request);
        refuseCancelled(correlation);
        if (spec.addresses(request)) {
          await raceCancelled(correlation, controlled.manage(spec.tabOf(request)));
          refuseCancelled(correlation);
        }
        const ok = await spec.run(request, fx, correlation);
        return { ok, ...(await fx.facts()) };
      } catch (error) {
        const msg = error && typeof error === "object" && "message" in error ? (error as { message?: unknown }).message : error;
        const message = shared.bounded(msg, MESSAGE_CHARS);
        return { failure: failureCode(error), ...(message ? { message } : {}), ...(await fx.facts()) };
      } finally {
        fx.close();
      }
    }

    /**
     * Runs one request and sends its one receipt. An unknown primitive name is `unsupported` with
     * nothing dispatched. The receipt is dropped when `disconnect()` ran while the primitive was in flight.
     */
    async function run(correlation: string, primitive: Primitive | { name?: unknown; args?: unknown } | null | undefined): Promise<void> {
      inflight.set(correlation, { dropped: false });
      try {
        const name = primitive?.name;
        const spec = typeof name === "string" && Object.hasOwn(handlers, name) ? handlers[name as PrimitiveName] : null;
        const receipt = spec
          ? await execute(correlation, spec, primitive?.args ?? {})
          : { failure: CODE.UNSUPPORTED, dispatched: false, committed_urls: [] };
        reply(correlation, receipt);
      } finally {
        cancellations.forget(correlation);
        inflight.delete(correlation);
      }
    }

    /**
     * Answers a request that never reached a handler (a rejected chunk transfer) with a failure
     * receipt and nothing dispatched.
     */
    function reject(correlation: string, code: Failure, reason: unknown): void {
      cancellations.forget(correlation);
      reply(correlation, { failure: code, message: shared.bounded(reason, MESSAGE_CHARS), dispatched: false, committed_urls: [] });
    }

    /**
     * Takes a `cancel` frame. The cancel is remembered, so a request that has not started or
     * finished reassembling is cancelled when it does, and the world calls in flight for the
     * request are told to stop.
     */
    function cancel(correlation: string): void {
      cancellations.cancel(correlation);
      for (const entry of world.inflight(correlation)) world.cancelToken(entry);
    }

    /**
     * Takes the loss of the native port: every primitive in flight is cancelled and its receipt is
     * dropped, because the port it would answer on is gone.
     */
    function disconnect(): void {
      for (const [correlation, flight] of inflight) {
        flight.dropped = true;
        cancel(correlation);
      }
    }

    /**
     * Takes a top-frame commit (`webNavigation.onCommitted` with frame 0): every primitive watching
     * the tab records the url.
     */
    function committed(tabId: number, url: string): void {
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

export {};
