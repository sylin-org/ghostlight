// Ghostlight -- plural, bounded, volatile browser recordings owned by the extension.
import type { RecordingState, RecordingStopReason, RecordingSummary } from "../../../protocol/protocol";

export type FrameKind = "seed" | "screencast" | "final";

export interface TimedFrame {
  duration_ms: number;
}

export interface ThinResult<T extends TimedFrame> {
  kept: T[];
  dropped: T[];
}

export interface RetainedFrame extends TimedFrame {
  frame_kind: FrameKind;
  mime_type: string;
  data: string;
}

export type TimerHandle = number | { unref?: () => void };
export type SetTimerFn = (callback: () => void, ms: number) => TimerHandle;
export type ClearTimerFn = (handle: any) => void;
export type RecordingStopCallback = (tabId: number, recordingId: string, reason: RecordingStopReason | "discarded") => void;

export interface RecordingInternalState {
  id: string;
  tabId: number;
  state: RecordingState;
  frames: RetainedFrame[];
  bytesHeld: number;
  startedAt: number;
  stoppedAt: number | null;
  hardExpiresAt: number;
  retentionExpiresAt: number | null;
  stopReason: RecordingStopReason | null;
  lastSampleAt: number | null;
  finalizing: boolean;
  sourceUrls: Set<string>;
  sourceUrlsComplete: boolean;
  timer: TimerHandle | null;
}

export interface RecordingCreateOptions {
  now?: () => number;
  setTimer?: SetTimerFn;
  clearTimer?: ClearTimerFn;
  newId?: () => string;
  onStop?: RecordingStopCallback;
}

export type StartRecordingResult =
  | { existing: RecordingSummary; started?: undefined }
  | { started: RecordingSummary; existing?: undefined };

export type RecordingSelectNotFound = { notFound: true };
export type RecordingSelectAmbiguous = { ambiguous: string[] };

export type RecordingStatusResult =
  | { summary: RecordingSummary; notFound?: undefined; ambiguous?: undefined }
  | { notFound: true; summary?: undefined; ambiguous?: undefined }
  | { ambiguous: string[]; summary?: undefined; notFound?: undefined };

export type RecordingBeginStopResult =
  | { state: RecordingInternalState; summary: RecordingSummary; notFound?: undefined; ambiguous?: undefined }
  | { notFound: true; state?: undefined; summary?: undefined; ambiguous?: undefined }
  | { ambiguous: string[]; state?: undefined; summary?: undefined; notFound?: undefined };

export type RecordingRetainedResult =
  | { summary: RecordingSummary; frames: RetainedFrame[]; notFound?: undefined; ambiguous?: undefined }
  | { notFound: true; summary?: undefined; frames?: undefined; ambiguous?: undefined }
  | { ambiguous: string[]; summary?: undefined; frames?: undefined; notFound?: undefined };

export type RecordingDiscardResult =
  | { recordingId: string; releasedBytes: number; active: boolean; tabId: number; notFound?: undefined; ambiguous?: undefined }
  | { notFound: true; recordingId?: undefined; releasedBytes?: undefined; active?: undefined; tabId?: undefined; ambiguous?: undefined }
  | { ambiguous: string[]; recordingId?: undefined; releasedBytes?: undefined; active?: undefined; tabId?: undefined; notFound?: undefined };

export interface RecordingStore {
  readonly start: (tabId: number, sourceUrl?: string | null) => StartRecordingResult;
  readonly activeForTab: (tabId: number) => RecordingInternalState | null;
  readonly append: (tabId: number, data: string, frameKind: FrameKind, timestampMs?: number) => boolean;
  readonly noteUrl: (tabId: number, value: string | null | undefined) => void;
  readonly status: (requested?: string | null) => RecordingStatusResult;
  readonly beginStop: (requested?: string | null) => RecordingBeginStopResult;
  readonly finishStop: (state: RecordingInternalState, reason?: RecordingStopReason) => RecordingSummary;
  readonly interruptTab: (tabId: number, reason: RecordingStopReason) => RecordingSummary | null;
  readonly interruptAll: (reason: RecordingStopReason) => RecordingSummary[];
  readonly retained: (requested?: string | null) => RecordingRetainedResult;
  readonly discard: (requested?: string | null) => RecordingDiscardResult;
  readonly count: () => number;
}

