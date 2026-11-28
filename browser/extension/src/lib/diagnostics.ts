// Ghostlight -- bounded volatile console and network evidence for controlled tabs.
import type { DiagnosticDetail, DiagnosticEntry, DiagnosticSource, DiagnosticsFacts } from "../../../protocol/protocol";

export type TimerHandle = number | { unref?: () => void };
export type SetTimerFn = (callback: () => void, ms: number) => TimerHandle;
export type ClearTimerFn = (handle: any) => void;

export interface RemoteObject {
  value?: unknown;
  unserializableValue?: unknown;
  description?: string;
  subtype?: string;
  type?: string;
}

export interface StackFrame {
  url?: string;
}

export interface StackTrace {
  callFrames?: StackFrame[];
  parent?: StackTrace;
}

export interface ExceptionDetails {
  exception?: RemoteObject;
  text?: string;
  executionContextId?: number;
  stackTrace?: StackTrace;
  url?: string;
}

export interface ConsoleApiParams {
  type?: string;
  args?: RemoteObject[];
  executionContextId?: number;
  stackTrace?: StackTrace;
}

export interface ExceptionThrownParams {
  executionContextId?: number;
  stackTrace?: StackTrace;
  exceptionDetails?: ExceptionDetails;
}

export interface ExecutionContextCreatedParams {
  context?: {
    id?: number;
    origin?: string;
  };
}

export interface ExecutionContextDestroyedParams {
  executionContextId?: number;
}

export interface NetworkRequestParams {
  requestId?: string;
  redirectResponse?: {
    status?: number;
    url?: string;
  };
  request?: {
    method?: string;
    url?: string;
  };
  type?: string;
}

export interface NetworkResponseParams {
  requestId?: string;
  method?: string;
  response?: {
    url?: string;
    status?: number;
  };
  type?: string;
}

export interface NetworkLoadingFinishedParams {
  requestId?: string;
}

export interface NetworkLoadingFailedParams {
  requestId?: string;
  method?: string;
  url?: string;
  type?: string;
  blockedReason?: string;
  canceled?: boolean;
  errorText?: string;
}

export interface ResponseBodyResult {
  body?: string;
  base64Encoded?: boolean;
}

export type GetResponseBodyFn = (tabId: number, requestId: string) => Promise<ResponseBodyResult | null | undefined>;

export interface DiagnosticsCreateOptions {
  maximumEntries?: number;
  maximumBytes?: number;
  maximumExecutionContexts?: number;
  idleMs?: number;
  now?: () => number;
  cursorSecret?: string;
  setTimer?: SetTimerFn;
  clearTimer?: ClearTimerFn;
  onExpired?: (tabId: number) => unknown;
  getResponseBody?: GetResponseBodyFn | null;
}

export interface DiagnosticsReadOptions {
  source?: DiagnosticSource;
  detail?: DiagnosticDetail;
  match_text?: string;
  after?: string;
  limit?: number;
}

export interface DiagnosticsReadResult extends DiagnosticsFacts {
  entries: DiagnosticEntry[];
  cursor: string | null;
  truncated: boolean;
  evicted: boolean;
  capture_started: boolean;
  omitted_count: number;
}

export interface DiagnosticsStore {
  readonly enable: (tabId: number) => boolean;
  readonly executionContextCreated: (tabId: number, params?: ExecutionContextCreatedParams) => boolean;
  readonly executionContextDestroyed: (tabId: number, params?: ExecutionContextDestroyedParams) => boolean;
  readonly executionContextsCleared: (tabId: number) => boolean;
  readonly consoleAPICalled: (tabId: number, params?: ConsoleApiParams) => boolean;
  readonly exceptionThrown: (tabId: number, params?: ExceptionThrownParams) => boolean;
  readonly requestWillBeSent: (tabId: number, params?: NetworkRequestParams) => boolean;
  readonly responseReceived: (tabId: number, params?: NetworkResponseParams) => boolean;
  readonly loadingFinished: (tabId: number, params?: NetworkLoadingFinishedParams) => boolean;
  readonly loadingFailed: (tabId: number, params?: NetworkLoadingFailedParams) => boolean;
  readonly flushPendingBodies: (tabId?: number) => Promise<void>;
  readonly read: (tabId: number, options?: DiagnosticsReadOptions) => DiagnosticsReadResult;
  readonly clear: (tabId: number) => boolean;
  readonly forget: (tabId: number) => boolean;
  readonly forgetMany: (tabIds: number[]) => number;
  readonly clearAll: () => number[];
  readonly isEnabled: (tabId: number) => boolean;
}

