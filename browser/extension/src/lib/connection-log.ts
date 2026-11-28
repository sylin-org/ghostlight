// Local, opt-in connection evidence that survives worker and browser restarts.

export interface ConnectionLogStorage {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface ConnectionLogContext {
  epoch?: unknown;
  adapter_version?: unknown;
  extension_id?: unknown;
  browser_version?: unknown;
  [key: string]: unknown;
}

export interface ConnectionLogCreateOptions {
  storage: ConnectionLogStorage;
  debugKey: string;
  context: ConnectionLogContext;
  now?: () => number;
}

export interface ConnectionLogEntry {
  time_ms: number;
  epoch: string;
  event: string;
  [key: string]: string | number | boolean;
}

export interface ConnectionLogSnapshot {
  schema: "ghostlight-connection-log-1";
  context: Record<string, string>;
  enabled: boolean;
  write_failures: number;
  boots: ConnectionLogEntry[];
  entries: ConnectionLogEntry[];
}

export interface ConnectionLogInstance {
  record(event: string, details?: Record<string, unknown>): Promise<void>;
  setEnabled(value: boolean): Promise<void>;
  snapshot(): Promise<ConnectionLogSnapshot>;
}

export interface GhostlightConnectionLogApi {
  readonly KEY: "ghostlight.connection_log";
  readonly LIMIT: 400;
  readonly EVENTS: {
    readonly WORKER_STARTED: "worker_started";
    readonly INITIALIZE_STARTED: "initialize_started";
    readonly INITIALIZE_FINISHED: "initialize_finished";
    readonly CONNECT_REQUESTED: "connect_requested";
    readonly NATIVE_PORT_OPENED: "native_port_opened";
    readonly NATIVE_HELLO_SENT: "native_hello_sent";
    readonly NATIVE_DISCONNECTED: "native_disconnected";
    readonly CONNECT_FAILED: "connect_failed";
    readonly RETRY_SCHEDULED: "retry_scheduled";
    readonly RETRY_FAILED: "retry_failed";
    readonly ALARM_FIRED: "alarm_fired";
    readonly BROWSER_STARTED: "browser_started";
    readonly EXTENSION_INSTALLED: "extension_installed";
    readonly BACKEND_UNAVAILABLE: "backend_unavailable";
    readonly ADAPTER_REFUSED: "adapter_refused";
    readonly HELLO_ACCEPTED: "hello_accepted";
    readonly PREFERENCES_CHANGED: "preferences_changed";
  };
  create(options: ConnectionLogCreateOptions): ConnectionLogInstance;
}

(function installConnectionLog(
  root: GlobalGhostlightRegistry,
  factory: () => GhostlightConnectionLogApi
) {
  const api = factory();
  root.GhostlightConnectionLog = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis, function connectionLogApi(): GhostlightConnectionLogApi {
  "use strict";
  const KEY = "ghostlight.connection_log" as const;
  const LIMIT = 400 as const;
  const EVENTS = Object.freeze({
    WORKER_STARTED: "worker_started", INITIALIZE_STARTED: "initialize_started",
    INITIALIZE_FINISHED: "initialize_finished", CONNECT_REQUESTED: "connect_requested",
    NATIVE_PORT_OPENED: "native_port_opened", NATIVE_HELLO_SENT: "native_hello_sent",
    NATIVE_DISCONNECTED: "native_disconnected", CONNECT_FAILED: "connect_failed",
    RETRY_SCHEDULED: "retry_scheduled", RETRY_FAILED: "retry_failed", ALARM_FIRED: "alarm_fired",
    BROWSER_STARTED: "browser_started", EXTENSION_INSTALLED: "extension_installed",
    BACKEND_UNAVAILABLE: "backend_unavailable", ADAPTER_REFUSED: "adapter_refused",
    HELLO_ACCEPTED: "hello_accepted", PREFERENCES_CHANGED: "preferences_changed"
  } as const);
  const names = new Set<string>(Object.values(EVENTS));
  const fields = new Set(["attempt", "trigger", "stage", "error", "browser_id", "has_port",
    "pending", "scheduled_time", "duration_ms", "service_version", "compatible"]);
  const bounded = (value: unknown): string => String(value ?? "").slice(0, 500);

  function create({ storage, debugKey, context, now = Date.now }: ConnectionLogCreateOptions): ConnectionLogInstance {
    let enabled = false;
    let entries: ConnectionLogEntry[] = [];
    let boots: ConnectionLogEntry[] = [];
    let writeFailures = 0;
    const identity = Object.fromEntries(["epoch", "adapter_version", "extension_id", "browser_version"]
      .map(key => [key, bounded(context[key])])) as Record<string, string>;
    let queue: Promise<void> = storage.get([debugKey, KEY]).then(saved => {
      enabled = saved[debugKey] === true;
      const savedBucket = saved[KEY] && typeof saved[KEY] === "object"
        ? (saved[KEY] as { entries?: unknown; boots?: unknown })
        : undefined;
      // Re-project saved fields as well: arbitrary stored data is never exported as diagnostics.
      entries = (Array.isArray(savedBucket?.entries) ? savedBucket.entries : []).slice(-LIMIT)
        .filter((row): row is Record<string, unknown> =>
          Boolean(row && typeof row === "object" && typeof (row as Record<string, unknown>).event === "string"
            && names.has((row as Record<string, unknown>).event as string)))
        .map(row => project(row.event as string, row, row));
      boots = (Array.isArray(savedBucket?.boots) ? savedBucket.boots : []).slice(-16)
        .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object"))
        .map(row => project(EVENTS.WORKER_STARTED, row, row));
    }).catch(() => { writeFailures++; });

    function project(
      event: string,
      details: Record<string, unknown>,
      origin: Record<string, unknown> = {}
    ): ConnectionLogEntry {
      const timeMs = origin.time_ms;
      const row: ConnectionLogEntry = {
        time_ms: typeof timeMs === "number" && Number.isFinite(timeMs) ? timeMs : now(),
        epoch: bounded(origin.epoch ?? identity.epoch),
        event
      };
      for (const [key, value] of Object.entries(details)) {
        if (fields.has(key) && (typeof value === "string" || typeof value === "boolean" || typeof value === "number")) {
          row[key] = typeof value === "string" ? bounded(value) : value;
        }
      }
      return row;
    }

    function record(event: string, details: Record<string, unknown> = {}): Promise<void> {
      if (!names.has(event)) return Promise.resolve();
      const row = project(event, details);
      // Serialize persistence only. Connection work never waits for log writes.
      queue = queue.then(async () => {
        if (!enabled) return;
        entries.push(row); entries = entries.slice(-LIMIT);
        if (event === EVENTS.WORKER_STARTED) { boots.push(row); boots = boots.slice(-16); }
        await storage.set({ [KEY]: { entries, boots } });
      }).catch(() => { writeFailures++; });
      return queue;
    }

    function setEnabled(value: boolean): Promise<void> {
      queue = queue.then(() => { enabled = value === true; }).catch(() => { writeFailures++; });
      return queue;
    }

    async function snapshot(): Promise<ConnectionLogSnapshot> {
      await queue;
      return {
        schema: "ghostlight-connection-log-1",
        context: identity,
        enabled,
        write_failures: writeFailures,
        boots: structuredClone(boots),
        entries: structuredClone(entries)
      };
    }

    return Object.freeze({ record, setEnabled, snapshot });
  }
  return Object.freeze({ KEY, LIMIT, EVENTS, create });
});

export {};
