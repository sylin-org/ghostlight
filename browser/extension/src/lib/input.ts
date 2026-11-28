// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- the input batch of adapter protocol 4.

import type {
  CallAnswer,
  DocumentGuard,
  Failure,
  Input,
  InputDone,
  InputStep,
  MouseButton,
  Point,
  WorldCall
} from "../../../protocol/protocol.d.ts";

export interface CdpTarget {
  readonly tabId: number;
  readonly sessionId?: string;
}

export interface InputFx {
  dispatched: boolean;
  watch: (tabId: number) => void;
}

export interface InputLifecycle {
  cdp: <T = any>(target: CdpTarget, method: string, params?: Record<string, unknown>) => Promise<T>;
  withLease: <T>(tabId: number, work: () => Promise<T> | T) => Promise<T>;
  requireNoDialog: (tabId: number) => void;
  watchDialog: (tabId: number) => { readonly opened: Promise<string>; readonly forget: () => void };
}

export interface InputInventory {
  snapshot: (tabId: number) => Promise<unknown>;
  checkGuard: (guard: DocumentGuard | null | undefined, snap: unknown) => void;
}

export interface InputWorldCalls {
  callOne: (
    tabId: number,
    call: WorldCall,
    ctx: { correlation: string; token: string; deadline: number; snap: unknown; attachment: unknown }
  ) => Promise<CallAnswer>;
}

