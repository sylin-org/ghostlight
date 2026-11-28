(function installGhostlightBuffers(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? {
    args: require("./arguments.js"),
    capture: require("./capture.js"),
    diagnosticsApi: require("./diagnostics.js"),
    messages: require("./messages.js"),
    protocol: require("./protocol.js"),
    recordingApi: require("./recording.js"),
    sessions: require("./sessions.js"),
    shared: require("./shared.js"),
    worldApi: require("./world.js")
  } : {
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
})(globalThis, function createGhostlightBuffersApi(deps) {
  "use strict";
  const { args: check, capture: captureApi, diagnosticsApi, messages, protocol, recordingApi, sessions, shared, worldApi } = deps;
  const { CDP } = sessions;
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
  const FRAME_KIND = Object.freeze({ SEED: "seed", SCREENCAST: "screencast", FINAL: "final" });
  const FAILURE = protocol.RECEIPT_FAILURE;
  const ENCODER_DOCUMENT = "offscreen.html";
  const ENCODER_REASON = "BLOBS";
  const ENCODER_JUSTIFICATION = "Decode recording frames and encode one animated GIF away from the service worker.";
  const { OFFSCREEN, TRANSFER } = messages;
  const DOWNLOAD_SETTLE_MS = 3e4;
  const PAGE_DELIVERY_MS = 3e4;
  const REASON_CHARS = 200;
  const RECORDING_ID_CHARS = 160;
  const BINDING_CHARS = 512;
  const FILE_NAME_CHARS = 255;
  const JPEG = "jpeg";
  function clearedFacts(count) {
    return { cleared_count: count };
  }
  function create({
    chromeApi = globalThis.chrome,
    lifecycle,
    inventory,
    worldCalls,
    diagnostics,
    recording,
    imageTool = captureApi.openImage,
    now = () => Date.now(),
    changed = () => {
    }
  } = {}) {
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
    const rootTarget = (tabId) => ({ tabId });
    const watches = /* @__PURE__ */ new Map();
    const bindings = /* @__PURE__ */ new Map();
    async function disableCapture(tabIds) {
      await Promise.all(tabIds.flatMap((tabId) => [DOMAIN.RUNTIME, DOMAIN.NETWORK].map((domain) => resolvedLifecycle.disableDomain(tabId, domain).catch(() => {
      }))));
    }
    async function readDiagnostics(op) {
      const tabId = op.tab_id;
      return resolvedLifecycle.withLease(tabId, async () => {
        if (!check.absent(op.binding) && bindings.get(tabId) !== op.binding) {
          if (bindings.has(tabId)) {
            resolvedDiagnostics.forget(tabId);
            await disableCapture([tabId]);
          }
          bindings.set(tabId, op.binding);
        }
        const captureStarted = resolvedDiagnostics.enable(tabId);
        let sourceStarted = false;
        try {
          if (op.source !== SOURCE.NETWORK) sourceStarted = await resolvedLifecycle.enableDomain(tabId, DOMAIN.RUNTIME) || sourceStarted;
          if (op.source !== SOURCE.CONSOLE) sourceStarted = await resolvedLifecycle.enableDomain(tabId, DOMAIN.NETWORK) || sourceStarted;
        } catch (error) {
          if (captureStarted) {
            resolvedDiagnostics.forget(tabId);
            await disableCapture([tabId]).catch(() => {
            });
          }
          throw error;
        }
        resolvedInventory.checkGuard(op.guard, await resolvedInventory.snapshot(tabId));
        let result;
        try {
          result = resolvedDiagnostics.read(tabId, {
            source: op.source,
            detail: op.detail,
            match_text: op.match_text ?? void 0,
            after: op.after ?? void 0,
            limit: op.limit
          });
        } catch (error) {
          if (error instanceof RangeError || error instanceof TypeError) throw check.invalid(error.message);
          throw error;
        }
        return { ...result, capture_started: result.capture_started || sourceStarted, ...clearedFacts(0) };
      });
    }
    async function clearDiagnostics(op) {
      for (const tabId of op.tab_ids) bindings.delete(tabId);
      const cleared = resolvedDiagnostics.forgetMany(op.tab_ids);
      await disableCapture(op.tab_ids);
      return clearedFacts(cleared);
    }
    const diagnosticsPrimitive = check.handler({
      addresses: (request) => request.op === DIAGNOSTICS_OP.READ,
      tabOf: (request) => request.op === DIAGNOSTICS_OP.READ ? request.tab_id : void 0,
      validate(request) {
        check.requireArgs(request);
        const candidate = request;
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
      run(request) {
        return request.op === DIAGNOSTICS_OP.READ ? readDiagnostics(request) : clearDiagnostics(request);
      }
    });
    function sameDocuments(admitted, snap) {
      if (snap.owner.size !== admitted.length) return false;
      return admitted.every((document) => {
        const current = snap.owner.get(document.frame_id);
        return current && current.loaderId === document.loader_id && current.fact.url === document.url;
      });
    }
    function noteDocuments(tabId, snap) {
      if (!snap) {
        resolvedRecording.noteUrl(tabId, null);
        return;
      }
      for (const entry of snap.owner.values()) resolvedRecording.noteUrl(tabId, entry.fact.url);
      if (!snap.complete || snap.unseen.length > 0) resolvedRecording.noteUrl(tabId, null);
    }
    async function snapshotOrNull(tabId) {
      try {
        return await resolvedInventory.snapshot(tabId);
      } catch (_error) {
        return null;
      }
    }
    async function scopeCurrent(tabId) {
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
    function stillSize(picture) {
      const scale = Math.min(1, recordingApi.MAX_WIDTH / picture.width, recordingApi.MAX_HEIGHT / picture.height);
      return { width: Math.max(1, Math.round(picture.width * scale)), height: Math.max(1, Math.round(picture.height * scale)) };
    }
    async function captureFrame(tabId, frameKind) {
      if (resolvedLifecycle.currentDialog(tabId) || !await scopeCurrent(tabId)) return false;
      const shot = await resolvedWorldCalls.withHidden(tabId, () => cdp(rootTarget(tabId), CDP.PAGE_CAPTURE_SCREENSHOT, captureApi.PHOTOGRAPH));
      const picture = await imageTool(shot.data, captureApi.PHOTOGRAPH_MIME);
      let data;
      try {
        const size = stillSize(picture);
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
    function requireTab(tabId) {
      return check.requireTab(chromeApi.tabs, tabId);
    }
    async function startRecording(op) {
      const tabId = op.tab_id;
      const tab = await requireTab(tabId);
      return resolvedLifecycle.withLease(tabId, async () => {
        const started = resolvedRecording.start(tabId, tab.url);
        if (started.existing) return { result: RESULT.STARTED, summary: started.existing, existing: true };
        const state = resolvedRecording.activeForTab(tabId);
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
          return { result: RESULT.STARTED, summary: resolvedRecording.status(state.id).summary, existing: false };
        } catch (error) {
          resolvedRecording.discard(state.id);
          throw error;
        }
      });
    }
    function recordingStatus(op) {
      const selected = resolvedRecording.status(op.recording_id);
      return selected.summary ? { result: RESULT.STATUS, summary: selected.summary } : { result: RESULT.NOT_FOUND };
    }
    async function stopRecording(op) {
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
    function discardRecording(op) {
      const discarded = resolvedRecording.discard(op.recording_id);
      if (discarded.notFound || !discarded.recordingId) return { result: RESULT.NOT_FOUND };
      return { result: RESULT.DISCARDED, recording_id: discarded.recordingId, released_bytes: discarded.releasedBytes };
    }
    let encoderSetup = null;
    async function ensureEncoder() {
      if (await chromeApi.offscreen.hasDocument()) return;
      encoderSetup ??= chromeApi.offscreen.createDocument({
        url: ENCODER_DOCUMENT,
        reasons: [ENCODER_REASON],
        justification: ENCODER_JUSTIFICATION
      }).finally(() => {
        encoderSetup = null;
      });
      await encoderSetup;
    }
    async function askEncoder(message) {
      await ensureEncoder();
      const response = await chromeApi.runtime.sendMessage({ target: OFFSCREEN.TARGET, ...message });
      if (!response?.ok) throw new Error(response?.reason || "recording encoding failed");
      return response;
    }
    async function closeEncoder() {
      try {
        if (await chromeApi.offscreen.hasDocument()) await chromeApi.offscreen.closeDocument();
      } catch (_error) {
      }
    }
    function downloadSettled(downloadId) {
      return new Promise((resolve, reject) => {
        const downloads = chromeApi.downloads;
        const settle2 = (error) => {
          downloads.onChanged.removeListener(watch);
          clearTimeout(timer);
          if (error) reject(error);
          else resolve();
        };
        const observe = (state) => {
          if (state === "complete") settle2();
          if (state === "interrupted") settle2(new Error("the browser could not write the replay"));
        };
        const watch = (delta) => {
          if (delta.id === downloadId && delta.state) observe(delta.state.current);
        };
        const timer = setTimeout(() => {
          downloads.cancel(downloadId).catch(() => {
          });
          settle2(new Error("the browser did not finish writing the replay"));
        }, DOWNLOAD_SETTLE_MS);
        downloads.onChanged.addListener(watch);
        downloads.search({ id: downloadId }).then(([item]) => observe(item?.state)).catch(() => {
        });
      });
    }
    async function deliverToPage(destination, encoded, fx, correlation) {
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
    async function deliver(destination, encoded, fx, correlation) {
      if (destination.destination === DESTINATION.PAGE) return deliverToPage(destination, encoded, fx, correlation);
      if (destination.destination === DESTINATION.DOWNLOAD) {
        const downloadId = await chromeApi.downloads.download({ url: encoded.object_url, filename: destination.file_name, saveAs: false });
        await downloadSettled(downloadId);
        return { delivery: DELIVERY.DOWNLOADED };
      }
      return { delivery: DELIVERY.RETURNED, mime_type: encoded.mime_type, data: encoded.data };
    }
    async function exportRecording(op, fx, correlation) {
      const selected = resolvedRecording.retained(op.recording_id);
      if (selected.notFound || !selected.summary) return { result: RESULT.NOT_FOUND };
      const destination = op.destination;
      let encoded = null;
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
      } catch (error) {
        const coded = error;
        if (coded?.code === FAILURE.DOCUMENT_CHANGED) throw error;
        return { result: RESULT.EXPORT_FAILED, reason: shared.bounded(coded?.message ?? error, REASON_CHARS) };
      } finally {
        if (encoded?.object_url) {
          await chromeApi.runtime.sendMessage({ target: OFFSCREEN.TARGET, kind: OFFSCREEN.RELEASE, object_url: encoded.object_url }).catch(() => {
          });
        }
        await closeEncoder();
      }
    }
    const recordingPrimitive = check.handler({
      addresses: (request) => request.op === RECORDING_OP.START || request.op === RECORDING_OP.EXPORT && request.destination?.destination === DESTINATION.PAGE,
      tabOf: (request) => request.op === RECORDING_OP.EXPORT ? request.destination.tab_id : request.tab_id,
      validate(request) {
        check.requireArgs(request);
        const candidate = request;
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
        if (!check.isObject(destination) || !protocol.isKnown("recording_destinations", destination.destination)) {
          throw check.invalid("destination must name a recording destination.");
        }
        const destinationRecord = destination;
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
      run(request, fx, correlation) {
        switch (request.op) {
          case RECORDING_OP.START:
            return startRecording(request);
          case RECORDING_OP.STATUS:
            return recordingStatus(request);
          case RECORDING_OP.STOP:
            return stopRecording(request);
          case RECORDING_OP.EXPORT:
            return exportRecording(request, fx, correlation);
          default:
            return discardRecording(request);
        }
      }
    });
    async function screencastFrame(tabId, params) {
      try {
        await cdp(rootTarget(tabId), CDP.PAGE_SCREENCAST_FRAME_ACK, { sessionId: params.sessionId });
      } catch (_error) {
      }
      if (await scopeCurrent(tabId)) resolvedRecording.append(tabId, params.data, FRAME_KIND.SCREENCAST, now());
    }
    function committed({ tabId, frameId, url }) {
      if (watches.has(tabId)) resolvedRecording.interruptTab(tabId, STOP_REASON.DOCUMENT_BOUNDARY);
      if (frameId === 0) resolvedRecording.noteUrl(tabId, url);
    }
    function beforeNavigate(tabId) {
      bindings.delete(tabId);
      if (resolvedDiagnostics.forget(tabId)) resolvedDiagnostics.enable(tabId);
    }
    function recordingEnded(tabId, _recordingId, reason) {
      watches.delete(tabId);
      if (reason !== STOP_REASON.EXPLICIT) cdp(rootTarget(tabId), CDP.PAGE_STOP_SCREENCAST).catch(() => {
      });
      resolvedWorldCalls.ambientAll(tabId).catch(() => {
      });
      changed();
    }
    function tabDetached(tabId) {
      resolvedRecording.interruptTab(tabId, STOP_REASON.BROWSER_DETACHED);
      resolvedDiagnostics.forget(tabId);
      bindings.delete(tabId);
    }
    async function settle(reason) {
      resolvedRecording.interruptAll(reason);
      await disableCapture(resolvedDiagnostics.clearAll());
      bindings.clear();
    }
    async function captureExpired(tabId) {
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