export interface DiagnosticsModule {
  readonly DEFAULT_MAX_ENTRIES: number;
  readonly DEFAULT_MAX_BYTES: number;
  readonly DEFAULT_IDLE_MS: number;
  readonly DEFAULT_READ_LIMIT: number;
  readonly MAX_READ_LIMIT: number;
  readonly MAX_CONSOLE_CHARS: number;
  readonly MAX_MATCH_CHARS: number;
  readonly MAX_CURSOR_CHARS: number;
  readonly MAX_CLEAR_TABS: number;
  readonly DEFAULT_MAX_EXECUTION_CONTEXTS: number;
  readonly create: (options?: DiagnosticsCreateOptions) => DiagnosticsStore;
}

interface InternalConsoleEntry {
  entry: "console";
  level: string;
  text: string;
  url: string;
  sequence: number;
  timestamp_ms: number;
  retainedBytes: number;
}

interface InternalNetworkEntry {
  entry: "network";
  requestId: string;
  method: string;
  url: string;
  resource_type: string;
  status: number | null;
  failure: string | null;
  body_preview?: string;
  needsBodyPreview?: boolean;
  bodyFetchInFlight?: boolean;
  sequence: number;
  timestamp_ms: number;
  retainedBytes: number;
}

type NewConsoleEntry = Omit<InternalConsoleEntry, "sequence" | "timestamp_ms" | "retainedBytes">;
type NewNetworkEntry = Omit<InternalNetworkEntry, "sequence" | "timestamp_ms" | "retainedBytes">;
type InternalDiagnosticEntry = InternalConsoleEntry | InternalNetworkEntry;

interface TabDiagnosticsState {
  consoleEntries: InternalConsoleEntry[];
  networkEntries: InternalNetworkEntry[];
  requests: Map<string, InternalNetworkEntry>;
  executionContexts: Map<number, string>;
  pendingBodies: Set<Promise<void>>;
  sequence: number;
  evictedThrough: number;
  retainedBytes: number;
  captureStartedPending: boolean;
  cursorKey: string;
  timer: TimerHandle | null;
  expiresAt: number;
}

