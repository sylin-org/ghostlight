"use strict";
(() => {
  // browser/page-runtime/src/errors.ts
  var AssetError = class extends Error {
    code;
    detail;
    constructor(code, message, detail) {
      super(message);
      this.code = code;
      if (detail !== void 0) this.detail = detail;
    }
  };
  var ERROR_CODES = Object.freeze({
    staleLocator: "stale_locator",
    notVisible: "not_visible",
    disabled: "disabled",
    readOnly: "read_only",
    notEditable: "not_editable",
    notFillable: "not_fillable",
    optionMissing: "option_missing",
    credentialAuthorizationRequired: "credential_authorization_required",
    submitOutsideForm: "submit_outside_form",
    notFileInput: "not_file_input",
    noFocusedControl: "no_focused_control",
    focusLost: "focus_lost",
    outsideViewport: "outside_viewport",
    noSubject: "no_subject",
    unknownKind: "unknown_kind",
    invalidRequest: "invalid_request",
    runtimeMissing: "runtime_missing",
    cancelled: "cancelled",
    unsatisfied: "unsatisfied",
    notRetained: "not_retained",
    payloadMismatch: "payload_mismatch",
    pageException: "page_exception"
  });

  // browser/page-runtime/src/shared.ts
  var CREDENTIAL_AUTOCOMPLETE = /* @__PURE__ */ new Set([
    "current-password",
    "new-password",
    "one-time-code",
    "cc-number",
    "cc-csc",
    "cc-exp",
    "cc-name"
  ]);
  var CREDENTIAL_NAME = new RegExp(
    "(^|[^a-z])(password|passwd|passcode|pin|ssn|iban|otp|one.?time|secret|token|cvv|cvc|card.?number|api.?key|cc-exp|cc-name)([^a-z]|$)"
  );
  function bounded(value, maximum) {
    const text = String(value ?? "");
    if (text.length <= maximum) return text;
    let kept = 0;
    let end = 0;
    for (const character of text) {
      if (kept === maximum) break;
      kept += 1;
      end += character.length;
    }
    return text.slice(0, end);
  }
  function characters(value) {
    let count = 0;
    for (const _character of String(value ?? "")) count += 1;
    return count;
  }
  function isCredentialMetadata(metadata) {
    const type = String(metadata.type ?? "").toLowerCase();
    if (type === "password") return true;
    const autocomplete = String(metadata.autocomplete ?? "").toLowerCase().split(/\s+/);
    if (autocomplete.some((token) => CREDENTIAL_AUTOCOMPLETE.has(token))) return true;
    const words = (value) => String(value ?? "").replace(/([a-z])([A-Z])/g, "$1 $2");
    const identity = `${words(metadata.name)} ${words(metadata.id)}`.toLowerCase();
    return CREDENTIAL_NAME.test(identity);
  }
  function normalizeNeedle(value) {
    return String(value ?? "").replace(/\s+/g, (run) => run.includes("\n") ? "\n" : " ").trim();
  }
  var shared = Object.freeze({ bounded, characters, isCredentialMetadata, normalizeNeedle });

  // browser/page-runtime/src/sensor.ts
  function createSensor(world) {
    const DEFAULT_MAX_WAIT_MS = 1200;
    const DEFAULT_QUIET_MS = 300;
    const DEFAULT_POLL_INTERVAL_MS = 50;
    const DEFAULT_VISUAL_MAX_WAIT_MS = 1500;
    const DEFAULT_VISUAL_QUIET_MS = 60;
    const VISUAL_TICK_MS = 25;
    const running = /* @__PURE__ */ new Set();
    const cancelledError = () => new AssetError(ERROR_CODES.cancelled, "operation cancelled");
    const neverCancelled = () => false;
    async function settle(sample, isSatisfied, options = {}) {
      const isCancelled = options.cancelled ?? neverCancelled;
      if (isCancelled()) throw cancelledError();
      const initial = sample();
      const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
      const quietMs = options.quietMs ?? DEFAULT_QUIET_MS;
      const doc = options.document ?? (typeof document !== "undefined" ? document : null);
      const setTimeoutFn = options.setTimeout ?? setTimeout;
      const clearTimeoutFn = options.clearTimeout ?? clearTimeout;
      const Observer = options.MutationObserver ?? (typeof MutationObserver !== "undefined" ? MutationObserver : null);
      if (!doc || !(maxWaitMs > 0)) return initial;
      return new Promise((resolve, reject) => {
        let quietTimer = null;
        let ceilingTimer = null;
        let cancelTimer = null;
        let observer = null;
        let latest = initial;
        let finished = false;
        function cleanup() {
          if (finished) return;
          finished = true;
          running.delete(abort);
          if (quietTimer) clearTimeoutFn(quietTimer);
          if (ceilingTimer) clearTimeoutFn(ceilingTimer);
          if (cancelTimer) clearTimeoutFn(cancelTimer);
          if (observer) {
            try {
              observer.disconnect();
            } catch {
            }
            observer = null;
          }
        }
        function abort() {
          if (finished) return;
          cleanup();
          reject(cancelledError());
        }
        running.add(abort);
        function armQuiet() {
          if (quietTimer) clearTimeoutFn(quietTimer);
          quietTimer = setTimeoutFn(onQuiet, quietMs);
        }
        function onQuiet() {
          quietTimer = null;
          if (finished) return;
          try {
            latest = sample();
          } catch (error) {
            cleanup();
            reject(error);
            return;
          }
          if (isSatisfied(latest) || doc?.readyState === "complete") {
            cleanup();
            resolve(latest);
            return;
          }
          armQuiet();
        }
        ceilingTimer = setTimeoutFn(() => {
          try {
            latest = sample();
          } catch {
          }
          cleanup();
          resolve(latest);
        }, maxWaitMs);
        const targetRoot = doc.documentElement || doc.body || doc;
        if (Observer && targetRoot && typeof targetRoot.nodeType === "number") {
          try {
            observer = new Observer(armQuiet);
            observer.observe(targetRoot, {
              childList: true,
              subtree: true,
              characterData: true
            });
          } catch {
            observer = null;
          }
        }
        function watchCancel() {
          if (finished) return;
          if (isCancelled()) {
            abort();
            return;
          }
          cancelTimer = setTimeoutFn(watchCancel, DEFAULT_POLL_INTERVAL_MS);
        }
        if (options.cancelled) cancelTimer = setTimeoutFn(watchCancel, DEFAULT_POLL_INTERVAL_MS);
        armQuiet();
      });
    }
    async function settleVisual(target, options = {}) {
      const isCancelled = options.cancelled ?? neverCancelled;
      if (isCancelled()) throw cancelledError();
      const maxWaitMs = options.maxWaitMs ?? options.timeout_ms ?? DEFAULT_VISUAL_MAX_WAIT_MS;
      const quietMs = options.quietMs ?? DEFAULT_VISUAL_QUIET_MS;
      const doc = options.document ?? (typeof document !== "undefined" ? document : null);
      const nowFn = options.now ?? (typeof performance !== "undefined" && performance.now ? () => performance.now() : Date.now);
      const setTimeoutFn = options.setTimeout ?? setTimeout;
      const clearTimeoutFn = options.clearTimeout ?? clearTimeout;
      const rafFn = options.requestAnimationFrame ?? (typeof requestAnimationFrame === "function" ? requestAnimationFrame : (cb) => setTimeoutFn(() => cb(nowFn()), 16));
      const cafFn = options.cancelAnimationFrame ?? (typeof cancelAnimationFrame === "function" ? cancelAnimationFrame : (id) => clearTimeoutFn(id));
      const started = nowFn();
      function sampleMetrics() {
        if (target && typeof target.getBoundingClientRect === "function") {
          try {
            const rect = target.getBoundingClientRect();
            return `${rect.x.toFixed(1)},${rect.y.toFixed(1)},${rect.width.toFixed(1)},${rect.height.toFixed(1)}`;
          } catch {
          }
        }
        if (doc) {
          const docEl = doc.documentElement;
          const body = doc.body;
          const scrollH = docEl?.scrollHeight ?? body?.scrollHeight ?? 0;
          const scrollW = docEl?.scrollWidth ?? body?.scrollWidth ?? 0;
          const clientH = docEl?.clientHeight ?? 0;
          const clientW = docEl?.clientWidth ?? 0;
          return `${scrollW}x${scrollH}_${clientW}x${clientH}`;
        }
        return "stable";
      }
      function hasRunningFiniteAnimations() {
        const targetEl = target;
        const useTarget = Boolean(targetEl && targetEl !== doc && typeof targetEl.getAnimations === "function");
        const docWithAnimations = doc;
        if (!useTarget && typeof docWithAnimations?.getAnimations !== "function") return false;
        try {
          let anims;
          if (useTarget && targetEl) {
            try {
              anims = targetEl.getAnimations({ subtree: true });
            } catch {
              anims = targetEl.getAnimations();
            }
          } else {
            anims = docWithAnimations?.getAnimations?.();
          }
          return (anims || []).some((anim) => {
            const playState = anim.playState;
            if (playState !== "running" && playState !== "pending") return false;
            const effect = anim.effect;
            const timing = effect && typeof effect.getTiming === "function" ? effect.getTiming() : null;
            if (timing && timing.iterations === Infinity) return false;
            return true;
          });
        } catch {
          return false;
        }
      }
      return new Promise((resolve, reject) => {
        let pendingTimer = null;
        let pendingRaf = null;
        let ceilingTimer = null;
        let finished = false;
        let lastMetrics = sampleMetrics();
        let stableSince = hasRunningFiniteAnimations() ? null : started;
        function cleanup() {
          if (finished) return;
          finished = true;
          running.delete(abort);
          if (pendingRaf !== null) cafFn(pendingRaf);
          if (pendingTimer) clearTimeoutFn(pendingTimer);
          if (ceilingTimer) clearTimeoutFn(ceilingTimer);
        }
        function abort() {
          if (finished) return;
          cleanup();
          reject(cancelledError());
        }
        running.add(abort);
        function scheduleNext() {
          if (finished) return;
          let fired = false;
          const tick = () => {
            if (fired || finished) return;
            fired = true;
            if (pendingTimer) clearTimeoutFn(pendingTimer);
            if (pendingRaf !== null) cafFn(pendingRaf);
            pendingTimer = null;
            pendingRaf = null;
            step();
          };
          pendingTimer = setTimeoutFn(tick, VISUAL_TICK_MS);
          if (!doc?.hidden) {
            pendingRaf = rafFn(tick);
          }
        }
        ceilingTimer = setTimeoutFn(() => {
          cleanup();
          const elapsed = Math.round(nowFn() - started);
          resolve({ settled: false, elapsed_ms: elapsed });
        }, maxWaitMs);
        function step() {
          if (finished) return;
          if (isCancelled()) {
            abort();
            return;
          }
          const now = nowFn();
          const currentMetrics = sampleMetrics();
          const isAnimRunning = hasRunningFiniteAnimations();
          if (currentMetrics === lastMetrics && !isAnimRunning) {
            if (stableSince === null) {
              stableSince = now;
            } else if (now - stableSince >= quietMs) {
              cleanup();
              const elapsed = Math.round(now - started);
              resolve({ settled: true, elapsed_ms: elapsed });
              return;
            }
          } else {
            lastMetrics = currentMetrics;
            stableSince = null;
          }
          if (now - started >= maxWaitMs) {
            cleanup();
            const elapsed = Math.round(now - started);
            resolve({ settled: false, elapsed_ms: elapsed });
            return;
          }
          scheduleNext();
        }
        if (stableSince !== null && quietMs <= 0) {
          cleanup();
          resolve({ settled: true, elapsed_ms: 0 });
          return;
        }
        scheduleNext();
      });
    }
    world.onDispose(() => {
      for (const abort of Array.from(running)) abort();
    });
    return Object.freeze({
      settle,
      settleVisual,
      DEFAULT_MAX_WAIT_MS,
      DEFAULT_QUIET_MS,
      DEFAULT_VISUAL_MAX_WAIT_MS,
      DEFAULT_VISUAL_QUIET_MS
    });
  }

  // browser/page-runtime/src/presentation-css.ts
  var PRESENTATION_CSS = Object.freeze({
    build(tokens, reducedFadeSelector) {
      return `
      :host{all:initial;position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important;pointer-events:none!important;${tokens}}:host,*{pointer-events:none!important}*{box-sizing:border-box}
      .surface{position:fixed;inset:0;pointer-events:none;color:var(--gl-ink);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
      .scope{position:fixed;inset:0;opacity:0;transition:opacity .3s ease-in-out;box-shadow:inset 0 0 14px rgba(var(--gl-argb),.7),inset 0 0 26px rgba(var(--gl-argb),.35)}
      .scope.on{animation:ghostlight-control-breathe 4s ease-in-out infinite}
      .cursor{position:fixed;left:0;top:0;width:22px;height:28px;opacity:0;filter:drop-shadow(0 0 3px rgba(var(--gl-argb),.9)) drop-shadow(0 0 8px rgba(var(--gl-argb),.5));transform:translate3d(-100px,-100px,0);transition:transform 150ms cubic-bezier(.2,0,0,1),opacity 120ms ease-out;will-change:transform}
      .cursor.on{opacity:1}
      .fx,.signatures,.denials{position:fixed;inset:0;pointer-events:none}
      .caption{position:fixed;left:50%;bottom:22px;z-index:4;opacity:0;transform:translate(-50%,8px);padding:6px 13px;border:1px solid rgba(var(--gl-argb),.4);border-radius:999px;color:var(--gl-ink);background:rgba(10,16,26,.82);font:12px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;transition:opacity .2s ease,transform .2s var(--gl-spring)}
      .caption.on{opacity:1;transform:translate(-50%,0)}
      .target-glow{position:fixed;border-radius:8px;box-shadow:0 0 0 2px rgba(var(--gl-argb),.9),0 0 20px rgba(var(--gl-argb),.55);animation:ghostlight-targetglow 720ms ease-out forwards}
      .ripple.secondary{border-style:dashed}
      .ripple{position:fixed;width:34px;height:34px;border:2px solid rgba(var(--gl-argb),.9);border-radius:50%;box-shadow:0 0 12px rgba(var(--gl-argb),.55),inset 0 0 8px rgba(var(--gl-argb),.35);transform:translate(-50%,-50%) scale(.3);animation:ghostlight-ripple 620ms ease-out forwards}
      .trail-dot{position:fixed;width:14px;height:14px;border-radius:50%;transform:translate(-50%,-50%);background:radial-gradient(circle,rgba(var(--gl-argb),.9) 0%,rgba(var(--gl-argb),0) 70%);animation:ghostlight-trail 520ms ease-out forwards}
      .field-shimmer{position:fixed;border:1.5px solid rgba(var(--gl-argb),.85);border-radius:6px;box-shadow:0 0 10px rgba(var(--gl-argb),.5),inset 0 0 8px rgba(var(--gl-argb),.25);animation:ghostlight-shimmer 900ms ease-in-out forwards}
      .field-splash{position:fixed;border:2px solid rgba(var(--gl-argb),.9);border-radius:8px;background:radial-gradient(ellipse at center,rgba(var(--gl-argb),.26) 0%,rgba(var(--gl-argb),.08) 55%,rgba(var(--gl-argb),0) 78%);box-shadow:0 0 14px rgba(var(--gl-argb),.55),inset 0 0 10px rgba(var(--gl-argb),.3);transform-origin:center;animation:ghostlight-fieldsplash 700ms var(--gl-spring) forwards}
      .chevrons{position:fixed;left:50%;top:50%;display:flex;flex-direction:column;align-items:center;gap:1px;transform:translate(-50%,-50%)}
      .chevrons svg{opacity:0;animation:ghostlight-chev 900ms ease-out forwards}
      .chevrons svg:nth-child(2){animation-delay:100ms}.chevrons svg:nth-child(3){animation-delay:200ms}
      .read-scan{position:fixed;left:0;right:0;top:0;height:80px;background:linear-gradient(180deg,transparent,rgba(var(--gl-argb),.15) 62%,rgba(var(--gl-argb),.8));box-shadow:0 6px 20px rgba(var(--gl-argb),.35);animation:ghostlight-scan 1450ms cubic-bezier(.4,0,.5,1) forwards}
      .nav-pill{position:fixed;left:50%;top:16px;z-index:4;max-width:min(88vw,640px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:8px 15px;border:1px solid rgba(var(--gl-argb),.5);border-radius:999px;color:var(--gl-ink);background:rgba(10,16,26,.9);box-shadow:0 12px 30px -12px rgba(var(--gl-argb),.8);font:12px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;animation:ghostlight-nav 1600ms ease-out forwards}
      .nav-arrow{margin-right:7px;color:var(--gl-sky);vertical-align:-2px}
      .key-lozenge{position:fixed;left:50%;bottom:64px;z-index:4;display:flex;align-items:center;gap:10px;padding:8px 14px;border:1px solid rgba(var(--gl-argb),.55);border-radius:10px;color:var(--gl-ink);background:rgba(12,20,32,.9);box-shadow:0 10px 30px -12px rgba(var(--gl-argb),.8);font:600 14px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;animation:ghostlight-lozenge 1250ms var(--gl-spring) forwards}
      .private-keycap{display:block;width:16px;height:14px;border:1px solid rgba(var(--gl-argb),.72);border-radius:4px;background:rgba(var(--gl-argb),.12);box-shadow:0 0 9px rgba(var(--gl-argb),.56),inset 0 -2px 0 rgba(var(--gl-argb),.18)}
      .capture-flash{position:fixed;inset:0;background:rgba(var(--gl-argb),.42);animation:ghostlight-flash 260ms ease-out forwards}
      .capture-frame{position:fixed;inset:8px;border:2px solid rgba(var(--gl-argb),.9);border-radius:8px;background:rgba(var(--gl-argb),.08);box-shadow:0 0 26px rgba(var(--gl-argb),.45);transform-origin:100% 100%;animation:ghostlight-capframe 1500ms cubic-bezier(.5,0,.2,1) forwards}
      .zoom-frame{position:fixed;border:2px solid rgba(var(--gl-argb),.9);border-radius:6px;box-shadow:0 0 22px rgba(var(--gl-argb),.5);animation:ghostlight-zoomframe 1150ms var(--gl-spring) forwards}
      .signature{position:absolute;right:18px;top:18px;width:58px;height:58px;display:grid;place-items:center;overflow:visible;border:1px solid rgba(var(--gl-argb),.58);border-radius:18px;color:var(--gl-sky);background:rgba(10,16,26,.92);box-shadow:0 12px 32px -14px rgba(var(--gl-argb),.9),inset 0 1px 0 rgba(255,255,255,.09),0 0 18px -8px rgba(var(--gl-argb),.75);opacity:1;transform:scale(1);transition:opacity 320ms ease-out,transform 420ms var(--gl-spring);will-change:opacity,transform}
      .signature.entering{opacity:0;transform:scale(.84)}.signature.leaving{opacity:0;transform:scale(.9)}
      .signature-icon{position:relative;width:100%;height:100%;display:grid;place-items:center}
      .workwheel{width:35px;height:35px;animation:ghostlight-signature-gear 2400ms linear infinite}
      .particle{position:absolute;width:5px;height:5px;border-radius:50%;background:var(--gl-sky);box-shadow:0 0 8px rgba(var(--gl-argb),.9);animation:ghostlight-signature-particle 1300ms ease-in-out infinite}
      .particle.p1{right:7px;top:6px}.particle.p2{right:4px;bottom:12px;animation-delay:180ms}.particle.p3{left:7px;bottom:6px;animation-delay:360ms}
      .keyboard{width:34px;height:24px;filter:drop-shadow(0 0 3px rgba(var(--gl-argb),.35));animation:ghostlight-signature-keyboard 1150ms ease-in-out infinite}
      .wait-lights{display:flex;align-items:center;gap:5px}.wait-lights span{width:7px;height:7px;border-radius:50%;background:var(--gl-sky);box-shadow:0 0 8px rgba(var(--gl-argb),.8);animation:ghostlight-signature-dot 1050ms ease-in-out infinite}.wait-lights span:nth-child(2){animation-delay:150ms}.wait-lights span:nth-child(3){animation-delay:300ms}
      .camera,.lens{width:31px;height:31px;filter:drop-shadow(0 0 6px rgba(var(--gl-argb),.75))}.lens{animation:ghostlight-find-lens 1250ms ease-in-out infinite}
      .glint{position:absolute;left:50%;top:50%;width:50px;height:50px;border-radius:50%;opacity:0;background:conic-gradient(from 0deg,transparent 0 78%,rgba(255,255,255,.95) 86%,transparent 94%)}
      .signature.completing .glint,.signature.confirming .glint{animation:ghostlight-signature-glint 520ms var(--gl-spring) 1}
      .signature.completing .workwheel,.signature.completing .keyboard,.signature.completing .lens{animation-play-state:paused}
      .denials{z-index:5;display:grid;place-items:center}.denial-ribbon{--gl-rgb:239,68,68;display:flex;align-items:center;justify-content:center;gap:12px;width:min(88vw,620px);padding:14px 20px;border-radius:16px;color:var(--gl-ink);background:var(--gl-ground);box-shadow:0 14px 44px -16px rgba(var(--gl-rgb),.75),inset 0 1px 0 rgba(255,255,255,.12);transform-origin:center;animation:ghostlight-notif-grow 320ms var(--gl-spring) forwards}.denial-badge{flex:0 0 auto;width:52px;height:52px;display:grid;place-items:center;border-radius:50%;color:rgb(var(--gl-rgb));background:rgb(var(--gl-rgb));box-shadow:0 4px 16px rgba(0,0,0,.35)}.denial-badge svg{width:72%;height:auto}.denial-title{font:600 16px/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}.denial-description{margin-top:2px;color:var(--gl-ink);opacity:0;font:13px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;animation:ghostlight-notif-desc 320ms ease-out 220ms forwards}
      @keyframes ghostlight-control-breathe{0%,100%{opacity:.58}50%{opacity:.82}}
      @keyframes ghostlight-ripple{0%{opacity:.85;transform:translate(-50%,-50%) scale(.3)}100%{opacity:0;transform:translate(-50%,-50%) scale(2.8)}}
      @keyframes ghostlight-trail{0%{opacity:.9;transform:translate(-50%,-50%) scale(1)}100%{opacity:0;transform:translate(-50%,-50%) scale(.55)}}
      @keyframes ghostlight-shimmer{0%{opacity:0;transform:scale(.985)}25%{opacity:1;transform:scale(1)}60%{opacity:.7}100%{opacity:0;transform:scale(1.015)}}
      @keyframes ghostlight-fieldsplash{0%{opacity:0;transform:scale(.97)}18%{opacity:1;transform:scale(1)}62%{opacity:.85}100%{opacity:0;transform:scale(1.05)}}
      @keyframes ghostlight-targetglow{0%{opacity:0;transform:scale(.94)}22%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(1.06)}}
      @keyframes ghostlight-chev{0%{opacity:0;transform:translateY(-8px)}30%{opacity:1}100%{opacity:0;transform:translateY(10px)}}
      @keyframes ghostlight-scan{0%{opacity:0;transform:translateY(-80px)}12%{opacity:1}90%{opacity:1}100%{opacity:0;transform:translateY(100vh)}}
      @keyframes ghostlight-nav{0%{opacity:0;transform:translate(-50%,-14px)}14%{opacity:1;transform:translate(-50%,0)}82%{opacity:1;transform:translate(-50%,0)}100%{opacity:0;transform:translate(-50%,-8px)}}
      @keyframes ghostlight-lozenge{0%{opacity:0;transform:translate(-50%,12px)}16%{opacity:1;transform:translate(-50%,0)}78%{opacity:1;transform:translate(-50%,0)}100%{opacity:0;transform:translate(-50%,-6px)}}
      @keyframes ghostlight-flash{0%{opacity:.42}100%{opacity:0}}
      @keyframes ghostlight-capframe{0%{opacity:0;transform:scale(1.03)}9%{opacity:1;transform:scale(1)}34%{opacity:1;transform:scale(1)}60%{opacity:1;transform:scale(.17);border-radius:16px}88%{opacity:1;transform:scale(.17);border-radius:16px}100%{opacity:0;transform:scale(.17);border-radius:16px}}
      @keyframes ghostlight-zoomframe{0%{opacity:0;transform:scale(1.35)}22%{opacity:1}70%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(1)}}
      @keyframes ghostlight-signature-gear{to{transform:rotate(360deg)}}
      @keyframes ghostlight-signature-particle{0%,100%{opacity:.28;transform:scale(.65)}50%{opacity:1;transform:scale(1.18)}}
      @keyframes ghostlight-signature-keyboard{0%,100%{transform:translateY(0);filter:drop-shadow(0 0 3px rgba(var(--gl-argb),.35))}50%{transform:translateY(-1px);filter:drop-shadow(0 0 9px rgba(var(--gl-argb),.95))}}
      @keyframes ghostlight-signature-dot{0%,20%,100%{opacity:.25;transform:translateY(1px) scale(.72)}50%{opacity:1;transform:translateY(-1px) scale(1)}}
      @keyframes ghostlight-signature-glint{0%{opacity:0;transform:translate(-50%,-50%) rotate(-80deg)}25%{opacity:1}100%{opacity:0;transform:translate(-50%,-50%) rotate(250deg)}}
      @keyframes ghostlight-find-lens{0%,100%{transform:translate(-1px,-1px) rotate(-7deg)}50%{transform:translate(2px,2px) rotate(5deg)}}
      @keyframes ghostlight-notif-grow{0%{opacity:0;transform:translateY(10px) scale(.96)}100%{opacity:1;transform:none}}
      @keyframes ghostlight-notif-desc{0%{opacity:0}100%{opacity:.85}}
      @media(prefers-reduced-motion:reduce){.scope.on{animation:none;opacity:.7}.cursor{transition:none}.ripple{animation-name:ghostlight-fade}${reducedFadeSelector}{animation-name:ghostlight-fade!important;animation-duration:180ms!important;animation-iteration-count:1!important;animation-fill-mode:forwards!important}.workwheel,.particle,.keyboard,.wait-lights span,.lens{animation:none!important;opacity:1}.signature{transition:opacity 180ms ease-out}.denial-ribbon{animation:none!important}.denial-description{animation:none!important;opacity:.85}}
      @keyframes ghostlight-fade{0%{opacity:0}50%{opacity:.8}100%{opacity:0}}
    `;
    }
  });

  // browser/page-runtime/src/presentation.ts
  function createPresentation(world) {
    const ROOT_ID = "ghostlight-presentation-root";
    for (const previous of document.querySelectorAll(`#${ROOT_ID}`)) previous.remove();
    const SKY = "#38bdf8";
    const SKY_RGB = "56,189,248";
    const INK = "#eaf6ff";
    const GROUND = "#0c0f14";
    const SPRING = "cubic-bezier(.22,1,.36,1)";
    const DENIAL_MS = 5e3;
    const CLICK_STAGGER_MS = 150;
    const STALE_SIGNATURE_MS = 35e3;
    const CONFIRMING_SIGNATURE_MS = 900;
    const SIGNATURE_COMPLETE_MS = 180;
    const SIGNATURE_LEAVE_MS = 460;
    const CAPTION_MS = 1500;
    const SIGNAL = Object.freeze({
      start: "start",
      target: "target",
      progress: "progress",
      completion: "completion",
      denial: "denial"
    });
    const ACTIVITY = Object.freeze({
      quiet: "quiet",
      navigate: "navigate",
      click: "click",
      hover: "hover",
      drag: "drag",
      type: "type",
      key: "key",
      scroll: "scroll",
      read: "read",
      find: "find",
      screenshot: "screenshot",
      zoom: "zoom",
      fill: "fill",
      upload: "upload",
      script: "script",
      wait: "wait",
      dialog: "dialog"
    });
    const CLEANUP_GRACE_MS = 100;
    const TRANSIENT_EFFECTS = Object.freeze([
      { selector: "trail-dot", beat: 520 },
      { selector: "field-shimmer", beat: 900 },
      { selector: "field-splash", beat: 700 },
      { selector: "target-glow", beat: 720 },
      { selector: "ripple", beat: 620 },
      { selector: "chevrons svg", effect: "chevrons", beat: 1100 },
      { selector: "read-scan", beat: 1450 },
      { selector: "nav-pill", beat: 1600 },
      { selector: "key-lozenge", beat: 1250 },
      { selector: "capture-flash", beat: 260 },
      { selector: "capture-frame", beat: 1500 },
      { selector: "zoom-frame", beat: 1150 },
      { selector: "workwheel" },
      { selector: "particle" },
      { selector: "keyboard" },
      { selector: "wait-lights span" },
      { selector: "lens" },
      { selector: "glint" }
    ]);
    const REDUCED_FADE_SELECTOR = TRANSIENT_EFFECTS.filter((row) => row.selector !== "ripple").map((row) => `.${row.selector}`).join(",");
    const EFFECT_BEATS = new Map(
      TRANSIENT_EFFECTS.filter((row) => typeof row.beat === "number").map((row) => [
        row.effect || row.selector,
        row.beat
      ])
    );
    function lifetimeFor(className) {
      const beat = EFFECT_BEATS.get(className);
      return (beat || 0) + CLEANUP_GRACE_MS;
    }
    const TOKENS = `--gl-sky:${SKY};--gl-argb:${SKY_RGB};--gl-ink:${INK};--gl-ground:${GROUND};--gl-spring:${SPRING}`;
    const visualIdentity = Object.freeze({
      sky: SKY,
      ink: INK,
      ground: GROUND,
      spring: SPRING,
      cursor_ms: 150,
      border_breathe_ms: 4e3,
      ripple_ms: EFFECT_BEATS.get("ripple"),
      field_splash_ms: EFFECT_BEATS.get("field-splash"),
      read_scan_ms: EFFECT_BEATS.get("read-scan"),
      navigation_ms: EFFECT_BEATS.get("nav-pill"),
      screenshot_ms: EFFECT_BEATS.get("capture-frame"),
      zoom_ms: EFFECT_BEATS.get("zoom-frame"),
      denial_ms: DENIAL_MS
    });
    const timers = /* @__PURE__ */ new Set();
    const frames = /* @__PURE__ */ new Set();
    function later(callback, delay) {
      const id = setTimeout(() => {
        timers.delete(id);
        callback();
      }, delay);
      timers.add(id);
      return id;
    }
    function unlater(id) {
      if (id === null) return;
      clearTimeout(id);
      timers.delete(id);
    }
    function nextFrame(callback) {
      const id = requestAnimationFrame(() => {
        frames.delete(id);
        callback();
      });
      frames.add(id);
      return id;
    }
    const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
    function svgElement(tag, attributes = {}, children = []) {
      const element = document.createElementNS(SVG_NAMESPACE, tag);
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
      element.append(...children);
      return element;
    }
    let host = null;
    let surface = null;
    let scope = null;
    let cursor = null;
    let fxLayer = null;
    let caption = null;
    let signatureLayer = null;
    let denialLayer = null;
    let signature = null;
    let signatureKind = null;
    let signatureInvocation = null;
    let signatureTimer = null;
    let signatureExpiryTimer = null;
    let denialTimer = null;
    let captionTimer = null;
    let managed = false;
    let runtimeReachable = true;
    let hiddenForTool = false;
    let recordingActive = false;
    let lastPointer = null;
    function chevron() {
      return svgElement("svg", { width: 40, height: 24, viewBox: "0 0 40 24", fill: "none", "aria-hidden": "true" }, [
        svgElement("path", {
          d: "M6 6 L20 18 L34 6",
          stroke: SKY,
          "stroke-width": 3.4,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      ]);
    }
    function mount() {
      if (host?.isConnected) return;
      host = document.createElement("div");
      host.id = ROOT_ID;
      Object.assign(host.style, {
        all: "initial",
        position: "fixed",
        inset: "0",
        zIndex: "2147483647",
        pointerEvents: "none"
      });
      const shadow = host.attachShadow({ mode: "closed" });
      const style = document.createElement("style");
      style.textContent = PRESENTATION_CSS.build(TOKENS, REDUCED_FADE_SELECTOR);
      surface = document.createElement("div");
      surface.className = "surface";
      surface.style.pointerEvents = "none";
      scope = document.createElement("div");
      scope.className = "scope";
      fxLayer = document.createElement("div");
      fxLayer.className = "fx";
      cursor = document.createElement("div");
      cursor.className = "cursor";
      cursor.append(svgElement("svg", { width: 22, height: 28, viewBox: "0 0 22 28", "aria-hidden": "true" }, [
        svgElement("path", {
          d: "M0 0 L0 19 L5 14.5 L8.2 22 L11.4 20.6 L8.3 13.5 L14.5 13.5 Z",
          fill: SKY,
          stroke: "white",
          "stroke-width": 1.5,
          "stroke-linejoin": "round"
        })
      ]));
      caption = document.createElement("div");
      caption.className = "caption";
      signatureLayer = document.createElement("div");
      signatureLayer.className = "signatures";
      denialLayer = document.createElement("div");
      denialLayer.className = "denials";
      surface.append(scope, fxLayer, cursor, caption, signatureLayer, denialLayer);
      shadow.append(style, surface);
      (document.documentElement || document).appendChild(host);
      syncVisibility();
    }
    function syncVisibility() {
      if (!host || !scope) return;
      host.style.setProperty("display", hiddenForTool ? "none" : "block", "important");
      scope.classList.toggle("on", managed && runtimeReachable && !recordingActive);
    }
    function addEffect(className, styles) {
      const element = document.createElement("div");
      element.className = className;
      Object.assign(element.style, styles);
      fxLayer.appendChild(element);
      let removed = false;
      const remove = () => {
        if (removed) return;
        removed = true;
        element.remove();
      };
      element.addEventListener("animationend", remove, { once: true });
      later(remove, lifetimeFor(className));
      return element;
    }
    function center(rectangle) {
      if (!rectangle) return { x: innerWidth / 2, y: innerHeight / 2 };
      return {
        x: rectangle.left + rectangle.width / 2,
        y: rectangle.top + rectangle.height / 2
      };
    }
    function paddedRectangle(rectangle, padding) {
      return {
        left: rectangle.left - padding,
        top: rectangle.top - padding,
        width: Math.max(1, rectangle.width + padding * 2),
        height: Math.max(1, rectangle.height + padding * 2)
      };
    }
    function placeRectangle(element, rectangle) {
      element.style.left = `${rectangle.left}px`;
      element.style.top = `${rectangle.top}px`;
      element.style.width = `${rectangle.width}px`;
      element.style.height = `${rectangle.height}px`;
    }
    function moveCursor(rectangle) {
      const point = center(rectangle);
      lastPointer = lastPointer || { x: point.x - 48, y: point.y - 24 };
      cursor.style.transform = `translate3d(${Math.round(point.x)}px,${Math.round(point.y)}px,0)`;
      cursor.classList.add("on");
      const previous = lastPointer;
      lastPointer = point;
      return { previous, point };
    }
    function targetGlow(rectangle) {
      if (!rectangle) return;
      const effect = addEffect("target-glow", {});
      placeRectangle(effect, paddedRectangle(rectangle, 4));
    }
    function clickRipple(rectangle, shape) {
      const point = center(rectangle);
      const clicks = Math.min(3, Math.max(1, Number(shape && shape.clicks) || 1));
      const secondary = Boolean(shape) && shape.button === "secondary";
      for (let index = 0; index < clicks; index += 1) {
        later(() => {
          const effect = addEffect("ripple", { left: `${point.x}px`, top: `${point.y}px` });
          if (secondary) effect.classList.add("secondary");
        }, index * CLICK_STAGGER_MS);
      }
    }
    function dragTrail(rectangle) {
      const { previous, point } = moveCursor(rectangle);
      for (let step = 0; step < 12; step += 1) {
        const ratio = (step + 1) / 12;
        const x = previous.x + (point.x - previous.x) * ratio;
        const y = previous.y + (point.y - previous.y) * ratio;
        later(() => addEffect("trail-dot", { left: `${x}px`, top: `${y}px` }), step * 22);
      }
    }
    function fieldEffect(rectangle, treatment) {
      if (!rectangle) return;
      const padding = treatment === "field-splash" ? 4 : 3;
      const effect = addEffect(treatment, {});
      placeRectangle(effect, paddedRectangle(rectangle, padding));
    }
    function scrollCue(rectangle) {
      const point = center(rectangle);
      const effect = addEffect("chevrons", {});
      effect.style.left = `${point.x}px`;
      effect.style.top = `${point.y}px`;
      effect.append(chevron(), chevron(), chevron());
      if (rectangle) targetGlow(rectangle);
    }
    function readScan() {
      addEffect("read-scan", {});
    }
    function navigationArrow() {
      return svgElement("svg", {
        class: "nav-arrow",
        width: 12,
        height: 12,
        viewBox: "0 0 24 24",
        fill: "none",
        "aria-hidden": "true"
      }, [
        svgElement("path", {
          d: "M5 12h14M13 6l6 6-6 6",
          stroke: "currentColor",
          "stroke-width": 2.4,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      ]);
    }
    function navigationPill() {
      const path = `${location.host}${location.pathname === "/" ? "" : location.pathname}` || "this page";
      const pill = addEffect("nav-pill", {});
      const arrow = navigationArrow();
      const destination = document.createElement("span");
      destination.textContent = path.slice(0, 58);
      pill.append(arrow, destination);
    }
    function keyLozenge() {
      const lozenge = addEffect("key-lozenge", {});
      const keycap = document.createElement("span");
      keycap.className = "private-keycap";
      lozenge.appendChild(keycap);
    }
    function screenshotEffect() {
      addEffect("capture-flash", {});
      addEffect("capture-frame", {});
    }
    function zoomEffect(rectangle) {
      const region = rectangle || {
        left: innerWidth * 0.2,
        top: innerHeight * 0.2,
        width: innerWidth * 0.6,
        height: innerHeight * 0.6
      };
      const effect = addEffect("zoom-frame", {});
      placeRectangle(effect, region);
    }
    function signatureMarkup(kind) {
      const icon = document.createElement("div");
      icon.className = "signature-icon";
      if (kind === ACTIVITY.script) {
        const wheel = document.createElement("div");
        wheel.className = "workwheel";
        wheel.append(svgElement("svg", {
          viewBox: "0 0 48 48",
          "aria-hidden": "true",
          fill: "none",
          stroke: "currentColor",
          "stroke-linecap": "round"
        }, [
          svgElement("circle", { cx: 24, cy: 24, r: 12, "stroke-width": 3.5 }),
          svgElement("circle", { cx: 24, cy: 24, r: 3.2, "stroke-width": 3.5 }),
          svgElement("path", {
            d: "M24 4v7M24 37v7M4 24h7M37 24h7M9.9 9.9l5 5M33.1 33.1l5 5M38.1 9.9l-5 5M14.9 33.1l-5 5",
            "stroke-width": 4.2
          })
        ]));
        icon.appendChild(wheel);
        for (let index = 1; index <= 3; index += 1) {
          const particle = document.createElement("span");
          particle.className = `particle p${index}`;
          icon.appendChild(particle);
        }
      } else if (kind === ACTIVITY.type) {
        const keyboard = document.createElement("div");
        keyboard.className = "keyboard";
        keyboard.append(svgElement("svg", {
          viewBox: "0 0 34 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": 2,
          "aria-hidden": "true"
        }, [
          svgElement("rect", { x: 1, y: 2, width: 32, height: 20, rx: 4 }),
          svgElement("path", {
            d: "M6 7h2m3 0h2m3 0h2m3 0h2m3 0h2M6 12h2m3 0h2m3 0h2m3 0h2m3 0h2M8 17h18",
            "stroke-linecap": "round"
          })
        ]));
        icon.appendChild(keyboard);
      } else if (kind === ACTIVITY.wait) {
        const lights = document.createElement("div");
        lights.className = "wait-lights";
        lights.append(document.createElement("span"), document.createElement("span"), document.createElement("span"));
        icon.appendChild(lights);
      } else if (kind === ACTIVITY.find) {
        const lens = document.createElement("div");
        lens.className = "lens";
        lens.append(svgElement("svg", {
          viewBox: "0 0 40 40",
          "aria-hidden": "true",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": 3.4,
          "stroke-linecap": "round"
        }, [
          svgElement("circle", { cx: 17, cy: 17, r: 10.5 }),
          svgElement("path", { d: "M25 25l9 9" }),
          svgElement("path", { d: "M11 17h12", opacity: ".45" })
        ]));
        icon.appendChild(lens);
      } else {
        const camera = document.createElement("div");
        camera.className = "camera";
        camera.append(svgElement("svg", {
          viewBox: "0 0 40 40",
          "aria-hidden": "true",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": 3,
          "stroke-linejoin": "round"
        }, [
          svgElement("path", { d: "M5 13h8l3-4h8l3 4h8v21H5z" }),
          svgElement("circle", { cx: 20, cy: 23, r: 7 })
        ]));
        icon.appendChild(camera);
      }
      const glint = document.createElement("div");
      glint.className = "glint";
      icon.appendChild(glint);
      return icon;
    }
    function removeSignature() {
      unlater(signatureTimer);
      unlater(signatureExpiryTimer);
      signatureTimer = null;
      signatureExpiryTimer = null;
      if (signature) signature.remove();
      signature = null;
      signatureKind = null;
      signatureInvocation = null;
    }
    function beginSignature(kind, invocation, confirming = false) {
      if (signature && signatureKind === kind && signatureInvocation === invocation && !signature.classList.contains("completing")) return;
      removeSignature();
      signature = document.createElement("div");
      signature.className = `signature entering${confirming ? " confirming" : ""}`;
      signature.appendChild(signatureMarkup(kind));
      signatureLayer.appendChild(signature);
      signatureKind = kind;
      signatureInvocation = invocation;
      const started = signature;
      nextFrame(() => started.classList.remove("entering"));
      signatureExpiryTimer = later(() => {
        if (signature === started) removeSignature();
      }, STALE_SIGNATURE_MS);
      if (confirming) signatureTimer = later(() => finishSignature(invocation), CONFIRMING_SIGNATURE_MS);
    }
    function finishSignature(invocation) {
      if (!signature || signatureInvocation !== invocation || signature.classList.contains("completing")) return;
      const finishing = signature;
      finishing.classList.add("completing");
      unlater(signatureTimer);
      unlater(signatureExpiryTimer);
      signatureTimer = later(() => {
        finishing.classList.add("leaving");
        later(() => {
          if (signature === finishing) {
            removeSignature();
          }
          finishing.remove();
        }, SIGNATURE_LEAVE_MS);
      }, SIGNATURE_COMPLETE_MS);
    }
    function showCaption(label, enabled) {
      if (!enabled || !label) return;
      unlater(captionTimer);
      caption.textContent = label;
      caption.classList.add("on");
      captionTimer = later(() => caption?.classList.remove("on"), CAPTION_MS);
    }
    function showDenial(signal) {
      unlater(denialTimer);
      denialLayer.replaceChildren();
      const ribbon = document.createElement("section");
      ribbon.className = "denial-ribbon";
      ribbon.setAttribute("role", "status");
      ribbon.setAttribute("aria-live", "polite");
      ribbon.setAttribute("aria-atomic", "true");
      const badge = document.createElement("div");
      badge.className = "denial-badge";
      badge.append(svgElement("svg", { viewBox: "0 0 24 26", "aria-hidden": "true" }, [
        svgElement("path", { d: "M12 1 L21 4.5 V11 C21 17 17 21.5 12 24 C7 21.5 3 17 3 11 V4.5 Z", fill: "#fff" }),
        svgElement("rect", { x: 10.9, y: 7.4, width: 2.2, height: 8.4, rx: 1.1, fill: "currentColor" }),
        svgElement("circle", { cx: 12, cy: 18.3, r: 1.35, fill: "currentColor" })
      ]));
      const text = document.createElement("div");
      const title = document.createElement("div");
      title.className = "denial-title";
      title.textContent = shared.bounded(signal.phase, 100);
      const description = document.createElement("div");
      description.className = "denial-description";
      description.textContent = shared.bounded(signal.detail, 240);
      text.append(title, description);
      ribbon.append(badge, text);
      denialLayer.appendChild(ribbon);
      denialTimer = later(() => denialLayer?.replaceChildren(), DENIAL_MS);
    }
    function clearTransient() {
      if (!surface || !fxLayer || !caption) return;
      fxLayer.replaceChildren();
      caption.classList.remove("on");
      removeSignature();
    }
    function render(signal, preferences, rectangle) {
      mount();
      const kind = signal.signal;
      const activity = signal.activity || ACTIVITY.quiet;
      if (kind === SIGNAL.denial) {
        if (signatureInvocation === signal.invocation) removeSignature();
        showDenial(signal);
        return true;
      }
      if (kind === SIGNAL.completion) finishSignature(signal.invocation);
      if ((kind === SIGNAL.start || kind === SIGNAL.progress) && signatureInvocation === signal.invocation && signatureKind !== activity) removeSignature();
      if (!preferences.effects) removeSignature();
      if (activity === ACTIVITY.quiet) return false;
      showCaption(signal.label, Boolean(preferences.captions));
      if (!preferences.effects) return Boolean(preferences.captions);
      if (kind === SIGNAL.start || kind === SIGNAL.progress) {
        if (activity === ACTIVITY.read) readScan();
        if ([ACTIVITY.find, ACTIVITY.script, ACTIVITY.type, ACTIVITY.wait].includes(activity)) beginSignature(activity, signal.invocation);
        if (activity === ACTIVITY.key) keyLozenge();
        if (activity === ACTIVITY.scroll) scrollCue(null);
      }
      if (kind === SIGNAL.target) {
        if ([ACTIVITY.click, ACTIVITY.hover].includes(activity)) moveCursor(rectangle);
        if (activity === ACTIVITY.click) {
          targetGlow(rectangle);
          clickRipple(rectangle, signal.click);
        }
        if (activity === ACTIVITY.drag) dragTrail(rectangle);
        if ([ACTIVITY.fill, ACTIVITY.upload].includes(activity)) fieldEffect(rectangle, "field-splash");
        if (activity === ACTIVITY.type) fieldEffect(rectangle, "field-shimmer");
        if (activity === ACTIVITY.scroll) scrollCue(rectangle);
      }
      if (kind === SIGNAL.completion) {
        if (activity === ACTIVITY.navigate) navigationPill();
        if (activity === ACTIVITY.screenshot) {
          screenshotEffect();
          beginSignature(ACTIVITY.screenshot, signal.invocation, true);
        }
        if (activity === ACTIVITY.zoom) zoomEffect(rectangle);
      }
      return true;
    }
    function setManaged(value) {
      managed = Boolean(value);
      mount();
      if (!managed) clearTransient();
      syncVisibility();
    }
    function setHidden(value) {
      hiddenForTool = Boolean(value);
      mount();
      syncVisibility();
      if (hiddenForTool) clearTransient();
    }
    function setRecording(value) {
      recordingActive = Boolean(value);
      mount();
      syncVisibility();
    }
    function setRuntimeState(value) {
      mount();
      if (value !== "active") clearTransient();
      runtimeReachable = !["ended", "disconnected"].includes(value);
      syncVisibility();
    }
    world.onDispose(() => {
      for (const id of timers) clearTimeout(id);
      timers.clear();
      for (const id of frames) cancelAnimationFrame(id);
      frames.clear();
      host?.remove();
      host = null;
      surface = null;
    });
    return Object.freeze({
      render,
      clearTransient,
      setManaged,
      setHidden,
      setRecording,
      setRuntimeState,
      visualIdentity
    });
  }

  // browser/page-runtime/src/semantics.ts
  function createSemantics(deps) {
    const BASE_ACTIONABLE_SELECTOR = "a[href],button,input,textarea,select,summary,[role]";
    const ACTIONABLE_SELECTOR = `${BASE_ACTIONABLE_SELECTOR},[contenteditable]`;
    const TEXT_FIND_SELECTOR = "a,button,input,textarea,select,[role],p,span,li,h1,h2,h3,h4,h5,h6,label,div,[draggable],[aria-label],[tabindex]";
    const TEXT_INPUT_TYPES = /* @__PURE__ */ new Set(["text", "search", "tel", "url", "email", "number", "password"]);
    const TEXT_BLOCK_TAGS = /* @__PURE__ */ new Set([
      "address",
      "article",
      "aside",
      "blockquote",
      "div",
      "dl",
      "fieldset",
      "figcaption",
      "figure",
      "footer",
      "form",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "header",
      "hr",
      "li",
      "main",
      "nav",
      "ol",
      "p",
      "pre",
      "section",
      "table",
      "tr",
      "ul"
    ]);
    const TEXT_OMIT_TAGS = /* @__PURE__ */ new Set(["input", "noscript", "option", "script", "select", "style", "template", "textarea"]);
    const DOCUMENT_TREE_VISIT_LIMIT = 4e3;
    const MASKED_VALUE = "[hidden]";
    const VALUE_MAX = 80;
    const VALUE_LIST_MAX = 25;
    const OPTIONS_MAX = 25;
    const OPTION_TEXT_MAX = 60;
    const HINT_MAX = 120;
    const GROUP_MAX = 80;
    const ERROR_MAX = 120;
    const LIMIT_MAX = 120;
    const RICH_VALUE_READ_MAX = 1e4;
    const OBSERVE_POLL_MS = 100;
    const EMBED_TAGS = /* @__PURE__ */ new Set(["iframe", "frame"]);
    const LANDMARK_ROLE_AREAS = /* @__PURE__ */ new Map([
      ["banner", "header"],
      ["contentinfo", "footer"],
      ["navigation", "nav"],
      ["complementary", "aside"],
      ["dialog", "dialog"],
      ["alertdialog", "dialog"],
      ["search", "search"]
    ]);
    const LANDMARK_TAG_AREAS = /* @__PURE__ */ new Map([
      ["header", "header"],
      ["footer", "footer"],
      ["nav", "nav"],
      ["aside", "aside"],
      ["dialog", "dialog"],
      ["search", "search"]
    ]);
    const SECTIONING_TAGS = /* @__PURE__ */ new Set(["article", "aside", "dialog", "main", "nav", "section"]);
    const SECTIONING_ROLES = /* @__PURE__ */ new Set(["alertdialog", "article", "complementary", "dialog", "main", "navigation", "region"]);
    const INPUT_ROLES = /* @__PURE__ */ new Map([
      ["checkbox", "checkbox"],
      ["radio", "radio"],
      ["button", "button"],
      ["submit", "button"],
      ["reset", "button"],
      ["image", "button"],
      ["range", "slider"],
      ["number", "spinbutton"],
      ["search", "searchbox"]
    ]);
    const IMPLICIT_ROLES = /* @__PURE__ */ new Map([
      ["nav", "navigation"],
      ["main", "main"],
      ["header", "banner"],
      ["footer", "contentinfo"],
      ["aside", "complementary"],
      ["form", "form"],
      ["section", "region"],
      ["article", "article"],
      ["table", "table"],
      ["ul", "list"],
      ["ol", "list"],
      ["li", "listitem"],
      ["fieldset", "group"],
      ["img", "image"],
      ["summary", "button"]
    ]);
    const SCROLL_STEPS = { small: 0.25, medium: 0.5, large: 0.75, page: 0.95 };
    const SCROLL_TO_END = 1e9;
    const SCROLL_SLACK = 1;
    const SCROLL_AXIS = { up: "y", down: "y", left: "x", right: "x" };
    function cancelledError() {
      return new AssetError(ERROR_CODES.cancelled, "operation cancelled");
    }
    function atEntry(ctx) {
      let pending = ctx;
      return () => {
        const entry = pending;
        pending = void 0;
        return entry;
      };
    }
    function throwIfCancelled(ctx) {
      if (ctx.signal.cancelled) throw cancelledError();
    }
    function sleep(ms) {
      return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
    }
    function oneLine(value) {
      return String(value ?? "").replace(/\s+/g, " ").trim();
    }
    function tagOf(element) {
      return String(element?.tagName ?? "").toLowerCase();
    }
    function inputType(element) {
      return tagOf(element) === "input" ? String(element.getAttribute("type") ?? "").toLowerCase() : "";
    }
    function isHiddenInput(element) {
      return inputType(element) === "hidden";
    }
    function isEmbed(element) {
      return EMBED_TAGS.has(String(element.tagName ?? "").toLowerCase());
    }
    function isActionableElement(element) {
      const el = element;
      if (!el?.matches) return false;
      if (el.matches(BASE_ACTIONABLE_SELECTOR)) return true;
      const ce = el.getAttribute?.("contenteditable");
      return ce !== null && ce !== void 0 && ce.toLowerCase() !== "false";
    }
    function renderedText(element) {
      const htmlEl = element;
      const rendered = typeof htmlEl?.innerText === "string" ? htmlEl.innerText : "";
      const fallback = typeof element?.textContent === "string" ? element.textContent : "";
      return (rendered || fallback).replace(/\s+/g, " ").trim();
    }
    function isComposedVisible(element) {
      const htmlEl = element;
      if (htmlEl.hidden || element.getAttribute?.("aria-hidden") === "true") return false;
      const style = window.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || style.contentVisibility === "hidden" || Number(style.opacity) === 0) return false;
      const rectangles = element.getClientRects?.();
      return !rectangles || rectangles.length > 0 || style.display === "contents";
    }
    function composedChildren(node) {
      if (String(node.tagName ?? "").toLowerCase() === "slot") {
        const assigned = node.assignedNodes?.({ flatten: true }) ?? [];
        if (assigned.length) return assigned;
      }
      const el = node;
      if (el.shadowRoot) return Array.from(el.shadowRoot.childNodes ?? []);
      return Array.from(node.childNodes ?? []);
    }
    function composedParent(node) {
      const n = node;
      return n.assignedSlot ?? node.parentNode ?? n.host ?? null;
    }
    function nodeMatches(node, selector) {
      const el = node;
      if (selector === "[inert]") return el.inert === true || (el.getAttribute?.("inert") ?? null) !== null;
      if (selector === ACTIONABLE_SELECTOR) return isActionableElement(el);
      if (typeof el.matches === "function") return el.matches(selector);
      return typeof el.closest === "function" && el.closest(selector) === el;
    }
    function closestAcrossBoundaries(start, selector) {
      const visited = /* @__PURE__ */ new Set();
      for (let node = start; node && !visited.has(node); ) {
        visited.add(node);
        if (node.nodeType === 1 && nodeMatches(node, selector)) return node;
        const el = node;
        if (node.nodeType === void 0 && typeof el.matches !== "function" && typeof el.closest === "function") {
          const hit = el.closest(selector);
          if (hit) return hit;
        }
        const next = composedParent(node);
        if (next) {
          node = next;
        } else {
          const root = node.getRootNode?.();
          node = root && root !== node && root.host ? root.host : null;
        }
      }
      return null;
    }
    function composedContains(ancestor, node) {
      for (let current = node; current; current = composedParent(current)) {
        if (current === ancestor) return true;
      }
      return false;
    }
    function roots(scopeRoot = document) {
      const found = [scopeRoot];
      const scopeEl = scopeRoot;
      if (scopeEl.shadowRoot) found.push(scopeEl.shadowRoot);
      for (let index = 0; index < found.length; index += 1) {
        for (const element of found[index].querySelectorAll?.("*") ?? []) {
          if (element.shadowRoot) found.push(element.shadowRoot);
        }
      }
      return found;
    }
    function composedOrder(elements, scopeRoot = document) {
      const wanted = new Set(elements);
      const place = /* @__PURE__ */ new Map();
      const seen = /* @__PURE__ */ new Set();
      const stack = scopeRoot && scopeRoot !== document ? [scopeRoot] : [document.body, document.documentElement].filter((node) => Boolean(node));
      while (stack.length) {
        const node = stack.pop();
        if (seen.has(node)) continue;
        seen.add(node);
        if (wanted.has(node)) place.set(node, place.size);
        const children = composedChildren(node);
        for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
      }
      const unplaced = place.size;
      return elements.map((element, index) => ({ element, key: place.get(element) ?? unplaced + index })).sort((a, b) => a.key - b.key).map(({ element }) => element);
    }
    function queryAll(selector, scopeRoot = document, includeSelf = false) {
      const unique = /* @__PURE__ */ new Set();
      if (includeSelf && scopeRoot && scopeRoot.nodeType === 1 && scopeRoot.matches?.(selector)) {
        unique.add(scopeRoot);
      }
      const found = roots(scopeRoot);
      for (const root of found) {
        for (const element of root.querySelectorAll?.(selector) ?? []) unique.add(element);
      }
      return found.length > 1 ? composedOrder(Array.from(unique), scopeRoot) : Array.from(unique);
    }
    function candidates(kind, scopeRoot = null) {
      const controls = ACTIONABLE_SELECTOR;
      const structure = "main,nav,header,footer,form,table,ul,ol,h1,h2,h3,h4,h5,h6,section,article";
      const selector = kind === "controls" ? controls : kind === "structure" ? structure : `${controls},${structure}`;
      const root = scopeRoot ?? document;
      return queryAll(selector, root, Boolean(scopeRoot)).filter((element) => {
        if (isHiddenInput(element)) return false;
        if (kind === "controls") return isActionableElement(element);
        if (kind === "all") return isActionableElement(element) || element.matches(structure);
        return true;
      });
    }
    function composedVisibleText(root, maxChars, { values = true } = {}) {
      const limit = maxChars + 1;
      const visited = /* @__PURE__ */ new Set();
      let output = "";
      let written = 0;
      let truncated = false;
      function append(value, separator = " ") {
        const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
        if (!normalized) return;
        const joiner = output && !output.endsWith("\n") && !/^[,.;:!?)}\]]/.test(normalized) ? separator : "";
        const next = `${joiner}${normalized}`;
        const remaining = limit - written;
        if (remaining <= 0) {
          truncated = true;
          return;
        }
        const piece = shared.bounded(next, remaining);
        output += piece;
        written += shared.characters(piece);
        if (piece.length < next.length) truncated = true;
      }
      function lineBreak() {
        if (!output || output.endsWith("\n")) return;
        if (written >= limit) truncated = true;
        else {
          output += "\n";
          written += 1;
        }
      }
      function visit(node) {
        if (!node || visited.has(node) || written >= limit) {
          if (written >= limit) truncated = true;
          return;
        }
        visited.add(node);
        if (node.nodeType === 3) {
          const range = document.createRange?.();
          if (range) {
            range.selectNodeContents(node);
            const rendered = range.getClientRects().length > 0;
            if (!rendered) return;
          }
          append(node.nodeValue);
          return;
        }
        if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
        const el = node;
        const tag = String(el.tagName ?? "").toLowerCase();
        if (node.nodeType === 1) {
          if (!isComposedVisible(el)) return;
          if (!values && el.isContentEditable) return;
          if (values && (tag === "input" || tag === "textarea")) {
            const type = String(el.type ?? "").toLowerCase();
            if (type === "checkbox" || type === "radio") {
              append(el.checked ? "checked" : "unchecked");
            } else if (type !== "hidden") {
              const held = deps.getIdentity().outwardValue(el, { limit: Number.MAX_SAFE_INTEGER, readable: true });
              if (held?.value) append(held.value);
            }
          } else if (values && tag === "select") {
            const held = deps.getIdentity().outwardValue(el, { limit: Number.MAX_SAFE_INTEGER });
            if (held?.value) append(Array.isArray(held.value) ? held.value.join(", ") : held.value);
          }
          if (TEXT_OMIT_TAGS.has(tag)) return;
          if (tag === "br") {
            lineBreak();
            return;
          }
        }
        const block = TEXT_BLOCK_TAGS.has(tag);
        if (block) lineBreak();
        for (const child of composedChildren(node)) visit(child);
        if (block) lineBreak();
      }
      visit(root);
      const text = output.trim();
      return { text: shared.bounded(text, maxChars), truncated: truncated || shared.characters(text) > maxChars };
    }
    function plainText(root, maxChars) {
      return composedVisibleText(root, maxChars, { values: false });
    }
    function declaredName(element) {
      const el = element;
      const labelledBy = element.getAttribute("aria-labelledby");
      if (labelledBy) {
        const root = element.getRootNode();
        const text = labelledBy.split(/\s+/).map((id) => renderedText(root.getElementById?.(id))).join(" ").trim();
        if (text) return shared.bounded(text, 500);
      }
      const aria = element.getAttribute("aria-label");
      if (aria) return shared.bounded(aria, 500);
      if (el.labels?.length) return shared.bounded(Array.from(el.labels).map(renderedText).join(" ").trim(), 500);
      const tag = String(element.tagName ?? "").toLowerCase();
      const type = String(element.getAttribute("type") ?? "").toLowerCase();
      const buttonLikeInput = tag === "input" && ["button", "submit", "reset"].includes(type);
      const fixed = element.getAttribute("alt") || element.getAttribute("title") || element.getAttribute("placeholder") || (buttonLikeInput ? element.getAttribute("value") : "");
      return fixed ? shared.bounded(fixed, 500).trim() : null;
    }
    function accessibleName(element) {
      const declared = declaredName(element);
      if (declared !== null) return declared;
      const tag = String(element.tagName ?? "").toLowerCase();
      const editable = tag === "input" || tag === "textarea" || tag === "select" || element.isContentEditable;
      if (editable) return "";
      return shared.bounded(plainText(element, 500).text, 500);
    }
    function isListSelect(select) {
      const rows = Number.parseInt(select.getAttribute("size") ?? "", 10);
      return select.multiple === true || select.getAttribute("multiple") !== null || rows > 1;
    }
    function explicitRole(element) {
      return String(element.getAttribute("role") ?? "").trim().split(/\s+/)[0].toLowerCase();
    }
    function roleFor(element) {
      const explicit = explicitRole(element);
      if (explicit) return shared.bounded(explicit, 100);
      const tag = element.tagName.toLowerCase();
      const type = String(element.getAttribute("type") ?? "").toLowerCase();
      if (tag === "a") return "link";
      if (tag === "button") return "button";
      if (tag === "select") return isListSelect(element) ? "listbox" : "combobox";
      if (tag === "textarea") return "textbox";
      if (tag === "input") return INPUT_ROLES.get(type) ?? "textbox";
      if (/^h[1-6]$/.test(tag)) return "heading";
      return IMPLICIT_ROLES.get(tag) ?? "generic";
    }
    function isDisabled(element) {
      let native;
      try {
        native = element.matches(":disabled");
      } catch {
        native = element.disabled === true;
      }
      return native || element.getAttribute("aria-disabled") === "true";
    }
    function isInvalid(element) {
      try {
        if (element.matches(":user-invalid")) return true;
      } catch {
      }
      return element.getAttribute("aria-invalid") === "true";
    }
    function stateFor(element) {
      const el = element;
      const state = [];
      if (isDisabled(element)) state.push("disabled");
      if (el.checked || element.getAttribute("aria-checked") === "true") state.push("checked");
      if (element.getAttribute("aria-expanded") === "true") state.push("expanded");
      if (element.getAttribute("aria-expanded") === "false") state.push("collapsed");
      if (el.selected) state.push("selected");
      if (!isComposedVisible(element)) state.push("hidden");
      if (el.required === true || element.getAttribute("aria-required") === "true") state.push("required");
      if (el.readOnly === true || element.getAttribute("aria-readonly") === "true") state.push("readonly");
      if (isInvalid(element)) state.push("invalid");
      return state.slice(0, 8);
    }
    function credentialClass(element) {
      return shared.isCredentialMetadata({
        type: element.getAttribute("type"),
        autocomplete: element.getAttribute("autocomplete"),
        name: element.getAttribute("name"),
        id: element.id
      });
    }
    function credentialAuthorizationError(element) {
      const name = shared.bounded(accessibleName(element) || element.id || "", 80);
      return new AssetError(ERROR_CODES.credentialAuthorizationRequired, `credential-class target requires user authorization: the ${roleFor(element)}${name ? ` "${name}"` : ""}`);
    }
    function insideSection(element) {
      for (let node = composedParent(element); node; node = composedParent(node)) {
        if (node.nodeType !== 1) continue;
        const explicit = explicitRole(node);
        if (explicit ? SECTIONING_ROLES.has(explicit) : SECTIONING_TAGS.has(tagOf(node))) return true;
      }
      return false;
    }
    function landmarkRole(element) {
      const explicit = explicitRole(element);
      if (explicit) return LANDMARK_ROLE_AREAS.get(explicit) ?? null;
      const area = LANDMARK_TAG_AREAS.get(tagOf(element)) ?? null;
      if ((area === "header" || area === "footer") && insideSection(element)) return null;
      return area;
    }
    function pageArea(element, view) {
      const walked = [];
      let area = null;
      for (let node = element; node; node = composedParent(node)) {
        if (view.areas.has(node)) {
          area = view.areas.get(node) ?? null;
          break;
        }
        walked.push(node);
        const own = node.nodeType === 1 ? landmarkRole(node) : null;
        if (own) {
          area = own;
          break;
        }
      }
      for (const node of walked) view.areas.set(node, area);
      return area && deps.areaWords.includes(area) ? area : null;
    }
    function formOwner(element) {
      if (tagOf(element) === "form") return element;
      const el = element;
      if (el.form) return el.form;
      for (let node = composedParent(element); node; node = composedParent(node)) {
        if (node.nodeType === 1 && tagOf(node) === "form") return node;
      }
      return null;
    }
    function documentForms(view) {
      if (!view.forms) {
        view.forms = new Map(queryAll("form").map((form, index) => [form, index + 1]));
      }
      return view.forms;
    }
    function formOrdinal(element, view) {
      const owner = formOwner(element);
      return owner ? documentForms(view).get(owner) ?? 0 : 0;
    }
    function formCount(view) {
      return documentForms(view).size;
    }
    function deepestActiveElement() {
      let element = document.activeElement;
      while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
      return element;
    }
    function focusedControl() {
      const element = deepestActiveElement();
      if (!element || element === document.body || element === document.documentElement) {
        throw new AssetError(ERROR_CODES.noFocusedControl, "no editable control is focused");
      }
      return element;
    }
    function documentHasPageFocus() {
      return document.hasFocus() && !isEmbed(deepestActiveElement() ?? {});
    }
    function deepestElementFromPoint(root, x, y) {
      let hit = root.elementFromPoint?.(x, y) ?? null;
      while (hit?.shadowRoot?.elementFromPoint) {
        const inner = hit.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === hit) break;
        hit = inner;
      }
      return hit;
    }
    function pageScroller() {
      return document.scrollingElement || document.documentElement || null;
    }
    function scrollPosition(scroller, axis) {
      if (scroller === null) return axis === "y" ? scrollY : scrollX;
      return axis === "y" ? scroller.scrollTop : scroller.scrollLeft;
    }
    function scrollRoom(scroller, direction) {
      const axis = SCROLL_AXIS[direction];
      const box = scroller ?? pageScroller();
      if (!box) return 0;
      const size = scroller === null ? axis === "y" ? innerHeight : innerWidth : axis === "y" ? box.clientHeight : box.clientWidth;
      const extent = (axis === "y" ? box.scrollHeight : box.scrollWidth) - size;
      const at = scrollPosition(scroller, axis);
      const room = direction === "down" || direction === "right" ? extent - at : at;
      return Number.isFinite(room) ? room : 0;
    }
    function scrollsOn(element, axis) {
      const style = getComputedStyle(element);
      const overflow = axis === "y" ? style.overflowY : style.overflowX;
      const extent = axis === "y" ? element.scrollHeight - element.clientHeight : element.scrollWidth - element.clientWidth;
      return /^(auto|scroll|overlay)$/.test(overflow ?? "") && extent > SCROLL_SLACK;
    }
    function centerScrollers(axis) {
      const found = [];
      let node = deepestElementFromPoint(document, innerWidth / 2, innerHeight / 2);
      while (node && node !== document && node !== document.documentElement && node !== document.body) {
        if (node.tagName && scrollsOn(node, axis)) found.push(node);
        node = composedParent(node);
      }
      return found;
    }
    function scrollDistance(amount, size) {
      if (amount === "end") return SCROLL_TO_END;
      if (amount && Object.hasOwn(SCROLL_STEPS, amount)) {
        return size * SCROLL_STEPS[amount];
      }
      const pixels = /^(\d+(?:\.\d+)?)px$/.exec(amount ?? "");
      if (pixels) return Number(pixels[1]);
      const percent = /^(\d+(?:\.\d+)?)%$/.exec(amount ?? "");
      if (percent) return size * Number(percent[1]) / 100;
      return size * SCROLL_STEPS.medium;
    }
    function scrollOne(scroller, direction, amount) {
      const axis = SCROLL_AXIS[direction];
      const size = scroller === null ? axis === "y" ? innerHeight : innerWidth : axis === "y" ? scroller.clientHeight : scroller.clientWidth;
      const signed = (direction === "up" || direction === "left" ? -1 : 1) * scrollDistance(amount, size);
      const delta = axis === "y" ? { left: 0, top: signed } : { left: signed, top: 0 };
      const before = scrollPosition(scroller, axis);
      if (scroller === null) scrollBy({ ...delta, behavior: "instant" });
      else scroller.scrollBy({ ...delta, behavior: "instant" });
      return Math.abs(scrollPosition(scroller, axis) - before);
    }
    function scrollToward(direction, amount) {
      const axis = SCROLL_AXIS[direction];
      const candidatesList = [null, ...centerScrollers(axis)];
      for (const scroller of candidatesList) {
        const box = scroller ?? pageScroller();
        const measured = scroller !== null || Number.isFinite(axis === "y" ? box?.scrollHeight : box?.scrollWidth);
        if (measured && scrollRoom(scroller, direction) <= SCROLL_SLACK) continue;
        const moved = scrollOne(scroller, direction, amount);
        if (Math.round(moved) > 0) return { scroller, moved };
      }
      return null;
    }
    function scrolledAnswer(scroller, direction, moved) {
      return {
        x: scroller === null ? scrollX : scroller.scrollLeft,
        y: scroller === null ? scrollY : scroller.scrollTop,
        direction,
        moved: Math.round(moved),
        at_end: scrollRoom(scroller, direction) <= SCROLL_SLACK,
        subject: null
      };
    }
    function pageScroll(direction, amount) {
      if (direction) {
        const dir = direction;
        const done = scrollToward(dir, amount);
        return done ? scrolledAnswer(done.scroller, dir, done.moved) : { ...scrolledAnswer(null, dir, 0), at_end: true };
      }
      const down = scrollToward("down", amount);
      if (down) return scrolledAnswer(down.scroller, "down", down.moved);
      const vertical = scrollRoom(null, "up") + scrollRoom(null, "down") > SCROLL_SLACK || centerScrollers("y").length > 0;
      const right = vertical ? null : scrollToward("right", amount);
      if (right) return scrolledAnswer(right.scroller, "right", right.moved);
      return { ...scrolledAnswer(null, "down", 0), at_end: true };
    }
    function contentBox(element) {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      const paddingLeft = parseFloat(style.paddingLeft) || 0;
      const paddingRight = parseFloat(style.paddingRight) || 0;
      const paddingTop = parseFloat(style.paddingTop) || 0;
      const paddingBottom = parseFloat(style.paddingBottom) || 0;
      return {
        left: rect.left + element.clientLeft + paddingLeft,
        top: rect.top + element.clientTop + paddingTop,
        width: element.clientWidth - paddingLeft - paddingRight,
        height: element.clientHeight - paddingTop - paddingBottom
      };
    }
    function viewportRectangle(element) {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    }
    function subjectAtViewportPoint(x, y) {
      const hit = deepestElementFromPoint(document, x, y);
      if (!hit) return null;
      return deps.getIdentity().actionSubject(closestAcrossBoundaries(hit, ACTIONABLE_SELECTOR) || hit);
    }
    return Object.freeze({
      ACTIONABLE_SELECTOR,
      TEXT_FIND_SELECTOR,
      TEXT_INPUT_TYPES,
      DOCUMENT_TREE_VISIT_LIMIT,
      MASKED_VALUE,
      VALUE_MAX,
      VALUE_LIST_MAX,
      OPTIONS_MAX,
      OPTION_TEXT_MAX,
      HINT_MAX,
      GROUP_MAX,
      ERROR_MAX,
      LIMIT_MAX,
      RICH_VALUE_READ_MAX,
      OBSERVE_POLL_MS,
      atEntry,
      throwIfCancelled,
      sleep,
      oneLine,
      tagOf,
      inputType,
      isHiddenInput,
      isEmbed,
      isActionableElement,
      isComposedVisible,
      composedChildren,
      composedParent,
      closestAcrossBoundaries,
      composedContains,
      queryAll,
      candidates,
      composedVisibleText,
      plainText,
      declaredName,
      accessibleName,
      explicitRole,
      roleFor,
      isDisabled,
      isInvalid,
      stateFor,
      credentialClass,
      credentialAuthorizationError,
      landmarkRole,
      pageArea,
      formOwner,
      formOrdinal,
      formCount,
      deepestActiveElement,
      focusedControl,
      documentHasPageFocus,
      deepestElementFromPoint,
      pageScroll,
      contentBox,
      viewportRectangle,
      subjectAtViewportPoint
    });
  }

  // browser/page-runtime/src/identity.ts
  function createIdentity(world, semantics) {
    const ITEM_DEPTH_MAX = 25;
    const ITEM_VISIT_MAX = 200;
    const LINK_INDEX_MAX = 2e3;
    const OWN_LINK_TRIES = 8;
    const ITEM_COUNT_MAX = 1e3;
    const STALE_SCAN_MAX = 3e3;
    const STALE_MATCH_MAX = 50;
    const STALE_CANDIDATES_MAX = 3;
    const STALE_LOOKUP_MS = 50;
    const ITEM_SELECTOR = "li,tr,article,fieldset,[role]";
    const OUTSIDE_ROW = /* @__PURE__ */ Symbol("outside every row");
    const TYPED_INPUT_TYPES = /* @__PURE__ */ new Set([
      "date",
      "time",
      "datetime-local",
      "month",
      "week",
      "number",
      "range",
      "color",
      "file",
      "email",
      "url",
      "tel"
    ]);
    const VALUELESS_INPUT_TYPES = /* @__PURE__ */ new Set([
      "button",
      "submit",
      "reset",
      "image",
      "checkbox",
      "radio",
      "file",
      "hidden"
    ]);
    const LIMIT_ATTRIBUTES = ["min", "max", "step", "minlength", "maxlength", "pattern", "accept"];
    const FIELD_ROLES = /* @__PURE__ */ new Set([
      "textbox",
      "combobox",
      "searchbox",
      "checkbox",
      "radio",
      "switch",
      "spinbutton",
      "slider",
      "listbox"
    ]);
    const GROUP_ROLES = /* @__PURE__ */ new Set(["radiogroup", "group"]);
    const ITEM_ROLES = /* @__PURE__ */ new Set(["row", "listitem", "article", "treeitem"]);
    const ITEM_TAGS = /* @__PURE__ */ new Set(["li", "tr", "article"]);
    const LOCATOR_PREFIX = `locator_${world.EPOCH}_`;
    const MAX_LOCATORS = 500;
    const locators = /* @__PURE__ */ new Map();
    const reverse = /* @__PURE__ */ new WeakMap();
    let nextLocator = 1;
    let liveCount = 0;
    let goneCount = 0;
    function trimLocators(gone, limit) {
      let count = gone ? goneCount : liveCount;
      for (const [locator, entry] of locators) {
        if (count <= limit) break;
        if (entry.gone !== gone) continue;
        if (!gone && entry.element) reverse.delete(entry.element);
        locators.delete(locator);
        count -= 1;
      }
      if (gone) goneCount = count;
      else liveCount = count;
    }
    function retireLocator(entry) {
      if (entry.element) reverse.delete(entry.element);
      entry.element = null;
      entry.gone = true;
      liveCount -= 1;
      goneCount += 1;
      trimLocators(true, MAX_LOCATORS);
    }
    function releaseGoneLocators() {
      for (const entry of locators.values()) {
        if (!entry.gone && (!entry.element || !entry.element.isConnected)) retireLocator(entry);
      }
    }
    function repoint(locator, entry, element) {
      if (entry.element) reverse.delete(entry.element);
      if (entry.gone) {
        entry.gone = false;
        goneCount -= 1;
        liveCount += 1;
      }
      entry.element = element;
      reverse.set(element, locator);
      locators.delete(locator);
      locators.set(locator, entry);
      trimLocators(false, MAX_LOCATORS);
    }
    function locatorFor(element, view, role, name) {
      let locator = reverse.get(element);
      const existing = locator ? locators.get(locator) : void 0;
      if (existing && recycled(existing)) {
        retireLocator(existing);
        locator = void 0;
      }
      if (!locator) locator = readopt(element, view);
      if (!locator) {
        locator = `${LOCATOR_PREFIX}${nextLocator++}`;
        reverse.set(element, locator);
        locators.set(locator, { element, gone: false, record: null });
        liveCount += 1;
        trimLocators(false, MAX_LOCATORS);
      }
      const entry = locators.get(locator);
      if (entry) entry.record = identityOf(element, view, role, name);
      return locator;
    }
    function staleLocator(word, lookup) {
      return new AssetError(ERROR_CODES.staleLocator, "stale browser locator", lookup ? { stale: word, ...lookup } : { stale: word });
    }
    function removedError(record) {
      return staleLocator("removed", record ? staleLookup(record) : void 0);
    }
    function removedElementError(element) {
      const locator = reverse.get(element);
      const entry = locator ? locators.get(locator) : void 0;
      if (entry && !entry.gone) retireLocator(entry);
      return removedError(entry?.record);
    }
    function resolve(locator, ctx) {
      if (typeof locator !== "string" || !locator.startsWith(LOCATOR_PREFIX)) throw staleLocator("unknown");
      const entry = locators.get(locator);
      if (!entry) throw staleLocator("unknown");
      if (entry.gone || !entry.element || !entry.element.isConnected) {
        const followed = ctx ? follow(locator, entry) : null;
        if (followed) {
          ctx.rebound.push(locator);
          return followed;
        }
        if (!entry.gone) retireLocator(entry);
        throw removedError(entry.record);
      }
      if (recycled(entry)) {
        retireLocator(entry);
        throw removedError(entry.record);
      }
      return entry.element;
    }
    function heldElement(locator) {
      return locators.get(locator)?.element ?? void 0;
    }
    function presentedElement(locator) {
      const entry = locators.get(locator);
      if (!entry || entry.gone || !entry.element || !entry.element.isConnected || recycled(entry)) return null;
      return entry.element;
    }
    function actionSubject(element, ctx) {
      const subject = {
        role: semantics.roleFor(element),
        name: semantics.accessibleName(element)
      };
      const locator = reverse.get(element);
      if (locator && ctx?.rebound.includes(locator)) subject.rebound = true;
      return subject;
    }
    function observationView() {
      return { areas: /* @__PURE__ */ new Map(), forms: null, labels: /* @__PURE__ */ new Map(), links: void 0, itemCounts: void 0, controls: /* @__PURE__ */ new Map(), followed: void 0 };
    }
    function observation(element, view = observationView()) {
      const described = describeControl(element, view);
      return { locator: locatorFor(element, view, described.role, described.name), ...described };
    }
    function describeControl(element, view) {
      const observed = {
        role: semantics.roleFor(element),
        name: semantics.accessibleName(element),
        state: semantics.stateFor(element),
        credential_class: semantics.credentialClass(element)
      };
      const area = semantics.pageArea(element, view);
      if (area) observed.area = area;
      const form = semantics.formOrdinal(element, view);
      if (form) observed.form = form;
      return Object.assign(observed, controlFacts(element, observed.role, observed.name));
    }
    function valueKind(element, readable) {
      const tag = semantics.tagOf(element);
      if (tag === "input") return !readable && VALUELESS_INPUT_TYPES.has(semantics.inputType(element)) ? null : "text";
      if (tag === "textarea") return "text";
      if (tag === "select") return "select";
      const declared = element.getAttribute("contenteditable");
      if (element.isContentEditable && declared !== null && declared !== "false") return "rich";
      return null;
    }
    function outwardValue(element, { limit = semantics.VALUE_MAX, listing = null, readable = false } = {}) {
      const kind = valueKind(element, readable);
      if (!kind) return null;
      const secret = semantics.credentialClass(element);
      if (kind === "select") return selectValue(element, secret, limit, secret ? null : listing);
      let full;
      if (kind === "rich") {
        full = secret ? semantics.oneLine(element.textContent) : semantics.composedVisibleText(element, semantics.RICH_VALUE_READ_MAX).text;
      } else {
        full = String(element.value ?? "");
      }
      if (secret) return { value: full ? semantics.MASKED_VALUE : "" };
      const chars = shared.characters(full);
      if (chars <= limit) return { value: full };
      const sized = kind !== "rich" || chars < semantics.RICH_VALUE_READ_MAX;
      return { value: shared.bounded(full, limit), chars: sized ? chars : 0 };
    }
    function selectPlaceholder(select) {
      const first = select.options?.[0];
      return first && first.value === "" ? first : null;
    }
    function selectValue(element, secret, limit, listing) {
      const placeholder = selectPlaceholder(element);
      const texts = Array.from(element.selectedOptions ?? []).filter((option) => option !== placeholder).map((option) => semantics.oneLine(option.text));
      const answer = { value: "" };
      if (secret) {
        answer.value = texts.length ? semantics.MASKED_VALUE : "";
      } else if (element.multiple === true) {
        answer.value = texts.slice(0, semantics.VALUE_LIST_MAX).map((text) => shared.bounded(text, limit));
      } else {
        const text = texts[0] ?? "";
        answer.value = shared.bounded(text, limit);
        if (text.length > limit) answer.chars = text.length;
      }
      if (listing) Object.assign(answer, selectChoices(element, listing));
      return answer;
    }
    function optionDisabled(option) {
      const parent = option.parentNode;
      return option.disabled === true || Boolean(parent) && semantics.tagOf(parent) === "optgroup" && parent?.disabled === true;
    }
    function selectChoiceList(select) {
      const placeholder = selectPlaceholder(select);
      return Array.from(select.options ?? []).filter((option) => option !== placeholder).map((option) => {
        const parent = option.parentNode;
        const group = parent && semantics.tagOf(parent) === "optgroup" ? parent : null;
        return {
          option,
          text: semantics.oneLine(option.text),
          value: String(option.value ?? ""),
          disabled: optionDisabled(option),
          group
        };
      });
    }
    function choiceEntry(choice, duplicated) {
      const text = shared.bounded(choice.text, semantics.OPTION_TEXT_MAX);
      if (!duplicated && !choice.disabled) return text;
      const entry = { text };
      if (duplicated) entry.value = shared.bounded(choice.value, semantics.OPTION_TEXT_MAX);
      if (choice.disabled) entry.disabled = true;
      return entry;
    }
    function selectChoices(select, listing) {
      const placeholder = selectPlaceholder(select);
      const choices = selectChoiceList(select);
      const found = { placeholder: placeholder ? semantics.oneLine(placeholder.text) : "" };
      if (listing === "read") {
        const names = choices.map((choice) => choice.disabled ? `${choice.text} (disabled)` : choice.text);
        found.line = names.length ? `Options: ${names.join("; ")}` : "";
        return found;
      }
      const counts = /* @__PURE__ */ new Map();
      for (const choice of choices) counts.set(choice.text, (counts.get(choice.text) ?? 0) + 1);
      const options = [];
      let open = null;
      for (const choice of choices.slice(0, semantics.OPTIONS_MAX)) {
        const entry = choiceEntry(choice, (counts.get(choice.text) ?? 0) > 1);
        if (!choice.group) {
          open = null;
          options.push(entry);
          continue;
        }
        if (!open || open.node !== choice.group) {
          const groupEl = choice.group;
          const groupLabel = groupEl.label ?? choice.group.getAttribute?.("label") ?? "";
          open = { node: choice.group, listing: { group: shared.bounded(semantics.oneLine(groupLabel), semantics.OPTION_TEXT_MAX), options: [] } };
          options.push(open.listing);
        }
        open.listing.options.push(entry);
      }
      found.options = options;
      if (choices.length > semantics.OPTIONS_MAX) found.optionsTotal = choices.length;
      return found;
    }
    function controlFacts(element, role, name) {
      const secret = semantics.credentialClass(element);
      const out = outwardValue(element, { listing: "item" });
      const facts = {};
      if (out) {
        facts.value = out.value;
        if (out.chars) facts.value_chars = out.chars;
      }
      if (secret) return facts;
      if (out?.options) {
        facts.options = out.options;
        if (out.optionsTotal) facts.options_total = out.optionsTotal;
      }
      const type = semantics.inputType(element);
      if (TYPED_INPUT_TYPES.has(type)) facts.type = type;
      const limits = controlLimits(element);
      if (Object.keys(limits).length) facts.limits = limits;
      if (FIELD_ROLES.has(role) || valueKind(element, false) === "rich") {
        const hint = controlHint(element, name, out?.placeholder);
        if (hint) facts.hint = hint;
      }
      if (role === "radio" || role === "checkbox") {
        const group = controlGroup(element);
        if (group) facts.group = group;
      }
      if (semantics.isInvalid(element)) facts.error = controlError(element);
      return facts;
    }
    function controlLimits(element) {
      const tag = semantics.tagOf(element);
      const limits = {};
      if (tag !== "input" && tag !== "textarea" && tag !== "select") return limits;
      for (const attribute of LIMIT_ATTRIBUTES) {
        const declared = element.getAttribute(attribute);
        if (declared !== null && declared !== "") limits[attribute] = shared.bounded(semantics.oneLine(declared), semantics.LIMIT_MAX);
      }
      if (element.multiple === true || element.getAttribute("multiple") !== null) limits.multiple = true;
      return limits;
    }
    function controlHint(element, name, placeholderOption) {
      const placeholder = semantics.oneLine(element.getAttribute("placeholder"));
      if (placeholder && placeholder !== semantics.oneLine(name)) return shared.bounded(placeholder, semantics.HINT_MAX);
      const described = describedText(element);
      if (described) return described;
      return shared.bounded(placeholderOption ?? "", semantics.HINT_MAX);
    }
    function describedText(element) {
      const ids = String(element.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      if (!ids.length) return "";
      const root = element.getRootNode();
      const text = ids.map((id) => root.getElementById?.(id)).filter((described) => Boolean(described)).map((described) => semantics.oneLine(semantics.plainText(described, semantics.HINT_MAX).text)).join(" ").trim();
      return shared.bounded(text, semantics.HINT_MAX);
    }
    function controlGroup(element) {
      for (let node = semantics.composedParent(element); node; node = semantics.composedParent(node)) {
        if (node.nodeType !== 1) continue;
        const el = node;
        let name = "";
        if (semantics.tagOf(el) === "fieldset") {
          const legend = Array.from(el.children ?? []).find((child) => semantics.tagOf(child) === "legend");
          name = legend ? semantics.oneLine(semantics.plainText(legend, semantics.GROUP_MAX).text) : "";
        } else if (GROUP_ROLES.has(el.getAttribute("role") ?? "")) {
          name = semantics.oneLine(semantics.declaredName(el));
        }
        if (name) return shared.bounded(name, semantics.GROUP_MAX);
      }
      return "";
    }
    function declaredLabel(element) {
      const labelledBy = element.getAttribute("aria-labelledby");
      if (labelledBy) {
        const root = element.getRootNode();
        const text = semantics.oneLine(labelledBy.split(/\s+/).map((id) => {
          const referenced = root.getElementById?.(id);
          return referenced ? semantics.plainText(referenced, semantics.GROUP_MAX).text : "";
        }).join(" "));
        if (text) return shared.bounded(text, semantics.GROUP_MAX);
      }
      const aria = semantics.oneLine(element.getAttribute("aria-label"));
      return aria ? shared.bounded(aria, semantics.GROUP_MAX) : null;
    }
    function bordersRegion(node) {
      if (semantics.landmarkRole(node)) return true;
      const role = semantics.explicitRole(node);
      const tag = semantics.tagOf(node);
      if (role === "main" || role === "region" || tag === "main") return true;
      return tag === "form" && declaredLabel(node) !== null;
    }
    function legendText(fieldset) {
      const legend = Array.from(fieldset.children ?? []).find((child) => semantics.tagOf(child) === "legend");
      return legend ? shared.bounded(semantics.oneLine(semantics.plainText(legend, semantics.GROUP_MAX).text), semantics.GROUP_MAX) : "";
    }
    function isItem(node) {
      const role = semantics.explicitRole(node);
      if (GROUP_ROLES.has(role) && declaredLabel(node) !== null) return true;
      if (ITEM_ROLES.has(role)) return true;
      const tag = semantics.tagOf(node);
      if (tag === "fieldset") return legendText(node) !== "";
      return ITEM_TAGS.has(tag);
    }
    function itemOf(element) {
      let node = semantics.composedParent(element);
      for (let depth = 0; node && depth < ITEM_DEPTH_MAX; depth += 1, node = semantics.composedParent(node)) {
        if (node.nodeType !== 1) continue;
        const el = node;
        if (semantics.tagOf(el) === "body" || bordersRegion(el)) return null;
        if (isItem(el)) return el;
      }
      return null;
    }
    function firstWithin(item, matches) {
      const stack = semantics.composedChildren(item).slice().reverse();
      for (let visits = 0; stack.length && visits < ITEM_VISIT_MAX; visits += 1) {
        const node = stack.pop();
        if (node.nodeType !== 1 || !semantics.isComposedVisible(node)) continue;
        const el = node;
        if (matches(el)) return el;
        stack.push(...semantics.composedChildren(el).slice().reverse());
      }
      return null;
    }
    function isHeading(node) {
      return /^h[1-6]$/.test(semantics.tagOf(node)) || semantics.explicitRole(node) === "heading";
    }
    function isLink(node) {
      return semantics.tagOf(node) === "a" && node.getAttribute("href") !== null;
    }
    function itemLabel(item) {
      const line = (text) => shared.bounded(semantics.oneLine(text), semantics.GROUP_MAX);
      const named = declaredLabel(item) ?? (semantics.tagOf(item) === "fieldset" ? legendText(item) : "");
      if (named) return { text: line(named), declared: true };
      const heading = firstWithin(item, isHeading);
      const headed = heading ? line(semantics.plainText(heading, semantics.GROUP_MAX).text) : "";
      if (headed) return { text: headed, declared: true };
      const link = firstWithin(item, isLink);
      return { text: link ? line(declaredLabel(link) ?? semantics.plainText(link, semantics.GROUP_MAX).text) : "", declared: false };
    }
    function regionName(element) {
      let node = semantics.composedParent(element);
      for (let depth = 0; node && depth < ITEM_DEPTH_MAX; depth += 1, node = semantics.composedParent(node)) {
        if (node.nodeType !== 1) continue;
        const el = node;
        const dialog = semantics.landmarkRole(el) === "dialog";
        if (dialog || bordersRegion(el) || semantics.explicitRole(el) === "tabpanel") {
          const name = declaredLabel(el);
          if (name || dialog) return name ?? "";
        }
      }
      return "";
    }
    function labelOf(item, labels) {
      let label = labels.get(item);
      if (!label) {
        label = itemLabel(item);
        labels.set(item, label);
      }
      return label;
    }
    function contextOf(element, labels = /* @__PURE__ */ new Map()) {
      if (semantics.credentialClass(element)) return "";
      return contextWithin(element, itemOf(element), labels);
    }
    function contextWithin(element, item, labels) {
      if (item) {
        const text = labelOf(item, labels).text;
        if (text) return text;
      }
      return controlGroup(element) || regionName(element);
    }
    function annotateRepeats(observed, elements) {
      const repeats = /* @__PURE__ */ new Map();
      observed.forEach((entry, index) => {
        if (entry.credential_class) return;
        const key = `${entry.role}
${entry.name}`;
        const list = repeats.get(key);
        if (list) list.push(index);
        else repeats.set(key, [index]);
      });
      const labels = /* @__PURE__ */ new Map();
      for (const members of repeats.values()) {
        if (members.length < 2) continue;
        const places = /* @__PURE__ */ new Map();
        for (const index of members) {
          const entry = observed[index];
          const context = contextOf(elements[index], labels);
          if (context && context !== entry.group) entry.context = context;
          const place = entry.context ?? entry.group ?? "";
          const samePlace = places.get(place);
          if (samePlace) samePlace.push(entry);
          else places.set(place, [entry]);
        }
        for (const same of places.values()) {
          if (same.length >= 2) same.forEach((entry, position) => {
            entry.nth = position + 1;
          });
        }
      }
      return observed;
    }
    function controlError(element) {
      const messageId = element.getAttribute("aria-errormessage");
      if (messageId) {
        const root = element.getRootNode();
        const target = root.getElementById?.(messageId);
        const text = target ? semantics.oneLine(semantics.plainText(target, semantics.ERROR_MAX).text) : "";
        if (text) return shared.bounded(text, semantics.ERROR_MAX);
      }
      return validityPhrase(element) || "is invalid";
    }
    function validityPhrase(element) {
      const el = element;
      const validity = el.validity;
      if (!validity || validity.valid) return "";
      const type = semantics.inputType(element);
      const declared = (attribute) => shared.bounded(semantics.oneLine(element.getAttribute(attribute)), 40);
      if (validity.valueMissing) return "is required";
      if (validity.typeMismatch) {
        if (type === "email") return "is not a valid email address";
        return type === "url" ? "is not a valid URL" : "is not valid";
      }
      if (validity.tooShort) {
        const least = declared("minlength");
        return /^\d+$/.test(least) ? `is too short (at least ${least} characters)` : "is too short";
      }
      if (validity.tooLong) return "is too long";
      if (validity.rangeUnderflow) {
        const least = declared("min");
        return least ? `is below the minimum (min ${least})` : "is below the minimum";
      }
      if (validity.rangeOverflow) {
        const most = declared("max");
        return most ? `is above the maximum (max ${most})` : "is above the maximum";
      }
      if (validity.stepMismatch) return "does not match the allowed step";
      if (validity.patternMismatch) return "does not match the required format";
      if (validity.badInput) return `is not a valid ${type || "value"}`;
      if (validity.customError) return shared.bounded(semantics.oneLine(el.validationMessage), semantics.ERROR_MAX);
      return "";
    }
    function documentBase() {
      const own = new URL(location.href);
      own.hash = "";
      return { href: location.href, self: own.href, origin: own.origin };
    }
    function linkAddress(link, base) {
      let url;
      try {
        url = new URL(link.getAttribute("href") ?? "", base.href);
      } catch {
        return null;
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;
      if (url.origin !== base.origin || url.pathname === "/") return null;
      url.hash = "";
      return url.href === base.self ? null : url.href;
    }
    function linksWithin(item, maximum) {
      const links = [];
      const stack = semantics.composedChildren(item).slice().reverse();
      for (let visits = 0; stack.length && links.length < maximum && visits < ITEM_VISIT_MAX; visits += 1) {
        const node = stack.pop();
        if (node.nodeType !== 1) continue;
        const el = node;
        if (isLink(el)) links.push(el);
        stack.push(...semantics.composedChildren(el).slice().reverse());
      }
      return links;
    }
    function linkIndex(view) {
      if (view.links !== void 0) return view.links;
      const links = semantics.queryAll("a[href]");
      if (links.length > LINK_INDEX_MAX) {
        view.links = null;
        return null;
      }
      const base = documentBase();
      const index = /* @__PURE__ */ new Map();
      for (const link of links) {
        const address = linkAddress(link, base);
        if (!address) continue;
        let holders = index.get(address);
        if (!holders) {
          holders = /* @__PURE__ */ new Set();
          index.set(address, holders);
        }
        holders.add(itemOf(link) ?? OUTSIDE_ROW);
      }
      view.links = index;
      return index;
    }
    function ownLink(item, view) {
      const index = linkIndex(view);
      if (!index) return null;
      const base = documentBase();
      for (const link of linksWithin(item, OWN_LINK_TRIES)) {
        const address = linkAddress(link, base);
        const holders = address ? index.get(address) : void 0;
        if (holders && holders.size === 1 && holders.has(item)) return address;
      }
      return null;
    }
    function itemLabelCounts(view) {
      if (view.itemCounts !== void 0) return view.itemCounts;
      const counts = /* @__PURE__ */ new Map();
      let rows = 0;
      for (const node of semantics.queryAll(ITEM_SELECTOR)) {
        if (!isItem(node)) continue;
        rows += 1;
        if (rows > ITEM_COUNT_MAX) {
          view.itemCounts = null;
          return null;
        }
        const label = labelOf(node, view.labels);
        if (label.declared && label.text) counts.set(label.text, (counts.get(label.text) ?? 0) + 1);
      }
      view.itemCounts = counts;
      return counts;
    }
    function labelIsUnique(text, view) {
      return itemLabelCounts(view)?.get(text) === 1;
    }
    function controlsWithin(item, view) {
      const cached = view.controls.get(item);
      if (cached) return cached;
      const found = [];
      const stack = semantics.composedChildren(item).slice().reverse();
      for (let visits = 0; stack.length && visits < ITEM_VISIT_MAX; visits += 1) {
        const node = stack.pop();
        if (node.nodeType !== 1) continue;
        const el = node;
        if (semantics.isActionableElement(el) && !semantics.isHiddenInput(el)) {
          found.push({ element: el, role: semantics.roleFor(el), name: semantics.accessibleName(el) });
        }
        stack.push(...semantics.composedChildren(el).slice().reverse());
      }
      view.controls.set(item, found);
      return found;
    }
    function placeOf(element) {
      let regionKey = null;
      let inDialog = false;
      for (let node = semantics.composedParent(element); node; node = semantics.composedParent(node)) {
        if (node.nodeType !== 1) continue;
        const el = node;
        if (semantics.landmarkRole(el) === "dialog") inDialog = true;
        if (regionKey === null && (bordersRegion(el) || semantics.explicitRole(el) === "tabpanel")) {
          regionKey = `${semantics.roleFor(el)}
${declaredLabel(el) ?? ""}`;
        }
      }
      return { regionKey: regionKey ?? "", inDialog };
    }
    function viewKey(regionKey) {
      return `${location.href.split("#")[0]}
${document.title}
${regionKey}`;
    }
    function identityOf(element, view, role, name) {
      const credential = semantics.credentialClass(element);
      const place = placeOf(element);
      const record = {
        role,
        name,
        credential,
        context: "",
        itemKind: null,
        itemDeclared: null,
        itemUnique: false,
        anchor: null,
        view: viewKey(place.regionKey),
        inDialog: place.inDialog,
        nth: null,
        count: null
      };
      if (credential) return record;
      const item = itemOf(element);
      record.context = contextWithin(element, item, view.labels);
      if (!item) return record;
      record.itemKind = itemKindOf(item);
      const label = labelOf(item, view.labels);
      if (label.declared && label.text) record.itemDeclared = label.text;
      record.anchor = ownLink(item, view);
      if (record.anchor === null && record.itemDeclared !== null) record.itemUnique = labelIsUnique(record.itemDeclared, view);
      const same = controlsWithin(item, view).filter((control) => control.role === role && control.name === name);
      const position = same.findIndex((control) => control.element === element);
      if (position >= 0) {
        record.nth = position + 1;
        record.count = same.length;
      }
      return record;
    }
    function itemKindOf(item) {
      return semantics.explicitRole(item) || semantics.tagOf(item);
    }
    function proveSame(record, view) {
      if (!record || record.credential || record.inDialog) return null;
      if (record.anchor === null || record.itemDeclared === null || record.itemKind === null || record.nth === null) return null;
      const holders = linkIndex(view)?.get(record.anchor);
      if (!holders || holders.size !== 1) return null;
      const [item] = holders;
      if (item === OUTSIDE_ROW || typeof item === "symbol" || itemKindOf(item) !== record.itemKind) return null;
      const row = item;
      const label = labelOf(row, view.labels);
      if (!label.declared || label.text !== record.itemDeclared) return null;
      const same = controlsWithin(row, view).filter((control) => control.role === record.role && control.name === record.name);
      if (same.length !== record.count) return null;
      const element = same[record.nth - 1].element;
      if (reverse.has(element) || semantics.credentialClass(element)) return null;
      const place = placeOf(element);
      return !place.inDialog && viewKey(place.regionKey) === record.view ? element : null;
    }
    function follow(locator, entry) {
      const view = observationView();
      const element = proveSame(entry.record, view);
      if (!element) return null;
      repoint(locator, entry, element);
      entry.record = identityOf(element, view, entry.record.role, entry.record.name);
      return element;
    }
    function readopt(element, view) {
      if (view.followed === void 0) {
        view.followed = /* @__PURE__ */ new Map();
        for (const [locator2, entry2] of locators) {
          if (!entry2.gone && entry2.element?.isConnected) continue;
          const proven = proveSame(entry2.record, view);
          if (proven && !view.followed.has(proven)) view.followed.set(proven, locator2);
        }
      }
      const locator = view.followed.get(element);
      const entry = locator ? locators.get(locator) : void 0;
      if (!entry || !entry.gone && entry.element?.isConnected) return void 0;
      repoint(locator, entry, element);
      return locator;
    }
    function recycled(entry) {
      const record = entry.record;
      if (!record || record.anchor === null && record.itemDeclared === null) return false;
      if (!entry.element) return true;
      const item = itemOf(entry.element);
      if (!item) return true;
      if (record.itemDeclared !== null) {
        const label = itemLabel(item);
        if (!label.declared || label.text !== record.itemDeclared) return true;
      }
      if (record.anchor !== null) {
        const base = documentBase();
        return !linksWithin(item, OWN_LINK_TRIES).some((link) => linkAddress(link, base) === record.anchor);
      }
      return false;
    }
    function matchesRecord(record, element, view) {
      if (record.credential) return false;
      const place = placeOf(element);
      if (place.inDialog !== record.inDialog || viewKey(place.regionKey) !== record.view) return false;
      const item = itemOf(element);
      if (contextWithin(element, item, view.labels) !== record.context) return false;
      if (record.anchor !== null) return item !== null && ownLink(item, view) === record.anchor;
      if (!item || record.itemDeclared === null || !record.itemUnique) return false;
      const label = labelOf(item, view.labels);
      return label.declared && label.text === record.itemDeclared && labelIsUnique(label.text, view);
    }
    function staleLookup(record) {
      const started = performance.now();
      const late = () => performance.now() - started > STALE_LOOKUP_MS;
      const view = observationView();
      const pool = semantics.candidates("controls");
      let truncated = pool.length > STALE_SCAN_MAX;
      const matches = [];
      for (const element of pool.slice(0, STALE_SCAN_MAX)) {
        if (late()) {
          truncated = true;
          break;
        }
        if (!element.isConnected || semantics.roleFor(element) !== record.role) continue;
        if (semantics.credentialClass(element) !== record.credential || semantics.accessibleName(element) !== record.name) continue;
        if (matches.length === STALE_MATCH_MAX) {
          truncated = true;
          break;
        }
        matches.push(element);
      }
      const described = [];
      const same = [];
      for (const element of matches) {
        if (late()) {
          truncated = true;
          break;
        }
        described.push(describeControl(element, view));
        same.push(matchesRecord(record, element, view));
      }
      const counted = matches.slice(0, described.length);
      annotateRepeats(described, counted);
      described.forEach((entry, index) => {
        if (entry.credential_class || entry.context) return;
        const context = contextOf(counted[index], view.labels);
        if (context && context !== entry.group) entry.context = context;
      });
      const order = counted.map((_, index) => index).sort((a, b) => Number(same[b]) - Number(same[a]) || a - b);
      return {
        matched: matches.length,
        same_count: same.filter(Boolean).length,
        truncated,
        candidates: order.slice(0, STALE_CANDIDATES_MAX).map((index) => ({
          target: { locator: locatorFor(counted[index], view, described[index].role, described[index].name), ...described[index] },
          same: same[index]
        }))
      };
    }
    world.onDispose(() => {
      locators.clear();
      liveCount = 0;
      goneCount = 0;
    });
    return Object.freeze({
      observationView,
      observation,
      describeControl,
      outwardValue,
      selectPlaceholder,
      selectChoiceList,
      selectChoices,
      choiceEntry,
      optionDisabled,
      controlGroup,
      annotateRepeats,
      releaseGoneLocators,
      resolve,
      heldElement,
      presentedElement,
      removedElementError,
      actionSubject
    });
  }

  // browser/page-runtime/src/widgets.ts
  var POPUP_OPEN_POLL_MS = 25;
  var POPUP_OPEN_TIMEOUT_MS = 300;
  var lastSelectedComboboxText = /* @__PURE__ */ new WeakMap();
  var lastSelectedComboboxValue = /* @__PURE__ */ new WeakMap();
  var lastBeforeComboboxText = /* @__PURE__ */ new WeakMap();
  function isVisibleInComposedTree(element, semantics) {
    if (!element.isConnected) return false;
    for (let node = element; node; node = semantics.composedParent(node)) {
      if (node.nodeType === 1 && !semantics.isComposedVisible(node)) {
        return false;
      }
    }
    return true;
  }
  function resolveControlledById(trigger, id) {
    const root = trigger.getRootNode?.();
    return root?.getElementById?.(id) ?? document.getElementById(id);
  }
  function collectOptionsFrom(container, seen, out, semantics) {
    if (!isVisibleInComposedTree(container, semantics)) return;
    for (const candidate of semantics.queryAll('[role="option"]', container, true)) {
      if (candidate instanceof HTMLElement && !seen.has(candidate) && isVisibleInComposedTree(candidate, semantics)) {
        seen.add(candidate);
        out.push(candidate);
      }
    }
  }
  function readOptionLabel(option, semantics) {
    return semantics.oneLine(
      semantics.accessibleName(option) || option.textContent || option.getAttribute("data-value") || ""
    );
  }
  function readOptionKeys(option, semantics) {
    const name = semantics.oneLine(semantics.accessibleName(option));
    const text = semantics.oneLine(option.textContent ?? "");
    const dataValue = String(option.getAttribute("data-value") ?? "");
    return [name, text, dataValue].filter((key) => key !== "");
  }
  function readTriggerValueText(trigger, semantics) {
    return semantics.oneLine(trigger.textContent ?? "") || semantics.oneLine(semantics.plainText(trigger, semantics.VALUE_MAX).text);
  }
  function clickElement(element) {
    if (typeof element.click === "function") {
      element.click();
    } else {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    }
  }
  function isComboboxWidget(element, semantics) {
    if (semantics.roleFor(element) !== "combobox") return false;
    return !(element instanceof HTMLSelectElement || element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || Boolean(element.isContentEditable));
  }
  function findPopupOptions(trigger, semantics) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    const idTokens = [trigger.getAttribute("aria-controls"), trigger.getAttribute("aria-owns")].filter((value) => Boolean(value)).flatMap((value) => value.trim().split(/\s+/)).filter(Boolean);
    for (const id of idTokens) {
      const controlled = resolveControlledById(trigger, id);
      if (controlled) collectOptionsFrom(controlled, seen, out, semantics);
    }
    if (trigger.getAttribute("aria-expanded") === "true") {
      for (const listbox of semantics.queryAll('[role="listbox"]', document)) {
        collectOptionsFrom(listbox, seen, out, semantics);
      }
    }
    return out;
  }
  function hasPopupCapability(trigger, semantics) {
    return findPopupOptions(trigger, semantics).length > 0 || trigger.getAttribute("aria-haspopup") !== null || trigger.getAttribute("aria-controls") !== null || trigger.getAttribute("aria-owns") !== null || trigger.getAttribute("aria-expanded") !== null;
  }
  function expectedFor(element) {
    return lastSelectedComboboxText.get(element);
  }
  function expectedValueFor(element) {
    return lastSelectedComboboxValue.get(element);
  }
  function beforeTextFor(element) {
    return lastBeforeComboboxText.get(element);
  }
  async function fillCombobox(trigger, value, matchEntries, deps, ctx) {
    const { semantics, fieldProblems } = deps;
    if (Array.isArray(value)) {
      throw new AssetError(ERROR_CODES.notFillable, "target is not fillable (takes one value, not a list)", {
        problems: [{ field: 0, problem: fieldProblems.multipleValues }]
      });
    }
    const beforeText = readTriggerValueText(trigger, semantics);
    let options = findPopupOptions(trigger, semantics);
    if (options.length === 0 && trigger.getAttribute("aria-expanded") !== "true") {
      trigger.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      clickElement(trigger);
      options = findPopupOptions(trigger, semantics);
      const deadline = performance.now() + POPUP_OPEN_TIMEOUT_MS;
      while (options.length === 0 && performance.now() < deadline) {
        if (ctx) semantics.throwIfCancelled(ctx);
        await semantics.sleep(Math.min(POPUP_OPEN_POLL_MS, Math.max(1, deadline - performance.now())));
        options = findPopupOptions(trigger, semantics);
      }
    }
    if (options.length === 0) {
      throw new AssetError(ERROR_CODES.notFillable, "target is not fillable", {
        problems: [{ field: 0, problem: fieldProblems.wrongTool, route: "widget" }]
      });
    }
    const entries = options.map((option) => ({
      option,
      keys: readOptionKeys(option, semantics)
    }));
    const { hits } = matchEntries(entries, String(value));
    if (hits.length === 0) {
      const available = options.slice(0, semantics.OPTIONS_MAX).map((opt) => shared.bounded(readOptionLabel(opt, semantics), semantics.OPTION_TEXT_MAX));
      const problem = {
        field: 0,
        problem: fieldProblems.optionMissing,
        options: available
      };
      if (options.length > semantics.OPTIONS_MAX) {
        problem.options_total = options.length;
      }
      throw new AssetError(ERROR_CODES.optionMissing, "select option not found", {
        problems: [problem]
      });
    }
    if (hits.length > 1) {
      const ambiguous = hits.slice(0, semantics.OPTIONS_MAX).map((hit) => shared.bounded(readOptionLabel(hit.option, semantics), semantics.OPTION_TEXT_MAX));
      throw new AssetError(ERROR_CODES.optionMissing, "select option not found (option is ambiguous)", {
        problems: [{ field: 0, problem: fieldProblems.optionAmbiguous, options: ambiguous }]
      });
    }
    const chosen = hits[0].option;
    if (semantics.isDisabled(chosen)) {
      throw new AssetError(ERROR_CODES.optionMissing, "select option not found (option is disabled)", {
        problems: [{ field: 0, problem: fieldProblems.optionDisabled }]
      });
    }
    const selectedLabel = readOptionLabel(chosen, semantics) || String(value);
    lastBeforeComboboxText.set(trigger, beforeText);
    lastSelectedComboboxText.set(trigger, selectedLabel);
    lastSelectedComboboxValue.set(trigger, String(value));
    chosen.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    clickElement(chosen);
  }

  // browser/page-runtime/src/forms.ts
  function createForms({ semantics, identity, FIELD_PROBLEMS: FIELD_PROBLEMS2, WRONG_TOOL_ROUTES: WRONG_TOOL_ROUTES2 }) {
    const OPTION_PROBLEMS = /* @__PURE__ */ new Set([FIELD_PROBLEMS2.optionMissing, FIELD_PROBLEMS2.optionAmbiguous, FIELD_PROBLEMS2.optionDisabled]);
    const OPTION_MESSAGE = "select option not found";
    const NOT_FILLABLE_MESSAGE = "target is not fillable";
    const PROBLEM_WORDS = Object.freeze({
      [FIELD_PROBLEMS2.optionAmbiguous]: "option is ambiguous",
      [FIELD_PROBLEMS2.optionDisabled]: "option is disabled",
      [FIELD_PROBLEMS2.multipleValues]: "takes one value, not a list",
      [FIELD_PROBLEMS2.notBoolean]: "takes true or false"
    });
    const TYPED_FORMATS = Object.freeze({
      date: "YYYY-MM-DD",
      time: "HH:MM",
      "datetime-local": "YYYY-MM-DDTHH:MM",
      month: "YYYY-MM",
      week: "YYYY-Www",
      number: "a number",
      range: "a number",
      color: "#rrggbb"
    });
    const TYPED_LIMIT_ATTRIBUTES = ["min", "max", "step"];
    const RANGE_DEFAULT_LIMITS = Object.freeze({ min: 0, max: 100, step: 1 });
    const RANGE_FREE_STEP = "any";
    const BUTTON_INPUT_TYPES = /* @__PURE__ */ new Set(["submit", "button", "reset", "image"]);
    const WIDGET_ROLES = /* @__PURE__ */ new Set(["combobox", "listbox"]);
    const MATCH_NORMALIZED = "normalized";
    const BOOLEAN_WORDS = /* @__PURE__ */ new Map([
      ["true", true],
      ["yes", true],
      ["on", true],
      ["1", true],
      ["checked", true],
      ["false", false],
      ["no", false],
      ["off", false],
      ["0", false],
      ["unchecked", false]
    ]);
    const CONTAINING_MAX = 8;
    const ECHOED_INPUT_TYPES = /* @__PURE__ */ new Set(["date", "time", "datetime-local", "month", "week", "number", "range", "color"]);
    const FORMATTING_CHARACTERS = /[\s()\-/]/g;
    const PROBLEM_DETAIL_MAX = 4096;
    const FILL_STABLE_MS = 750;
    const FILL_RECHECK_MS = 50;
    const FILL_RETAINED_STABLE_MS = 250;
    const FILL_RETAINED_POLL_MS = 25;
    const FILL_SETTLE_POLL_MS = 50;
    function setNativeValue(element, value) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (setter) setter.call(element, value);
      else element.value = value;
    }
    function setNativeChecked(element, value) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked")?.set;
      if (setter) setter.call(element, value);
      else element.checked = value;
    }
    function requireActionable(element, intent) {
      if (!element.isConnected) throw identity.removedElementError(element);
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (style.display === "none" || element.getAttribute("aria-hidden") === "true" || style.visibility === "hidden" || Number(style.opacity) === 0 || rect.width <= 0 || rect.height <= 0) {
        const reason = style.display === "none" ? "display:none" : element.getAttribute("aria-hidden") === "true" ? "aria-hidden" : style.visibility === "hidden" ? "visibility:hidden" : Number(style.opacity) === 0 ? "opacity:0" : "zero-size";
        throw new AssetError(ERROR_CODES.notVisible, `target is not visible for ${intent} (${reason})`);
      }
      if (semantics.isDisabled(element) || semantics.closestAcrossBoundaries(element, "[inert]")) {
        throw new AssetError(ERROR_CODES.disabled, `target is disabled for ${intent}`);
      }
      if (["fill", "type"].includes(intent) && (element.readOnly || element.getAttribute("aria-readonly") === "true")) {
        throw new AssetError(ERROR_CODES.readOnly, `target is read-only for ${intent}`);
      }
      return element;
    }
    function clearText(element, allowCredentials = false) {
      const result = typeText(element, "", true, allowCredentials);
      return { cleared: true, subject: result.subject };
    }
    function validateTextEditElement(element, allowCredentials = false) {
      if (!element) throw new AssetError(ERROR_CODES.noFocusedControl, "no editable control is focused");
      requireActionable(element, "type");
      if (semantics.credentialClass(element) && allowCredentials !== true) throw semantics.credentialAuthorizationError(element);
      if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element.isContentEditable)) {
        throw new AssetError(ERROR_CODES.notEditable, "target is not text-editable");
      }
      if (element instanceof HTMLInputElement && !semantics.TEXT_INPUT_TYPES.has(element.type)) {
        throw new AssetError(ERROR_CODES.notEditable, "target is not text-editable");
      }
    }
    function prepareBrowserText(element, allowCredentials, ctx) {
      validateTextEditElement(element, allowCredentials);
      const subject = identity.actionSubject(element, ctx);
      element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      element.focus({ preventScroll: true });
      verifyBrowserTextFocus(element, allowCredentials);
      return { subject };
    }
    function verifyBrowserTextFocus(element, allowCredentials = false) {
      validateTextEditElement(element, allowCredentials);
      if (semantics.deepestActiveElement() !== element) throw new AssetError(ERROR_CODES.focusLost, "target did not retain browser input focus");
      return { focused: true };
    }
    function prepareTextEdit(element, clearFirst, allowCredentials, ctx) {
      validateTextEditElement(element, allowCredentials);
      const subject = identity.actionSubject(element, ctx);
      element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      element.focus({ preventScroll: true });
      validateTextEditElement(element, allowCredentials);
      if (semantics.deepestActiveElement() !== element) throw new AssetError(ERROR_CODES.focusLost, "target did not retain input focus");
      if (clearFirst) {
        if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) element.select();
        else {
          const root = element.getRootNode();
          const selection = root.getSelection?.() ?? document.getSelection();
          if (!selection) throw new AssetError(ERROR_CODES.pageException, "editable target has no selection");
          const range = document.createRange();
          range.selectNodeContents(element);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
      validateTextEditElement(element, allowCredentials);
      if (semantics.deepestActiveElement() !== element) throw new AssetError(ERROR_CODES.focusLost, "target did not retain input focus");
      return { subject };
    }
    function typeText(element, text, clearFirst, allowCredentials, ctx) {
      const prepared = prepareTextEdit(element, clearFirst, allowCredentials, ctx);
      if (!text && !clearFirst) return { typed: true, subject: prepared.subject };
      if (!text && clearFirst && !(element.value ?? element.textContent)) return { typed: true, subject: prepared.subject };
      if (!document.execCommand(text ? "insertText" : "delete", false, text)) {
        throw new AssetError(ERROR_CODES.pageException, "browser could not type into editable target");
      }
      return { typed: true, subject: prepared.subject };
    }
    function normalizedChoice(value) {
      return semantics.oneLine(String(value).normalize("NFC")).toLowerCase();
    }
    function matchEntries(entries, value) {
      if (value === "") return { hits: [], tier: "exact" };
      const exact = entries.filter((entry) => entry.keys.includes(value));
      if (exact.length) return { hits: exact, tier: "exact" };
      const needle = normalizedChoice(value);
      if (!needle) return { hits: [], tier: MATCH_NORMALIZED };
      return { hits: entries.filter((entry) => entry.keys.some((key) => normalizedChoice(key) === needle)), tier: MATCH_NORMALIZED };
    }
    function booleanOf(value) {
      return typeof value === "boolean" ? value : BOOLEAN_WORDS.get(String(value).toLowerCase());
    }
    function isMultipleSelect(element) {
      return element instanceof HTMLSelectElement && (element.multiple === true || element.getAttribute("multiple") !== null);
    }
    function selectKeys(option) {
      const label = typeof option.label === "string" ? option.label : "";
      return [String(option.value ?? ""), String(option.text ?? ""), label].filter((key) => key !== "");
    }
    function optionsContaining(select, value) {
      const needle = normalizedChoice(value);
      if (!needle) return [];
      return identity.selectChoiceList(select).filter((choice) => !choice.disabled && normalizedChoice(choice.text).includes(needle)).slice(0, CONTAINING_MAX).map((choice) => shared.bounded(choice.text, semantics.OPTION_TEXT_MAX));
    }
    function selectProblem(select, kind, value, hits = []) {
      const problem = { problem: kind };
      if (semantics.credentialClass(select) || kind === FIELD_PROBLEMS2.optionDisabled) return problem;
      if (kind === FIELD_PROBLEMS2.optionAmbiguous) {
        const choices = identity.selectChoiceList(select);
        problem.options = hits.map((hit) => {
          const matched = choices.find((choice) => choice.option === hit.option);
          return identity.choiceEntry(matched, true);
        });
        return problem;
      }
      const listed = identity.selectChoices(select, "item");
      problem.options = listed.options;
      if (listed.optionsTotal) {
        problem.options_total = listed.optionsTotal;
        const containing = optionsContaining(select, value);
        if (containing.length) problem.containing = containing;
      }
      return problem;
    }
    function resolveOption(select, value) {
      const placeholder = identity.selectPlaceholder(select);
      if (value === "") {
        if (!placeholder) return { problem: selectProblem(select, FIELD_PROBLEMS2.optionMissing, value) };
        return identity.optionDisabled(placeholder) ? { problem: selectProblem(select, FIELD_PROBLEMS2.optionDisabled, value) } : { option: placeholder };
      }
      const entries = Array.from(select.options ?? []).filter((option) => option !== placeholder).map((option) => ({ option, keys: selectKeys(option) }));
      const { hits, tier } = matchEntries(entries, value);
      if (hits.length > 1) return { problem: selectProblem(select, FIELD_PROBLEMS2.optionAmbiguous, value, hits) };
      if (!hits.length) return { problem: selectProblem(select, FIELD_PROBLEMS2.optionMissing, value) };
      if (identity.optionDisabled(hits[0].option)) return { problem: selectProblem(select, FIELD_PROBLEMS2.optionDisabled, value) };
      return { option: hits[0].option, normalized: tier === MATCH_NORMALIZED };
    }
    function resolveSelect(select, value) {
      const multiple = isMultipleSelect(select);
      const listed = Array.isArray(value);
      const chosen = [];
      let normalized = false;
      const items = listed ? value : [value];
      for (const [index, item] of items.entries()) {
        const found = resolveOption(select, String(item));
        if (found.problem) return { problem: listed ? { ...found.problem, value_index: index } : found.problem };
        chosen.push(found.option);
        normalized = normalized || found.normalized === true;
      }
      const wanted = new Set(chosen);
      const placeholder = identity.selectPlaceholder(select);
      const cleared = chosen.length === 1 && chosen[0] === placeholder;
      const holds = () => {
        const held = Array.from(select.selectedOptions ?? []);
        return held.length === wanted.size && held.every((option) => wanted.has(option));
      };
      return {
        normalized,
        element: select,
        apply() {
          if (multiple) for (const option of Array.from(select.options)) option.selected = wanted.has(option);
          else chosen[0].selected = true;
        },
        holds,
        reading() {
          if (cleared && holds()) return "";
          const texts = Array.from(select.selectedOptions ?? []).map((option) => semantics.oneLine(option.text));
          return shared.bounded(texts.join(", "), semantics.VALUE_MAX);
        }
      };
    }
    function resolveCheckbox(box, value) {
      const wanted = booleanOf(value);
      if (wanted === void 0) return { problem: { problem: FIELD_PROBLEMS2.notBoolean } };
      return {
        normalized: false,
        element: box,
        apply() {
          setNativeChecked(box, wanted);
        },
        holds() {
          return box.checked === wanted;
        },
        reading() {
          return box.checked ? "checked" : "unchecked";
        }
      };
    }
    function radioGroup(radio) {
      const name = radio.getAttribute("name");
      if (!name) return [radio];
      const owner = radio.form ?? null;
      const root = radio.getRootNode();
      const members = Array.from(root.querySelectorAll?.("input") ?? []).filter((member) => semantics.inputType(member) === "radio" && member.getAttribute("name") === name && (member.form ?? null) === owner);
      return members.includes(radio) ? members : [radio, ...members];
    }
    function radioProblem(radio, members, kind, hits = []) {
      const problem = { problem: kind };
      if (semantics.credentialClass(radio) || kind === FIELD_PROBLEMS2.optionDisabled) return problem;
      const shown = (kind === FIELD_PROBLEMS2.optionAmbiguous ? hits.map((hit) => hit.element) : members).slice(0, semantics.OPTIONS_MAX);
      problem.options = shown.map((member) => identity.choiceEntry({ text: semantics.oneLine(semantics.accessibleName(member)), value: "", disabled: semantics.isDisabled(member) }, false));
      if (kind === FIELD_PROBLEMS2.optionMissing && members.length > semantics.OPTIONS_MAX) problem.options_total = members.length;
      const group = identity.controlGroup(radio);
      if (group) problem.group = group;
      return problem;
    }
    function resolveRadio(radio, value) {
      let target = radio;
      let wanted = typeof value === "boolean" ? value : true;
      let normalized = false;
      if (typeof value !== "boolean") {
        const members = radioGroup(radio);
        const labelled = members.map((member) => ({ element: member, keys: [semantics.oneLine(semantics.accessibleName(member))].filter(Boolean) }));
        const { hits, tier } = matchEntries(labelled, String(value));
        if (hits.length > 1) return { problem: radioProblem(radio, members, FIELD_PROBLEMS2.optionAmbiguous, hits) };
        if (hits.length === 1) {
          target = hits[0].element;
          normalized = tier === MATCH_NORMALIZED;
          if (semantics.isDisabled(target)) return { problem: radioProblem(radio, members, FIELD_PROBLEMS2.optionDisabled) };
        } else {
          wanted = booleanOf(value);
          if (wanted === void 0) return { problem: radioProblem(radio, members, FIELD_PROBLEMS2.optionMissing) };
        }
      }
      const finalWanted = Boolean(wanted);
      return {
        normalized,
        element: target,
        apply() {
          setNativeChecked(target, finalWanted);
        },
        holds() {
          return target.checked === finalWanted;
        },
        // What the addressed radio holds. A radio picked through a sibling's label is not the one
        // that changed, so its own reading never claims the sibling's label.
        reading() {
          return radio.checked ? "checked" : "unchecked";
        },
        // The sibling picked in the addressed radio's place and the group, once the page holds it.
        picked() {
          if (target === radio || !target.checked) return void 0;
          return { label: shared.bounded(semantics.oneLine(semantics.accessibleName(target)), semantics.OPTION_TEXT_MAX), group: identity.controlGroup(radio) };
        }
      };
    }
    function resolveChoice(element, value) {
      const kind = element instanceof HTMLSelectElement ? "select" : element instanceof HTMLInputElement && element.type === "checkbox" ? "checkbox" : element instanceof HTMLInputElement && element.type === "radio" ? "radio" : null;
      if (!kind) return null;
      if (Array.isArray(value) && !isMultipleSelect(element)) return { problem: { problem: FIELD_PROBLEMS2.multipleValues } };
      if (kind === "select") return resolveSelect(element, value);
      return kind === "checkbox" ? resolveCheckbox(element, value) : resolveRadio(element, value);
    }
    function wrongToolProblem(element) {
      const tag = semantics.tagOf(element);
      const type = semantics.inputType(element);
      const refused = (route) => ({ problem: FIELD_PROBLEMS2.wrongTool, route });
      if (tag === "input" && type === "file") return refused(WRONG_TOOL_ROUTES2.file);
      if (isComboboxWidget(element, semantics) && hasPopupCapability(element, semantics)) return null;
      const formControl = tag === "input" || tag === "textarea" || tag === "select" || element.isContentEditable;
      const role = semantics.explicitRole(element);
      if (!formControl && WIDGET_ROLES.has(role)) return refused(WRONG_TOOL_ROUTES2.widget);
      if (tag === "button" || tag === "input" && BUTTON_INPUT_TYPES.has(type)) return refused(WRONG_TOOL_ROUTES2.button);
      return null;
    }
    function rangeAttribute(element, name, fallback) {
      const declared = element.getAttribute(name);
      const number = declared === null || declared.trim() === "" ? Number.NaN : Number(declared);
      return Number.isFinite(number) ? number : fallback;
    }
    function rangeLimits(element) {
      const min = rangeAttribute(element, "min", RANGE_DEFAULT_LIMITS.min);
      const max = Math.max(min, rangeAttribute(element, "max", RANGE_DEFAULT_LIMITS.max));
      const limits = { min: String(min), max: String(max) };
      if (element.getAttribute("step")?.trim().toLowerCase() === RANGE_FREE_STEP) return limits;
      const declaredStep = rangeAttribute(element, "step", RANGE_DEFAULT_LIMITS.step);
      limits.step = String(declaredStep > 0 ? declaredStep : RANGE_DEFAULT_LIMITS.step);
      return limits;
    }
    function keptAsGiven(type, held, given) {
      if (type === "color") return held.toLowerCase() === given.toLowerCase();
      if (type === "range") return given.trim() !== "" && Number(held) === Number(given);
      return held === given;
    }
    function typedProblem(element, value) {
      const type = semantics.inputType(element);
      const expected = TYPED_FORMATS[type];
      if (!expected) return null;
      const given = String(value);
      const limits = {};
      const probe = document.createElement("input");
      probe.setAttribute("type", type);
      for (const attribute of TYPED_LIMIT_ATTRIBUTES) {
        const declared = element.getAttribute(attribute);
        if (declared === null || declared === "") continue;
        probe.setAttribute(attribute, declared);
        limits[attribute] = shared.bounded(semantics.oneLine(declared), semantics.LIMIT_MAX);
      }
      setNativeValue(probe, given);
      const outside = probe.validity?.rangeUnderflow === true || probe.validity?.rangeOverflow === true;
      if (keptAsGiven(type, String(probe.value), given) && !outside) return null;
      const problem = { problem: FIELD_PROBLEMS2.format, type, expected };
      const reported = type === "range" ? rangeLimits(element) : limits;
      if (Object.keys(reported).length) problem.limits = reported;
      return problem;
    }
    function checkFillElement(element, value, allowCredentials = false, beforeEdit = false) {
      const wrongTool = beforeEdit ? wrongToolProblem(element) : null;
      if (wrongTool) return { choice: null, problem: wrongTool };
      requireActionable(element, "fill");
      if (semantics.credentialClass(element) && allowCredentials !== true) throw semantics.credentialAuthorizationError(element);
      if (!(element instanceof HTMLSelectElement || element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element.isContentEditable || isComboboxWidget(element, semantics))) {
        throw new AssetError(ERROR_CODES.notFillable, NOT_FILLABLE_MESSAGE);
      }
      const resolved = resolveChoice(element, value);
      if (resolved && !("problem" in resolved) && resolved.element !== element) requireActionable(resolved.element, "fill");
      if (resolved) {
        return "problem" in resolved ? { choice: null, problem: resolved.problem } : { choice: resolved, problem: null };
      }
      if (Array.isArray(value)) return { choice: null, problem: { problem: FIELD_PROBLEMS2.multipleValues } };
      return { choice: null, problem: beforeEdit ? typedProblem(element, value) : null };
    }
    function listedOptionCount(options) {
      return options.reduce(
        (total, option) => total + (typeof option === "object" && option !== null && "options" in option ? listedOptionCount(option.options) : 1),
        0
      );
    }
    function boundedDetail(problems) {
      const detail = { problems: problems.map((problem) => ({ ...problem })) };
      const fits = () => JSON.stringify(detail).length <= PROBLEM_DETAIL_MAX;
      for (const key of ["options", "containing"]) {
        if (fits()) break;
        for (const problem of detail.problems) {
          if (key === "options" && problem.options?.length && problem.options_total === void 0) {
            problem.options_total = listedOptionCount(problem.options);
          }
          delete problem[key];
        }
      }
      return detail;
    }
    function fieldProblemsError(problems, withDetail) {
      const options = problems.every((problem) => OPTION_PROBLEMS.has(problem.problem));
      let message = options ? OPTION_MESSAGE : NOT_FILLABLE_MESSAGE;
      const words = problems.length > 1 ? `${problems.length} fields refused` : PROBLEM_WORDS[problems[0].problem];
      if (words) message += ` (${words})`;
      return new AssetError(options ? ERROR_CODES.optionMissing : ERROR_CODES.notFillable, message, withDetail ? boundedDetail(problems) : void 0);
    }
    function validateFillElement(element, value, allowCredentials = false) {
      const { choice, problem } = checkFillElement(element, value, allowCredentials, true);
      if (problem) throw fieldProblemsError([problem], false);
      return choice;
    }
    function inputSubject(field, ctx) {
      const element = identity.resolve(field.locator, ctx);
      if (field.credential_class !== void 0 && field.credential_class !== semantics.credentialClass(element)) {
        throw new AssetError(ERROR_CODES.staleLocator, "the approved field changed", { stale: "removed" });
      }
      return element;
    }
    function prepareFill(spec, ctx) {
      const elements = spec.fields.map((field) => inputSubject(field, ctx));
      const problems = [];
      elements.forEach((element, index) => {
        const { problem } = checkFillElement(element, spec.fields[index].value, spec.allow_credentials, true);
        if (problem) problems.push({ field: index, ...problem });
      });
      if (problems.length) throw fieldProblemsError(problems, true);
      let submitElement = null;
      if (spec.submit_locator) {
        submitElement = requireActionable(identity.resolve(spec.submit_locator, ctx), "activate");
        const owner = elements[0] ? semantics.formOwner(elements[0]) : null;
        if (!owner || semantics.formOwner(submitElement) !== owner) throw new AssetError(ERROR_CODES.submitOutsideForm, "submit control is not contained in the resolved form");
      }
      return { elements, submitElement, fieldKinds: elements.map((element) => isTextual(element) ? "browser_text" : "local") };
    }
    function fillControlValue(element) {
      if (element instanceof HTMLInputElement && ["checkbox", "radio"].includes(element.type)) return element.checked;
      if (isMultipleSelect(element)) return JSON.stringify(Array.from(element.selectedOptions ?? []).map((option) => option.value));
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return element.value;
      if (element.isContentEditable) return element.textContent ? element.innerText ?? element.textContent : "";
      return element.textContent ?? "";
    }
    function fillStateSignature(elements) {
      return JSON.stringify(elements.map((element) => fillControlValue(element)));
    }
    function expectedFillValue(element, value) {
      if (semantics.inputType(element) === "color") return String(value).toLowerCase();
      if (semantics.inputType(element) === "range" && String(value).trim() !== "" && Number.isFinite(Number(value))) return String(Number(value));
      return element instanceof HTMLTextAreaElement || element.isContentEditable ? String(value).replace(/\r\n?/g, "\n") : String(value);
    }
    function echoedControl(element) {
      if (element instanceof HTMLSelectElement || isComboboxWidget(element, semantics)) return true;
      return element instanceof HTMLInputElement && (element.type === "checkbox" || element.type === "radio" || ECHOED_INPUT_TYPES.has(element.type));
    }
    function foldedFormat(value) {
      return String(value).replace(FORMATTING_CHARACTERS, "").toLowerCase();
    }
    function comboboxObservedText(element) {
      const outward = identity.outwardValue(element)?.value;
      if (typeof outward === "string" && outward.trim()) return outward.trim();
      const raw = element.textContent?.trim();
      if (raw) return raw;
      return semantics.oneLine(semantics.plainText(element, semantics.VALUE_MAX).text);
    }
    function heldNow(element, choice) {
      if (semantics.credentialClass(element)) return void 0;
      if (choice) return choice.reading();
      if (isComboboxWidget(element, semantics)) {
        const observed = comboboxObservedText(element);
        const expected = expectedFor(element);
        if (observed && (!expected || normalizedChoice(observed) === normalizedChoice(expected))) {
          return shared.bounded(observed, semantics.VALUE_MAX);
        }
        if (expected) return shared.bounded(expected, semantics.VALUE_MAX);
        return observed ? shared.bounded(observed, semantics.VALUE_MAX) : void 0;
      }
      return identity.outwardValue(element)?.value;
    }
    function fillStanding(fields, allowCredentials = false) {
      return fields.map((field, index) => {
        const element = inputSubject(field);
        const { choice, problem } = checkFillElement(element, field.value, allowCredentials);
        if (problem) return { index, element, state: "changed", reacted: true };
        if (choice) return { index, element, choice, state: choice.holds() ? "held" : "changed" };
        if (isComboboxWidget(element, semantics)) {
          const observed = comboboxObservedText(element);
          const expected2 = expectedFor(element);
          const expectedValue = expectedValueFor(element);
          const before = beforeTextFor(element);
          const wanted = normalizedChoice(field.value);
          const matchesWanted = (candidate) => Boolean(candidate) && normalizedChoice(candidate) === wanted;
          const acceptedGiven = matchesWanted(expected2) || matchesWanted(expectedValue);
          const retained = matchesWanted(observed) || acceptedGiven && Boolean(expected2) && normalizedChoice(observed) === normalizedChoice(expected2) || acceptedGiven && (!observed || before !== void 0 && normalizedChoice(observed) === normalizedChoice(before));
          return { index, element, state: retained ? "held" : "changed" };
        }
        const held = fillControlValue(element);
        const expected = expectedFillValue(element, field.value);
        if (held === expected) return { index, element, state: "held" };
        const reformatted = !semantics.credentialClass(element) && !echoedControl(element) && typeof held === "string" && foldedFormat(held) === foldedFormat(expected);
        return { index, element, state: reformatted ? "reformatted" : "changed" };
      });
    }
    function fillEchoes(standing) {
      const echoes = [];
      for (const { index, element, choice, state } of standing) {
        if (semantics.credentialClass(element) || state === "held" && !echoedControl(element)) continue;
        const now = heldNow(element, choice);
        if (now === void 0) continue;
        const echo = { field: index, now };
        if (state === "reformatted") echo.tolerated = true;
        if (choice?.normalized) echo.matched = MATCH_NORMALIZED;
        const picked = choice?.picked?.();
        if (picked) {
          echo.picked = picked.label;
          if (picked.group) echo.group = picked.group;
        }
        echoes.push(echo);
      }
      return echoes;
    }
    function revertedError(standing) {
      const problems = standing.filter(({ state }) => state === "changed").map(({ index, element, choice, reacted }) => {
        const now = reacted ? void 0 : heldNow(element, choice);
        return now === void 0 ? { field: index, problem: FIELD_PROBLEMS2.reverted } : { field: index, problem: FIELD_PROBLEMS2.reverted, now };
      });
      return new AssetError(ERROR_CODES.notRetained, "target did not retain filled value", problems.length ? { problems } : void 0);
    }
    async function prepareStableFill(spec, ctx) {
      const entry = semantics.atEntry(ctx);
      if (spec.visual_settle === false) return prepareFill(spec, entry());
      const budget = spec.settle_ms ?? 0;
      if (budget <= 0) {
        prepareFill(spec, entry());
        await semantics.sleep(FILL_RECHECK_MS);
        semantics.throwIfCancelled(ctx);
        return prepareFill(spec, entry());
      }
      const started = performance.now();
      let stableSince = started;
      let signature = null;
      while (true) {
        semantics.throwIfCancelled(ctx);
        const prepared = prepareFill(spec, entry());
        const nextSignature = fillStateSignature(prepared.elements);
        const now = performance.now();
        if (nextSignature !== signature) {
          signature = nextSignature;
          stableSince = now;
        }
        const ready = document.readyState === "interactive" || document.readyState === "complete";
        if (ready && now - stableSince >= FILL_STABLE_MS) {
          return prepared;
        }
        if (now - started >= budget) {
          return prepareFill(spec, entry());
        }
        await semantics.sleep(Math.min(FILL_SETTLE_POLL_MS, budget - (now - started)));
      }
    }
    async function verifyFillRetained(spec, ctx) {
      const stableMs = spec.stable_ms ?? FILL_RETAINED_STABLE_MS;
      const pollMs = spec.poll_ms ?? FILL_RETAINED_POLL_MS;
      if (![stableMs, pollMs, spec.limit_ms].every((value) => Number.isFinite(value) && value >= 0)) {
        throw new AssetError(ERROR_CODES.invalidRequest, "fill verification requires a physical time budget");
      }
      const limit = performance.now() + spec.limit_ms;
      let stableSince = null;
      while (true) {
        semantics.throwIfCancelled(ctx);
        const now = performance.now();
        const standing = fillStanding(spec.fields, spec.allow_credentials);
        if (standing.every(({ state }) => state !== "changed")) {
          if (stableSince === null) stableSince = now;
          if (now - stableSince >= stableMs) return { retained: true, fields: fillEchoes(standing) };
        } else {
          stableSince = null;
        }
        if (now >= limit) throw revertedError(standing);
        await semantics.sleep(Math.max(1, Math.min(pollMs, limit - now)));
      }
    }
    function isTextual(element) {
      return element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement && semantics.TEXT_INPUT_TYPES.has(element.type) || element.isContentEditable;
    }
    async function fillLocalElement(element, value, allowCredentials = false, ctx) {
      if (isTextual(element)) throw new AssetError(ERROR_CODES.invalidRequest, "text target requires browser input");
      const choice = validateFillElement(element, value, allowCredentials);
      if (isComboboxWidget(element, semantics)) {
        await fillCombobox(element, value, matchEntries, { semantics, fieldProblems: FIELD_PROBLEMS2 }, ctx);
        return;
      }
      const changed = choice?.element ?? element;
      changed.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      changed.focus({ preventScroll: true });
      if (choice) choice.apply();
      else setNativeValue(element, String(value));
      changed.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      changed.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    }
    function decodeFile(file) {
      let binary;
      try {
        binary = atob(file.data);
      } catch {
        throw new AssetError(ERROR_CODES.payloadMismatch, "file payload is not valid base64");
      }
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      if (bytes.byteLength !== file.size) throw new AssetError(ERROR_CODES.payloadMismatch, "file payload size mismatch");
      return new File([bytes], file.name, { type: file.media_type });
    }
    function requireUploadTarget(element) {
      if (!element.isConnected) throw identity.removedElementError(element);
      if (!(element instanceof HTMLInputElement) || element.type !== "file") {
        throw new AssetError(ERROR_CODES.notFileInput, "target is not a file input");
      }
      if (semantics.isDisabled(element) || semantics.closestAcrossBoundaries(element, "[inert]")) {
        throw new AssetError(ERROR_CODES.disabled, "target is disabled for upload");
      }
      return element;
    }
    function uploadFiles(element, files) {
      const input = requireUploadTarget(element);
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(decodeFile(file));
      input.files = transfer.files;
      input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      return { uploaded_count: transfer.files.length, uploaded_bytes: files.reduce((sum, file) => sum + file.size, 0) };
    }
    return Object.freeze({
      clearText,
      prepareBrowserText,
      verifyBrowserTextFocus,
      typeText,
      inputSubject,
      validateFillElement,
      prepareFill,
      prepareStableFill,
      verifyFillRetained,
      isTextual,
      fillLocalElement,
      requireActionable,
      decodeFile,
      requireUploadTarget,
      uploadFiles
    });
  }

  // browser/page-runtime/src/content.ts
  var AREA_WORDS = Object.freeze(["header", "nav", "aside", "footer", "dialog", "search"]);
  var FIELD_PROBLEMS = Object.freeze({
    optionMissing: "option_missing",
    optionAmbiguous: "option_ambiguous",
    optionDisabled: "option_disabled",
    multipleValues: "multiple_values",
    notBoolean: "not_boolean",
    format: "format",
    wrongTool: "wrong_tool",
    reverted: "reverted"
  });
  var LEFT_OUT = Object.freeze({
    hidden: "hidden",
    chrome: "chrome",
    aside: "aside",
    content: "content",
    behindDialog: "behind_dialog"
  });
  var WRONG_TOOL_ROUTES = Object.freeze({
    file: "file",
    button: "button",
    widget: "widget"
  });
  function createContent(world) {
    const { IS_TOP } = world;
    const sensor = createSensor(world);
    const presentation = createPresentation(world);
    let identity;
    const semantics = createSemantics({ areaWords: AREA_WORDS, getIdentity: () => identity });
    identity = createIdentity(world, semantics);
    const forms = createForms({ semantics, identity, FIELD_PROBLEMS, WRONG_TOOL_ROUTES });
    const TIERS_KEPT_FIRST = Object.freeze([LEFT_OUT.content, LEFT_OUT.aside, LEFT_OUT.chrome, LEFT_OUT.hidden]);
    const CHROME_AREAS = /* @__PURE__ */ new Set(["header", "nav", "footer"]);
    function sliceCodePoints(text, offset, maxChars) {
      const source = String(text ?? "");
      const start = Math.max(0, Number.isFinite(offset) ? Math.trunc(offset) : 0);
      const limit = Math.max(0, Number.isFinite(maxChars) ? Math.trunc(maxChars) : 0);
      const chars = Array.from(source);
      const total = chars.length;
      return {
        text: chars.slice(start, start + limit).join(""),
        truncated: start + limit < total,
        total_chars: total
      };
    }
    function readTarget(element, maxChars, offset = 0) {
      const read = semantics.composedVisibleText(element, Number.MAX_SAFE_INTEGER);
      const line = semantics.tagOf(element) === "select" ? identity.outwardValue(element, { listing: "read" })?.line : "";
      const text = line ? read.text ? `${read.text}
${line}` : line : read.text;
      return sliceCodePoints(text, offset, maxChars);
    }
    function extractArticle(maxChars, offset = 0) {
      const candidates = semantics.queryAll("article, main, [role='main'], [itemprop='articleBody']");
      for (const element of candidates) {
        const result = semantics.composedVisibleText(element, Number.MAX_SAFE_INTEGER);
        if (shared.characters(result.text) >= 80) {
          return { ...sliceCodePoints(result.text, offset, maxChars), article_found: true };
        }
      }
      return { text: "", truncated: false, total_chars: 0, article_found: false };
    }
    function inspectTree(rootElement, maxDepth, maximum) {
      const controlRoles = ["button", "link", "textbox", "searchbox", "checkbox", "radio", "combobox", "listbox", "tab", "menuitem", "option", "slider", "spinbutton"];
      let count = 0;
      let visits = 0;
      let visitLimitHit = false;
      function build(element, depth, isRoot) {
        count += 1;
        visits += 1;
        const role = semantics.roleFor(element);
        const kind = controlRoles.includes(role) ? "control" : /^h[1-6]$/.test(element.tagName.toLowerCase()) ? "heading" : "container";
        const label = kind === "container" ? semantics.declaredName(element) ?? "" : semantics.accessibleName(element);
        const node = { kind, label: shared.bounded(label, 120), children: [] };
        let explored = true;
        for (const child of semantics.composedChildren(element)) {
          if (child.nodeType !== 1 || !semantics.isComposedVisible(child)) continue;
          if (visits >= semantics.DOCUMENT_TREE_VISIT_LIMIT) {
            visitLimitHit = true;
            explored = false;
            break;
          }
          if (depth >= maxDepth || count >= maximum) {
            explored = false;
            break;
          }
          const built = build(child, depth + 1, false);
          if (built) node.children.push(built);
        }
        if (!isRoot && explored && kind === "container" && node.label === "" && node.children.length === 0) {
          count -= 1;
          return null;
        }
        return node;
      }
      const tree = build(rootElement, 1, true);
      return { tree, nodes: count, truncated: count >= maximum || visitLimitHit };
    }
    function tierOf(element, view) {
      if (!semantics.isComposedVisible(element)) return LEFT_OUT.hidden;
      const area = semantics.pageArea(element, view);
      if (area && CHROME_AREAS.has(area)) return LEFT_OUT.chrome;
      return area === "aside" ? LEFT_OUT.aside : LEFT_OUT.content;
    }
    function cutByTier(pool, maximum, view) {
      const counts = {};
      if (pool.length <= maximum) return { kept: pool, counts };
      const tiers = pool.map((element) => tierOf(element, view));
      const keep = /* @__PURE__ */ new Set();
      let room = maximum;
      for (const tier of TIERS_KEPT_FIRST) {
        tiers.forEach((own, index) => {
          if (own !== tier) return;
          if (room > 0) {
            keep.add(index);
            room -= 1;
          } else {
            counts[tier] = (counts[tier] ?? 0) + 1;
          }
        });
      }
      return { kept: pool.filter((_, index) => keep.has(index)), counts };
    }
    function isOpenModal(dialog) {
      if (dialog.open !== true) return false;
      try {
        return dialog.matches(":modal");
      } catch {
        return false;
      }
    }
    function inertGate() {
      return { modals: semantics.queryAll("dialog").filter(isOpenModal), inert: semantics.queryAll("[inert]").length > 0 };
    }
    function isBehindDialog(element, gate) {
      if (!semantics.isActionableElement(element)) return false;
      if (gate.inert && semantics.closestAcrossBoundaries(element, "[inert]")) return true;
      return gate.modals.length > 0 && !gate.modals.some((modal) => semantics.composedContains(modal, element));
    }
    function inspect(kind, maximum, scopeRoot = null) {
      const view = identity.observationView();
      const gate = inertGate();
      const pool = [];
      let behind = 0;
      for (const element of semantics.candidates(kind, scopeRoot)) {
        if (!element.isConnected) continue;
        if (isBehindDialog(element, gate)) behind += 1;
        else pool.push(element);
      }
      const { kept, counts } = cutByTier(pool, maximum, view);
      const truncated = Object.keys(counts).length > 0;
      if (behind) counts[LEFT_OUT.behindDialog] = behind;
      return {
        targets: identity.annotateRepeats(kept.map((element) => identity.observation(element, view)), kept),
        truncated,
        forms: semantics.formCount(view),
        left_out: counts,
        modal_open: gate.modals.length > 0
      };
    }
    function optionTexts(element) {
      if (semantics.tagOf(element) !== "select" || semantics.credentialClass(element)) return "";
      return Array.from(element.options ?? []).map((option) => semantics.oneLine(option.text)).join(" ");
    }
    function findTargets(text, kind, maximum, scopeRoot = null) {
      const needle = text.toLocaleLowerCase();
      const root = scopeRoot ?? document;
      const pool = kind === "control" ? semantics.candidates("controls", scopeRoot) : semantics.queryAll(semantics.TEXT_FIND_SELECTOR, root, Boolean(scopeRoot)).filter((element) => !semantics.isHiddenInput(element));
      const hits = [];
      for (const element of pool.slice(0, 3e3)) {
        const haystack = `${semantics.accessibleName(element)} ${semantics.plainText(element, 2e3).text} ${optionTexts(element)}`.toLocaleLowerCase();
        const isControl = semantics.isActionableElement(element);
        if (haystack.includes(needle) && (kind !== "control" || isControl) && (kind !== "text" || !isControl)) {
          hits.push({ element, isControl });
        }
      }
      const hitElements = new Set(hits.map((hit) => hit.element));
      const containers = /* @__PURE__ */ new Set();
      for (const hit of hits) {
        for (let node = semantics.composedParent(hit.element); node; node = semantics.composedParent(node)) {
          if (hitElements.has(node)) containers.add(node);
        }
      }
      const kept = hits.filter((hit) => hit.isControl || !containers.has(hit.element));
      const view = identity.observationView();
      const cut = cutByTier(kept.map((hit) => hit.element), maximum, view);
      return {
        targets: identity.annotateRepeats(cut.kept.map((element) => identity.observation(element, view)), cut.kept),
        truncated: Object.keys(cut.counts).length > 0 || pool.length > 3e3,
        forms: semantics.formCount(view),
        left_out: cut.counts
      };
    }
    function matchesSemanticSelector(element, message) {
      const needle = String(message.name ?? "").trim().toLocaleLowerCase();
      if (!needle) return false;
      const name = semantics.accessibleName(element).toLocaleLowerCase();
      const hit = message.exact ? name === needle : name.includes(needle);
      if (!hit) return false;
      if (message.role && semantics.roleFor(element) !== message.role) return false;
      if (message.form_scope) {
        const labels = element.labels;
        const labeledInForm = Array.from(labels ?? []).some((label) => Boolean(semantics.formOwner(label) || label.closest?.("form")));
        if (!semantics.formOwner(element) && !labeledInForm) return false;
      }
      return true;
    }
    function querySemanticTargets(message) {
      const maximum = message.max_results ?? 0;
      const matches = [];
      const pool = semantics.candidates("controls");
      const view = identity.observationView();
      for (const element of pool.slice(0, 3e3)) {
        if (!element.isConnected) continue;
        if (matchesSemanticSelector(element, message)) {
          matches.push(element);
          if (matches.length > maximum) break;
        }
      }
      const kept = matches.slice(0, maximum);
      return {
        targets: identity.annotateRepeats(kept.map((element) => identity.observation(element, view)), kept),
        truncated: matches.length > maximum || pool.length > 3e3,
        forms: semantics.formCount(view)
      };
    }
    async function observe(message, ctx) {
      const started = performance.now();
      const timeoutMs = message.timeout_ms ?? 0;
      const deadline = started + timeoutMs;
      const needle = typeof message.value === "string" ? shared.normalizeNeedle(message.value) : "";
      const pageHasText = (value) => semantics.plainText(document.body || document.documentElement, Number.MAX_SAFE_INTEGER).text.includes(value);
      const readiness = () => document.readyState === "complete" ? "complete" : "interactive";
      const elapsed = () => Math.round(performance.now() - started);
      const unmet = (readyState) => {
        if (message.until_satisfied === true) throw new AssetError(ERROR_CODES.unsatisfied, "condition was not satisfied before the timeout");
        return { satisfied: false, elapsed_ms: elapsed(), readiness: readyState };
      };
      const settleOptions = (budgetMs) => ({
        document,
        timeout_ms: budgetMs,
        now: () => performance.now(),
        cancelled: () => ctx.signal.cancelled
      });
      if (message.condition === "visual_settle") {
        const targetElement = message.locator ? identity.resolve(message.locator, ctx) : document;
        const visual = await sensor.settleVisual(targetElement, settleOptions(timeoutMs));
        if (!visual.settled) return unmet(readiness());
        return { satisfied: true, elapsed_ms: elapsed(), readiness: readiness() };
      }
      while (true) {
        semantics.throwIfCancelled(ctx);
        let satisfied = false;
        if (message.condition === "load_ready") satisfied = document.readyState === "interactive" || document.readyState === "complete";
        if (message.condition === "url_contains") satisfied = location.href.includes(message.value ?? "");
        if (message.condition === "text_present") satisfied = pageHasText(needle);
        if (message.condition === "text_absent") satisfied = !pageHasText(needle);
        if (message.condition === "target_present") satisfied = Boolean(message.locator && identity.heldElement(message.locator)?.isConnected);
        if (message.condition === "target_absent") satisfied = !(message.locator && identity.heldElement(message.locator)?.isConnected);
        if (satisfied) {
          if (message.visual_settle === true) {
            const targetElement = message.locator ? identity.heldElement(message.locator) : document;
            const visual = await sensor.settleVisual(targetElement, settleOptions(Math.max(0, deadline - performance.now())));
            if (!visual.settled) return unmet(readiness());
          }
          return { satisfied: true, elapsed_ms: elapsed(), readiness: readiness() };
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) break;
        await semantics.sleep(Math.min(semantics.OBSERVE_POLL_MS, remaining));
      }
      return unmet(document.readyState === "complete" ? "complete" : document.readyState === "interactive" ? "interactive" : "loading");
    }
    function verifyApprovedFocus(message, element) {
      if (message.locator && (!element || identity.heldElement(message.locator) !== element || !semantics.credentialClass(element))) {
        throw new AssetError(ERROR_CODES.focusLost, "the approved credential control lost focus");
      }
    }
    function requireOwner(ctx) {
      if (!ctx.owner) throw new AssetError(ERROR_CODES.invalidRequest, "owner call requires an owner element");
      return ctx.owner;
    }
    function applyAmbient(local) {
      presentation.setHidden(local.hidden);
      if (!IS_TOP) return;
      presentation.setManaged(local.managed);
      presentation.setRecording(local.recording);
      presentation.setRuntimeState(local.runtime);
    }
    function renderPresentation(signal, preferences) {
      if (!IS_TOP && !signal?.locator) return false;
      let rectangle = null;
      if (signal.locator) {
        const element = identity.presentedElement(signal.locator);
        const box = element ? semantics.viewportRectangle(element) : null;
        rectangle = box && box.width > 0 && box.height > 0 ? box : null;
        if (!rectangle) return false;
      }
      return presentation.render(signal, preferences, rectangle);
    }
    function sampled(message, ctx, extract, isSatisfied) {
      if (message.visual_settle === false) return extract();
      return sensor.settle(extract, isSatisfied, {
        maxWaitMs: message.settle_ms,
        cancelled: () => ctx.signal.cancelled
      });
    }
    const HANDLERS = Object.freeze({
      // Resolve and scroll inside the owning document, then return the exact live geometry. The
      // extension performs the click through Chromium's trusted pointer path. Page-generated clicks
      // can take a different framework path and have erased otherwise valid controlled-form edits.
      activate(message, ctx) {
        const element = forms.requireActionable(identity.resolve(message.locator, ctx), "activate");
        const subject = identity.actionSubject(element, ctx);
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        forms.requireActionable(element, "activate");
        return { activated: true, subject, rectangle: semantics.viewportRectangle(element) };
      },
      // Form submission follows the same rule as activation: the submit click is the dispatch
      // tail, and a handler that opens a page-blocking dialog would freeze this thread mid-click.
      submit_fill(message) {
        const { submitElement } = forms.prepareFill({
          fields: message.fields ?? [],
          allow_credentials: message.allow_credentials,
          submit_locator: message.submit_locator
        });
        if (!submitElement) throw new AssetError(ERROR_CODES.invalidRequest, "submit control is required");
        setTimeout(() => submitElement.click(), 0);
        return { submitted: true };
      },
      async prepare_fill(message, ctx) {
        const prepared = await forms.prepareStableFill({
          fields: message.fields ?? [],
          allow_credentials: message.allow_credentials,
          submit_locator: message.submit_locator,
          settle_ms: message.settle_ms,
          visual_settle: message.visual_settle
        }, ctx);
        return { prepared: true, field_kinds: prepared.fieldKinds };
      },
      verify_fill_retained(message, ctx) {
        return forms.verifyFillRetained({
          fields: message.fields ?? [],
          allow_credentials: message.allow_credentials,
          stable_ms: message.stable_ms,
          poll_ms: message.poll_ms,
          limit_ms: message.limit_ms
        }, ctx);
      },
      // Focus the exact text control for the browser's trusted input and prove it kept focus. The
      // value is typed by the extension afterwards, never by this call.
      focus_text_field(message, ctx) {
        const field = message.field;
        const element = forms.inputSubject(field);
        forms.validateFillElement(element, field.value, message.allow_credentials);
        if (!forms.isTextual(element)) throw new AssetError(ERROR_CODES.notEditable, "target does not use browser text input");
        const { subject } = forms.prepareBrowserText(element, message.allow_credentials, ctx);
        return { focused: true, subject };
      },
      async fill_local(message, ctx) {
        const field = message.field;
        const element = forms.inputSubject(field);
        await forms.fillLocalElement(element, field.value, message.allow_credentials, ctx);
        return { filled: true };
      },
      async read_text(message, ctx) {
        const entry = semantics.atEntry(ctx);
        const offset = Number.isFinite(message.offset) && (message.offset ?? 0) > 0 ? Math.trunc(message.offset) : 0;
        const maxChars = message.max_chars ?? 0;
        const extract = () => message.locator ? readTarget(identity.resolve(message.locator, entry()), maxChars, offset) : message.mode === "article" ? extractArticle(maxChars, offset) : sliceCodePoints(semantics.composedVisibleText(document.body || document.documentElement, Number.MAX_SAFE_INTEGER).text, offset, maxChars);
        const result = await sampled(
          message,
          ctx,
          extract,
          (res) => Boolean(res?.text && res.text.trim().length > 0 || offset > 0 && (res?.total_chars ?? 0) > 0)
        );
        return { ...result, title: shared.bounded(document.title, 500), url: location.href };
      },
      inspect_tree(message, ctx) {
        const root = message.locator ? identity.resolve(message.locator, ctx) : document.body || document.documentElement;
        const extract = () => inspectTree(root, message.max_depth ?? 6, message.max_nodes ?? 0);
        return sampled(message, ctx, extract, (res) => Boolean(res?.tree && Array.isArray(res.tree.children) && res.tree.children.length > 0));
      },
      inspect(message, ctx) {
        identity.releaseGoneLocators();
        const entry = semantics.atEntry(ctx);
        const extract = () => {
          const scopeRoot = message.locator ? identity.resolve(message.locator, entry()) : null;
          return inspect(message.inspect_kind, message.max_items ?? 0, scopeRoot);
        };
        return sampled(message, ctx, extract, (res) => res.targets.length > 0);
      },
      find(message, ctx) {
        identity.releaseGoneLocators();
        const entry = semantics.atEntry(ctx);
        const extract = () => {
          const scopeRoot = message.locator ? identity.resolve(message.locator, entry()) : null;
          return findTargets(message.text ?? "", message.find_kind, message.max_results ?? 0, scopeRoot);
        };
        return sampled(message, ctx, extract, (res) => res.targets.length > 0);
      },
      describe(message, ctx) {
        identity.releaseGoneLocators();
        const view = identity.observationView();
        return { targets: (message.locators ?? []).map((locator) => identity.observation(identity.resolve(locator, ctx), view)) };
      },
      query_semantic(message, ctx) {
        identity.releaseGoneLocators();
        const extract = () => querySemanticTargets(message);
        return sampled(message, ctx, extract, (res) => res.targets.length > 0);
      },
      describe_focused() {
        return { targets: [identity.observation(semantics.focusedControl())] };
      },
      verify_focused_text(message) {
        if (!document.hasFocus()) throw new AssetError(ERROR_CODES.noFocusedControl, "no editable control is focused");
        const element = semantics.deepestActiveElement();
        verifyApprovedFocus(message, element);
        return forms.verifyBrowserTextFocus(element, message.allow_credentials);
      },
      clear_focused(message) {
        const element = semantics.focusedControl();
        verifyApprovedFocus(message, element);
        return forms.clearText(element, message.allow_credentials);
      },
      type_text(message, ctx) {
        const element = forms.inputSubject(message.allow_credentials ? { locator: message.locator, credential_class: true } : { locator: message.locator }, ctx);
        return forms.typeText(element, message.text ?? "", Boolean(message.clear_first), message.allow_credentials, ctx);
      },
      drop_files(message) {
        const dropTarget = semantics.deepestElementFromPoint(document, message.x, message.y);
        if (!dropTarget) throw new AssetError(ERROR_CODES.noSubject, "no element is at the drop point");
        const files = message.files ?? [];
        const transfer = new DataTransfer();
        for (const file of files) transfer.items.add(forms.decodeFile(file));
        dropTarget.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, composed: true, dataTransfer: transfer }));
        return { uploaded_count: files.length, uploaded_bytes: files.reduce((sum, file) => sum + file.size, 0) };
      },
      box(message, ctx) {
        const element = forms.requireActionable(identity.resolve(message.locator, ctx), "box");
        return { rectangle: semantics.viewportRectangle(element), subject: identity.actionSubject(element, ctx) };
      },
      scroll_offset() {
        return { x: scrollX, y: scrollY };
      },
      focus(message, ctx) {
        const element = forms.requireActionable(identity.resolve(message.locator, ctx), "focus");
        const subject = identity.actionSubject(element, ctx);
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        element.focus({ preventScroll: true });
        return { focused: true, subject };
      },
      scroll(message, ctx) {
        let subject = null;
        if (message.locator) {
          const element = forms.requireActionable(identity.resolve(message.locator, ctx), "scroll");
          subject = identity.actionSubject(element, ctx);
          element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
          return { x: scrollX, y: scrollY, subject };
        }
        return semantics.pageScroll(message.direction, message.amount);
      },
      scroll_point(message) {
        const margin = 24;
        const msgX = message.x;
        const msgY = message.y;
        if (msgX < scrollX + margin || msgX > scrollX + innerWidth - margin || msgY < scrollY + margin || msgY > scrollY + innerHeight - margin) {
          scrollTo({ left: Math.max(0, msgX - innerWidth / 2), top: Math.max(0, msgY - innerHeight / 2), behavior: "instant" });
        }
        const x = msgX - scrollX;
        const y = msgY - scrollY;
        return { x, y, subject: semantics.subjectAtViewportPoint(x, y) };
      },
      viewport_point(message) {
        const x = message.x - scrollX;
        const y = message.y - scrollY;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) throw new AssetError(ERROR_CODES.outsideViewport, "drag point is outside the current viewport");
        return { x, y, subject: semantics.subjectAtViewportPoint(x, y) };
      },
      // The routing half of pointer translation: what lies under a point in this document. An
      // embed is reported without a subject, because the caller descends into it.
      hit_point(message) {
        const x = message.x - (message.page === true ? scrollX : 0);
        const y = message.y - (message.page === true ? scrollY : 0);
        const hit = semantics.deepestElementFromPoint(document, x, y);
        if (!hit) throw new AssetError(ERROR_CODES.noSubject, "point has no current document subject");
        const embed = semantics.isEmbed(hit);
        return { x, y, embed, subject: embed ? null : identity.actionSubject(semantics.closestAcrossBoundaries(hit, semantics.ACTIONABLE_SELECTOR) || hit) };
      },
      // The parent-side half of pointer translation (ADR-0138): where the owner iframe's content
      // box sits in this document's viewport. Scroll the owner into view first when offscreen.
      owner_box(_message, ctx) {
        const owner = requireOwner(ctx);
        const rect = owner.getBoundingClientRect();
        const right = rect.right ?? rect.left + rect.width;
        const bottom = rect.bottom ?? rect.top + rect.height;
        if (bottom <= 0 || rect.top >= innerHeight || right <= 0 || rect.left >= innerWidth) {
          owner.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        }
        return semantics.contentBox(owner);
      },
      owner_probe(message, ctx) {
        const owner = requireOwner(ctx);
        const { left, top } = semantics.contentBox(owner);
        return { hit: semantics.deepestElementFromPoint(document, message.x, message.y) === owner, left, top };
      },
      focus_probe() {
        return { focused: semantics.documentHasPageFocus() };
      },
      require_focused() {
        if (!semantics.documentHasPageFocus()) throw new AssetError(ERROR_CODES.focusLost, "browser focus is not in this document");
        return { focused: true };
      },
      hover(message, ctx) {
        const element = forms.requireActionable(identity.resolve(message.locator, ctx), "hover");
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        return { rectangle: semantics.viewportRectangle(element), subject: identity.actionSubject(element, ctx) };
      },
      upload_files(message, ctx) {
        const element = identity.resolve(message.locator, ctx);
        const subject = identity.actionSubject(element, ctx);
        return { ...forms.uploadFiles(element, message.files ?? []), subject };
      },
      // A recording export: the bytes arrive as the call's attachment, never in the message.
      attach_file(message, ctx) {
        const attachment = ctx.attachment;
        if (!attachment) throw new AssetError(ERROR_CODES.invalidRequest, "attach_file requires an attachment");
        const element = identity.resolve(message.locator, ctx);
        const subject = identity.actionSubject(element, ctx);
        const file = { name: message.file_name, media_type: attachment.media_type, data: attachment.data, size: attachment.size };
        return { ...forms.uploadFiles(element, [file]), subject };
      },
      observe(message, ctx) {
        return observe(message, ctx);
      }
    });
    async function dispatch(message, ctx) {
      const handler = Object.hasOwn(HANDLERS, message.kind) ? HANDLERS[message.kind] : null;
      if (!handler) throw new AssetError(ERROR_CODES.unknownKind, "unknown content primitive");
      return handler(message, ctx);
    }
    return { dispatch, applyAmbient, renderPresentation };
  }

  // browser/page-runtime/src/world.ts
  function installGhostlightWorld(ID) {
    const previous = globalThis.__ghostlightRuntime;
    if (previous?.id === ID) return;
    try {
      previous?.dispose();
    } catch {
    }
    const IS_TOP = window.self === window.top;
    const EPOCH = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");
    const disposers = [];
    const tokens = /* @__PURE__ */ new Map();
    const world = Object.freeze({ IS_TOP, EPOCH, onDispose: (fn) => disposers.push(fn) });
    const { dispatch, applyAmbient, renderPresentation } = createContent(world);
    const failure = (e) => {
      const err = e;
      const known = typeof err?.code === "string" && Object.values(ERROR_CODES).includes(err.code);
      const error = {
        code: known ? err.code : ERROR_CODES.pageException,
        message: shared.bounded(err?.message ?? e, 500)
      };
      if (e instanceof AssetError && e.detail !== void 0) error.detail = e.detail;
      return { ok: false, error };
    };
    globalThis.__ghostlightRuntime = Object.freeze({
      id: ID,
      async call(message, { local, token, attachment, owner } = {}) {
        const msg = message;
        if (typeof msg?.kind !== "string") return failure(new AssetError(ERROR_CODES.invalidRequest, "world call requires a kind"));
        const signal = { cancelled: false };
        const rebound = [];
        if (token) tokens.set(token, signal);
        try {
          if (local) applyAmbient(local);
          const value = await dispatch(msg, { signal, attachment, owner, rebound }) ?? null;
          return rebound.length ? { ok: true, value, rebound } : { ok: true, value };
        } catch (e) {
          return failure(e);
        } finally {
          if (token) tokens.delete(token);
        }
      },
      cancel(token) {
        const s = tokens.get(token);
        if (s) s.cancelled = true;
        return Boolean(s);
      },
      ambient(local) {
        applyAmbient(local);
        return true;
      },
      present(signal, local) {
        return renderPresentation(signal, local?.preferences ?? {});
      },
      dispose() {
        for (const s of tokens.values()) s.cancelled = true;
        tokens.clear();
        for (const fn of disposers.splice(0).reverse()) {
          try {
            fn();
          } catch {
          }
        }
        if (globalThis.__ghostlightRuntime?.id === ID) delete globalThis.__ghostlightRuntime;
      }
    });
  }
  installGhostlightWorld(__ghostlightAssetId);
})();
