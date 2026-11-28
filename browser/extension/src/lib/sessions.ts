// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- the debugger sessions of adapter protocol 4, the only path to CDP.

import type { Failure } from "../../../protocol/protocol.d.ts";

export interface CdpTarget {
  readonly tabId: number;
  readonly sessionId?: string;
}

export interface CdpSession {
  target: CdpTarget;
  targetId: string | null;
  identifiers: string[];
}

export interface DialogRecord {
  type: string;
  message: string;
  defaultPrompt: string;
  url: string;
  sessionId: string | null;
}

export interface OpenDialogInput {
  type?: string;
  message?: string;
  defaultPrompt?: string;
  url?: string;
  sessionId?: string | null;
}

export interface DialogWatch {
  readonly opened: Promise<string>;
  readonly forget: () => void;
}

export interface SignalOptions {
  isCancelled?: () => boolean;
  watchCancel?: ((listener: () => void) => (() => void) | void) | undefined;
  timeoutMs?: number;
}

export interface WaitSignal {
  readonly error: Error | null;
  check: () => void;
  race: <T>(work: Promise<T> | T) => Promise<T>;
  cleanup: () => void;
}

export interface TargetAttachParams {
  sessionId?: string;
  waitingForDebugger?: boolean;
  targetInfo?: {
    targetId?: string;
    type?: string;
  };
}

export interface DebuggerApi {
  attach: (target: { tabId: number }, requiredVersion: string) => Promise<void>;
  detach: (target: { tabId: number }) => Promise<void>;
  sendCommand: <T = any>(target: CdpTarget, method: string, params?: Record<string, unknown>) => Promise<T>;
  onEvent: {
    addListener: (listener: (source: { tabId?: number; sessionId?: string }, method: string, params?: TargetAttachParams) => void) => void;
  };
}

export interface SessionsOptions {
  installer: (session: CdpSession) => Promise<void> | void;
  onRelease?: ((tabId: number) => Promise<void> | void) | null;
  onSessionGone?: ((tabId: number, sessionId: string, dialogEnded: boolean) => void) | null;
  protocolVersion?: string;
  childSetupTimeoutMs?: number;
}

interface ChildRecord {
  session: CdpSession;
  parent: string | null;
  waiters: Set<() => void>;
  setup: Promise<void> | null;
  settled: boolean;
  failure: unknown;
}

interface TabSessionState {
  leases: number;
  retained: boolean;
  retainVersion: number;
  attached: boolean;
  prepared: boolean;
  pending: Promise<unknown>;
  pendingCount: number;
  closing: boolean;
  generation: number;
  focusEmulated: boolean;
  focusAttempted: boolean;
  dialog: DialogRecord | null;
  dialogWaiters: Set<(type: string) => void>;
  domains: Set<string>;
  root: CdpSession;
  children: Map<string, ChildRecord>;
}

interface ProtocolDep {
  RECEIPT_FAILURE: {
    readonly BROWSER_REFUSED: Failure;
    readonly CANCELLED: Failure;
    readonly TIMEOUT: Failure;
    readonly [key: string]: Failure;
  };
  UNKNOWN_DIALOG_TYPE: string;
  failure: (code: Failure, message: string) => Error & { code: Failure };
  dialogOpen: () => Error & { code: Failure };
}

interface SessionsDeps {
  protocol: ProtocolDep;
}