export interface InputCreateOptions {
  lifecycle: InputLifecycle;
  inventory: InputInventory;
  worldCalls: InputWorldCalls;
  isCancelled?: (correlation: string) => boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface DragInterceptionEntry {
  data: unknown;
  waiters: Set<(data: unknown) => void>;
}

interface PrimitiveHandler<TArgs, TResult> {
  validate: (request: unknown) => void;
  run: (args: TArgs, fx: InputFx, correlation: string) => Promise<TResult> | TResult;
  addresses: (args: TArgs) => boolean;
  tabOf: (args: TArgs) => number;
}

interface ProtocolDep {
  MAX_PAUSE_MS: number;
  MAX_INPUT_STEPS: number;
  RECEIPT_FAILURE: {
    readonly INVALID_REQUEST: Failure;
    readonly TIMEOUT: Failure;
    readonly [key: string]: Failure;
  };
  isKnown: (list: string, value: unknown) => boolean;
  failure: (code: Failure, message: string) => Error & { code: Failure };
}

interface SessionsDep {
  CDP: {
    readonly INPUT_DISPATCH_MOUSE_EVENT: string;
    readonly INPUT_DISPATCH_KEY_EVENT: string;
    readonly INPUT_INSERT_TEXT: string;
    readonly INPUT_DISPATCH_DRAG_EVENT: string;
    readonly INPUT_SET_INTERCEPT_DRAGS: string;
    readonly INPUT_CANCEL_DRAGGING: string;
    readonly [key: string]: string;
  };
}

interface WorldDep {
  started: (answer: CallAnswer | null | undefined) => boolean;
  okAnswer: (answer: CallAnswer | null | undefined) => boolean;
}

interface ArgumentsDep {
  invalid: (message: string) => Error;
  isObject: (value: unknown) => value is Record<string, unknown>;
  absent: (value: unknown) => value is null | undefined;
  requireArgs: (args: unknown) => asserts args is Record<string, unknown>;
  requireTabId: (value: unknown, name?: string) => number;
  requireFinite: (value: unknown, name: string) => number;
  requireText: (value: unknown, name: string, maximum: number) => string;
  requireInteger: (value: unknown, name: string, bounds?: { minimum?: number; maximum?: number }) => number;
  requireWorldCall: (call: unknown, name?: string) => WorldCall;
  optionalGuard: (guard: unknown, name?: string) => void;
  handler: <TArgs, TResult>(spec: {
    validate: (request: unknown) => void;
    run: (args: TArgs, fx: InputFx, correlation: string) => Promise<TResult> | TResult;
    addresses: boolean | ((args: TArgs) => boolean);
    tabOf?: (args: TArgs) => number;
  }) => PrimitiveHandler<TArgs, TResult>;
}

interface InputDeps {
  protocol: ProtocolDep;
  sessions: SessionsDep;
  world: WorldDep;
  args: ArgumentsDep;
}

(function installGhostlightInput(root: GlobalGhostlightRegistry, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node
    ? { protocol: require("./protocol.js"), sessions: require("./sessions.js"), world: require("./world.js"), args: require("./arguments.js") }
    : { protocol: root.GhostlightProtocol, sessions: root.GhostlightSessions, world: root.GhostlightWorld, args: root.GhostlightArguments });
  root.GhostlightInput = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightInputApi(deps: InputDeps) {
  "use strict";

  const protocol: ProtocolDep = deps.protocol;
  const sessions: SessionsDep = deps.sessions;
  const world: WorldDep = deps.world;
  const check: ArgumentsDep = deps.args;
  const { CDP } = sessions;

  // Trusted input for one tab: an optional world-call precondition (for example the focus check that
  // must pass right before key input), then mouse, key, text, pause and drag steps sent through the
  // root session. A JavaScript dialog blocks the renderer, so each step races the tab's dialog watch
  // and the batch stops at the first dialog. HTML5 drags are intercepted and replayed as drag events;
  // a pointer-library drag is a plain press, move and release. The service decides what to send.

  const STEP = Object.freeze({ MOUSE: "mouse", KEY: "key", INSERT_TEXT: "insert_text", DRAG: "drag", PAUSE: "pause" } as const);
  const MOUSE = Object.freeze({ moved: "mouseMoved", pressed: "mousePressed", released: "mouseReleased", wheel: "mouseWheel" } as const);
  const KEY = Object.freeze({ down: "keyDown", up: "keyUp", raw_down: "rawKeyDown", char: "char" } as const);
  const DRAG_REPLAY = Object.freeze(["dragEnter", "dragOver", "drop"] as const);
  const BUTTON_NONE: MouseButton = "none";
  const BUTTON_LEFT: MouseButton = "left";
  const STOP = Object.freeze({ DIALOG: "dialog", CANCELLED: "cancelled" } as const);
  const FAILURE = protocol.RECEIPT_FAILURE;
  // How long a held drag move waits for interception data, and the grace for late data at the end.
  const INTERCEPT_STEP_MS = 10;
  const INTERCEPT_GRACE_MS = 100;

  /**
   * Creates the input runner. `lifecycle` is a GhostlightSessions instance, `inventory` a
   * GhostlightInventory and `worldCalls` a GhostlightWorld instance. `isCancelled(correlation)`
   * reports a cancel frame.
   */
  function create({
    lifecycle,
    inventory,
    worldCalls,
    isCancelled = () => false,
    now = () => Date.now(),
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  }: InputCreateOptions = {} as InputCreateOptions) {
    if (!lifecycle?.cdp || !inventory?.snapshot || !worldCalls?.callOne) {
      throw new TypeError("input requires debugger sessions, an inventory and the world");
    }
    const cdp = lifecycle.cdp;
    const interceptions = new Map<number, DragInterceptionEntry>();
    const rootTarget = (tabId: number): CdpTarget => ({ tabId });

    function mouse(
      tabId: number,
      type: string,
      point: Point,
      { button = BUTTON_NONE, buttons = 0, clickCount = 0, modifiers = 0, force = 0 }: {
        button?: MouseButton;
        buttons?: number;
        clickCount?: number;
        modifiers?: number;
        force?: number;
      } = {}
    ): Promise<unknown> {
      return cdp(rootTarget(tabId), CDP.INPUT_DISPATCH_MOUSE_EVENT, { type, x: point.x, y: point.y, button, buttons, clickCount, modifiers, force });
    }

    function sendStep(tabId: number, step: InputStep): Promise<unknown> {
      if (step.step === STEP.MOUSE) {
        return cdp(rootTarget(tabId), CDP.INPUT_DISPATCH_MOUSE_EVENT, {
          type: MOUSE[step.action], x: step.x, y: step.y, button: step.button ?? BUTTON_NONE, buttons: step.buttons ?? 0,
          clickCount: step.click_count ?? 0, modifiers: step.modifiers ?? 0, deltaX: step.delta_x ?? 0, deltaY: step.delta_y ?? 0,
          force: step.force ?? 0
        });
      }
      if (step.step === STEP.KEY) {
        return cdp(rootTarget(tabId), CDP.INPUT_DISPATCH_KEY_EVENT, {
          type: KEY[step.action], key: step.key, code: step.code ?? undefined, windowsVirtualKeyCode: step.key_code ?? undefined,
          nativeVirtualKeyCode: step.key_code ?? undefined, text: step.text ?? undefined, unmodifiedText: step.unmodified_text ?? undefined,
          modifiers: step.modifiers ?? 0
        });
      }
      if (step.step === STEP.INSERT_TEXT) return cdp(rootTarget(tabId), CDP.INPUT_INSERT_TEXT, { text: step.text });
      if (step.step === STEP.PAUSE) return sleep(Math.min(protocol.MAX_PAUSE_MS, step.ms));
      return Promise.reject(protocol.failure(FAILURE.INVALID_REQUEST, `Unknown input step: ${(step as { step: string }).step}`));
    }

    // One drag's interception watch. Data that arrives between waits is kept for the next wait.
    function beginDragInterception(tabId: number): { within: (ms: number) => Promise<unknown> } {
      const entry: DragInterceptionEntry = { data: null, waiters: new Set() };
      interceptions.set(tabId, entry);
      return {
        within(ms: number): Promise<unknown> {
          if (entry.data) return Promise.resolve(entry.data);
          if (interceptions.get(tabId) !== entry) return Promise.resolve(null);
          return new Promise<unknown>((resolve) => {
            const waiter = (data: unknown): void => {
              clearTimeout(timer);
              entry.waiters.delete(waiter);
              resolve(data);
            };
            const timer = setTimeout(() => waiter(null), ms);
            entry.waiters.add(waiter);
          });
        }
      };
    }

    /**
     * Ends a tab's drag interception watch, waking any wait with no data. Called when a drag ends and
     * when the top frame commits a new document.
     */
    function cancelDragInterception(tabId: number): void {
      const entry = interceptions.get(tabId);
      if (!entry) return;
      interceptions.delete(tabId);
      for (const waiter of Array.from(entry.waiters)) waiter(null);
    }

    /**
     * Takes `Input.dragIntercepted` data from the worker. A drag that is watching receives it; data
     * that arrives after its drag ended starts a drag no one will finish, so it is cancelled.
     */
    async function dragIntercepted(tabId: number, data: unknown): Promise<void> {
      const entry = interceptions.get(tabId);
      if (entry) {
        entry.data = data;
        for (const waiter of Array.from(entry.waiters)) waiter(data);
        return;
      }
      await cdp(rootTarget(tabId), CDP.INPUT_CANCEL_DRAGGING).catch(() => {});
    }

    // Press at the first point, move through the path, release at the last. An intercepted HTML5
    // drag is replayed as dragEnter, dragOver and drop at the last point. Resolves `{ native }`.
    async function drag(tabId: number, step: Extract<InputStep, { step: "drag" }>): Promise<{ native: boolean }> {
      const [start, ...rest] = step.path;
      const end = step.path[step.path.length - 1];
      const modifiers = step.modifiers ?? 0;
      const interception = beginDragInterception(tabId);
      let intercepting = false;
      let pressed = false;
      let released = false;

      async function replay(data: unknown): Promise<{ native: boolean }> {
        await cdp(rootTarget(tabId), CDP.INPUT_SET_INTERCEPT_DRAGS, { enabled: false });
        intercepting = false;
        for (const type of DRAG_REPLAY) {
          await cdp(rootTarget(tabId), CDP.INPUT_DISPATCH_DRAG_EVENT, { type, x: end.x, y: end.y, data, modifiers });
        }
        await mouse(tabId, MOUSE.released, end, { button: BUTTON_LEFT, clickCount: 1, modifiers });
        released = true;
        return { native: true };
      }

      try {
        try {
          await cdp(rootTarget(tabId), CDP.INPUT_SET_INTERCEPT_DRAGS, { enabled: true });
          intercepting = true;
        } catch (_error) {
          cancelDragInterception(tabId);
        }
        await mouse(tabId, MOUSE.moved, start, { modifiers });
        await mouse(tabId, MOUSE.pressed, start, { button: BUTTON_LEFT, clickCount: 1, modifiers });
        pressed = true;
        for (const point of rest) {
          await mouse(tabId, MOUSE.moved, point, { button: BUTTON_LEFT, buttons: 1, force: 1, modifiers });
          const data = intercepting ? await interception.within(INTERCEPT_STEP_MS) : null;
          if (data) return await replay(data);
        }
        const late = intercepting ? await interception.within(INTERCEPT_GRACE_MS) : null;
        if (late) return await replay(late);
        await mouse(tabId, MOUSE.released, end, { button: BUTTON_LEFT, clickCount: 1, modifiers });
        released = true;
        return { native: false };
      } finally {
        cancelDragInterception(tabId);
        if (intercepting) await cdp(rootTarget(tabId), CDP.INPUT_SET_INTERCEPT_DRAGS, { enabled: false }).catch(() => {});
        if (pressed && !released) {
          await mouse(tabId, MOUSE.released, end, { button: BUTTON_LEFT, clickCount: 1 }).catch(() => {});
          await cdp(rootTarget(tabId), CDP.INPUT_CANCEL_DRAGGING).catch(() => {});
        }
      }
    }

    /**
     * The `input` primitive. Checks the guard, runs the precondition world call (a non-ok answer
     * ends the batch with no input sent), re-checks the guard right before the first event, then
     * sends the steps in order. Resolves `InputDone`: the precondition answer, the completed step
     * count, why the batch stopped early (a dialog or a cancel), and whether a drag was native.
     */
    async function run(args: Input, fx: InputFx, correlation: string): Promise<InputDone> {
      return lifecycle.withLease(args.tab_id, async () => {
        let snap = await inventory.snapshot(args.tab_id);
        inventory.checkGuard(args.guard, snap);
        fx.watch(args.tab_id);
        const deadline = now() + args.timeout_ms;
        const outcome: InputDone = { completed_steps: 0, native_drag: false };
        if (args.precondition) {
          const precondition = await worldCalls.callOne(args.tab_id, args.precondition,
            { correlation, token: `${correlation}:p`, deadline, snap, attachment: null });
          outcome.precondition = precondition;
          fx.dispatched = world.started(precondition);
          if (!world.okAnswer(precondition)) return outcome;
          snap = await inventory.snapshot(args.tab_id);
          inventory.checkGuard(args.guard, snap);
        }
        lifecycle.requireNoDialog(args.tab_id);
        const dialog = lifecycle.watchDialog(args.tab_id);
        try {
          for (const step of args.steps) {
            if (isCancelled(correlation)) return { ...outcome, stopped: { reason: STOP.CANCELLED } };
            if (now() >= deadline) throw protocol.failure(FAILURE.TIMEOUT, `Input did not finish in ${args.timeout_ms} ms.`);
            fx.dispatched = true;
            const sent = step.step === STEP.DRAG
              ? drag(args.tab_id, step).then((result) => { outcome.native_drag = Boolean(outcome.native_drag) || result.native; })
              : sendStep(args.tab_id, step);
            sent.catch(() => {});
            const opened = await Promise.race([sent.then(() => null), dialog.opened]);
            if (opened) return { ...outcome, stopped: { reason: STOP.DIALOG, dialog_type: opened } };
            outcome.completed_steps += 1;
          }
        } finally {
          dialog.forget();
        }
        if (args.settle_ms) await sleep(args.settle_ms);
        return outcome;
      });
    }

    // The `input` primitive's spec: its steps checked here, beside the code that sends them.
    function validatePoint(point: unknown, name: string): void {
      if (!check.isObject(point)) throw check.invalid(`${name} must be a point.`);
      check.requireFinite(point.x, `${name}.x`);
      check.requireFinite(point.y, `${name}.y`);
    }

    function validateStep(step: unknown, name: string): void {
      if (!check.isObject(step) || !protocol.isKnown("input_steps", step.step)) throw check.invalid(`${name} must name an input step.`);
      if (step.step === STEP.MOUSE) {
        if (!protocol.isKnown("mouse_actions", step.action)) throw check.invalid(`${name}.action must name a mouse action.`);
        validatePoint(step, name);
        if (!check.absent(step.button) && !protocol.isKnown("mouse_buttons", step.button)) throw check.invalid(`${name}.button must name a mouse button.`);
      } else if (step.step === STEP.KEY) {
        if (!protocol.isKnown("key_actions", step.action)) throw check.invalid(`${name}.action must name a key action.`);
        check.requireText(step.key, `${name}.key`, 64);
      } else if (step.step === STEP.INSERT_TEXT) {
        if (typeof step.text !== "string") throw check.invalid(`${name}.text must be text.`);
      } else if (step.step === STEP.DRAG) {
        if (!Array.isArray(step.path) || step.path.length < 2) throw check.invalid(`${name}.path must list at least two points.`);
        step.path.forEach((point, index) => validatePoint(point, `${name}.path[${index}]`));
      } else {
        check.requireInteger(step.ms, `${name}.ms`, { maximum: protocol.MAX_PAUSE_MS });
      }
    }

    function validateInput(request: unknown): void {
      check.requireArgs(request);
      check.requireTabId(request.tab_id);
      if (!Array.isArray(request.steps) || request.steps.length < 1 || request.steps.length > protocol.MAX_INPUT_STEPS) {
        throw check.invalid(`steps must list from 1 to ${protocol.MAX_INPUT_STEPS} steps.`);
      }
      request.steps.forEach((step, index) => validateStep(step, `steps[${index}]`));
      if (!check.absent(request.precondition)) check.requireWorldCall(request.precondition, "precondition");
      check.optionalGuard(request.guard);
      check.requireInteger(request.settle_ms, "settle_ms");
      check.requireInteger(request.timeout_ms, "timeout_ms", { minimum: 1 });
    }

    const inputSpec = check.handler<Input, InputDone>({ addresses: true, validate: validateInput, run });

    return Object.freeze({ inputSpec, run, dragIntercepted, cancelDragInterception });
  }

  return Object.freeze({ create });
});

export {};