(function installGhostlightDiagnostics(root: GlobalGhostlightRegistry, factory: () => DiagnosticsModule) {
  const api = factory();
  root.GhostlightDiagnostics = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis, function createGhostlightDiagnosticsApi(): DiagnosticsModule {
  "use strict";

  const DEFAULT_MAX_ENTRIES = 1000;
  const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
  const DEFAULT_IDLE_MS = 5 * 60 * 1000;
  const DEFAULT_READ_LIMIT = 50;
  const MAX_READ_LIMIT = 200;
  const MAX_CONSOLE_CHARS = 2000;
  const MAX_MATCH_CHARS = 500;
  const MAX_CURSOR_CHARS = 160;
  const MAX_URL_CHARS = 2048;
  const MAX_METHOD_CHARS = 32;
  const MAX_RESOURCE_TYPE_CHARS = 80;
  const MAX_FAILURE_CHARS = 160;
  const MAX_CLEAR_TABS = 256;
  const DEFAULT_MAX_EXECUTION_CONTEXTS = 256;
  const MAX_STACK_TRACE_DEPTH = 4;
  const MAX_STACK_FRAMES = 32;
  const CURSOR_PATTERN = /^diag_([0-9a-z]+)_([0-9a-f]{8})$/;
  const MAX_BODY_PREVIEW_CHARS = 1000;
  const BODY_PREVIEW_RESOURCE_TYPES = new Set(["fetch", "xhr"]);
  const bodyPreviewApi = typeof module === "object" && module.exports
    ? require("./body-preview.js")
    : globalThis.GhostlightBodyPreview;

  const HTML_DOCUMENT_PATTERN = /^(?:<!doctype\s+html\b|<html\b)/i;
  const BEARER_OR_BASIC_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
  const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
  const SENSITIVE_KEY_GROUP = [
    "password",
    "passwd",
    "secret",
    "token",
    "access_token",
    "refresh_token",
    "id_token",
    "api_key",
    "apikey",
    "authorization",
    "cookie",
    "set-cookie",
    "client_secret",
    "session_id"
  ].join("|");
  const JSON_SENSITIVE_VALUE_PATTERN = new RegExp(
    `"(${SENSITIVE_KEY_GROUP})"\\s*:\\s*"(?:[^"\\\\]|\\\\.)*"`,
    "gi"
  );
  const QUERY_SENSITIVE_VALUE_PATTERN = new RegExp(
    `(^|[?&;,\\s"'])(${SENSITIVE_KEY_GROUP})=([^&#\\s"'<>;,]*)`,
    "gi"
  );
  const HEADER_SENSITIVE_VALUE_PATTERN = new RegExp(
    `(^|[\\r\\n])([ \\t]*)(${SENSITIVE_KEY_GROUP})\\s*:\\s*([^\\r\\n]+)`,
    "gi"
  );

  function fallbackSanitizeBodyPreview(rawBody: unknown, base64Encoded = false): string | null {
    if (base64Encoded === true || typeof rawBody !== "string") return null;
    const trimmed = rawBody.trim();
    if (trimmed.length === 0 || HTML_DOCUMENT_PATTERN.test(trimmed)) return null;
    const redacted = trimmed
      .replace(BEARER_OR_BASIC_PATTERN, "$1 [redacted]")
      .replace(JWT_PATTERN, "[redacted-jwt]")
      .replace(JSON_SENSITIVE_VALUE_PATTERN, "\"$1\":\"[redacted]\"")
      .replace(QUERY_SENSITIVE_VALUE_PATTERN, "$1$2=[redacted]")
      .replace(HEADER_SENSITIVE_VALUE_PATTERN, "$1$2$3: [redacted]");
    const collapsed = redacted.replace(/\s+/g, " ").trim();
    if (collapsed.length === 0) return null;
    if (collapsed.length <= MAX_BODY_PREVIEW_CHARS) return collapsed;
    const cut = collapsed.slice(0, MAX_BODY_PREVIEW_CHARS);
    const last = cut.charCodeAt(cut.length - 1);
    return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
  }

  function sanitizeResponseBody(rawBody: unknown, base64Encoded: boolean): string | null {
    if (typeof bodyPreviewApi?.sanitizeBodyPreview === "function") {
      return bodyPreviewApi.sanitizeBodyPreview(rawBody, base64Encoded);
    }
    return fallbackSanitizeBodyPreview(rawBody, base64Encoded);
  }

  function bounded(value: unknown, maximum: number): string {
    return String(value ?? "").slice(0, maximum);
  }

  function requirePositiveInteger(value: unknown, name: string): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
      throw new RangeError(`${name} must be a positive integer`);
    }
    return value;
  }

  function requireTabId(tabId: unknown): number {
    if (typeof tabId !== "number" || !Number.isSafeInteger(tabId) || tabId < 0) {
      throw new RangeError("tabId must be a non-negative safe integer");
    }
    return tabId;
  }

  function randomSecret(): string {
    try {
      const bytes = new Uint32Array(4);
      globalThis.crypto.getRandomValues(bytes);
      return Array.from(bytes, (value) => value.toString(16).padStart(8, "0")).join("");
    } catch (_error) {
      return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
    }
  }

  function checksum(value: string): string {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function renderRemoteObject(value: unknown): string {
    if (!value || typeof value !== "object") return bounded(value, MAX_CONSOLE_CHARS);
    const remote = value as RemoteObject;
    if (Object.prototype.hasOwnProperty.call(remote, "value")) {
      if (typeof remote.value === "string") return remote.value;
      try {
        const rendered = JSON.stringify(remote.value);
        if (rendered !== undefined) return rendered;
      } catch (_error) {
        // Fall through to a content-free type or bounded CDP description.
      }
      return String(remote.value);
    }
    if (remote.unserializableValue !== undefined) return String(remote.unserializableValue);
    if (remote.description !== undefined) return String(remote.description);
    if (remote.subtype === "null") return "null";
    return String(remote.type ?? "unknown");
  }

  function consoleText(params?: ConsoleApiParams): string {
    const args = Array.isArray(params?.args) ? params.args : [];
    const rendered = args.map(renderRemoteObject).join(" ");
    return bounded(rendered || params?.type || "console", MAX_CONSOLE_CHARS);
  }

  function exceptionText(params?: ExceptionThrownParams): string {
    const details = params?.exceptionDetails ?? {};
    const exception = details.exception;
    const rendered = exception ? renderRemoteObject(exception) : "";
    return bounded(rendered || details.text || "Uncaught exception", MAX_CONSOLE_CHARS);
  }

  function consoleLevel(value: unknown): string {
    const level = bounded(value || "log", 32).toLowerCase();
    if (level === "warn") return "warning";
    if (level === "assert") return "error";
    return level;
  }

  function sanitizeUrl(value: unknown): string {
    try {
      const parsed = new URL(String(value));
      if (parsed.protocol === "blob:") {
        return bounded(`blob:${sanitizeUrl(parsed.pathname)}`, MAX_URL_CHARS);
      }
      if (parsed.origin === "null") return bounded(parsed.protocol, MAX_URL_CHARS);
      return bounded(`${parsed.origin}${parsed.pathname || "/"}`, MAX_URL_CHARS);
    } catch (_error) {
      return "invalid:";
    }
  }

  function resourceType(value: unknown): string {
    return bounded(value || "other", MAX_RESOURCE_TYPE_CHARS).toLowerCase();
  }

  function methodName(value: unknown): string {
    return bounded(value || "unknown", MAX_METHOD_CHARS).toUpperCase();
  }

  function responseStatus(value: unknown): number | null {
    const status = Number(value);
    if (!Number.isInteger(status) || status < 0 || status > 65535) return null;
    return status;
  }

  function failureCategory(params?: NetworkLoadingFailedParams): string {
    if (params?.blockedReason) return bounded(`blocked:${params.blockedReason}`, MAX_FAILURE_CHARS);
    if (params?.canceled) return "cancelled";
    const text = String(params?.errorText ?? "");
    const networkCode = /net::[A-Z0-9_]+/i.exec(text)?.[0];
    return bounded(networkCode || "failed", MAX_FAILURE_CHARS);
  }

  function approximateBytes(entry: object): number {
    let characters = 0;
    for (const value of Object.values(entry)) {
      if (typeof value === "string") characters += value.length;
    }
    return 128 + (characters * 2);
  }

  function create({
    maximumEntries = DEFAULT_MAX_ENTRIES,
    maximumBytes = DEFAULT_MAX_BYTES,
    maximumExecutionContexts = DEFAULT_MAX_EXECUTION_CONTEXTS,
    idleMs = DEFAULT_IDLE_MS,
    now = Date.now,
    cursorSecret = randomSecret(),
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    onExpired = () => {},
    getResponseBody = null
  }: DiagnosticsCreateOptions = {}): DiagnosticsStore {
    requirePositiveInteger(maximumEntries, "maximumEntries");
    requirePositiveInteger(maximumBytes, "maximumBytes");
    requirePositiveInteger(maximumExecutionContexts, "maximumExecutionContexts");
    requirePositiveInteger(idleMs, "idleMs");
    if (typeof now !== "function") throw new TypeError("now must be a function");
    if (typeof setTimer !== "function" || typeof clearTimer !== "function") {
      throw new TypeError("setTimer and clearTimer must be functions");
    }
    if (typeof onExpired !== "function") throw new TypeError("onExpired must be a function");
    if (getResponseBody !== null && typeof getResponseBody !== "function") {
      throw new TypeError("getResponseBody must be a function");
    }
    if (typeof cursorSecret !== "string" || cursorSecret.length === 0) {
      throw new TypeError("cursorSecret must be a non-empty string");
    }

    const tabs = new Map<number, TabDiagnosticsState>();
    let generation = 0;

    function newState(tabId: number): TabDiagnosticsState {
      generation += 1;
      return {
        consoleEntries: [],
        networkEntries: [],
        requests: new Map(),
        executionContexts: new Map(),
        pendingBodies: new Set(),
        sequence: 0,
        evictedThrough: 0,
        retainedBytes: 0,
        captureStartedPending: true,
        cursorKey: `${cursorSecret}:${tabId}:${generation}`,
        timer: null,
        expiresAt: 0
      };
    }

    function expire(tabId: number, expected: TabDiagnosticsState): void {
      if (tabs.get(tabId) !== expected) return;
      expected.timer = null;
      tabs.delete(tabId);
      try {
        Promise.resolve(onExpired(tabId)).catch(() => {});
      } catch (_error) {
        // Expiry is complete even when the worker's best-effort CDP cleanup fails.
      }
    }

    function touch(tabId: number, state: TabDiagnosticsState): void {
      if (state.timer !== null) clearTimer(state.timer);
      state.expiresAt = currentTime() + idleMs;
      state.timer = setTimer(() => expire(tabId, state), idleMs);
      (state.timer as { unref?: () => void } | null)?.unref?.();
    }

    function activeState(tabId: number): TabDiagnosticsState | null {
      const state = tabs.get(tabId);
      if (!state) return null;
      if (currentTime() < state.expiresAt) return state;
      expire(tabId, state);
      return null;
    }

    function enable(tabId: number): boolean {
      requireTabId(tabId);
      const existing = activeState(tabId);
      if (existing) {
        touch(tabId, existing);
        return false;
      }
      const state = newState(tabId);
      tabs.set(tabId, state);
      touch(tabId, state);
      return true;
    }

    function currentTime(): number {
      const value = Number(now());
      return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
    }

    function cursorFor(state: TabDiagnosticsState, sequence: number): string {
      const encoded = sequence.toString(36);
      return `diag_${encoded}_${checksum(`${state.cursorKey}:${encoded}`)}`;
    }

    function sequenceFromCursor(state: TabDiagnosticsState, cursor: unknown): number {
      if (typeof cursor !== "string" || cursor.length === 0 || cursor.length > MAX_CURSOR_CHARS) {
        throw new TypeError(`after must be an opaque diag_ cursor no longer than ${MAX_CURSOR_CHARS} characters`);
      }
      const match = CURSOR_PATTERN.exec(cursor);
      if (!match) throw new RangeError("after is not a valid diagnostic cursor");
      const sequence = Number.parseInt(match[1], 36);
      if (!Number.isSafeInteger(sequence)
        || sequence < 1
        || sequence > state.sequence
        || sequence.toString(36) !== match[1]
        || checksum(`${state.cursorKey}:${match[1]}`) !== match[2]) {
        throw new RangeError("after is not a valid diagnostic cursor for this tab capture");
      }
      return sequence;
    }

    function oldestEntry(state: TabDiagnosticsState): InternalDiagnosticEntry | undefined {
      const consoleEntry = state.consoleEntries[0];
      const networkEntry = state.networkEntries[0];
      if (!consoleEntry) return networkEntry;
      if (!networkEntry) return consoleEntry;
      return consoleEntry.sequence < networkEntry.sequence ? consoleEntry : networkEntry;
    }

    function evictOldest(state: TabDiagnosticsState): boolean {
      const oldest = oldestEntry(state);
      if (!oldest) return false;
      if (oldest.entry === "console") state.consoleEntries.shift();
      else state.networkEntries.shift();
      state.retainedBytes -= oldest.retainedBytes;
      state.evictedThrough = Math.max(state.evictedThrough, oldest.sequence);
      if (oldest.entry === "network" && oldest.requestId && state.requests.get(oldest.requestId) === oldest) {
        state.requests.delete(oldest.requestId);
      }
      return true;
    }

    function retainedCount(state: TabDiagnosticsState): number {
      return state.consoleEntries.length + state.networkEntries.length;
    }

    function enforceBounds(state: TabDiagnosticsState): void {
      while (retainedCount(state) > maximumEntries || state.retainedBytes > maximumBytes) {
        if (!evictOldest(state)) break;
      }
    }

    function append(state: TabDiagnosticsState, entry: NewConsoleEntry): InternalConsoleEntry;
    function append(state: TabDiagnosticsState, entry: NewNetworkEntry): InternalNetworkEntry;
    function append(state: TabDiagnosticsState, entry: NewConsoleEntry | NewNetworkEntry): InternalDiagnosticEntry {
      const sequence = state.sequence + 1;
      state.sequence = sequence;
      const timestamp_ms = currentTime();
      const retainedBytes = approximateBytes({ ...entry, sequence, timestamp_ms });
      const stored: InternalDiagnosticEntry = { ...entry, sequence, timestamp_ms, retainedBytes };
      if (stored.entry === "console") state.consoleEntries.push(stored);
      else state.networkEntries.push(stored);
      state.retainedBytes += retainedBytes;
      enforceBounds(state);
      return stored;
    }

    function usableUrl(value: unknown): string | null {
      const url = sanitizeUrl(value);
      return url === "invalid:" ? null : url;
    }

    function stackTraceUrl(stackTrace?: StackTrace): string | null {
      let trace: StackTrace | undefined = stackTrace;
      for (let depth = 0; depth < MAX_STACK_TRACE_DEPTH && trace; depth += 1) {
        const frames = Array.isArray(trace.callFrames)
          ? trace.callFrames.slice(0, MAX_STACK_FRAMES)
          : [];
        for (const frame of frames) {
          const url = usableUrl(frame?.url);
          if (url) return url;
        }
        trace = trace.parent;
      }
      return null;
    }

    function contextId(value: unknown): number | null {
      return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
    }

    function sameOrigin(left: string, right: string): boolean {
      if (left === "invalid:" || right === "invalid:") return false;
      try {
        const leftOrigin = new URL(left).origin;
        const rightOrigin = new URL(right).origin;
        return leftOrigin !== "null" && leftOrigin === rightOrigin;
      } catch (_error) {
        return false;
      }
    }

    function consoleUrl(state: TabDiagnosticsState, params?: ConsoleApiParams & ExceptionThrownParams): string {
      const details = params?.exceptionDetails ?? {};
      const id = contextId(params?.executionContextId ?? details.executionContextId);
      const contextUrl = id === null ? null : state.executionContexts.get(id);
      if (!contextUrl || contextUrl === "invalid:") return "invalid:";
      const candidate = stackTraceUrl(params?.stackTrace ?? details.stackTrace)
        ?? usableUrl(details.url);
      return candidate && sameOrigin(candidate, contextUrl) ? candidate : contextUrl;
    }

    function executionContextCreated(tabId: number, params: ExecutionContextCreatedParams = {}): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      const id = contextId(params?.context?.id);
      if (id === null) return false;
      touch(tabId, state);
      state.executionContexts.delete(id);
      state.executionContexts.set(id, sanitizeUrl(params.context?.origin));
      while (state.executionContexts.size > maximumExecutionContexts) {
        const oldestKey = state.executionContexts.keys().next().value;
        if (oldestKey === undefined) break;
        state.executionContexts.delete(oldestKey);
      }
      return true;
    }

    function executionContextDestroyed(tabId: number, params: ExecutionContextDestroyedParams = {}): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      const id = contextId(params?.executionContextId);
      if (id === null) return false;
      touch(tabId, state);
      return state.executionContexts.delete(id);
    }

    function executionContextsCleared(tabId: number): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      touch(tabId, state);
      state.executionContexts.clear();
      return true;
    }

    function consoleAPICalled(tabId: number, params: ConsoleApiParams = {}): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      touch(tabId, state);
      append(state, {
        entry: "console",
        level: consoleLevel(params.type),
        text: consoleText(params),
        url: consoleUrl(state, params)
      });
      return true;
    }

    function exceptionThrown(tabId: number, params: ExceptionThrownParams = {}): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      touch(tabId, state);
      append(state, {
        entry: "console",
        level: "exception",
        text: exceptionText(params),
        url: consoleUrl(state, params)
      });
      return true;
    }

    function requestId(params?: { requestId?: string }): string {
      return bounded(params?.requestId, 200);
    }

    function rememberRequest(state: TabDiagnosticsState, id: string, value: InternalNetworkEntry): void {
      if (!id) return;
      state.requests.delete(id);
      state.requests.set(id, value);
      while (state.requests.size > maximumEntries) {
        const oldestKey = state.requests.keys().next().value;
        if (oldestKey === undefined) break;
        state.requests.delete(oldestKey);
      }
    }

    function networkEntry(state: TabDiagnosticsState, request: InternalNetworkEntry | null | undefined, patch: Partial<NewNetworkEntry> = {}): InternalNetworkEntry {
      return append(state, {
        entry: "network",
        requestId: request?.requestId ?? "",
        method: request?.method ?? "UNKNOWN",
        url: request?.url ?? "",
        resource_type: request?.resource_type ?? "other",
        status: request?.status ?? null,
        failure: request?.failure ?? null,
        ...patch
      });
    }

    function replaceNetwork(state: TabDiagnosticsState, entry: InternalNetworkEntry | null | undefined, patch: Partial<NewNetworkEntry>): InternalNetworkEntry {
      if (entry) {
        const index = state.networkEntries.indexOf(entry);
        if (index >= 0) {
          state.networkEntries.splice(index, 1);
          state.retainedBytes -= entry.retainedBytes;
        }
        if (entry.requestId && state.requests.get(entry.requestId) === entry) {
          state.requests.delete(entry.requestId);
        }
      }
      return networkEntry(state, entry, patch);
    }

    function requestWillBeSent(tabId: number, params: NetworkRequestParams = {}): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      touch(tabId, state);
      const id = requestId(params);
      const existing = id ? state.requests.get(id) : null;
      if (existing && params.redirectResponse) {
        replaceNetwork(state, existing, {
          status: responseStatus(params.redirectResponse.status),
          url: sanitizeUrl(params.redirectResponse.url || existing.url)
        });
      }
      if (id) state.requests.delete(id);
      const pending = networkEntry(state, null, {
        requestId: id,
        method: methodName(params.request?.method),
        url: sanitizeUrl(params.request?.url),
        resource_type: resourceType(params.type),
        status: null,
        failure: null
      });
      if (state.networkEntries.includes(pending)) rememberRequest(state, id, pending);
      return true;
    }

    function isBodyPreviewCandidate(entry: InternalNetworkEntry): boolean {
      return BODY_PREVIEW_RESOURCE_TYPES.has(entry.resource_type)
        && entry.status !== null
        && entry.status >= 400
        && Boolean(entry.requestId);
    }

    function captureResponseBody(tabId: number, state: TabDiagnosticsState, entry: InternalNetworkEntry): void {
      if (!getResponseBody || !isBodyPreviewCandidate(entry)) return;
      if (entry.body_preview !== undefined || entry.bodyFetchInFlight) return;
      entry.bodyFetchInFlight = true;
      const job = Promise.resolve()
        .then(() => getResponseBody(tabId, entry.requestId))
        .then((result) => {
          if (activeState(tabId) !== state) return;
          if (!state.networkEntries.includes(entry)) return;
          if (!result || typeof result.body !== "string") return;
          entry.needsBodyPreview = false;
          const preview = sanitizeResponseBody(result.body, Boolean(result.base64Encoded));
          if (preview === null) return;
          entry.body_preview = preview;
          const nextBytes = approximateBytes(entry);
          state.retainedBytes += nextBytes - entry.retainedBytes;
          entry.retainedBytes = nextBytes;
          enforceBounds(state);
        })
        .catch(() => {
          // Best-effort: CDP Network.getResponseBody may reject if response body is unavailable.
        })
        .finally(() => {
          entry.bodyFetchInFlight = false;
          state.pendingBodies.delete(job);
        });
      state.pendingBodies.add(job);
    }

    function responseReceived(tabId: number, params: NetworkResponseParams = {}): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      touch(tabId, state);
      const id = requestId(params);
      const request = id ? state.requests.get(id) : null;
      const completed = replaceNetwork(state, request, {
        requestId: id,
        method: request?.method ?? methodName(params.method),
        url: sanitizeUrl(params.response?.url || request?.url),
        resource_type: resourceType(params.type || request?.resource_type),
        status: responseStatus(params.response?.status),
        failure: null
      });
      if (state.networkEntries.includes(completed)) {
        rememberRequest(state, id, completed);
        if (isBodyPreviewCandidate(completed)) {
          completed.needsBodyPreview = true;
          captureResponseBody(tabId, state, completed);
        }
      }
      return true;
    }

    function loadingFinished(tabId: number, params: NetworkLoadingFinishedParams = {}): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      touch(tabId, state);
      const id = requestId(params);
      const request = id ? state.requests.get(id) : null;
      if (request && request.needsBodyPreview && state.networkEntries.includes(request)) {
        captureResponseBody(tabId, state, request);
      }
      return true;
    }

    function loadingFailed(tabId: number, params: NetworkLoadingFailedParams = {}): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      touch(tabId, state);
      const id = requestId(params);
      const request = id ? state.requests.get(id) : null;
      replaceNetwork(state, request, {
        requestId: id,
        method: request?.method ?? methodName(params.method),
        url: request?.url ?? (params.url ? sanitizeUrl(params.url) : ""),
        resource_type: resourceType(params.type || request?.resource_type),
        status: request?.status ?? null,
        failure: failureCategory(params)
      });
      if (id) state.requests.delete(id);
      return true;
    }

    function orderedEntries(state: TabDiagnosticsState): InternalDiagnosticEntry[] {
      return (state.consoleEntries as InternalDiagnosticEntry[]).concat(state.networkEntries)
        .sort((left, right) => left.sequence - right.sequence);
    }

    function isProblem(entry: InternalDiagnosticEntry): boolean {
      if (entry.entry === "console") {
        return entry.level === "warning" || entry.level === "error" || entry.level === "exception";
      }
      return entry.failure !== null || (entry.status !== null && entry.status >= 400);
    }

    function matchesLiteral(entry: InternalDiagnosticEntry, matchText: string | undefined): boolean {
      if (!matchText) return true;
      const searchable = entry.entry === "console"
        ? `${entry.level} ${entry.text}`
        : `${entry.method} ${entry.url} ${entry.resource_type} ${entry.status ?? ""} ${entry.failure ?? ""}${entry.body_preview ? ` ${entry.body_preview}` : ""}`;
      return searchable.toLowerCase().includes(matchText);
    }

    function outputEntry(state: TabDiagnosticsState, entry: InternalDiagnosticEntry): DiagnosticEntry {
      if (entry.entry === "console") {
        return {
          entry: "console",
          cursor: cursorFor(state, entry.sequence),
          timestamp_ms: entry.timestamp_ms,
          level: entry.level,
          text: entry.text,
          url: entry.url
        };
      }
      const formatted: Extract<DiagnosticEntry, { entry: "network" }> = {
        entry: "network",
        cursor: cursorFor(state, entry.sequence),
        timestamp_ms: entry.timestamp_ms,
        method: entry.method,
        url: entry.url,
        resource_type: entry.resource_type,
        status: entry.status,
        failure: entry.failure
      };
      if (typeof entry.body_preview === "string" && entry.body_preview.length > 0) {
        formatted.body_preview = entry.body_preview;
      }
      return formatted;
    }

    function read(tabId: number, {
      source = "both",
      detail = "problems",
      match_text: matchText,
      after,
      limit = DEFAULT_READ_LIMIT
    }: DiagnosticsReadOptions = {}): DiagnosticsReadResult {
      requireTabId(tabId);
      if (!["both", "console", "network"].includes(source)) {
        throw new RangeError("source must be both, console, or network");
      }
      if (!["problems", "all"].includes(detail)) {
        throw new RangeError("detail must be problems or all");
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_READ_LIMIT) {
        throw new RangeError(`limit must be an integer from 1 to ${MAX_READ_LIMIT}`);
      }
      // The limit counts characters (code points), as arguments.requireText and the service do.
      if (matchText !== undefined
        && (typeof matchText !== "string" || matchText.length < 1 || [...matchText].length > MAX_MATCH_CHARS)) {
        throw new RangeError(`match_text must contain 1 to ${MAX_MATCH_CHARS} characters`);
      }

      const captureStarted = enable(tabId);
      const state = activeState(tabId)!;
      const afterSequence = after === undefined ? 0 : sequenceFromCursor(state, after);
      const entries: DiagnosticEntry[] = [];
      const literal = matchText?.toLowerCase();
      let scannedSequence = afterSequence;
      let truncated = false;

      for (const entry of orderedEntries(state)) {
        if (entry.sequence <= afterSequence) continue;
        const selectedSource = source === "both" || source === entry.entry;
        const selectedDetail = detail === "all" || isProblem(entry);
        if (!selectedSource || !selectedDetail) {
          scannedSequence = entry.sequence;
          continue;
        }
        if (!matchesLiteral(entry, literal)) {
          scannedSequence = entry.sequence;
          continue;
        }
        if (entries.length === limit) {
          truncated = true;
          break;
        }
        entries.push(outputEntry(state, entry));
        scannedSequence = entry.sequence;
      }

      const result: DiagnosticsReadResult = {
        entries,
        cursor: scannedSequence > 0 ? cursorFor(state, scannedSequence) : null,
        truncated,
        evicted: state.evictedThrough > 0
          && (after === undefined || afterSequence <= state.evictedThrough),
        capture_started: captureStarted || state.captureStartedPending,
        // The browser leaves no entry out; the service counts what its policy withholds.
        omitted_count: 0
      };
      state.captureStartedPending = false;
      return result;
    }

    function clear(tabId: number): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      touch(tabId, state);
      if (state.sequence > 0) state.evictedThrough = state.sequence;
      state.consoleEntries.length = 0;
      state.networkEntries.length = 0;
      state.requests.clear();
      state.executionContexts.clear();
      state.retainedBytes = 0;
      return true;
    }

    function forget(tabId: number): boolean {
      requireTabId(tabId);
      const state = activeState(tabId);
      if (!state) return false;
      if (state.timer !== null) clearTimer(state.timer);
      return tabs.delete(tabId);
    }

    function forgetMany(tabIds: number[]): number {
      if (!Array.isArray(tabIds) || tabIds.length < 1 || tabIds.length > MAX_CLEAR_TABS) {
        throw new RangeError(`tab_ids must contain 1 to ${MAX_CLEAR_TABS} tab ids`);
      }
      const unique = new Set<number>();
      for (const tabId of tabIds) {
        if (!Number.isSafeInteger(tabId) || tabId < 1) {
          throw new RangeError("tab_ids must contain only positive safe integers");
        }
        if (unique.has(tabId)) throw new RangeError("tab_ids must not contain duplicates");
        unique.add(tabId);
      }
      let clearedCount = 0;
      for (const tabId of tabIds) {
        if (forget(tabId)) clearedCount += 1;
      }
      return clearedCount;
    }

    function clearAll(): number[] {
      const tabIds = Array.from(tabs.keys());
      for (const state of tabs.values()) {
        if (state.timer !== null) clearTimer(state.timer);
      }
      tabs.clear();
      return tabIds;
    }

    function isEnabled(tabId: number): boolean {
      requireTabId(tabId);
      return activeState(tabId) !== null;
    }

    async function flushPendingBodies(tabId?: number): Promise<void> {
      if (tabId !== undefined) {
        requireTabId(tabId);
        const state = tabs.get(tabId);
        if (!state || state.pendingBodies.size === 0) return;
        await Promise.allSettled(Array.from(state.pendingBodies));
        return;
      }
      const pending: Promise<void>[] = [];
      for (const state of tabs.values()) pending.push(...state.pendingBodies);
      if (pending.length > 0) await Promise.allSettled(pending);
    }

    return Object.freeze({
      enable,
      executionContextCreated,
      executionContextDestroyed,
      executionContextsCleared,
      consoleAPICalled,
      exceptionThrown,
      requestWillBeSent,
      responseReceived,
      loadingFinished,
      loadingFailed,
      flushPendingBodies,
      read,
      clear,
      forget,
      forgetMany,
      clearAll,
      isEnabled
    });
  }

  return Object.freeze({
    DEFAULT_MAX_ENTRIES,
    DEFAULT_MAX_BYTES,
    DEFAULT_IDLE_MS,
    DEFAULT_READ_LIMIT,
    MAX_READ_LIMIT,
    MAX_CONSOLE_CHARS,
    MAX_MATCH_CHARS,
    MAX_CURSOR_CHARS,
    MAX_CLEAR_TABS,
    DEFAULT_MAX_EXECUTION_CONTEXTS,
    create
  });
});

export {};
