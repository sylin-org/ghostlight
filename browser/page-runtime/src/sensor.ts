// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- load-sensitive settle sensor for page operations.
//
// A wait ends when its sample is stable, its ceiling passes, the caller cancels it, or the
// runtime is disposed. Cancelling and disposing reject with the `cancelled` asset error and leave
// no timer, observer or animation-frame loop behind.

import { AssetError, ERROR_CODES } from "./errors";
import type { WorldEnv } from "./shared";

export interface SettleOptions {
  cancelled?: () => boolean;
  maxWaitMs?: number;
  quietMs?: number;
  document?: Document | null;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  MutationObserver?: typeof MutationObserver | null;
}

export interface SettleVisualOptions {
  cancelled?: () => boolean;
  maxWaitMs?: number;
  timeout_ms?: number;
  quietMs?: number;
  document?: Document | null;
  now?: () => number;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  requestAnimationFrame?: typeof requestAnimationFrame;
  cancelAnimationFrame?: typeof cancelAnimationFrame;
}

export interface SettleVisualResult {
  settled: boolean;
  elapsed_ms: number;
}

export interface Sensor {
  settle<T>(sample: () => T, isSatisfied: (candidate: T) => boolean, options?: SettleOptions): Promise<T>;
  settleVisual(target?: Element | Document | null, options?: SettleVisualOptions): Promise<SettleVisualResult>;
  readonly DEFAULT_MAX_WAIT_MS: number;
  readonly DEFAULT_QUIET_MS: number;
  readonly DEFAULT_VISUAL_MAX_WAIT_MS: number;
  readonly DEFAULT_VISUAL_QUIET_MS: number;
}

type TimerHandle = ReturnType<typeof setTimeout>;