export interface RecordingModule {
  readonly HARD_DURATION_MS: number;
  readonly RETENTION_MS: number;
  readonly MAX_FRAME_BYTES: number;
  readonly MAX_RECORDING_BYTES: number;
  readonly MAX_GLOBAL_BYTES: number;
  readonly MAX_FRAMES: number;
  readonly MAX_RECORDINGS: number;
  readonly MAX_FRAME_BASE64_CHARS: number;
  readonly JPEG_QUALITY: number;
  readonly MAX_WIDTH: number;
  readonly MAX_HEIGHT: number;
  readonly thinFrames: <T extends TimedFrame>(frames: T[]) => ThinResult<T>;
  readonly create: (options?: RecordingCreateOptions) => RecordingStore;
}

type SelectResult =
  | { state: RecordingInternalState; notFound?: undefined; ambiguous?: undefined }
  | { notFound: true; state?: undefined; ambiguous?: undefined }
  | { ambiguous: string[]; state?: undefined; notFound?: undefined };

(function installGhostlightRecording(root: GlobalGhostlightRegistry, factory: () => RecordingModule) {
  const api = factory();
  root.GhostlightRecording = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis, function createGhostlightRecordingApi(): RecordingModule {
  "use strict";

  const HARD_DURATION_MS = 120_000;
  const RETENTION_MS = 5 * 60_000;
  const MIN_FRAME_INTERVAL_MS = 100;
  const JPEG_QUALITY = 80;
  const MAX_WIDTH = 1280;
  const MAX_HEIGHT = 720;
  const MAX_FRAME_BYTES = 2 * 1024 * 1024;
  const MAX_RECORDING_BYTES = 5 * 1024 * 1024;
  const MAX_GLOBAL_BYTES = 16 * 1024 * 1024;
  // This is a defensive ceiling derived from the hard duration and sampling cadence,
  // not an ordinary recording limit. Exact duplicate frames are folded before it.
  const MAX_FRAMES = Math.ceil(HARD_DURATION_MS / MIN_FRAME_INTERVAL_MS) + 2;
  const MAX_RECORDINGS = 16;
  const MAX_SOURCE_URLS = 32;
  const MAX_FRAME_BASE64_CHARS = 4 * Math.ceil(MAX_FRAME_BYTES / 3);

  // Fidelity policy, and the only implementation of it. A bounded recorder trades fidelity, never
  // coverage: dropping every other intermediate frame halves the sample rate but still spans the
  // whole recording, where stopping at a limit would silently omit everything after it. Whoever
  // drops a frame folds its time into the frame before it, or the replay plays back faster than
  // the work it recorded. The encoder thins with this too, so there is one rule and one bug
  // surface (ADR-0109 Decision 4).
  //
  // Fewer than three frames cannot be thinned without losing an end, so the list comes back
  // unchanged and the caller must notice it made no progress.
  function thinFrames<T extends TimedFrame>(frames: T[]): ThinResult<T> {
    if (frames.length < 3) return { kept: frames.slice(), dropped: [] };
    const kept: T[] = [];
    const dropped: T[] = [];
    const last = frames.length - 1;
    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index];
      if (index % 2 === 0 || index === last) {
        kept.push({ ...frame });
        continue;
      }
      const previous = kept.at(-1)!;
      previous.duration_ms += frame.duration_ms;
      dropped.push(frame);
    }
    return { kept, dropped };
  }

  function requireTabId(value: unknown): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
      throw new TypeError("recording requires a tab id");
    }
    return value;
  }

  function decodedBytes(value: unknown): number {
    if (typeof value !== "string"
      || value.length === 0
      || value.length > MAX_FRAME_BASE64_CHARS
      || value.length % 4 !== 0
      || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return 0;
    const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
    return Math.floor(value.length * 3 / 4) - padding;
  }

  function sanitizeSourceUrl(value: unknown): string | null {
    try {
      const parsed = new URL(String(value));
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      parsed.username = "";
      parsed.password = "";
      parsed.search = "";
      parsed.hash = "";
      return parsed.toString().slice(0, 2048);
    } catch (_error) {
      return null;
    }
  }

  function create({
    now = Date.now,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    newId = () => `recording_${crypto.randomUUID().replaceAll("-", "")}`,
    onStop = () => {}
  }: RecordingCreateOptions = {}): RecordingStore {
    const recordings = new Map<string, RecordingInternalState>();
    const activeByTab = new Map<number, string>();
    let globalBytes = 0;

    function currentTime(): number {
      const value = Number(now());
      return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
    }

    function summary(state: RecordingInternalState, current = currentTime()): RecordingSummary {
      return {
        recording_id: state.id,
        tab_id: state.tabId,
        state: state.state,
        frame_count: state.frames.length,
        bytes_held: state.bytesHeld,
        duration_ms: Math.max(0, (state.stoppedAt ?? current) - state.startedAt),
        hard_expires_unix_ms: state.state === "recording" ? state.hardExpiresAt : undefined,
        retention_expires_unix_ms: state.state === "recording" ? undefined : state.retentionExpiresAt,
        stop_reason: state.stopReason ?? undefined,
        source_urls: Array.from(state.sourceUrls),
        source_urls_complete: state.sourceUrlsComplete
      };
    }

    function disarm(state: RecordingInternalState): void {
      if (state.timer !== null) clearTimer(state.timer);
      state.timer = null;
    }

    function erase(state: RecordingInternalState): boolean {
      if (recordings.get(state.id) !== state) return false;
      const wasActive = activeByTab.get(state.tabId) === state.id;
      disarm(state);
      recordings.delete(state.id);
      if (wasActive) activeByTab.delete(state.tabId);
      globalBytes = Math.max(0, globalBytes - state.bytesHeld);
      state.frames.length = 0;
      state.bytesHeld = 0;
      state.sourceUrls.clear();
      if (wasActive) {
        try { onStop(state.tabId, state.id, "discarded"); } catch (_error) {}
      }
      return true;
    }

    function extendLastFrame(state: RecordingInternalState, timestampMs: number): void {
      if (state.lastSampleAt === null) {
        state.lastSampleAt = timestampMs;
        return;
      }
      const nextSampleAt = Math.max(state.lastSampleAt, timestampMs);
      const elapsed = nextSampleAt - state.lastSampleAt;
      const last = state.frames.at(-1);
      if (last) last.duration_ms = Math.min(HARD_DURATION_MS, last.duration_ms + elapsed);
      state.lastSampleAt = nextSampleAt;
    }

    function freeze(state: RecordingInternalState, reason: RecordingStopReason, current = currentTime()): RecordingSummary {
      if (state.state !== "recording") return summary(state, current);
      extendLastFrame(state, current);
      activeByTab.delete(state.tabId);
      state.state = reason === "explicit" ? "frozen" : "interrupted";
      state.stopReason = reason;
      state.stoppedAt = current;
      state.retentionExpiresAt = current + RETENTION_MS;
      arm(state);
      try { onStop(state.tabId, state.id, reason); } catch (_error) {}
      return summary(state, current);
    }

    function expireIfDue(state: RecordingInternalState, current = currentTime()): boolean {
      if (recordings.get(state.id) !== state) return true;
      if (state.state === "recording" && current >= state.hardExpiresAt) {
        freeze(state, "hard_timeout", current);
        return false;
      }
      if (state.state !== "recording" && state.retentionExpiresAt !== null && current >= state.retentionExpiresAt) {
        erase(state);
        return true;
      }
      return false;
    }

    function arm(state: RecordingInternalState): void {
      disarm(state);
      const deadline = state.state === "recording" ? state.hardExpiresAt : state.retentionExpiresAt!;
      state.timer = setTimer(() => {
        state.timer = null;
        if (!expireIfDue(state)) arm(state);
      }, Math.max(0, deadline - currentTime()));
      (state.timer as { unref?: () => void } | null)?.unref?.();
    }

    function unexpired(): RecordingInternalState[] {
      const current = currentTime();
      const values: RecordingInternalState[] = [];
      for (const state of Array.from(recordings.values())) {
        if (!expireIfDue(state, current)) values.push(state);
      }
      values.sort((left, right) => left.id.localeCompare(right.id));
      return values;
    }

    function select(requested?: string | null): SelectResult {
      const eligible = unexpired();
      if (requested !== undefined && requested !== null) {
        const state = recordings.get(requested);
        return state && !expireIfDue(state) ? { state } : { notFound: true };
      }
      if (eligible.length === 0) return { notFound: true };
      if (eligible.length > 1) return { ambiguous: eligible.map((state) => state.id) };
      return { state: eligible[0] };
    }

    function start(tabId: number, sourceUrl?: string | null): StartRecordingResult {
      tabId = requireTabId(tabId);
      const current = currentTime();
      const activeId = activeByTab.get(tabId);
      const active = activeId ? recordings.get(activeId) : null;
      if (active && !expireIfDue(active, current)) return { existing: summary(active, current) };
      for (const state of Array.from(recordings.values())) expireIfDue(state, current);
      if (recordings.size >= MAX_RECORDINGS) {
        throw Object.assign(new Error("recording count bound reached"), { code: "recording_memory_limit" });
      }
      const id = newId();
      if (typeof id !== "string" || !/^recording_[a-zA-Z0-9_]+$/.test(id) || id.length > 160 || recordings.has(id)) {
        throw new Error("recording id generator returned an invalid identity");
      }
      const state: RecordingInternalState = {
        id, tabId, state: "recording", frames: [], bytesHeld: 0,
        startedAt: current, stoppedAt: null, hardExpiresAt: current + HARD_DURATION_MS,
        retentionExpiresAt: null, stopReason: null, lastSampleAt: null, finalizing: false,
        sourceUrls: new Set(), sourceUrlsComplete: true, timer: null
      };
      const url = sanitizeSourceUrl(sourceUrl);
      if (url) state.sourceUrls.add(url); else state.sourceUrlsComplete = false;
      recordings.set(id, state);
      activeByTab.set(tabId, id);
      arm(state);
      return { started: summary(state, current) };
    }

    function activeForTab(tabId: number): RecordingInternalState | null {
      const id = activeByTab.get(tabId);
      const state = id ? recordings.get(id) : null;
      return state && !expireIfDue(state) ? state : null;
    }

    function append(tabId: number, data: string, frameKind: FrameKind, timestampMs = currentTime()): boolean {
      if (!["seed", "screencast", "final"].includes(frameKind)) {
        throw new TypeError("recording frame kind is invalid");
      }
      timestampMs = Number.isFinite(timestampMs) && timestampMs >= 0
        ? Math.floor(timestampMs)
        : currentTime();
      const state = activeForTab(tabId);
      if (!state || (state.finalizing && frameKind === "screencast")) return false;
      if (frameKind === "screencast"
        && state.lastSampleAt !== null
        && timestampMs - state.lastSampleAt < MIN_FRAME_INTERVAL_MS) return false;
      extendLastFrame(state, timestampMs);
      const size = decodedBytes(data);
      if (size < 1 || size > MAX_FRAME_BYTES) {
        freeze(state, "frame_too_large", timestampMs);
        return false;
      }
      const last = state.frames.at(-1);
      if (last?.data === data) return false;
      // A bounded recorder trades fidelity, never coverage. Freezing here would end the recording
      // at the byte bound, so the replay would silently omit everything after it. Thinning keeps
      // the whole span and halves the effective sample rate instead.
      while (state.frames.length >= 3
        && (state.frames.length >= MAX_FRAMES
          || state.bytesHeld + size > MAX_RECORDING_BYTES
          || globalBytes + size > MAX_GLOBAL_BYTES)) {
        thin(state);
      }
      const fits = state.frames.length < MAX_FRAMES
        && state.bytesHeld + size <= MAX_RECORDING_BYTES
        && globalBytes + size <= MAX_GLOBAL_BYTES;
      if (!fits) {
        freeze(state, "memory_limit", timestampMs);
        return false;
      }
      state.frames.push({ frame_kind: frameKind, duration_ms: 0, mime_type: "image/jpeg", data });
      state.bytesHeld += size;
      globalBytes += size;
      return true;
    }

    // Make room by halving the retained sample rate, releasing the dropped frames' bytes.
    function thin(state: RecordingInternalState): void {
      const { kept, dropped } = thinFrames(state.frames);
      for (const frame of dropped) {
        const size = decodedBytes(frame.data);
        state.bytesHeld -= size;
        globalBytes -= size;
      }
      state.frames = kept;
    }

    function noteUrl(tabId: number, value: string | null | undefined): void {
      const state = activeForTab(tabId);
      const url = sanitizeSourceUrl(value);
      if (!state) return;
      if (!url) { state.sourceUrlsComplete = false; return; }
      if (state.sourceUrls.has(url)) return;
      if (state.sourceUrls.size === MAX_SOURCE_URLS) { state.sourceUrlsComplete = false; return; }
      state.sourceUrls.add(url);
    }

    function status(requested?: string | null): RecordingStatusResult {
      const selected = select(requested);
      if (selected.state) return { summary: summary(selected.state) };
      return selected;
    }

    function beginStop(requested?: string | null): RecordingBeginStopResult {
      const selected = select(requested);
      if (!selected.state) return selected;
      selected.state.finalizing = true;
      return { state: selected.state, summary: summary(selected.state) };
    }

    function finishStop(state: RecordingInternalState, reason: RecordingStopReason = "explicit"): RecordingSummary {
      return freeze(state, reason);
    }

    function interruptTab(tabId: number, reason: RecordingStopReason): RecordingSummary | null {
      const state = activeForTab(tabId);
      return state ? freeze(state, reason) : null;
    }

    function interruptAll(reason: RecordingStopReason): RecordingSummary[] {
      const summaries: RecordingSummary[] = [];
      for (const tabId of Array.from(activeByTab.keys())) {
        const stopped = interruptTab(tabId, reason);
        if (stopped) summaries.push(stopped);
      }
      return summaries;
    }

    // Retained frames are readable inside the extension only. Nothing outside the browser ever
    // sees them: the encoder that consumes this runs here too, and only its finished GIF can
    // cross, and then only when a caller outside the browser asked for it (ADR-0109).
    function retained(requested?: string | null): RecordingRetainedResult {
      const selected = select(requested);
      if (!selected.state) return selected;
      return { summary: summary(selected.state), frames: selected.state.frames.map((frame) => ({ ...frame })) };
    }

    function discard(requested?: string | null): RecordingDiscardResult {
      const selected = select(requested);
      if (!selected.state) return selected;
      const recordingId = selected.state.id;
      const releasedBytes = selected.state.bytesHeld;
      const active = selected.state.state === "recording";
      const tabId = selected.state.tabId;
      erase(selected.state);
      return { recordingId, releasedBytes, active, tabId };
    }

    function count(): number {
      for (const state of Array.from(recordings.values())) expireIfDue(state);
      return activeByTab.size;
    }

    return Object.freeze({
      start, activeForTab, append, noteUrl, status, beginStop, finishStop, interruptTab,
      interruptAll, retained, discard, count
    });
  }

  return Object.freeze({
    HARD_DURATION_MS, RETENTION_MS, MAX_FRAME_BYTES, MAX_RECORDING_BYTES,
    MAX_GLOBAL_BYTES, MAX_FRAMES, MAX_RECORDINGS, MAX_FRAME_BASE64_CHARS,
    JPEG_QUALITY, MAX_WIDTH, MAX_HEIGHT, thinFrames, create
  });
});

export {};
