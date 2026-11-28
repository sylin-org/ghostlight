// Ghostlight -- bounded browser-local delivery state for unseen denial signals.
import type { FrameRef, NoticeSignal } from "../../../protocol/protocol.d.ts";

export interface QueuedDenialSignal extends NoticeSignal {
  tab_id: number;
  frame?: FrameRef | null;
}

export interface PresentationQueueEntry {
  tabId: number;
  signal: QueuedDenialSignal;
  expiresAt: number;
}

export interface PresentationQueueCreateOptions {
  limit?: number;
  ttlMs?: number;
  now?: () => number;
}

export interface PresentationQueueInstance {
  restore(value: unknown): void;
  defer(tabId: number, signal: NoticeSignal & { frame?: FrameRef | null; detail?: string }): boolean;
  get(tabId: number): PresentationQueueEntry | null;
  forget(tabId: number): boolean;
  size(): number;
  snapshot(): PresentationQueueEntry[];
}

export interface GhostlightPresentationQueueApi {
  readonly DEFAULT_LIMIT: 16;
  readonly DEFAULT_TTL_MS: 600000;
  create(options?: PresentationQueueCreateOptions): PresentationQueueInstance;
}

(function installGhostlightPresentationQueue(
  root: GlobalGhostlightRegistry,
  factory: () => GhostlightPresentationQueueApi
) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.GhostlightPresentationQueue = api;
})(globalThis, function createGhostlightPresentationQueueApi(): GhostlightPresentationQueueApi {
  "use strict";

  const DEFAULT_LIMIT = 16 as const;
  const DEFAULT_TTL_MS = 600_000 as const;

  function create({
    limit = DEFAULT_LIMIT,
    ttlMs = DEFAULT_TTL_MS,
    now = Date.now
  }: PresentationQueueCreateOptions = {}): PresentationQueueInstance {
    const entries = new Map<number, PresentationQueueEntry>();

    function valid(value: unknown): value is PresentationQueueEntry {
      if (!value || typeof value !== "object") return false;
      const candidate = value as Partial<PresentationQueueEntry>;
      const sig = candidate.signal as Record<string, unknown> | undefined;
      return typeof candidate.tabId === "number"
        && Number.isInteger(candidate.tabId)
        && candidate.tabId > 0
        && typeof candidate.expiresAt === "number"
        && Number.isFinite(candidate.expiresAt)
        && candidate.expiresAt > now()
        && Boolean(sig)
        && sig?.signal === "denial"
        && sig.tab_id === candidate.tabId
        && typeof sig.invocation === "string"
        && sig.invocation.length <= 100
        && typeof sig.phase === "string"
        && sig.phase.length <= 100
        && (sig.detail === undefined
          || (typeof sig.detail === "string" && sig.detail.length <= 240));
    }

    function prune(): void {
      for (const [tabId, entry] of entries) {
        if (entry.expiresAt <= now()) entries.delete(tabId);
      }
      while (entries.size > limit) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        entries.delete(oldest.value);
      }
    }

    function restore(value: unknown): void {
      entries.clear();
      for (const entry of Array.isArray(value) ? value : []) {
        if (valid(entry)) entries.set(entry.tabId, entry);
      }
      prune();
    }

    function defer(
      tabId: number,
      signal: NoticeSignal & { frame?: FrameRef | null; detail?: string }
    ): boolean {
      const entry = { tabId, signal: { ...signal, tab_id: tabId }, expiresAt: now() + ttlMs };
      if (!valid(entry)) return false;
      entries.delete(tabId);
      entries.set(tabId, entry);
      prune();
      return true;
    }

    function get(tabId: number): PresentationQueueEntry | null {
      prune();
      return entries.get(tabId) || null;
    }

    function forget(tabId: number): boolean {
      return entries.delete(tabId);
    }

    function size(): number {
      prune();
      return entries.size;
    }

    function snapshot(): PresentationQueueEntry[] {
      prune();
      return Array.from(entries.values());
    }

    return Object.freeze({ restore, defer, get, forget, size, snapshot });
  }

  return Object.freeze({ DEFAULT_LIMIT, DEFAULT_TTL_MS, create });
});

export {};
