(function installGhostlightInput(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? { protocol: require("./protocol.js"), sessions: require("./sessions.js"), world: require("./world.js"), args: require("./arguments.js") } : { protocol: root.GhostlightProtocol, sessions: root.GhostlightSessions, world: root.GhostlightWorld, args: root.GhostlightArguments });
  root.GhostlightInput = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightInputApi(deps) {
  "use strict";
  const protocol = deps.protocol;
  const sessions = deps.sessions;
  const world = deps.world;
  const check = deps.args;
  const { CDP } = sessions;
  const STEP = Object.freeze({ MOUSE: "mouse", KEY: "key", INSERT_TEXT: "insert_text", DRAG: "drag", PAUSE: "pause" });
  const MOUSE = Object.freeze({ moved: "mouseMoved", pressed: "mousePressed", released: "mouseReleased", wheel: "mouseWheel" });
  const KEY = Object.freeze({ down: "keyDown", up: "keyUp", raw_down: "rawKeyDown", char: "char" });
  const DRAG_REPLAY = Object.freeze(["dragEnter", "dragOver", "drop"]);
  const BUTTON_NONE = "none";
  const BUTTON_LEFT = "left";
  const STOP = Object.freeze({ DIALOG: "dialog", CANCELLED: "cancelled" });
  const FAILURE = protocol.RECEIPT_FAILURE;
  const INTERCEPT_STEP_MS = 10;
  const INTERCEPT_GRACE_MS = 100;
  function create({
    lifecycle,
    inventory,
    worldCalls,
    isCancelled = () => false,
    now = () => Date.now(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  } = {}) {
    if (!lifecycle?.cdp || !inventory?.snapshot || !worldCalls?.callOne) {
      throw new TypeError("input requires debugger sessions, an inventory and the world");
    }
    const cdp = lifecycle.cdp;
    const interceptions = /* @__PURE__ */ new Map();
    const rootTarget = (tabId) => ({ tabId });
    function mouse(tabId, type, point, { button = BUTTON_NONE, buttons = 0, clickCount = 0, modifiers = 0, force = 0 } = {}) {
      return cdp(rootTarget(tabId), CDP.INPUT_DISPATCH_MOUSE_EVENT, { type, x: point.x, y: point.y, button, buttons, clickCount, modifiers, force });
    }
    function sendStep(tabId, step) {
      if (step.step === STEP.MOUSE) {
        return cdp(rootTarget(tabId), CDP.INPUT_DISPATCH_MOUSE_EVENT, {
          type: MOUSE[step.action],
          x: step.x,
          y: step.y,
          button: step.button ?? BUTTON_NONE,
          buttons: step.buttons ?? 0,
          clickCount: step.click_count ?? 0,
          modifiers: step.modifiers ?? 0,
          deltaX: step.delta_x ?? 0,
          deltaY: step.delta_y ?? 0,
          force: step.force ?? 0
        });
      }
      if (step.step === STEP.KEY) {
        return cdp(rootTarget(tabId), CDP.INPUT_DISPATCH_KEY_EVENT, {
          type: KEY[step.action],
          key: step.key,
          code: step.code ?? void 0,
          windowsVirtualKeyCode: step.key_code ?? void 0,
          nativeVirtualKeyCode: step.key_code ?? void 0,
          text: step.text ?? void 0,
          unmodifiedText: step.unmodified_text ?? void 0,
          modifiers: step.modifiers ?? 0
        });
      }
      if (step.step === STEP.INSERT_TEXT) return cdp(rootTarget(tabId), CDP.INPUT_INSERT_TEXT, { text: step.text });
      if (step.step === STEP.PAUSE) return sleep(Math.min(protocol.MAX_PAUSE_MS, step.ms));
      return Promise.reject(protocol.failure(FAILURE.INVALID_REQUEST, `Unknown input step: ${step.step}`));
    }
    function beginDragInterception(tabId) {
      const entry = { data: null, waiters: /* @__PURE__ */ new Set() };
      interceptions.set(tabId, entry);
      return {
        within(ms) {
          if (entry.data) return Promise.resolve(entry.data);
          if (interceptions.get(tabId) !== entry) return Promise.resolve(null);
          return new Promise((resolve) => {
            const waiter = (data) => {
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
    function cancelDragInterception(tabId) {
      const entry = interceptions.get(tabId);
      if (!entry) return;
      interceptions.delete(tabId);
      for (const waiter of Array.from(entry.waiters)) waiter(null);
    }
    async function dragIntercepted(tabId, data) {
      const entry = interceptions.get(tabId);
      if (entry) {
        entry.data = data;
        for (const waiter of Array.from(entry.waiters)) waiter(data);
        return;
      }
      await cdp(rootTarget(tabId), CDP.INPUT_CANCEL_DRAGGING).catch(() => {
      });
    }
    async function drag(tabId, step) {
      const [start, ...rest] = step.path;
      const end = step.path[step.path.length - 1];
      const modifiers = step.modifiers ?? 0;
      const interception = beginDragInterception(tabId);
      let intercepting = false;
      let pressed = false;
      let released = false;
      async function replay(data) {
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
        if (intercepting) await cdp(rootTarget(tabId), CDP.INPUT_SET_INTERCEPT_DRAGS, { enabled: false }).catch(() => {
        });
        if (pressed && !released) {
          await mouse(tabId, MOUSE.released, end, { button: BUTTON_LEFT, clickCount: 1 }).catch(() => {
          });
          await cdp(rootTarget(tabId), CDP.INPUT_CANCEL_DRAGGING).catch(() => {
          });
        }
      }
    }
    async function run(args, fx, correlation) {
      return lifecycle.withLease(args.tab_id, async () => {
        let snap = await inventory.snapshot(args.tab_id);
        inventory.checkGuard(args.guard, snap);
        fx.watch(args.tab_id);
        const deadline = now() + args.timeout_ms;
        const outcome = { completed_steps: 0, native_drag: false };
        if (args.precondition) {
          const precondition = await worldCalls.callOne(
            args.tab_id,
            args.precondition,
            { correlation, token: `${correlation}:p`, deadline, snap, attachment: null }
          );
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
            const sent = step.step === STEP.DRAG ? drag(args.tab_id, step).then((result) => {
              outcome.native_drag = Boolean(outcome.native_drag) || result.native;
            }) : sendStep(args.tab_id, step);
            sent.catch(() => {
            });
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
    function validatePoint(point, name) {
      if (!check.isObject(point)) throw check.invalid(`${name} must be a point.`);
      check.requireFinite(point.x, `${name}.x`);
      check.requireFinite(point.y, `${name}.y`);
    }
    function validateStep(step, name) {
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
    function validateInput(request) {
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
    const inputSpec = check.handler({ addresses: true, validate: validateInput, run });
    return Object.freeze({ inputSpec, run, dragIntercepted, cancelDragInterception });
  }
  return Object.freeze({ create });
});