export function createSensor(world: WorldEnv): Sensor {
  const DEFAULT_MAX_WAIT_MS = 1200;
  const DEFAULT_QUIET_MS = 300;
  const DEFAULT_POLL_INTERVAL_MS = 50;
  const DEFAULT_VISUAL_MAX_WAIT_MS = 1500;
  const DEFAULT_VISUAL_QUIET_MS = 60;
  const VISUAL_TICK_MS = 25;

  // Abort callbacks of the waits in progress, so dispose can end every one of them.
  const running = new Set<() => void>();

  const cancelledError = () => new AssetError(ERROR_CODES.cancelled, "operation cancelled");
  const neverCancelled = () => false;

  /**
   * Bounded settlement sensor for load-sensitive DOM operations.
   *
   * The wait ends when the document has been quiet for `quietMs` with no observed mutation (each
   * mutation restarts that window) and the sample is satisfied or the document is `complete`. An
   * empty answer on an idle finished page therefore does not run to the ceiling, while an empty
   * page that is still loading keeps waiting for a mutation or the ceiling.
   */
  async function settle<T>(
    sample: () => T,
    isSatisfied: (candidate: T) => boolean,
    options: SettleOptions = {}
  ): Promise<T> {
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

    return new Promise<T>((resolve, reject) => {
      let quietTimer: TimerHandle | null = null;
      let ceilingTimer: TimerHandle | null = null;
      let cancelTimer: TimerHandle | null = null;
      let observer: MutationObserver | null = null;
      let latest: T = initial;
      let finished = false;

      function cleanup(): void {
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
            // Ignore disconnect errors during teardown.
          }
          observer = null;
        }
      }

      function abort(): void {
        if (finished) return;
        cleanup();
        reject(cancelledError());
      }
      running.add(abort);

      // Start a fresh quiet window, dropping any window already running.
      function armQuiet(): void {
        if (quietTimer) clearTimeoutFn(quietTimer);
        quietTimer = setTimeoutFn(onQuiet, quietMs);
      }

      // A quiet window passed with no mutation. Take a final sample and end the wait when it is
      // satisfied or the document is complete; otherwise open another window.
      function onQuiet(): void {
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

      // Hard timeout ceiling: always resolve with the latest sample even if unsatisfied.
      ceilingTimer = setTimeoutFn(() => {
        try {
          latest = sample();
        } catch {
          // Keep prior latest on sample error during ceiling timeout.
        }
        cleanup();
        resolve(latest);
      }, maxWaitMs);

      const targetRoot = doc.documentElement || doc.body || doc;
      if (Observer && targetRoot && typeof (targetRoot as Node).nodeType === "number") {
        try {
          observer = new Observer(armQuiet);
          observer.observe(targetRoot as Node, {
            childList: true,
            subtree: true,
            characterData: true
          });
        } catch {
          // Without an observer the first quiet window is the only one.
          observer = null;
        }
      }

      // The observer only wakes on mutations, so a cancel needs its own poll.
      function watchCancel(): void {
        if (finished) return;
        if (isCancelled()) {
          abort();
          return;
        }
        cancelTimer = setTimeoutFn(watchCancel, DEFAULT_POLL_INTERVAL_MS);
      }
      if (options.cancelled) cancelTimer = setTimeoutFn(watchCancel, DEFAULT_POLL_INTERVAL_MS);

      // The sample taken before the wait opens the first quiet window.
      armQuiet();
    });
  }

  /**
   * Bounded settlement sensor for layout stability and visual quiescence (ADR-0173).
   */
  async function settleVisual(
    target?: Element | Document | null,
    options: SettleVisualOptions = {}
  ): Promise<SettleVisualResult> {
    const isCancelled = options.cancelled ?? neverCancelled;
    if (isCancelled()) throw cancelledError();
    const maxWaitMs = options.maxWaitMs ?? options.timeout_ms ?? DEFAULT_VISUAL_MAX_WAIT_MS;
    const quietMs = options.quietMs ?? DEFAULT_VISUAL_QUIET_MS;
    const doc = options.document ?? (typeof document !== "undefined" ? document : null);
    const nowFn = options.now ?? (typeof performance !== "undefined" && performance.now ? () => performance.now() : Date.now);
    const setTimeoutFn = options.setTimeout ?? setTimeout;
    const clearTimeoutFn = options.clearTimeout ?? clearTimeout;
    const rafFn: (cb: FrameRequestCallback) => number =
      options.requestAnimationFrame ??
      (typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (cb) => setTimeoutFn(() => cb(nowFn()), 16) as unknown as number);
    const cafFn: (id: number) => void =
      options.cancelAnimationFrame ??
      (typeof cancelAnimationFrame === "function"
        ? cancelAnimationFrame
        : (id) => clearTimeoutFn(id as unknown as TimerHandle));

    const started = nowFn();

    function sampleMetrics(): string {
      if (target && typeof (target as Element).getBoundingClientRect === "function") {
        try {
          const rect = (target as Element).getBoundingClientRect();
          return `${rect.x.toFixed(1)},${rect.y.toFixed(1)},${rect.width.toFixed(1)},${rect.height.toFixed(1)}`;
        } catch {
          // Fall through on error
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

    function hasRunningFiniteAnimations(): boolean {
      const targetEl = target as Element | null | undefined;
      const useTarget = Boolean(targetEl && targetEl !== (doc as unknown) && typeof targetEl.getAnimations === "function");
      const docWithAnimations = doc as (Document & { getAnimations?: () => Animation[] }) | null;
      if (!useTarget && typeof docWithAnimations?.getAnimations !== "function") return false;
      try {
        let anims: Animation[] | undefined;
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
          const playState: string = anim.playState;
          if (playState !== "running" && playState !== "pending") return false;
          const effect = anim.effect;
          const timing = effect && typeof effect.getTiming === "function" ? effect.getTiming() : null;
          // Ignore infinite animations like spinning progress indicators
          if (timing && timing.iterations === Infinity) return false;
          return true;
        });
      } catch {
        return false;
      }
    }

    return new Promise<SettleVisualResult>((resolve, reject) => {
      let pendingTimer: TimerHandle | null = null;
      let pendingRaf: number | null = null;
      let ceilingTimer: TimerHandle | null = null;
      let finished = false;
      let lastMetrics = sampleMetrics();
      let stableSince: number | null = hasRunningFiniteAnimations() ? null : started;

      function cleanup(): void {
        if (finished) return;
        finished = true;
        running.delete(abort);
        if (pendingRaf !== null) cafFn(pendingRaf);
        if (pendingTimer) clearTimeoutFn(pendingTimer);
        if (ceilingTimer) clearTimeoutFn(ceilingTimer);
      }

      function abort(): void {
        if (finished) return;
        cleanup();
        reject(cancelledError());
      }
      running.add(abort);

      function scheduleNext(): void {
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

      function step(): void {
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
