// Ghostlight -- the reassembly of chunked service commands of adapter protocol 4: bounded in
// count, size and time, and verified by SHA-256 before the command it carries runs.
import type { CommandChunkFrame, RequestFrame } from "../../../protocol/protocol.d.ts";
import type { GhostlightProtocolApi } from "./protocol.ts";

export interface CommandChunksDeps {
  protocol: GhostlightProtocolApi;
}

export type ChunkTimerHandle = number | { unref?: () => void };

export interface CommandChunksCreateOptions {
  decodeBase64(data: string): Uint8Array;
  decodeUtf8(bytes: Uint8Array): string;
  sha256Hex(bytes: Uint8Array): Promise<string> | string;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => ChunkTimerHandle;
  clearTimer?: (handle: ChunkTimerHandle) => void;
  maxActive?: number;
  maxBytes?: number;
  maxTotalBytes?: number;
  maxChunks?: number;
  maxChunkBytes?: number;
  maxCompleted?: number;
  ttlMs?: number;
}

export interface CommandChunksStats {
  active: number;
  bytes: number;
  completed: number;
}

export interface CommandChunksInstance {
  accept(
    frame: unknown,
    deliver: (request: RequestFrame) => void,
    reject: (correlation: string | null, reason: string) => void
  ): void;
  clear(): void;
  stats(): CommandChunksStats;
}

export interface GhostlightCommandChunksApi {
  readonly DEFAULT_MAX_COMPLETED: 256;
  create(options: CommandChunksCreateOptions): CommandChunksInstance;
}

interface TransferState {
  correlation: string;
  count: number;
  totalBytes: number;
  sha256: string;
  chunks: Array<Uint8Array | null>;
  received: number;
  receivedBytes: number;
  completing: boolean;
  cancelled: boolean;
  timer: ChunkTimerHandle | null;
  expiresAt: number;
}

interface CompletedTransfer {
  expiresAt: number;
  timer: ChunkTimerHandle | null;
}

