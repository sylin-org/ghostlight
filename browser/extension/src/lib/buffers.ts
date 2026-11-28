// Ghostlight -- the diagnostics and recording buffers of adapter protocol 4.
import type {
  Delivery,
  DiagnosticsFacts,
  DiagnosticsOp,
  DocumentGuard,
  Encoded,
  GuardDoc,
  RecordingFacts,
  RecordingOp,
  RecordingStopReason,
  WorldCall
} from "../../../protocol/protocol";
import type { ImagePicture, ImageTool } from "./capture";
import type { DiagnosticsStore } from "./diagnostics";
import type { FrameKind, RecordingStore } from "./recording";

export interface SnapshotOwnerEntry {
  loaderId: string;
  fact: {
    url: string;
  };
}

export interface TabSnapshot {
  owner: Map<string, SnapshotOwnerEntry>;
  complete: boolean;
  unseen: string[];
}

export interface BuffersSessionsDeps {
  cdp: (target: { tabId: number }, method: string, params?: Record<string, unknown>) => Promise<any>;
  withLease: <T>(tabId: number, work: () => Promise<T>) => Promise<T>;
  enableDomain: (tabId: number, domain: string) => Promise<boolean>;
  disableDomain: (tabId: number, domain: string) => Promise<void>;
  currentDialog: (tabId: number) => unknown;
}

export interface BuffersInventoryDeps {
  snapshot: (tabId: number) => Promise<TabSnapshot>;
  checkGuard: (guard: DocumentGuard | null | undefined, snap: TabSnapshot) => void;
}

export interface BuffersWorldDeps {
  ambientAll: (tabId: number) => Promise<boolean>;
  withHidden: <T>(tabId: number, work: () => Promise<T>) => Promise<T>;
  callOne: (tabId: number, call: WorldCall, context: Record<string, unknown>) => Promise<unknown>;
}

export interface BuffersChromeDeps {
  tabs?: {
    get?: (tabId: number) => Promise<{ url?: string }>;
  };
  runtime?: {
    sendMessage?: (message: Record<string, unknown>) => Promise<any>;
  };
  offscreen?: {
    hasDocument: () => Promise<boolean>;
    createDocument: (options: { url: string; reasons: string[]; justification: string }) => Promise<void>;
    closeDocument: () => Promise<void>;
  };
  downloads?: {
    download: (options: { url: string; filename: string; saveAs: boolean }) => Promise<number>;
    cancel: (downloadId: number) => Promise<void>;
    search: (query: { id: number }) => Promise<Array<{ state?: string }>>;
    onChanged: {
      addListener: (listener: (delta: { id: number; state?: { current: string } }) => void) => void;
      removeListener: (listener: (delta: { id: number; state?: { current: string } }) => void) => void;
    };
  };
}

export interface EffectWatch {
  dispatched: boolean;
  watch: (tabId: number) => void;
}

export interface ScreencastFrameParams {
  sessionId: number;
  data: string;
}

export interface CommittedEventDetails {
  tabId: number;
  frameId: number;
  url: string;
}

export interface BuffersCreateOptions {
  chromeApi?: BuffersChromeDeps;
  lifecycle?: BuffersSessionsDeps;
  inventory?: BuffersInventoryDeps;
  worldCalls?: BuffersWorldDeps;
  diagnostics?: DiagnosticsStore;
  recording?: RecordingStore;
  imageTool?: ImageTool;
  now?: () => number;
  changed?: () => void;
}

export interface BuffersApi {
  readonly diagnostics: unknown;
  readonly recording: unknown;
  readonly screencastFrame: (tabId: number, params: ScreencastFrameParams) => Promise<void>;
  readonly committed: (details: CommittedEventDetails) => void;
  readonly beforeNavigate: (tabId: number) => void;
  readonly recordingEnded: (tabId: number, recordingId: string, reason: RecordingStopReason | "discarded") => void;
  readonly tabDetached: (tabId: number) => void;
  readonly settle: (reason: RecordingStopReason) => Promise<void>;
  readonly captureExpired: (tabId: number) => Promise<void>;
}

export interface BuffersModule {
  readonly create: (options?: BuffersCreateOptions) => BuffersApi;
}

interface EncoderResponse {
  ok: boolean;
  reason?: string;
  measurements: Encoded;
  mime_type: string;
  data?: string;
  object_url?: string;
}

interface BuffersDeps {
  args: any;
  capture: any;
  diagnosticsApi: any;
  messages: any;
  protocol: any;
  recordingApi: any;
  sessions: any;
  shared: any;
  worldApi: any;
}