(function installGhostlightSessions(root: GlobalGhostlightRegistry, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? { protocol: require("./protocol.js") } : { protocol: root.GhostlightProtocol });
  root.GhostlightSessions = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightSessionsApi(deps: SessionsDeps) {
  "use strict";

  const { protocol } = deps;

  // Debugger sessions for adapter protocol 4. This module owns every chrome.debugger attachment:
  // shared attach leases per tab, retained (controlled) tabs, focus emulation, the open JavaScript
  // dialog, opt-in CDP domains, and the registry of root and child (iframe) sessions with the
  // script registration identifiers recorded against each. It is the only path to CDP: every
  // internal call goes through cdp(), which refuses any method outside CDP_ALLOW. It knows nothing
  // about page code. The installer the worker supplies registers that code in each session.
  //
  // It also owns whether a child session is alive. The registry is a tree: each child remembers
  // the session that announced it, and endSession is the one place a child leaves the registry.
  // Chrome announces the end of a session attached through the root, but says nothing when a
  // session attached through a child ends with that child, so a child also ends with the session
  // that announced it and when Chrome answers a command to it with SESSION_UNKNOWN_TEXT.

  // Every CDP method the adapter may send. Runtime.enable is listed because enableDomain
  // (opt-in diagnostics) sends it; attaching a session never does.
  // Every CDP command Ghostlight sends, by name. Its values are the allow list: cdp() refuses
  // any other method, so a module names a command through this table or not at all.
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
  } as const);
  const CDP_ALLOW = Object.freeze(Object.values(CDP));
  // Chrome's answer to a command for a child session it no longer knows. This text alone ends a
  // child at cdp(): it was measured on a session whose announcing session had ended (Chrome 157).
  // The other SESSION_LOST_TEXT alternates were not measured on a child, and a false end hides a
  // live frame for the rest of the attachment.
  const SESSION_UNKNOWN = "Session with given id not found";
  const SESSION_UNKNOWN_TEXT = new RegExp(SESSION_UNKNOWN, "i");
  // What a command pending on a child session is rejected with when that session ends first.
  const SESSION_ENDED = "frame's debugger session ended";
  const SESSION_ENDED_MESSAGE = `The ${SESSION_ENDED}.`;
  // The two texts that say one child session ended while the tab stayed attached. A world call
  // reads them as a changed document, not as lost control of the tab.
  const SESSION_ENDED_TEXT = new RegExp(`${SESSION_UNKNOWN}|${SESSION_ENDED}`, "i");
  // The texts in which Chrome or this module says a debugger session is gone, the two above
  // included. A receipt reads them all as `session_lost`. A world call drops its handle on any of
  // them, and reads all but those two as `session_lost`.
  const SESSION_LOST_TEXT = new RegExp(`Debugger is not attached|Detached while handling command|Target closed|No session with given id|debugger session was released|${SESSION_ENDED_TEXT.source}`, "i");
  const allowed = new Set<string>(CDP_ALLOW);

  const EVENT_ATTACHED = "Target.attachedToTarget";
  const EVENT_DETACHED = "Target.detachedFromTarget";
  const TARGET_IFRAME = "iframe";
  const DEFAULT_CHILD_SETUP_TIMEOUT_MS = 5000;

  const iframeAutoAttach: Record<string, unknown> = Object.freeze({
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
    filter: Object.freeze([{ type: TARGET_IFRAME, exclude: false }])
  });

  function errorMessage(error: unknown): string {
    if (error && typeof error === "object" && "message" in error) {
      return String((error as { message?: unknown }).message ?? error);
    }
    return String(error);
  }

  /**
   * Creates the session registry over the Chrome debugger API.
   *
   * `installer(session)` is required: it registers page code in a root or child session and is
   * awaited before a child resumes. `onRelease(tabId)` is awaited, best effort, before every
   * voluntary detach, unless the tab's page shows a JavaScript dialog and could not answer.
   * `onSessionGone(tabId, sessionId, dialogEnded)` fires once for every child session that ends
   * while the tab stays attached: on Chrome's detach event, with the session that announced it, or
   * on Chrome's answer that it no longer knows the session. `dialogEnded` is true for the session
   * whose open dialog was cleared with it. The end of the whole attachment does not fire it.
   * `childSetupTimeoutMs` bounds how long each child session setup may take before timing out and
   * ending that child.
   * A session is `{ target, targetId, identifiers }`: `target` is the CDP target for cdp(),
   * `targetId` is null for a root session, and `identifiers` is the live list of script
   * registration identifiers that belong to it.
   */
  function create(
    debuggerApi: DebuggerApi,
    {
      installer,
      onRelease = null,
      onSessionGone = null,
      protocolVersion = "1.3",
      childSetupTimeoutMs = DEFAULT_CHILD_SETUP_TIMEOUT_MS
    }: SessionsOptions = {} as SessionsOptions
  ) {
    if (!debuggerApi?.attach || !debuggerApi?.detach || !debuggerApi?.sendCommand || !debuggerApi?.onEvent?.addListener) {
      throw new TypeError("debugger sessions require the Chrome debugger API");
    }
    if (typeof installer !== "function") {
      throw new TypeError("debugger sessions require an installer");
    }

    const tabs = new Map<number, TabSessionState>();
    // The worker supplies the negotiated runtime state. Restored tabs start with
    // ordinary focus until the service confirms that browser work is active.
    let focusEmulationEnabled = false;

    /**
     * Sends one CDP command to `target` and returns its result. A method outside CDP_ALLOW rejects
     * with a `browser_refused` failure and nothing reaches Chrome. A command to a registered child
     * session settles at once, rejected, when that session ends before Chrome answers. When Chrome
     * answers that it no longer knows the child, the child is ended here and the same error is
     * passed on. Only the session the command was sent to is ended: a late answer to a command of
     * a session that already ended ends nothing.
     */
    function cdp<T = any>(target: CdpTarget, method: string, params?: Record<string, unknown>): Promise<T> {
      if (!allowed.has(method)) {
        return Promise.reject(protocol.failure(protocol.RECEIPT_FAILURE.BROWSER_REFUSED, `CDP method ${method} is not allowed`));
      }
      const record = target?.sessionId ? tabs.get(target.tabId)?.children.get(target.sessionId) : undefined;
      if (!record) return debuggerApi.sendCommand<T>(target, method, params);
      let sent: Promise<T>;
      try {
        sent = Promise.resolve(debuggerApi.sendCommand<T>(target, method, params));
      } catch (error) {
        sent = Promise.reject(error);
      }
      return untilEnded(record, sent, (error) => {
        const current = target.sessionId ? tabs.get(target.tabId)?.children.get(target.sessionId) : undefined;
        if (current === record && target.sessionId && SESSION_UNKNOWN_TEXT.test(errorMessage(error))) {
          endSession(target.tabId, target.sessionId);
        }
      });
    }

    // Settles as `work` does, or rejects at once when the child of `record` ends first. A rejection
    // of `work` is passed on unchanged, and `afterRejection` has run by the time the caller reads it.
    function untilEnded<T>(record: ChildRecord, work: Promise<T>, afterRejection?: (error: unknown) => void): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const ended = () => reject(new Error(SESSION_ENDED_MESSAGE));
        record.waiters.add(ended);
        work.then(
          (value) => { record.waiters.delete(ended); resolve(value); },
          (error) => { record.waiters.delete(ended); reject(error); afterRejection?.(error); }
        );
      });
    }

    function tabState(tabId: number): TabSessionState {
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
          dialogWaiters: new Set(),
          domains: new Set(),
          root: { target: Object.freeze({ tabId }), targetId: null, identifiers: [] },
          // Child session id -> { session, parent, waiters, setup, settled, failure }. `parent` is
          // the id of the session that announced the child, null for the root. `waiters` reject the
          // work pending on the child when it ends. `failure` is the error of its own setup.
          children: new Map()
        };
        tabs.set(tabId, state);
      }
      return state;
    }

    function prune(tabId: number, state: TabSessionState): void {
      if (tabs.get(tabId) === state && !state.retained && !state.attached && state.pendingCount === 0 && state.leases === 0 && !state.dialog) {
        tabs.delete(tabId);
      }
    }

    // Tracks per-caller cancellation (`isCancelled` / `watchCancel`) and optional `timeoutMs` so a
    // waiting acquire, retain, or child-wait can abort immediately and clean up timers/watchers.
    function createSignal({ isCancelled, watchCancel, timeoutMs }: SignalOptions = {}): WaitSignal | null {
      const hasTimeout = typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs >= 0;
      if (typeof isCancelled !== "function" && typeof watchCancel !== "function" && !hasTimeout) return null;
      let abortedError: Error | null = null;
      const listeners = new Set<(error: Error) => void>();
      let unwatch: (() => void) | void | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cancelledError = () => protocol.failure(protocol.RECEIPT_FAILURE.CANCELLED, "The request was cancelled.");
      const timeoutError = () => protocol.failure(protocol.RECEIPT_FAILURE.TIMEOUT, `The debugger session wait timed out after ${timeoutMs} ms.`);
      function cleanup(): void {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (typeof unwatch === "function") {
          try { unwatch(); } catch (_error) { /* ignore watcher cleanup errors */ }
          unwatch = null;
        }
      }
      function abort(error: Error): void {
        if (abortedError) return;
        abortedError = error;
        cleanup();
        for (const listener of Array.from(listeners)) {
          try { listener(error); } catch (_error) { /* ignore listener errors */ }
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
        get error() { return abortedError; },
        check() {
          if (!abortedError && isCancelled?.()) abort(cancelledError());
          if (abortedError) throw abortedError;
        },
        race<T>(work: Promise<T> | T): Promise<T> {
          if (!abortedError && isCancelled?.()) abort(cancelledError());
          if (abortedError) {
            Promise.resolve(work).catch(() => {});
            return Promise.reject(abortedError);
          }
          return new Promise<T>((resolve, reject) => {
            const onAbort = (error: Error) => reject(error);
            listeners.add(onAbort);
            Promise.resolve(work).then(
              (value) => { listeners.delete(onAbort); resolve(value); },
              (error) => { listeners.delete(onAbort); reject(error); }
            );
          });
        },
        cleanup
      };
    }

    // Serialize Chrome lifecycle commands for one tab. Ownership and control flags
    // change immediately, so a queued enable cannot overtake a later pause/release.
    function enqueue<T>(tabId: number, state: TabSessionState, action: (signal: WaitSignal | null) => Promise<T> | T, signal: WaitSignal | null = null): Promise<T> {
      signal?.check();
      state.pendingCount += 1;
      const turn = state.pending.then(() => {
        if (signal?.error) return undefined as T;
        signal?.check();
        return action(signal);
      }).finally(() => {
        state.pendingCount -= 1;
        prune(tabId, state);
      });
      state.pending = turn.catch(() => {});
      return signal ? signal.race(turn) : turn;
    }

    // Whether `sent`, a command the tab's page must answer, was answered before a JavaScript dialog
    // showed there. A page that shows a dialog answers nothing until the dialog closes, so lifecycle
    // work never waits on it: this resolves false at once when a dialog is open, or as soon as one
    // opens, and leaves the command to take effect when the dialog closes. A failed command rejects.
    function answeredBeforeDialog(state: TabSessionState, sent: Promise<unknown>): Promise<boolean> {
      let wake: ((type: string) => void) | undefined;
      const shown = state.dialog
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
          wake = () => resolve();
          state.dialogWaiters.add(wake);
        });
      return Promise.race([sent.then(() => true), shown.then(() => false)])
        .finally(() => {
          if (wake) state.dialogWaiters.delete(wake);
        });
    }

    /**
     * Starts watching a tab for a JavaScript dialog. `opened` resolves with the dialog's type as
     * soon as one shows, or at once when one is already open; `forget()` ends the watch. A dialog
     * blocks the renderer, so in-flight work learns of it here instead of waiting for a reply
     * that cannot come.
     */
    function watchDialog(tabId: number): DialogWatch {
      const state = tabState(tabId);
      let wake: ((type: string) => void) | undefined;
      const opened = state.dialog
        ? Promise.resolve(state.dialog.type)
        : new Promise<string>((resolve) => {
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

    /** Throws `dialog_open` when a JavaScript dialog blocks the tab's renderer. */
    function requireNoDialog(tabId: number): void {
      if (tabs.get(tabId)?.dialog) throw protocol.dialogOpen();
    }

    // Forgets everything that belonged to one debugger attachment. Registrations and child
    // sessions die with the attachment, so their records go with it, and work pending on a child
    // settles. An open dialog is kept, since it can still be answered after a new attach, but it no
    // longer names a session: none of this attachment's sessions exists any more.
    function clearAttachment(state: TabSessionState): void {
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

    // Rejects everything pending on a child that has left the registry.
    function settlePending(record: ChildRecord): void {
      for (const ended of Array.from(record.waiters)) ended();
    }

    /**
     * Ends a child session and every session announced through it, while the tab stays attached.
     * This is the only way a child leaves the registry short of the whole attachment ending. Work
     * pending on an ended session is rejected, a dialog one of them raised is cleared, and
     * onSessionGone is called once per ended session. An id with no registered session, and none
     * announced through it, is ignored, and so is no id at all: the root is not a child, and the
     * sessions announced through it end with the attachment. Sends nothing to Chrome.
     */
    function endSession(tabId: number, sessionId: string | null | undefined): void {
      const state = tabs.get(tabId);
      if (!state || !sessionId) return;
      const ending = new Set<string>([sessionId]);
      // A fixpoint, so the order the sessions were announced in does not matter.
      for (let grew = true; grew;) {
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
      // Nothing can answer a dialog whose session is gone, and while it is recorded every read of
      // the tab refuses and the session never detaches.
      if (dialogSession !== null) dropDialog(tabId, state).catch(() => {});
      for (const [id, record] of ended) {
        settlePending(record);
        try {
          onSessionGone?.(tabId, id, id === dialogSession);
        } catch (_error) { /* a failing hook must not keep the other sessions registered */ }
      }
    }

    // Waits until every registered child is set up, then throws the setup failure of a child that
    // is still registered. A failure belongs to its child and leaves with it. A setup the page
    // cannot answer because it shows a dialog is not waited on: the tab's queue stays free for the
    // call that answers the dialog, and the next attach waits for the setup again.
    async function waitForChildren(state: TabSessionState, signalOrOptions: WaitSignal | SignalOptions | null = null): Promise<void> {
      const isSignal = (value: WaitSignal | SignalOptions | null): value is WaitSignal =>
        value !== null && typeof (value as WaitSignal).race === "function";
      const ownSignal = signalOrOptions && !isSignal(signalOrOptions)
        ? createSignal(signalOrOptions)
        : null;
      const signal = ownSignal ?? (isSignal(signalOrOptions) ? signalOrOptions : null);
      try {
        for (;;) {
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

    // A child frame attaches paused. It is given its own Page domain and registrations, and set to
    // auto-attach its own iframes (their attach events arrive here again). It resumes last, even
    // when setup failed, so a page is never left paused. A child that ended has nothing to resume.
    async function setUpChild(record: ChildRecord, sendResume: () => Promise<unknown> | null): Promise<void> {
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

    // Registers a child before its setup starts, so its own commands and the sessions it announces
    // find it. A child whose announcing session is not registered is still set up, so a paused
    // frame is resumed; if it is dead or stalls past childSetupTimeoutMs, it is ended so
    // waitForChildren never wedges the tab.
    function recordChild(tabId: number, state: TabSessionState, parent: string | null, params: TargetAttachParams & { sessionId: string }): void {
      const sessionId = params.sessionId;
      endSession(tabId, sessionId);
      const record: ChildRecord = {
        session: {
          target: Object.freeze({ tabId, sessionId }),
          targetId: params.targetInfo?.targetId ?? null,
          identifiers: []
        },
        parent,
        waiters: new Set(),
        setup: null,
        settled: false,
        failure: null
      };
      state.children.set(sessionId, record);
      const waitingForDebugger = Boolean(params.waitingForDebugger);
      let resumeSent = false;
      const sendResume = (): Promise<unknown> | null => {
        if (!waitingForDebugger || resumeSent || state.children.get(sessionId) !== record) return null;
        resumeSent = true;
        return cdp(record.session.target, CDP.RUNTIME_RUN_IF_WAITING_FOR_DEBUGGER);
      };
      let timer: ReturnType<typeof setTimeout> | null = null;
      const timedOut = new Promise<void>((resolve) => {
        if (!Number.isFinite(childSetupTimeoutMs) || childSetupTimeoutMs < 0) return;
        timer = setTimeout(() => {
          timer = null;
          if (state.children.get(sessionId) === record) {
            const resumed = sendResume();
            if (resumed) resumed.catch(() => {});
            endSession(tabId, sessionId);
          }
          resolve();
        }, childSetupTimeoutMs);
      });
      const setupWork = untilEnded(record, setUpChild(record, sendResume))
        .catch((error) => {
          if (state.children.get(sessionId) !== record) return;
          if (SESSION_LOST_TEXT.test(errorMessage(error))) {
            endSession(tabId, sessionId);
            return;
          }
          record.failure = error;
        })
        .finally(() => {
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
        });
      record.setup = Promise.race([setupWork, timedOut]).then(() => { record.settled = true; });
    }

    debuggerApi.onEvent.addListener((source, method, params) => {
      const state = source?.tabId === undefined ? undefined : tabs.get(source.tabId);
      if (!state?.attached || !params?.sessionId || source.tabId === undefined) return;
      if (method === EVENT_ATTACHED && params.targetInfo?.type === TARGET_IFRAME) {
        recordChild(source.tabId, state, source.sessionId ?? null, { ...params, sessionId: params.sessionId });
      } else if (method === EVENT_DETACHED) {
        endSession(source.tabId, params.sessionId);
      }
    });

    // A page that shows a dialog is not waited on here: the detach that follows ends what its page
    // code and its focus override would have been told.
    async function detachSession(tabId: number, state: TabSessionState): Promise<void> {
      if (!state.attached) return;
      try {
        await answeredBeforeDialog(state, Promise.resolve(onRelease?.(tabId)));
      } catch (_error) { /* releasing page code is best effort; detachment ends the session anyway */ }
      if (state.focusEmulated || state.focusAttempted) {
        try {
          if (await answeredBeforeDialog(state, cdp({ tabId }, CDP.EMULATION_SET_FOCUS_EMULATION_ENABLED, { enabled: false }))) {
            state.focusEmulated = false;
            state.focusAttempted = false;
          }
        } catch (_error) { /* detachment also removes the override */ }
      }
      try {
        await debuggerApi.detach({ tabId });
      } catch (error) {
        // An external onDetach may already have confirmed removal. Otherwise keep
        // the state for cleanup retry instead of claiming that an override is gone.
        if (state.attached) throw error;
      }
      clearAttachment(state);
    }

    // Brings the tab's focus override to what control asks for. A tab that shows a dialog is left as
    // it is until closeDialog runs this again: its page runs nothing meanwhile, so nothing on it can
    // tell. A command a dialog left unanswered may still take effect, so it never counts as done.
    async function syncFocus(tabId: number, state: TabSessionState): Promise<void> {
      while (state.attached) {
        const enabled = focusEmulationEnabled && state.retained && !state.closing;
        if (state.focusEmulated === enabled && !state.focusAttempted) return;
        if (state.dialog) return;
        const generation = state.generation;
        state.focusAttempted = true;
        let answered: boolean;
        try {
          answered = await answeredBeforeDialog(state, cdp({ tabId }, CDP.EMULATION_SET_FOCUS_EMULATION_ENABLED, { enabled }));
        } catch (error) {
          // A failed command may have taken effect. Release the session rather than
          // leave an override whose state we cannot confirm.
          await detachSession(tabId, state);
          throw error;
        }
        if (!answered || state.generation !== generation) return;
        state.focusEmulated = enabled;
        state.focusAttempted = false;
      }
    }

    // Attaches once per attachment: Page domain, the root registration, then iframe auto-attach so
    // existing and future child frames arrive as sessions. Runtime.enable is never sent here.
    async function ensureAttached(tabId: number, state: TabSessionState, signal: WaitSignal | null = null): Promise<void> {
      if (state.closing) throw new Error("The debugger session was released.");
      signal?.check();
      const race = <T>(work: Promise<T> | T): Promise<T> => (signal ? signal.race(work) : Promise.resolve(work));
      try {
        if (!state.attached) {
          const attaching = debuggerApi.attach({ tabId }, protocolVersion);
          attaching.then(() => {
            if (signal?.error && !state.attached && !state.retained && state.leases === 0 && !state.dialog) {
              debuggerApi.detach({ tabId }).catch(() => {});
            }
          }, () => {});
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

    async function settle(tabId: number, state: TabSessionState): Promise<void> {
      if (!state.retained && state.leases === 0 && !state.dialog) await detachSession(tabId, state);
    }

    /**
     * Takes one lease on a tab, attaching and preparing the debugger session if it is not attached.
     * Every successful acquire must be paired with exactly one release. A failed acquire gives its
     * lease back and rejects, so the caller owes no release.
     */
    async function acquire(tabId: number, options?: SignalOptions): Promise<void> {
      const signal = createSignal(options);
      signal?.check();
      const state = tabState(tabId);
      state.leases += 1;
      let givenBack = false;
      const giveBack = (): void => {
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
          enqueue(tabId, state, () => settle(tabId, state)).catch(() => {});
        }
        throw error;
      } finally {
        signal?.cleanup();
      }
    }

    /**
     * Runs `work()` inside one lease on a tab, and gives the lease back however `work` ends.
     * Resolves or rejects as `work` does. A failed acquire runs nothing and owes no release.
     */
    async function withLease<T>(tabId: number, work: () => Promise<T> | T, options?: SignalOptions): Promise<T> {
      await acquire(tabId, options);
      try {
        return await work();
      } finally {
        await release(tabId);
      }
    }

    /**
     * Marks a tab as controlled and attaches it. A retained tab keeps its session, and its focus
     * emulation when enabled, until unretain, forget or detachAll, independent of leases.
     */
    async function retain(tabId: number, options?: SignalOptions): Promise<void> {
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
            enqueue(tabId, state, () => settle(tabId, state)).catch(() => {});
          }
        }
        throw error;
      } finally {
        signal?.cleanup();
      }
    }

    /**
     * Ends control of a tab. Focus emulation is turned off, and the session detaches once no lease
     * and no open dialog remain. Does nothing for a tab that is not tracked.
     */
    async function unretain(tabId: number): Promise<void> {
      const state = tabs.get(tabId);
      if (!state) return;
      state.retainVersion += 1;
      state.retained = false;
      await enqueue(tabId, state, async () => {
        await syncFocus(tabId, state);
        await settle(tabId, state);
      });
    }

    /**
     * Sets whether controlled (retained) tabs emulate focus, and applies it to every attached tab now.
     * A tab that shows a JavaScript dialog takes the change when the dialog closes, so nothing waits
     * on its page (ADR-0168 amendment of 2026-10-20). Rejects with an AggregateError of every tab
     * that could not be updated; such a tab has released its session rather than keep an override
     * whose state is unknown.
     */
    async function setFocusEmulationEnabled(enabled: boolean): Promise<void> {
      focusEmulationEnabled = Boolean(enabled);
      const results = await Promise.allSettled(Array.from(tabs, ([tabId, state]) =>
        enqueue(tabId, state, () => syncFocus(tabId, state))));
      const errors = results
        .filter((result): result is PromiseRejectedResult => result.status === "rejected")
        .map((result) => result.reason);
      if (errors.length) throw new AggregateError(errors, "Could not update controlled-tab focus.");
    }

    /**
     * Gives back one lease taken by acquire. When it was the last use (no lease, no retention, no
     * open dialog) the session detaches, awaiting onRelease first. Does nothing without a lease.
     */
    async function release(tabId: number): Promise<void> {
      const state = tabs.get(tabId);
      if (!state || state.leases === 0) return;
      state.leases -= 1;
      await enqueue(tabId, state, () => settle(tabId, state));
    }

    /**
     * Records that a JavaScript dialog is open on a tab, as
     * `{ type, message, defaultPrompt, url, sessionId }`. `defaultPrompt` is the text a prompt's
     * field starts with, empty for every other dialog. `url` is the url of the frame that raised
     * it, or empty when the browser did not say. An open dialog keeps the session attached until
     * closeDialog, so the dialog can still be answered. Lifecycle work waiting on the tab's page
     * stops waiting. `sessionId` is null for the root or names a registered child: a dialog from a
     * child that is not registered is not recorded, since its session has ended and nothing could
     * answer it. Returns whether the dialog was recorded.
     */
    function openDialog(tabId: number, { type, message = "", defaultPrompt = "", url = "", sessionId = null }: OpenDialogInput = {}): boolean {
      if (sessionId !== null && !tabs.get(tabId)?.children.has(sessionId)) return false;
      const state = tabState(tabId);
      state.dialog = { type: type || protocol.UNKNOWN_DIALOG_TYPE, message, defaultPrompt, url, sessionId };
      for (const wake of state.dialogWaiters) wake(state.dialog.type);
      return true;
    }

    // Forgets the open dialog, brings the focus override to what control asks for now, and detaches
    // the session if nothing else needs it.
    function dropDialog(tabId: number, state: TabSessionState): Promise<void> {
      state.dialog = null;
      return enqueue(tabId, state, async () => {
        // A focus command that fails has already released the session; the dialog is gone either way.
        await syncFocus(tabId, state).catch(() => {});
        await settle(tabId, state);
      });
    }

    /**
     * Clears the open dialog of a tab, brings its focus override to what control asks for now, and
     * detaches the session if nothing else needs it. Does nothing for a tab that is not tracked.
     */
    async function closeDialog(tabId: number): Promise<void> {
      const state = tabs.get(tabId);
      if (!state) return;
      await dropDialog(tabId, state);
    }

    /**
     * Returns a copy of the open dialog of a tab as `{ type, message, defaultPrompt, url, sessionId }`,
     * or null when none is open. Changing the copy does not change the recorded dialog. `sessionId`
     * is null or names a child session that is registered now.
     */
    function currentDialog(tabId: number): DialogRecord | null {
      const dialog = tabs.get(tabId)?.dialog;
      return dialog ? { ...dialog } : null;
    }

    /**
     * Enables an opt-in CDP domain on the root session, attaching first if needed. This is the only
     * path that sends `<domain>.enable`, Runtime.enable included. Resolves true when it enabled the
     * domain and false when the domain was already enabled.
     */
    async function enableDomain(tabId: number, domain: string): Promise<boolean> {
      const state = tabState(tabId);
      return enqueue(tabId, state, async () => {
        await ensureAttached(tabId, state);
        if (state.domains.has(domain)) return false;
        await cdp(state.root.target, `${domain}.enable`);
        state.domains.add(domain);
        return true;
      });
    }

    /**
     * Disables a domain enabled by enableDomain and forgets it, even when the command fails. The Page
     * domain stays enabled for the life of the attachment. Does nothing when the tab is not attached
     * or the domain is not enabled. A page that shows a dialog takes the command when it closes,
     * and nothing waits for that.
     */
    async function disableDomain(tabId: number, domain: string): Promise<void> {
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

    /**
     * Records that Chrome ended the attachment from outside (chrome.debugger.onDetach). It only
     * forgets the attachment's state: it sends nothing to Chrome and does not call onRelease. Leases,
     * retention and the open dialog are kept, so the next acquire attaches again. The dialog no
     * longer names a child session, so it is answered on the root of the next attachment.
     */
    function detached(tabId: number): void {
      const state = tabs.get(tabId);
      if (!state) return;
      clearAttachment(state);
      prune(tabId, state);
    }

    /**
     * Drops every record of a tab that closed. Like detached it sends nothing and does not call
     * onRelease, and it also discards leases, retention and the open dialog. Work already queued for
     * the tab fails rather than attach again.
     */
    function forget(tabId: number): void {
      const state = tabs.get(tabId);
      if (state) {
        state.retainVersion += 1;
        state.closing = true;
        clearAttachment(state);
      }
      tabs.delete(tabId);
    }

    /**
     * Releases every debugger session, awaiting onRelease for each and turning focus emulation off.
     * This is terminal: it clears leases, retention and open dialogs, and refuses queued attaches.
     * A tab that shows a dialog is detached without waiting on its page. Rejects with an
     * AggregateError when any session could not be detached; those tabs stay tracked for a retry.
     */
    async function detachAll(): Promise<void> {
      const results = await Promise.allSettled(Array.from(tabs, async ([tabId, state]) => {
        state.retainVersion += 1;
        state.retained = false;
        state.closing = true;
        state.leases = 0;
        try {
          await enqueue(tabId, state, () => detachSession(tabId, state));
        } finally {
          // Cleared only now, so the detach knows not to wait on a page that shows a dialog.
          state.dialog = null;
          if (!state.attached && tabs.get(tabId) === state) tabs.delete(tabId);
        }
      }));
      const errors = results
        .filter((result): result is PromiseRejectedResult => result.status === "rejected")
        .map((result) => result.reason);
      if (errors.length) throw new AggregateError(errors, "Could not release every debugger session.");
    }

    /**
     * Returns how many tabs currently have an attached debugger session.
     */
    function attachedCount(): number {
      return Array.from(tabs.values()).filter((state) => state.attached).length;
    }

    /**
     * Returns the root session of an attached tab, or null when the tab is not attached.
     */
    function rootSession(tabId: number): CdpSession | null {
      const state = tabs.get(tabId);
      return state?.attached ? state.root : null;
    }

    /**
     * Returns the child (iframe) sessions currently attached under a tab, or an empty list.
     */
    function childSessions(tabId: number): CdpSession[] {
      const state = tabs.get(tabId);
      return state?.attached ? Array.from(state.children.values(), (record) => record.session) : [];
    }

    /**
     * Visits the root and child sessions of every attached tab, a tab at a time and behind that
     * tab's pending lifecycle work. A tab that shows a JavaScript dialog, or comes to show one
     * during its visit, is passed over from then on, since its page would answer nothing until the
     * dialog closes. The visitor may use cdp() but must not take or give back a lease. A child that
     * ends during the visits, as a visitor's own command can show, is passed over. Every other
     * session is visited even when one visit fails; failures are then rejected together as one
     * AggregateError.
     */
    async function forEachSession(visit: (session: CdpSession) => Promise<void> | void): Promise<void> {
      const results = await Promise.allSettled(Array.from(tabs, ([tabId, state]) =>
        state.attached ? enqueue(tabId, state, async () => {
          const errors: unknown[] = [];
          for (const record of [null, ...state.children.values()]) {
            if (state.dialog) break;
            if (record && state.children.get(record.session.target.sessionId ?? "") !== record) continue;
            const session = record ? record.session : state.root;
            try {
              await answeredBeforeDialog(state, Promise.resolve().then(() => visit(session)));
            } catch (error) {
              errors.push(error);
            }
          }
          if (errors.length) throw new AggregateError(errors, "Could not visit every debugger session.");
        }) : Promise.resolve()));
      const errors = results
        .filter((result): result is PromiseRejectedResult => result.status === "rejected")
        .flatMap((result) => {
          const reason = result.reason as { errors?: unknown[] } | undefined;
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

export {};
