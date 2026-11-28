// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- the isolated-world page runtime, adapter protocol 4.
//
// The extension wraps the bundled script as `function(__ghostlightAssetId) { <bundle> }` and runs
// it once per document in the `ghostlight` isolated world. Everything defined here and in its
// imported modules stays inside the bundle's closure; the only property left on the world's global
// is the frozen runtime object at the end.

import type { AssetErrorCode, NoticeSignal, WorldReply } from "../../protocol/protocol";
import { AssetError, ERROR_CODES } from "./errors";
import {
  shared,
  type AmbientLocalFacts,
  type CancelSignal,
  type PresentationPreferences,
  type WorldAttachment,
  type WorldEnv
} from "./shared";
import { createContent, type WorldPayload } from "./content";

declare const __ghostlightAssetId: string;

export interface GhostlightRuntimeCallOptions {
  local?: AmbientLocalFacts;
  token?: string;
  attachment?: WorldAttachment | null;
  owner?: Element | null;
}

export interface GhostlightRuntime {
  readonly id: string;
  call(message: unknown, options?: GhostlightRuntimeCallOptions): Promise<WorldReply>;
  cancel(token: string): boolean;
  ambient(local: AmbientLocalFacts): boolean;
  present(signal: NoticeSignal, local?: { preferences?: PresentationPreferences }): boolean;
  dispose(): void;
}

declare global {
  var __ghostlightRuntime: GhostlightRuntime | undefined;
}

function installGhostlightWorld(ID: string): void {
  const previous = globalThis.__ghostlightRuntime;
  if (previous?.id === ID) return;
  try {
    previous?.dispose();
  } catch {
    // Ignore errors when disposing a predecessor runtime.
  }

  const IS_TOP = window.self === window.top;
  const EPOCH = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");
  const disposers: Array<() => void> = [];
  const tokens = new Map<string, CancelSignal>();
  const world: WorldEnv = Object.freeze({ IS_TOP, EPOCH, onDispose: (fn: () => void) => disposers.push(fn) });

  const { dispatch, applyAmbient, renderPresentation } = createContent(world);

  const failure = (e: unknown): WorldReply => {
    const err = e as { code?: string; message?: unknown } | null | undefined;
    const known = typeof err?.code === "string" && (Object.values(ERROR_CODES) as string[]).includes(err.code);
    const error: { code: AssetErrorCode; message: string; detail?: unknown } = {
      code: (known ? err!.code : ERROR_CODES.pageException) as AssetErrorCode,
      message: shared.bounded(err?.message ?? e, 500)
    };
    if (e instanceof AssetError && e.detail !== undefined) error.detail = e.detail;
    return { ok: false, error };
  };

  globalThis.__ghostlightRuntime = Object.freeze({
    id: ID,
    async call(message: unknown, { local, token, attachment, owner }: GhostlightRuntimeCallOptions = {}): Promise<WorldReply> {
      const msg = message as Partial<WorldPayload> | null | undefined;
      if (typeof msg?.kind !== "string") return failure(new AssetError(ERROR_CODES.invalidRequest, "world call requires a kind"));
      const signal: CancelSignal = { cancelled: false };
      // The locators this call followed to a node the page proved is their control.
      const rebound: string[] = [];
      if (token) tokens.set(token, signal);
      try {
        if (local) applyAmbient(local);
        const value = (await dispatch(msg as WorldPayload, { signal, attachment, owner, rebound })) ?? null;
        return rebound.length ? { ok: true, value, rebound } : { ok: true, value };
      } catch (e) {
        return failure(e);
      } finally {
        if (token) tokens.delete(token);
      }
    },
    cancel(token: string): boolean {
      const s = tokens.get(token);
      if (s) s.cancelled = true;
      return Boolean(s);
    },
    ambient(local: AmbientLocalFacts): boolean {
      applyAmbient(local);
      return true;
    },
    present(signal: NoticeSignal, local?: { preferences?: PresentationPreferences }): boolean {
      return renderPresentation(signal, local?.preferences ?? {});
    },
    dispose(): void {
      for (const s of tokens.values()) s.cancelled = true;
      tokens.clear();
      for (const fn of disposers.splice(0).reverse()) {
        try {
          fn();
        } catch {
          // Ignore individual disposer errors during teardown.
        }
      }
      if (globalThis.__ghostlightRuntime?.id === ID) delete globalThis.__ghostlightRuntime;
    }
  });
}

installGhostlightWorld(__ghostlightAssetId);
