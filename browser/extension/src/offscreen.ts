// Ghostlight -- the document that decodes recording frames and encodes the animated GIF.
//
// This runs off the service worker deliberately. Chrome may evict an MV3 worker in the middle of
// a long encode, and an offscreen document is the sanctioned place for canvas and blob work
// (ADR-0109). It holds no recording state: the service worker hands it frames, it hands back one
// finished GIF, and it forgets.
import type { Encoded } from "../../protocol/protocol";
import type { DecodedFrameImage, EncodedGifResult, GifComposer, GifFrameInput } from "./lib/gif";

"use strict";

interface OffscreenEncodeMessage {
  target: string;
  kind: string;
  frames: GifFrameInput[];
  max_bytes: number;
  transfer: string;
}

interface OffscreenReleaseMessage {
  target: string;
  kind: string;
  object_url: string;
}

type OffscreenRequestMessage = OffscreenEncodeMessage | OffscreenReleaseMessage;

type DeliverablePayload = { object_url: string } | { data: string };

interface OffscreenEncodeResponse {
  ok: true;
  measurements: Encoded;
  mime_type: string;
  object_url?: string;
  data?: string;
}

interface OffscreenReleaseResponse {
  ok: true;
  released: boolean;
}

interface OffscreenErrorResponse {
  ok: false;
  reason: string;
}

type OffscreenResponse = OffscreenEncodeResponse | OffscreenReleaseResponse | OffscreenErrorResponse;

const { OFFSCREEN, TRANSFER } = globalThis.GhostlightMessages;
const OBJECT_URLS = new Set<string>();

/** Decode one base64 JPEG frame into raw RGBA pixels. */
async function decodeFrame(data: string): Promise<DecodedFrameImage> {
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

const composer: GifComposer = globalThis.GhostlightGif.create({ decode: decodeFrame });

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  // Chunked so a multi-megabyte GIF does not blow the argument limit of String.fromCharCode.
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 0x8000) as unknown as number[]);
  }
  return btoa(binary);
}

// The GIF materializes in exactly one form per destination: an object URL the browser can
// download without anyone reading the bytes, or base64 for a caller that must receive them.
function deliverable(encoded: EncodedGifResult, transfer: string): DeliverablePayload {
  if (transfer === TRANSFER.OBJECT_URL) {
    const url = URL.createObjectURL(new Blob([encoded.bytes as Uint8Array<ArrayBuffer>], { type: encoded.mime_type }));
    OBJECT_URLS.add(url);
    return { object_url: url };
  }
  return { data: encodeBase64(encoded.bytes) };
}

function release(url: string): boolean {
  if (!OBJECT_URLS.delete(url)) return false;
  URL.revokeObjectURL(url);
  return true;
}

chrome.runtime.onMessage.addListener((
  message: OffscreenRequestMessage | null | undefined,
  _sender: unknown,
  respond: (response: OffscreenResponse) => void
): boolean => {
  if (!message || message.target !== OFFSCREEN.TARGET) return false;
  if (message.kind === OFFSCREEN.RELEASE) {
    respond({ ok: true, released: release((message as OffscreenReleaseMessage).object_url) });
    return false;
  }
  if (message.kind !== OFFSCREEN.ENCODE) {
    respond({ ok: false, reason: `unsupported offscreen request ${message.kind}` });
    return false;
  }
  const encodeMessage = message as OffscreenEncodeMessage;
  composer
    .encode(encodeMessage.frames, { maxBytes: encodeMessage.max_bytes })
    .then((encoded: EncodedGifResult) => {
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
    })
    .catch((error: unknown) => {
      const reason = error && typeof error === "object" && "message" in error ? (error as { message?: unknown }).message : error;
      respond({ ok: false, reason: String(reason ?? error) });
    });
  return true;
});

export {};