(function installGhostlightBuffers(root: GlobalGhostlightRegistry, factory: (deps: BuffersDeps) => BuffersModule) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node
    ? {
      args: require("./arguments.js"),
      capture: require("./capture.js"),
      diagnosticsApi: require("./diagnostics.js"),
      messages: require("./messages.js"),
      protocol: require("./protocol.js"),
      recordingApi: require("./recording.js"),
      sessions: require("./sessions.js"),
      shared: require("./shared.js"),
      worldApi: require("./world.js")
    }
    : {
      args: root.GhostlightArguments,
      capture: root.GhostlightCapture,
      diagnosticsApi: root.GhostlightDiagnostics,
      messages: root.GhostlightMessages,
      protocol: root.GhostlightProtocol,
      recordingApi: root.GhostlightRecording,
      sessions: root.GhostlightSessions,
      shared: root.GhostlightShared,
      worldApi: root.GhostlightWorld
    });
  root.GhostlightBuffers = api;
  if (node) module.exports = api;
})(globalThis, function createGhostlightBuffersApi(deps: BuffersDeps): BuffersModule {
  "use strict";

  const { args: check, capture: captureApi, diagnosticsApi, messages, protocol, recordingApi, sessions, shared, worldApi } = deps;
  const { CDP } = sessions;

  // The `diagnostics` and `recording` primitives. Both keep volatile, bounded state inside the
  // browser (the console and network ring of a tab, and screencast frames) and give it out only when
  // the service asks. Nothing here decides whether to record or what a read may show: the service
  // supplies the document set a read is bound to (`binding`), the documents a recording is allowed
  // to span (`watch`), and the guard each read and delivery is checked against.
  //
  // A diagnostics read resets the tab's ring when its binding differs from the last one, and a
  // top-level navigation begun on a bound tab starts a fresh ring. A recording is interrupted with
  // `document_boundary` the moment a watched tab commits any document, or when its frames no longer
  // show the watched set. Exporting runs the retained frames through the offscreen encoder, which
  // yields one GIF that is downloaded, returned to the service, or handed to a page world call as
  // that call's attachment.

  const DOMAIN = Object.freeze({ RUNTIME: "Runtime", NETWORK: "Network" });
  const SOURCE = Object.freeze({ BOTH: "both", CONSOLE: "console", NETWORK: "network" });
  const DIAGNOSTICS_OP = Object.freeze({ READ: "read", CLEAR: "clear" });
  const RECORDING_OP = Object.freeze({ START: "start", STATUS: "status", STOP: "stop", EXPORT: "export", DISCARD: "discard" });
  const DESTINATION = Object.freeze({ DOWNLOAD: "download", CLIENT: "client", PAGE: "page" });
  const DELIVERY = Object.freeze({ ATTACHED: "attached", DOWNLOADED: "downloaded", RETURNED: "returned" });
  const RESULT = Object.freeze({
    STARTED: "started",
    STATUS: "status",
    STOPPED: "stopped",
    EXPORTED: "exported",
    EXPORT_FAILED: "export_failed",
    DISCARDED: "discarded",
    NOT_FOUND: "not_found"
  });
  const STOP_REASON = protocol.RECORDING_STOP_REASON;
  const RECORDING_STATE = "recording";
  const FRAME_KIND = Object.freeze({ SEED: "seed", SCREENCAST: "screencast", FINAL: "final" } as const);
  const FAILURE = protocol.RECEIPT_FAILURE;
  const ENCODER_DOCUMENT = "offscreen.html";
  const ENCODER_REASON = "BLOBS";
  const ENCODER_JUSTIFICATION = "Decode recording frames and encode one animated GIF away from the service worker.";
  const { OFFSCREEN, TRANSFER } = messages;
  const DOWNLOAD_SETTLE_MS = 30_000;
  const PAGE_DELIVERY_MS = 30_000;
  const REASON_CHARS = 200;
  const RECORDING_ID_CHARS = 160;
  const BINDING_CHARS = 512;
  const FILE_NAME_CHARS = 255;
  const JPEG = "jpeg";

  /** The DiagnosticsFacts of a clear: how many tab rings were dropped. */
  function clearedFacts(count: number): DiagnosticsFacts {
    return { cleared_count: count };
  }

  /**
   * Creates the diagnostics and recording buffers.
   *
   * `lifecycle` is a GhostlightSessions instance, `inventory` a GhostlightInventory and `worldCalls`
   * a GhostlightWorld instance. `diagnostics` is a GhostlightDiagnostics instance, whose events the
   * worker feeds, and `recording` a GhostlightRecording instance created with `onStop` set to this
   * object's `recordingEnded`. `imageTool(base64, mimeType)` opens an encoded image as
   * `GhostlightCapture.openImage` does, the default; it fits a still frame to the recording's size.
   * `changed()` is called after a recording starts or ends, so the worker can refresh the popup and
   * badge. `chromeApi` supplies `tabs`, `runtime`, `offscreen` and `downloads`.
   */
  function create({
    chromeApi = globalThis.chrome as unknown as BuffersChromeDeps,
    lifecycle,
    inventory,
    worldCalls,
    diagnostics,
    recording,
    imageTool = captureApi.openImage,
    now = () => Date.now(),
    changed = () => {}
  }: BuffersCreateOptions = {}): BuffersApi {
    if (!lifecycle?.cdp || !inventory?.snapshot || !worldCalls?.ambientAll) {
      throw new TypeError("the buffers require debugger sessions, an inventory and the world");
    }
    if (!diagnostics?.read || !recording?.start) throw new TypeError("the buffers require the diagnostics and recording stores");
    if (!chromeApi?.tabs?.get) throw new TypeError("the buffers require chrome.tabs");
    const resolvedLifecycle = lifecycle;
    const resolvedInventory = inventory;
    const resolvedWorldCalls = worldCalls;
    const resolvedDiagnostics = diagnostics;
    const resolvedRecording = recording;
    const cdp = resolvedLifecycle.cdp;
    const rootTarget = (tabId: number): { tabId: number } => ({ tabId });
    // tab id -> the documents a recording may span; tab id -> the document set a read is bound to.
    const watches = new Map<number, GuardDoc[]>();
    const bindings = new Map<number, string>();

    // ---- diagnostics --------------------------------------------------------------------------

    async function disableCapture(tabIds: number[]): Promise<void> {
      await Promise.all(tabIds.flatMap((tabId) => [DOMAIN.RUNTIME, DOMAIN.NETWORK]
        .map((domain) => resolvedLifecycle.disableDomain(tabId, domain).catch(() => {}))));
    }

    async function readDiagnostics(op: Extract<DiagnosticsOp, { op: "read" }>): Promise<DiagnosticsFacts> {
      const tabId = op.tab_id;
      return resolvedLifecycle.withLease(tabId, async () => {
        if (!check.absent(op.binding) && bindings.get(tabId) !== op.binding) {
          // A different binding means the admitted documents changed without a tracked boundary.
          if (bindings.has(tabId)) {
            resolvedDiagnostics.forget(tabId);
            await disableCapture([tabId]);
          }
          bindings.set(tabId, op.binding!);
        }
        const captureStarted = resolvedDiagnostics.enable(tabId);
        let sourceStarted = false;
        try {
          if (op.source !== SOURCE.NETWORK) sourceStarted = await resolvedLifecycle.enableDomain(tabId, DOMAIN.RUNTIME) || sourceStarted;
          if (op.source !== SOURCE.CONSOLE) sourceStarted = await resolvedLifecycle.enableDomain(tabId, DOMAIN.NETWORK) || sourceStarted;
        } catch (error) {
          if (captureStarted) {
            resolvedDiagnostics.forget(tabId);
            await disableCapture([tabId]).catch(() => {});
          }
          throw error;
        }
        resolvedInventory.checkGuard(op.guard, await resolvedInventory.snapshot(tabId));
        let result;
        try {
          result = resolvedDiagnostics.read(tabId, {
            source: op.source,
            detail: op.detail,
            match_text: op.match_text ?? undefined,
            after: op.after ?? undefined,
            limit: op.limit
          });
        } catch (error) {
          // The store rejects a cursor that does not belong to this tab's ring.
          if (error instanceof RangeError || error instanceof TypeError) throw check.invalid(error.message);
          throw error;
        }
        return { ...result, capture_started: result.capture_started || sourceStarted, ...clearedFacts(0) };
      });
    }

    async function clearDiagnostics(op: Extract<DiagnosticsOp, { op: "clear" }>): Promise<DiagnosticsFacts> {
      for (const tabId of op.tab_ids) bindings.delete(tabId);
      const cleared = resolvedDiagnostics.forgetMany(op.tab_ids);
      await disableCapture(op.tab_ids);
      return clearedFacts(cleared);
    }

    const diagnosticsPrimitive = check.handler({
      addresses: (request: DiagnosticsOp): boolean => request.op === DIAGNOSTICS_OP.READ,
      tabOf: (request: DiagnosticsOp): number | undefined => (request.op === DIAGNOSTICS_OP.READ ? request.tab_id : undefined),
      validate(request: unknown): void {
        check.requireArgs(request);
        const candidate = request as Record<string, unknown>;
        if (!protocol.isKnown("diagnostics_ops", candidate.op)) throw check.invalid("op must name a diagnostics operation.");
        if (candidate.op === DIAGNOSTICS_OP.CLEAR) {
          const ids = candidate.tab_ids;
          if (!Array.isArray(ids) || ids.length < 1 || ids.length > diagnosticsApi.MAX_CLEAR_TABS) {
            throw check.invalid(`tab_ids must list from 1 to ${diagnosticsApi.MAX_CLEAR_TABS} tabs.`);
          }
          ids.forEach((id) => check.requireTabId(id, "tab_ids entry"));
          if (new Set(ids).size !== ids.length) throw check.invalid("tab_ids must not repeat a tab.");
          return;
        }
        const limits = protocol.vocabulary.limits.diagnostics_limit;
        check.requireTabId(candidate.tab_id);
        if (!protocol.isKnown("diagnostic_sources", candidate.source)) throw check.invalid("source must name a diagnostic source.");
        if (!protocol.isKnown("diagnostic_details", candidate.detail)) throw check.invalid("detail must name a diagnostic detail.");
        check.requireInteger(candidate.limit, "limit", { minimum: limits.min, maximum: limits.max });
        if (!check.absent(candidate.match_text)) check.requireText(candidate.match_text, "match_text", diagnosticsApi.MAX_MATCH_CHARS);
        if (!check.absent(candidate.after)) check.requireText(candidate.after, "after", diagnosticsApi.MAX_CURSOR_CHARS);
        if (!check.absent(candidate.binding)) check.requireText(candidate.binding, "binding", BINDING_CHARS);
        check.optionalGuard(candidate.guard);
      },
      /**
       * Resolves `DiagnosticsFacts`. A read opts the tab in (Runtime and Network, as the source asks),
       * checks the guard, and returns the entries after the cursor. A clear forgets the rings of the
       * named tabs and turns their capture off.
       */
      run(request: DiagnosticsOp): Promise<DiagnosticsFacts> {
        return request.op === DIAGNOSTICS_OP.READ ? readDiagnostics(request) : clearDiagnostics(request);
      }
    });

    // ---- recording ----------------------------------------------------------------------------

    function sameDocuments(admitted: GuardDoc[], snap: TabSnapshot): boolean {
      if (snap.owner.size !== admitted.length) return false;
      return admitted.every((document) => {
        const current = snap.owner.get(document.frame_id);
        return current && current.loaderId === document.loader_id && current.fact.url === document.url;
      });
    }

    // Every document the tab holds goes into the recording's source evidence, watched or not, so a
    // later export can recheck what the frames showed. A snapshot that is incomplete, has unseen
    // documents or cannot be taken leaves that evidence marked incomplete.
    function noteDocuments(tabId: number, snap: TabSnapshot | null): void {
      if (!snap) { resolvedRecording.noteUrl(tabId, null); return; }
      for (const entry of snap.owner.values()) resolvedRecording.noteUrl(tabId, entry.fact.url);
      if (!snap.complete || snap.unseen.length > 0) resolvedRecording.noteUrl(tabId, null);
    }

    async function snapshotOrNull(tabId: number): Promise<TabSnapshot | null> {
      try {
        return await resolvedInventory.snapshot(tabId);
      } catch (_error) {
        return null;
      }
    }

    // True while the tab's recording may keep taking frames. A recording with no watch is never
    // scoped, but it still collects the url of every document it sees. With a watch, the tab's
    // documents must still be exactly the watched set, completely seen; anything else, including
    // not being able to tell, ends the recording at the last verified frame.
    async function scopeCurrent(tabId: number): Promise<boolean> {
      if (!resolvedRecording.activeForTab(tabId)) return false;
      const admitted = watches.get(tabId);
      const snap = await snapshotOrNull(tabId);
      if (!admitted) {
        noteDocuments(tabId, snap);
        return true;
      }
      if (snap && snap.complete && snap.unseen.length === 0 && sameDocuments(admitted, snap)) {
        noteDocuments(tabId, snap);
        return true;
      }
      resolvedRecording.interruptTab(tabId, STOP_REASON.DOCUMENT_BOUNDARY);
      return false;
    }

    // The size a still is kept at: the picture fitted into the recording's frame, never enlarged.
    function stillSize(picture: ImagePicture): { width: number; height: number } {
      const scale = Math.min(1, recordingApi.MAX_WIDTH / picture.width, recordingApi.MAX_HEIGHT / picture.height);
      return { width: Math.max(1, Math.round(picture.width * scale)), height: Math.max(1, Math.round(picture.height * scale)) };
    }

    // One still frame of the tab, taken inside the caller's lease: a photograph of the tab's
    // surface with Ghostlight's own presentation hidden, which leaves the page as it is, then fitted
    // to the recording's frame and encoded off the page. Nothing maps a point through a still, so it
    // is not cut and no layout is read. Resolves true when the frame was kept.
    async function captureFrame(tabId: number, frameKind: FrameKind): Promise<boolean> {
      // A dialog blocks the renderer, so no frame can be taken until it is handled.
      if (resolvedLifecycle.currentDialog(tabId) || !(await scopeCurrent(tabId))) return false;
      const shot = await resolvedWorldCalls.withHidden(tabId, () =>
        cdp(rootTarget(tabId), CDP.PAGE_CAPTURE_SCREENSHOT, captureApi.PHOTOGRAPH)) as { data: string };
      const picture = await imageTool(shot.data, captureApi.PHOTOGRAPH_MIME);
      let data: string;
      try {
        const size = stillSize(picture);
        // Written so that a size that is not a number is refused too.
        if (!(size.width <= recordingApi.MAX_WIDTH && size.height <= recordingApi.MAX_HEIGHT)) {
          throw new Error("recording frame exceeded its negotiated dimensions");
        }
        data = await picture.jpeg({
          crop: { x: 0, y: 0, width: picture.width, height: picture.height },
          ...size,
          quality: recordingApi.JPEG_QUALITY
        });
      } finally {
        picture.close();
      }
      return await scopeCurrent(tabId) && resolvedRecording.append(tabId, data, frameKind, now());
    }

    function requireTab(tabId: number): Promise<{ url?: string }> {
      return check.requireTab(chromeApi.tabs, tabId);
    }

    async function startRecording(op: Extract<RecordingOp, { op: "start" }>): Promise<RecordingFacts> {
      const tabId = op.tab_id;
      const tab = await requireTab(tabId);
      return resolvedLifecycle.withLease(tabId, async () => {
        const started = resolvedRecording.start(tabId, tab.url);
        if (started.existing) return { result: RESULT.STARTED, summary: started.existing, existing: true };
        const state = resolvedRecording.activeForTab(tabId)!;
        if (op.watch) watches.set(tabId, op.watch);
        try {
          await captureFrame(tabId, FRAME_KIND.SEED).catch(() => false);
          if (!resolvedRecording.activeForTab(tabId)) throw new Error("recording ended during startup");
          await cdp(rootTarget(tabId), CDP.PAGE_START_SCREENCAST, {
            format: JPEG,
            quality: recordingApi.JPEG_QUALITY,
            maxWidth: recordingApi.MAX_WIDTH,
            maxHeight: recordingApi.MAX_HEIGHT,
            everyNthFrame: 1
          });
          await resolvedWorldCalls.ambientAll(tabId);
          changed();
          return { result: RESULT.STARTED, summary: resolvedRecording.status(state.id).summary!, existing: false };
        } catch (error) {
          // Discarding an active recording ends it, which stops the screencast and forgets the watch.
          resolvedRecording.discard(state.id);
          throw error;
        }
      });
    }

    function recordingStatus(op: Extract<RecordingOp, { op: "status" }>): RecordingFacts {
      const selected = resolvedRecording.status(op.recording_id);
      return selected.summary ? { result: RESULT.STATUS, summary: selected.summary } : { result: RESULT.NOT_FOUND };
    }

    async function stopRecording(op: Extract<RecordingOp, { op: "stop" }>): Promise<RecordingFacts> {
      const selected = resolvedRecording.beginStop(op.recording_id);
      if (!selected.state) return { result: RESULT.NOT_FOUND };
      const state = selected.state;
      if (state.state !== RECORDING_STATE) return { result: RESULT.STOPPED, summary: selected.summary, changed: false };
      try {
        await resolvedLifecycle.withLease(state.tabId, async () => {
          await captureFrame(state.tabId, FRAME_KIND.FINAL).catch(() => false);
          await cdp(rootTarget(state.tabId), CDP.PAGE_STOP_SCREENCAST);
        });
        const summary = resolvedRecording.finishStop(state, STOP_REASON.EXPLICIT);
        return { result: RESULT.STOPPED, summary, changed: true };
      } catch (error) {
        resolvedRecording.interruptTab(state.tabId, STOP_REASON.BROWSER_DETACHED);
        throw error;
      }
    }

    function discardRecording(op: Extract<RecordingOp, { op: "discard" }>): RecordingFacts {
      const discarded = resolvedRecording.discard(op.recording_id);
      if (discarded.notFound || !discarded.recordingId) return { result: RESULT.NOT_FOUND };
      return { result: RESULT.DISCARDED, recording_id: discarded.recordingId, released_bytes: discarded.releasedBytes };
    }

    // The encoder lives in an offscreen document because Chrome may evict this worker mid-encode,
    // and because object URLs, the way a GIF reaches the download mechanism without anyone reading
    // its bytes, do not exist in a service worker at all.
    let encoderSetup: Promise<void> | null = null;

    async function ensureEncoder(): Promise<void> {
      if (await chromeApi.offscreen!.hasDocument()) return;
      encoderSetup ??= chromeApi.offscreen!.createDocument({
        url: ENCODER_DOCUMENT,
        reasons: [ENCODER_REASON],
        justification: ENCODER_JUSTIFICATION
      }).finally(() => { encoderSetup = null; });
      await encoderSetup;
    }

    async function askEncoder(message: Record<string, unknown>): Promise<EncoderResponse> {
      await ensureEncoder();
      const response = await chromeApi.runtime!.sendMessage!({ target: OFFSCREEN.TARGET, ...message }) as EncoderResponse | undefined;
      if (!response?.ok) throw new Error(response?.reason || "recording encoding failed");
      return response;
    }

    // An open offscreen document keeps this worker awake, and a worker that never sleeps never
    // forgets recording bytes. Closing it is part of the volatility promise, not tidiness.
    async function closeEncoder(): Promise<void> {
      try {
        if (await chromeApi.offscreen!.hasDocument()) await chromeApi.offscreen!.closeDocument();
      } catch (_error) { /* the document is gone either way */ }
    }

    function downloadSettled(downloadId: number): Promise<void> {
      return new Promise((resolve, reject) => {
        const downloads = chromeApi.downloads!;
        const settle = (error?: Error): void => {
          downloads.onChanged.removeListener(watch);
          clearTimeout(timer);
          if (error) reject(error); else resolve();
        };
        const observe = (state?: string): void => {
          if (state === "complete") settle();
          if (state === "interrupted") settle(new Error("the browser could not write the replay"));
        };
        const watch = (delta: { id: number; state?: { current: string } }): void => {
          if (delta.id === downloadId && delta.state) observe(delta.state.current);
        };
        const timer = setTimeout(() => {
          // The caller revokes the source blob URL the instant this settles. Stopping the download
          // first means the write has really stopped by the time the URL disappears.
          downloads.cancel(downloadId).catch(() => {});
          settle(new Error("the browser did not finish writing the replay"));
        }, DOWNLOAD_SETTLE_MS);
        downloads.onChanged.addListener(watch);
        // The download can finish before the listener attaches, and then no change ever arrives.
        downloads.search({ id: downloadId }).then(([item]) => observe(item?.state)).catch(() => {});
      });
    }

    async function deliverToPage(
      destination: Extract<Extract<RecordingOp, { op: "export" }>["destination"], { destination: "page" }>,
      encoded: EncoderResponse,
      fx: EffectWatch,
      correlation: string
    ): Promise<Delivery> {
      const tabId = destination.tab_id;
      return resolvedLifecycle.withLease(tabId, async () => {
        const snap = await resolvedInventory.snapshot(tabId);
        resolvedInventory.checkGuard(destination.guard, snap);
        fx.watch(tabId);
        const answer = await resolvedWorldCalls.callOne(tabId, destination.call, {
          correlation,
          token: `${correlation}:replay`,
          deadline: now() + PAGE_DELIVERY_MS,
          snap,
          attachment: { media_type: encoded.mime_type, data: encoded.data, size: encoded.measurements.byte_count }
        });
        fx.dispatched = worldApi.started(answer);
        if (!worldApi.okAnswer(answer)) throw new Error("the page did not accept the replay");
        return { delivery: DELIVERY.ATTACHED, tab_id: tabId };
      });
    }

    async function deliver(
      destination: Extract<RecordingOp, { op: "export" }>["destination"],
      encoded: EncoderResponse,
      fx: EffectWatch,
      correlation: string
    ): Promise<Delivery> {
      if (destination.destination === DESTINATION.PAGE) return deliverToPage(destination, encoded, fx, correlation);
      if (destination.destination === DESTINATION.DOWNLOAD) {
        const downloadId = await chromeApi.downloads!.download({ url: encoded.object_url!, filename: destination.file_name, saveAs: false });
        await downloadSettled(downloadId);
        return { delivery: DELIVERY.DOWNLOADED };
      }
      return { delivery: DELIVERY.RETURNED, mime_type: encoded.mime_type, data: encoded.data! };
    }

    // One command, one artifact. The service says where the result goes; the browser records,
    // encodes, and delivers. The frames never leave. A guard that fails right before a page delivery
    // is a failure of the primitive, because the service must learn that the page changed; any other
    // trouble encoding or delivering is an `export_failed` result with its reason.
    async function exportRecording(op: Extract<RecordingOp, { op: "export" }>, fx: EffectWatch, correlation: string): Promise<RecordingFacts> {
      const selected = resolvedRecording.retained(op.recording_id);
      if (selected.notFound || !selected.summary) return { result: RESULT.NOT_FOUND };
      const destination = op.destination;
      let encoded: EncoderResponse | null = null;
      try {
        encoded = await askEncoder({
          kind: OFFSCREEN.ENCODE,
          frames: selected.frames,
          max_bytes: op.max_output_bytes,
          // Bytes take exactly one form, chosen by where they are going: an object URL the browser
          // downloads without anyone reading it, or base64 for a destination that must.
          transfer: destination.destination === DESTINATION.DOWNLOAD ? TRANSFER.OBJECT_URL : TRANSFER.BASE64
        });
        const delivery = await deliver(destination, encoded, fx, correlation);
        return { result: RESULT.EXPORTED, summary: selected.summary, encoded: encoded.measurements, delivery };
      } catch (error: unknown) {
        const coded = error as { code?: string; message?: unknown } | null;
        if (coded?.code === FAILURE.DOCUMENT_CHANGED) throw error;
        return { result: RESULT.EXPORT_FAILED, reason: shared.bounded(coded?.message ?? error, REASON_CHARS) };
      } finally {
        if (encoded?.object_url) {
          await chromeApi.runtime!.sendMessage!({ target: OFFSCREEN.TARGET, kind: OFFSCREEN.RELEASE, object_url: encoded.object_url }).catch(() => {});
        }
        await closeEncoder();
      }
    }

    const recordingPrimitive = check.handler({
      addresses: (request: RecordingOp): boolean => request.op === RECORDING_OP.START
        || (request.op === RECORDING_OP.EXPORT && request.destination?.destination === DESTINATION.PAGE),
      tabOf: (request: RecordingOp): number | undefined => (
        request.op === RECORDING_OP.EXPORT
          ? (request.destination as { tab_id?: number }).tab_id
          : (request as { tab_id?: number }).tab_id
      ),
      validate(request: unknown): void {
        check.requireArgs(request);
        const candidate = request as Record<string, unknown>;
        if (!protocol.isKnown("recording_ops", candidate.op)) throw check.invalid("op must name a recording operation.");
        if (candidate.op === RECORDING_OP.START) {
          check.requireTabId(candidate.tab_id);
          if (check.absent(candidate.watch)) return;
          if (!Array.isArray(candidate.watch) || candidate.watch.length > protocol.MAX_WORLD_CALLS) {
            throw check.invalid(`watch must list at most ${protocol.MAX_WORLD_CALLS} documents.`);
          }
          candidate.watch.forEach((document, index) => check.requireDocument(document, `watch[${index}]`));
          return;
        }
        check.requireText(candidate.recording_id, "recording_id", RECORDING_ID_CHARS);
        if (candidate.op !== RECORDING_OP.EXPORT) return;
        check.requireInteger(candidate.max_output_bytes, "max_output_bytes", { minimum: 1 });
        const destination = candidate.destination;
        if (!check.isObject(destination) || !protocol.isKnown("recording_destinations", (destination as Record<string, unknown>).destination)) {
          throw check.invalid("destination must name a recording destination.");
        }
        const destinationRecord = destination as Record<string, unknown>;
        if (destinationRecord.destination === DESTINATION.DOWNLOAD) {
          check.requireText(destinationRecord.file_name, "destination.file_name", FILE_NAME_CHARS);
        }
        if (destinationRecord.destination === DESTINATION.PAGE) {
          check.requireTabId(destinationRecord.tab_id, "destination.tab_id");
          check.requireWorldCall(destinationRecord.call, "destination.call");
          check.optionalGuard(destinationRecord.guard, "destination.guard");
        }
      },
      /**
       * Resolves `RecordingFacts`. `start` takes a seed frame and starts the screencast, reporting
       * the recording already running on the tab when there is one. `status`, `stop` and `discard`
       * act on the named recording and answer `not_found` for one that is gone. `export` encodes the
       * retained frames and delivers the GIF to its destination.
       */
      run(request: RecordingOp, fx: EffectWatch, correlation: string): RecordingFacts | Promise<RecordingFacts> {
        switch (request.op) {
          case RECORDING_OP.START: return startRecording(request);
          case RECORDING_OP.STATUS: return recordingStatus(request);
          case RECORDING_OP.STOP: return stopRecording(request);
          case RECORDING_OP.EXPORT: return exportRecording(request, fx, correlation);
          default: return discardRecording(request);
        }
      }
    });

    // ---- events the worker feeds --------------------------------------------------------------

    /**
     * Takes one `Page.screencastFrame` of a tab: acknowledges it so the compositor keeps sending,
     * and keeps it when the recording's watched documents are still the tab's documents.
     */
    async function screencastFrame(tabId: number, params: ScreencastFrameParams): Promise<void> {
      try {
        await cdp(rootTarget(tabId), CDP.PAGE_SCREENCAST_FRAME_ACK, { sessionId: params.sessionId });
      } catch (_error) { /* a detached target has no compositor flow left to unblock */ }
      if (await scopeCurrent(tabId)) resolvedRecording.append(tabId, params.data, FRAME_KIND.SCREENCAST, now());
    }

    /**
     * Takes a `webNavigation.onCommitted` event. Any frame committing on a tab whose recording is
     * watched ends the recording at a document boundary. A top-frame commit adds its url to the
     * recording's source urls.
     */
    function committed({ tabId, frameId, url }: CommittedEventDetails): void {
      if (watches.has(tabId)) resolvedRecording.interruptTab(tabId, STOP_REASON.DOCUMENT_BOUNDARY);
      if (frameId === 0) resolvedRecording.noteUrl(tabId, url);
    }

    /**
     * Takes a top-frame `webNavigation.onBeforeNavigate` event. A tab with diagnostics capture,
     * bound or not, starts a fresh ring for the new document and keeps its Runtime and Network
     * capture on, so the navigation itself stays observable. Its binding, if any, ends with the
     * document it named.
     */
    function beforeNavigate(tabId: number): void {
      bindings.delete(tabId);
      if (resolvedDiagnostics.forget(tabId)) resolvedDiagnostics.enable(tabId);
    }

    /**
     * Takes the end of a recording (the `onStop` hook of the recording store). Forgets its watch,
     * stops the screencast unless the stop did that itself, and refreshes the page flag.
     */
    function recordingEnded(tabId: number, _recordingId: string, reason: RecordingStopReason | "discarded"): void {
      watches.delete(tabId);
      if (reason !== STOP_REASON.EXPLICIT) cdp(rootTarget(tabId), CDP.PAGE_STOP_SCREENCAST).catch(() => {});
      resolvedWorldCalls.ambientAll(tabId).catch(() => {});
      changed();
    }

    /** Takes a debugger detach: the tab's recording is interrupted and its diagnostics forgotten. */
    function tabDetached(tabId: number): void {
      resolvedRecording.interruptTab(tabId, STOP_REASON.BROWSER_DETACHED);
      resolvedDiagnostics.forget(tabId);
      bindings.delete(tabId);
    }

    /**
     * Settles the state that must not outlive a boundary, such as the service going or the person
     * holding runtime: every recording is interrupted with `reason`, and every diagnostics ring is
     * dropped with its capture turned off and its read binding forgotten.
     */
    async function settle(reason: RecordingStopReason): Promise<void> {
      resolvedRecording.interruptAll(reason);
      await disableCapture(resolvedDiagnostics.clearAll());
      bindings.clear();
    }

    /** Turns off the capture of one tab whose diagnostics ring expired. */
    async function captureExpired(tabId: number): Promise<void> {
      await disableCapture([tabId]);
    }

    return Object.freeze({
      diagnostics: diagnosticsPrimitive,
      recording: recordingPrimitive,
      screencastFrame,
      committed,
      beforeNavigate,
      recordingEnded,
      tabDetached,
      settle,
      captureExpired
    });
  }

  return Object.freeze({ create });
});

export {};