(function installGhostlightCommandChunks(
  root: GlobalGhostlightRegistry,
  factory: (deps: CommandChunksDeps) => GhostlightCommandChunksApi
) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? { protocol: require("./protocol.js") } : { protocol: root.GhostlightProtocol });
  root.GhostlightCommandChunks = api;
  if (node) module.exports = api;
})(globalThis, function createGhostlightCommandChunksApi(deps: CommandChunksDeps): GhostlightCommandChunksApi {
  "use strict";

  const { protocol } = deps;

  const DEFAULT_MAX_ACTIVE = 2;
  const DEFAULT_MAX_BYTES = protocol.TRANSFER_MAX_BYTES;
  const DEFAULT_MAX_TOTAL_BYTES = 12 * 1024 * 1024;
  const DEFAULT_MAX_CHUNKS = protocol.TRANSFER_MAX_CHUNKS;
  const DEFAULT_MAX_CHUNK_BYTES = protocol.CHUNK_PAYLOAD_BYTES;
  const DEFAULT_MAX_COMPLETED = 256 as const;
  const DEFAULT_TTL_MS = 15_000;
  const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

  function create({
    decodeBase64,
    decodeUtf8,
    sha256Hex,
    now = Date.now,
    setTimer = setTimeout,
    clearTimer = clearTimeout as (handle: ChunkTimerHandle) => void,
    maxActive = DEFAULT_MAX_ACTIVE,
    maxBytes = DEFAULT_MAX_BYTES,
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    maxChunks = DEFAULT_MAX_CHUNKS,
    maxChunkBytes = DEFAULT_MAX_CHUNK_BYTES,
    maxCompleted = DEFAULT_MAX_COMPLETED,
    ttlMs = DEFAULT_TTL_MS
  }: CommandChunksCreateOptions): CommandChunksInstance {
    if (typeof decodeBase64 !== "function" || typeof decodeUtf8 !== "function" || typeof sha256Hex !== "function") {
      throw new TypeError("command chunks require base64, UTF-8, and SHA-256 adapters");
    }
    if (typeof now !== "function") throw new TypeError("command chunks require a clock");
    if (!Number.isSafeInteger(maxCompleted) || maxCompleted < 1) {
      throw new TypeError("maxCompleted must be a positive integer");
    }
    const transfers = new Map<string, TransferState>();
    const completedTransfers = new Map<string, CompletedTransfer>();
    let heldBytes = 0;

    function currentTime(): number {
      const value = Number(now());
      return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
    }

    function erase(transferId: string): void {
      const transfer = transfers.get(transferId);
      if (!transfer) return;
      transfers.delete(transferId);
      transfer.cancelled = true;
      if (transfer.timer) clearTimer(transfer.timer);
      heldBytes = Math.max(0, heldBytes - transfer.receivedBytes);
      for (const chunk of transfer.chunks) {
        if (chunk instanceof Uint8Array) chunk.fill(0);
      }
      transfer.chunks.fill(null);
    }

    function eraseCompleted(transferId: string, expected: CompletedTransfer | null = null): void {
      const completed = completedTransfers.get(transferId);
      if (!completed || (expected && completed !== expected)) return;
      completedTransfers.delete(transferId);
      if (completed.timer !== null) clearTimer(completed.timer);
    }

    function pruneCompleted(): void {
      const time = currentTime();
      for (const [transferId, completed] of completedTransfers) {
        if (time < completed.expiresAt) break;
        eraseCompleted(transferId, completed);
      }
    }

    function completedTransfer(transferId: string): CompletedTransfer | null {
      pruneCompleted();
      return completedTransfers.get(transferId) ?? null;
    }

    function rememberCompleted(transferId: string): boolean {
      pruneCompleted();
      if (completedTransfers.size >= maxCompleted) return false;
      const completed: CompletedTransfer = {
        expiresAt: currentTime() + ttlMs,
        timer: null
      };
      completedTransfers.set(transferId, completed);
      completed.timer = setTimer(() => eraseCompleted(transferId, completed), ttlMs);
      (completed.timer as { unref?: () => void } | null)?.unref?.();
      return true;
    }

    function clear(): void {
      for (const transferId of Array.from(transfers.keys())) erase(transferId);
      for (const transferId of Array.from(completedTransfers.keys())) eraseCompleted(transferId);
    }

    function fail(
      frame: unknown,
      reason: string,
      reject: (correlation: string | null, reason: string) => void,
      expected: TransferState | null = null
    ): void {
      const candidate = frame && typeof frame === "object" ? (frame as Record<string, unknown>) : null;
      if (expected && typeof candidate?.transfer_id === "string" && transfers.get(candidate.transfer_id) !== expected) return;
      if (expected && typeof candidate?.transfer_id !== "string") return;
      if (typeof candidate?.transfer_id === "string") erase(candidate.transfer_id);
      const correlation = expected?.correlation
        ?? (typeof candidate?.correlation === "string" ? candidate.correlation : null);
      reject(correlation, reason);
    }

    function valid(frame: unknown): frame is CommandChunkFrame {
      if (!frame || typeof frame !== "object") return false;
      const candidate = frame as Record<string, unknown>;
      return candidate.kind === "command_chunk"
        && typeof candidate.transfer_id === "string" && candidate.transfer_id.length > 0 && candidate.transfer_id.length <= 160
        && typeof candidate.correlation === "string" && candidate.correlation.length > 0 && candidate.correlation.length <= 160
        && typeof candidate.index === "number" && Number.isSafeInteger(candidate.index) && candidate.index >= 0
        && typeof candidate.count === "number" && Number.isSafeInteger(candidate.count) && candidate.count > 0 && candidate.count <= maxChunks
        && candidate.index < candidate.count
        && typeof candidate.total_bytes === "number" && Number.isSafeInteger(candidate.total_bytes) && candidate.total_bytes > 0 && candidate.total_bytes <= maxBytes
        && candidate.total_bytes <= candidate.count * maxChunkBytes
        && typeof candidate.sha256 === "string" && /^[0-9a-f]{64}$/.test(candidate.sha256)
        && typeof candidate.data === "string" && candidate.data.length > 0
        && candidate.data.length % 4 === 0 && BASE64_PATTERN.test(candidate.data);
    }

    function accept(
      frame: unknown,
      deliver: (request: RequestFrame) => void,
      reject: (correlation: string | null, reason: string) => void
    ): void {
      const raw = frame && typeof frame === "object" ? (frame as Record<string, unknown>) : null;
      if (typeof raw?.transfer_id === "string" && completedTransfer(raw.transfer_id)) return;
      if (!valid(frame)) {
        const existing = typeof raw?.transfer_id === "string"
          ? transfers.get(raw.transfer_id) ?? null
          : null;
        fail(frame, "invalid chunk metadata", reject, existing);
        return;
      }
      let transfer = transfers.get(frame.transfer_id);
      if (!transfer) {
        pruneCompleted();
        if (completedTransfers.size >= maxCompleted) {
          fail(frame, "command transfer completion ledger is full", reject);
          return;
        }
        if (transfers.size >= maxActive) {
          fail(frame, "too many concurrent command transfers", reject);
          return;
        }
        const createdTransfer: TransferState = {
          correlation: frame.correlation,
          count: frame.count,
          totalBytes: frame.total_bytes,
          sha256: frame.sha256,
          chunks: new Array<Uint8Array | null>(frame.count).fill(null),
          received: 0,
          receivedBytes: 0,
          completing: false,
          cancelled: false,
          timer: null,
          expiresAt: currentTime() + ttlMs
        };
        transfer = createdTransfer;
        transfers.set(frame.transfer_id, createdTransfer);
        createdTransfer.timer = setTimer(
          () => fail(frame, "command transfer expired", reject, createdTransfer),
          ttlMs
        );
      } else if (currentTime() >= transfer.expiresAt) {
        fail(frame, "command transfer expired", reject, transfer);
        return;
      }
      if (transfer.completing || transfer.correlation !== frame.correlation
        || transfer.count !== frame.count || transfer.totalBytes !== frame.total_bytes
        || transfer.sha256 !== frame.sha256 || transfer.chunks[frame.index] !== null) {
        fail(frame, "duplicate or inconsistent command chunk", reject, transfer);
        return;
      }

      let bytes: Uint8Array;
      const remainingBytes = Math.min(
        transfer.totalBytes - transfer.receivedBytes,
        maxTotalBytes - heldBytes,
        maxChunkBytes
      );
      if (remainingBytes < 1 || frame.data.length > 4 * Math.ceil(remainingBytes / 3)) {
        fail(frame, "command transfer memory bound exceeded", reject, transfer);
        return;
      }
      try {
        bytes = decodeBase64(frame.data);
      } catch (_error) {
        fail(frame, "invalid base64 command chunk", reject, transfer);
        return;
      }
      if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > maxChunkBytes
        || transfer.receivedBytes + bytes.length > transfer.totalBytes
        || heldBytes + bytes.length > maxTotalBytes) {
        if (bytes instanceof Uint8Array) bytes.fill(0);
        fail(frame, "command transfer memory bound exceeded", reject, transfer);
        return;
      }
      transfer.chunks[frame.index] = bytes;
      transfer.received += 1;
      transfer.receivedBytes += bytes.length;
      heldBytes += bytes.length;
      if (transfer.received !== transfer.count) return;

      transfer.completing = true;
      if (transfer.timer !== null) clearTimer(transfer.timer);
      const completedRef = transfer;
      Promise.resolve().then(async () => {
        if (completedRef.receivedBytes !== completedRef.totalBytes) {
          fail(frame, "command transfer byte count mismatch", reject, completedRef);
          return;
        }
        const joined = new Uint8Array(completedRef.totalBytes);
        let offset = 0;
        for (const chunk of completedRef.chunks) {
          if (!chunk) {
            joined.fill(0);
            fail(frame, "command transfer byte count mismatch", reject, completedRef);
            return;
          }
          joined.set(chunk, offset);
          offset += chunk.length;
        }
        const digest = await sha256Hex(joined);
        if (completedRef.cancelled || transfers.get(frame.transfer_id) !== completedRef) {
          joined.fill(0);
          return;
        }
        if (digest !== completedRef.sha256) {
          joined.fill(0);
          fail(frame, "command transfer digest mismatch", reject, completedRef);
          return;
        }
        if (currentTime() >= completedRef.expiresAt) {
          joined.fill(0);
          fail(frame, "command transfer expired", reject, completedRef);
          return;
        }
        let request: unknown;
        try {
          request = JSON.parse(decodeUtf8(joined));
        } catch (_error) {
          joined.fill(0);
          fail(frame, "command transfer is not UTF-8 JSON", reject, completedRef);
          return;
        }
        joined.fill(0);
        const parsed = request as Partial<RequestFrame> | null | undefined;
        if (parsed?.kind !== "request" || parsed.correlation !== completedRef.correlation) {
          fail(frame, "command transfer correlation mismatch", reject, completedRef);
          return;
        }
        if (completedRef.cancelled || transfers.get(frame.transfer_id) !== completedRef) {
          joined.fill(0);
          return;
        }
        if (!rememberCompleted(frame.transfer_id)) {
          fail(frame, "command transfer completion ledger is full", reject, completedRef);
          return;
        }
        erase(frame.transfer_id);
        deliver(parsed as RequestFrame);
      }).catch(() => fail(frame, "command transfer verification failed", reject, completedRef));
    }

    return Object.freeze({
      accept,
      clear,
      stats: () => ({ active: transfers.size, bytes: heldBytes, completed: completedTransfers.size })
    });
  }

  return Object.freeze({ DEFAULT_MAX_COMPLETED, create });
});

export {};
