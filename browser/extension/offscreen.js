"use strict";
const { OFFSCREEN, TRANSFER } = globalThis.GhostlightMessages;
const OBJECT_URLS = /* @__PURE__ */ new Set();
async function decodeFrame(data) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("recording frame could not be rasterized");
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return { data: image.data, width: image.width, height: image.height };
  } finally {
    bitmap.close();
  }
}
const composer = globalThis.GhostlightGif.create({ decode: decodeFrame });
function encodeBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 32768));
  }
  return btoa(binary);
}
function deliverable(encoded, transfer) {
  if (transfer === TRANSFER.OBJECT_URL) {
    const url = URL.createObjectURL(new Blob([encoded.bytes], { type: encoded.mime_type }));
    OBJECT_URLS.add(url);
    return { object_url: url };
  }
  return { data: encodeBase64(encoded.bytes) };
}
function release(url) {
  if (!OBJECT_URLS.delete(url)) return false;
  URL.revokeObjectURL(url);
  return true;
}
chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (!message || message.target !== OFFSCREEN.TARGET) return false;
  if (message.kind === OFFSCREEN.RELEASE) {
    respond({ ok: true, released: release(message.object_url) });
    return false;
  }
  if (message.kind !== OFFSCREEN.ENCODE) {
    respond({ ok: false, reason: `unsupported offscreen request ${message.kind}` });
    return false;
  }
  const encodeMessage = message;
  composer.encode(encodeMessage.frames, { maxBytes: encodeMessage.max_bytes }).then((encoded) => {
    respond({
      ok: true,
      measurements: {
        frame_count: encoded.frame_count,
        captured_frame_count: encoded.captured_frame_count,
        duration_ms: encoded.duration_ms,
        width: encoded.width,
        height: encoded.height,
        byte_count: encoded.byte_count
      },
      mime_type: encoded.mime_type,
      ...deliverable(encoded, encodeMessage.transfer)
    });
  }).catch((error) => {
    const reason = error && typeof error === "object" && "message" in error ? error.message : error;
    respond({ ok: false, reason: String(reason ?? error) });
  });
  return true;
});
