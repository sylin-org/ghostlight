(function installGhostlightCapture(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? { protocol: require("./protocol.js"), sessions: require("./sessions.js"), args: require("./arguments.js") } : { protocol: root.GhostlightProtocol, sessions: root.GhostlightSessions, args: root.GhostlightArguments });
  root.GhostlightCapture = api;
  if (node) module.exports = api;
})(globalThis, function createGhostlightCaptureApi(deps) {
  "use strict";
  const { protocol, sessions, args: check } = deps;
  const { CDP } = sessions;
  const { invalid, isObject, requireTabId, requireInteger } = check;
  const CLIP = Object.freeze({ VIEWPORT: "viewport", FULL_PAGE: "full_page", VIEWPORT_RECT: "viewport_rect", PAGE_RECT: "page_rect" });
  const FAILURE = protocol.RECEIPT_FAILURE;
  const MIME_JPEG = "image/jpeg";
  const MIME_PNG = "image/png";
  const FORMAT_JPEG = "jpeg";
  const FORMAT_PNG = "png";
  const MAX_QUALITY = 100;
  const TOO_LARGE = "No quality in the budget fits the size limit.";
  const MIN_EXTENT = 1;
  const SCALE_TOLERANCE = 0.02;
  const VIEW_TOLERANCE = 1;
  const PINCH_TOLERANCE = 1e-3;
  const SURFACE_TOLERANCE = 2;
  const MAX_PHOTOGRAPHS = 2;
  const PHOTOGRAPH = Object.freeze({ format: FORMAT_PNG, optimizeForSpeed: true, fromSurface: true });
  const RESIZE_QUALITY = "high";
  const BINARY_CHUNK_BYTES = 32768;
  const DATA_BASE64 = ";base64,";
  function requireNumber(value, name, { minimum = -Infinity, exclusive = false } = {}) {
    if (typeof value !== "number" || !Number.isFinite(value) || (exclusive ? value <= minimum : value < minimum)) {
      throw invalid(`${name} must be a number ${exclusive ? "above" : "of at least"} ${minimum}.`);
    }
  }
  function validateClip(clip) {
    if (!isObject(clip)) throw invalid("clip must be an object.");
    const candidate = clip;
    if (candidate.clip === CLIP.VIEWPORT || candidate.clip === CLIP.FULL_PAGE) return;
    if (candidate.clip === CLIP.VIEWPORT_RECT) {
      requireNumber(candidate.left, "clip.left");
      requireNumber(candidate.top, "clip.top");
    } else if (candidate.clip === CLIP.PAGE_RECT) {
      requireNumber(candidate.x, "clip.x", { minimum: 0 });
      requireNumber(candidate.y, "clip.y", { minimum: 0 });
    } else {
      throw invalid("clip must name a known clip.");
    }
    requireNumber(candidate.width, "clip.width", { exclusive: true, minimum: 0 });
    requireNumber(candidate.height, "clip.height", { exclusive: true, minimum: 0 });
  }
  function validateBudget(budget) {
    if (!isObject(budget)) throw invalid("budget must be an object.");
    const candidate = budget;
    requireInteger(candidate.max_side, "budget.max_side", { minimum: 1 });
    requireInteger(candidate.max_pixels, "budget.max_pixels", { minimum: 1 });
    requireNumber(candidate.min_scale, "budget.min_scale", { exclusive: true, minimum: 0 });
    if (typeof candidate.magnify !== "boolean") throw invalid("budget.magnify must be true or false.");
    requireInteger(candidate.max_base64_chars, "budget.max_base64_chars", { minimum: 1 });
    if (!Array.isArray(candidate.qualities) || candidate.qualities.length === 0) {
      throw invalid("budget.qualities must list at least one quality.");
    }
    for (const quality of candidate.qualities) {
      if (!Number.isSafeInteger(quality) || quality < 1 || quality > MAX_QUALITY) {
        throw invalid("budget.qualities must be whole numbers from 1 to 100.");
      }
    }
  }
  function outputScale(width, height, budget) {
    const fit = Math.min(budget.max_side / width, budget.max_side / height, Math.sqrt(budget.max_pixels / (width * height)));
    return Math.max(budget.min_scale, budget.magnify ? fit : Math.min(1, fit));
  }
  function clipFor(request, visual, content) {
    const pageX = visual.pageX ?? 0;
    const pageY = visual.pageY ?? 0;
    let rect;
    if (request.clip === CLIP.FULL_PAGE) rect = { x: 0, y: 0, width: content.width, height: content.height };
    else if (request.clip === CLIP.VIEWPORT_RECT) {
      rect = { x: Math.max(0, pageX + request.left), y: Math.max(0, pageY + request.top), width: request.width, height: request.height };
    } else if (request.clip === CLIP.PAGE_RECT) rect = { x: request.x, y: request.y, width: request.width, height: request.height };
    else rect = { x: pageX, y: pageY, width: visual.clientWidth, height: visual.clientHeight };
    return { x: rect.x, y: rect.y, width: Math.max(MIN_EXTENT, rect.width), height: Math.max(MIN_EXTENT, rect.height) };
  }
  function near(left, right, tolerance) {
    return Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= tolerance;
  }
  function photographClip(request, visual, content) {
    const pinched = typeof visual.scale === "number" && !near(visual.scale, 1, PINCH_TOLERANCE);
    if (request.clip === CLIP.FULL_PAGE || pinched) return null;
    const clip = clipFor(request, visual, content);
    const left = visual.pageX ?? 0;
    const top = visual.pageY ?? 0;
    const right = left + visual.clientWidth;
    const bottom = top + visual.clientHeight;
    const inside = clip.x >= left - VIEW_TOLERANCE && clip.y >= top - VIEW_TOLERANCE && clip.x + clip.width <= right + VIEW_TOLERANCE && clip.y + clip.height <= bottom + VIEW_TOLERANCE;
    if (!inside) return null;
    const x = Math.max(clip.x, left);
    const y = Math.max(clip.y, top);
    const width = clip.width - (x - clip.x) - Math.max(0, clip.x + clip.width - right);
    const height = clip.height - (y - clip.y) - Math.max(0, clip.y + clip.height - bottom);
    return x >= 0 && y >= 0 && width >= MIN_EXTENT && height >= MIN_EXTENT ? { x, y, width, height } : null;
  }
  function readable(geometry) {
    if (!isObject(geometry)) return false;
    const candidate = geometry;
    return [candidate.devicePixelRatio, candidate.innerWidth, candidate.innerHeight].every((fact) => typeof fact === "number" && Number.isFinite(fact) && fact > 0);
  }
  function showsWindow(picture, geometry) {
    const ratio = geometry.devicePixelRatio;
    const tolerance = Math.max(SURFACE_TOLERANCE, ratio);
    return near(picture.width, geometry.innerWidth * ratio, tolerance) && near(picture.height, geometry.innerHeight * ratio, tolerance);
  }
  function cropFor(clip, visual, ratio, picture) {
    const span = (start, extent, limit) => {
      const first = Math.min(Math.max(0, Math.round(start * ratio)), limit - 1);
      const end = Math.min(Math.max(first + 1, Math.round((start + extent) * ratio)), limit);
      return [first, end - first];
    };
    const [x, width] = span(clip.x - (visual.pageX ?? 0), clip.width, picture.width);
    const [y, height] = span(clip.y - (visual.pageY ?? 0), clip.height, picture.height);
    return { x, y, width, height };
  }
  function viewportMoved(before, after) {
    return !(near(before.pageX ?? 0, after.pageX ?? 0, VIEW_TOLERANCE) && near(before.pageY ?? 0, after.pageY ?? 0, VIEW_TOLERANCE) && near(before.clientWidth, after.clientWidth, VIEW_TOLERANCE) && near(before.clientHeight, after.clientHeight, VIEW_TOLERANCE));
  }
  async function blobOf(base64, mimeType) {
    const uint8Ctor = Uint8Array;
    if (typeof uint8Ctor.fromBase64 === "function") return new Blob([uint8Ctor.fromBase64(base64)], { type: mimeType });
    return (await fetch(`data:${mimeType}${DATA_BASE64}${base64}`)).blob();
  }
  function base64Of(bytes) {
    const bytesWithBase64 = bytes;
    if (typeof bytesWithBase64.toBase64 === "function") return bytesWithBase64.toBase64();
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += BINARY_CHUNK_BYTES) {
      binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + BINARY_CHUNK_BYTES));
    }
    return btoa(binary);
  }
  async function openImage(base64, mimeType) {
    const bitmap = await createImageBitmap(await blobOf(base64, mimeType));
    let cut = null;
    return {
      width: bitmap.width,
      height: bitmap.height,
      async jpeg({ crop, width, height, quality }) {
        const key = [crop.x, crop.y, crop.width, crop.height, width, height].join(" ");
        if (cut?.key !== key) {
          const resize = width === crop.width && height === crop.height ? {} : { resizeWidth: width, resizeHeight: height, resizeQuality: RESIZE_QUALITY };
          const scaled = await createImageBitmap(bitmap, crop.x, crop.y, crop.width, crop.height, resize);
          try {
            const canvas = new OffscreenCanvas(width, height);
            canvas.getContext("2d", { alpha: false }).drawImage(scaled, 0, 0);
            cut = { key, canvas };
          } finally {
            scaled.close();
          }
        }
        const blob = await cut.canvas.convertToBlob({ type: MIME_JPEG, quality: quality / MAX_QUALITY });
        if (blob.type !== MIME_JPEG) throw new Error("The browser did not encode a JPEG.");
        return base64Of(new Uint8Array(await blob.arrayBuffer()));
      },
      close() {
        bitmap.close();
        cut = null;
      }
    };
  }
  function create({
    lifecycle,
    worldCalls,
    chromeApi = globalThis.chrome,
    imageTool = openImage
  } = {}) {
    if (!lifecycle?.cdp || !worldCalls?.withHidden) {
      throw new TypeError("capture requires debugger sessions and the world");
    }
    if (!chromeApi?.tabs?.getZoom) throw new TypeError("capture requires chrome.tabs.getZoom");
    const cdp = lifecycle.cdp;
    const getZoom = chromeApi.tabs.getZoom;
    const rootTarget = (tabId) => ({ tabId });
    const tooLarge = () => protocol.failure(FAILURE.CAPTURE_TOO_LARGE, TOO_LARGE);
    async function readView(tabId) {
      const metrics = await cdp(rootTarget(tabId), CDP.PAGE_GET_LAYOUT_METRICS);
      const visual = metrics?.cssVisualViewport || metrics?.visualViewport;
      const content = metrics?.cssContentSize || metrics?.contentSize;
      if (!visual || !content) throw protocol.failure(FAILURE.OTHER, "The browser did not report the page layout.");
      const view2 = {
        visual_page_x: visual.pageX ?? 0,
        visual_page_y: visual.pageY ?? 0,
        visual_css_width: visual.clientWidth,
        visual_css_height: visual.clientHeight,
        content_css_width: content.width,
        content_css_height: content.height,
        device_scale: Number(await worldCalls.devicePixelRatio(tabId)) || 1,
        zoom: await getZoom(tabId)
      };
      return { visual, content, view: view2 };
    }
    async function measure(base64, clip, scale) {
      try {
        const picture = await imageTool(base64, MIME_JPEG);
        const { width, height } = picture;
        picture.close();
        const scaleX = width / clip.width;
        const scaleY = height / clip.height;
        if (!near(scaleX, scaleY, SCALE_TOLERANCE)) throw new RangeError("screenshot output scale is inconsistent");
        return { width, height, outputScale: (scaleX + scaleY) / 2 };
      } catch (_error) {
        return { width: Math.round(clip.width * scale), height: Math.round(clip.height * scale), outputScale: scale };
      }
    }
    async function photographPlan(tabId, request, read) {
      const clip = photographClip(request, read.visual, read.content);
      if (!clip) return null;
      let geometry = null;
      try {
        geometry = await worldCalls.pageGeometry(tabId);
      } catch (_error) {
      }
      return readable(geometry) ? { clip, visual: read.visual, geometry, view: read.view } : null;
    }
    async function rerender(tabId, request, budget, read) {
      const clip = clipFor(request, read.visual, read.content);
      const scale = outputScale(clip.width, clip.height, budget);
      for (const quality of budget.qualities) {
        const shot = await cdp(
          rootTarget(tabId),
          CDP.PAGE_CAPTURE_SCREENSHOT,
          { format: FORMAT_JPEG, quality, clip: { ...clip, scale }, captureBeyondViewport: true, fromSurface: true }
        );
        if (shot.data.length <= budget.max_base64_chars) return { shot, clip, scale, view: read.view };
      }
      throw tooLarge();
    }
    async function takePixels(tabId, request, budget, mayPhotograph) {
      let read = await readView(tabId);
      for (let taken = 0; mayPhotograph && taken < MAX_PHOTOGRAPHS; taken += 1) {
        const plan = await photographPlan(tabId, request, read);
        if (!plan) break;
        const shot = await cdp(rootTarget(tabId), CDP.PAGE_CAPTURE_SCREENSHOT, PHOTOGRAPH);
        const after = await readView(tabId);
        if (!viewportMoved(read.visual, after.visual)) return { photograph: { ...plan, shot } };
        read = after;
      }
      return { rendered: await rerender(tabId, request, budget, read) };
    }
    async function fromPhotograph({ shot, clip, visual, geometry, view: view2 }, budget) {
      const scale = outputScale(clip.width, clip.height, budget);
      const size = { width: Math.max(1, Math.round(clip.width * scale)), height: Math.max(1, Math.round(clip.height * scale)) };
      let picture = null;
      try {
        picture = await imageTool(shot.data, MIME_PNG);
        if (!showsWindow(picture, geometry)) return null;
        const crop = cropFor(clip, visual, geometry.devicePixelRatio, picture);
        for (const quality of budget.qualities) {
          const data = await picture.jpeg({ crop, ...size, quality });
          if (data.length <= budget.max_base64_chars) {
            return { mime_type: MIME_JPEG, data, ...size, output_scale: scale, clip, view: view2 };
          }
        }
      } catch (_error) {
        return null;
      } finally {
        picture?.close();
      }
      throw tooLarge();
    }
    async function fromRender({ shot, clip, scale, view: view2 }) {
      const size = await measure(shot.data, clip, scale);
      return {
        mime_type: MIME_JPEG,
        data: shot.data,
        width: size.width,
        height: size.height,
        output_scale: size.outputScale,
        clip,
        view: view2
      };
    }
    const view = check.handler({
      addresses: true,
      validate(args) {
        if (!isObject(args)) throw invalid("The request arguments must be an object.");
        requireTabId(args.tab_id);
      },
      /** Resolves `ViewFacts` for the tab: visual viewport, content size, device scale and zoom. */
      async run(args) {
        return lifecycle.withLease(args.tab_id, async () => {
          lifecycle.requireNoDialog(args.tab_id);
          return (await readView(args.tab_id)).view;
        });
      }
    });
    const capture = check.handler({
      addresses: true,
      validate(args) {
        if (!isObject(args)) throw invalid("The request arguments must be an object.");
        const candidate = args;
        requireTabId(candidate.tab_id);
        validateClip(candidate.clip);
        validateBudget(candidate.budget);
      },
      /**
       * Resolves `Captured`: a JPEG of the clip at the budget's scale, its size, the clip in page
       * space and the view facts of the read the picture agrees with. The first quality that fits
       * `max_base64_chars` is taken, else the capture fails `capture_too_large`. Ghostlight's own
       * presentation is hidden only while Chrome reads pixels and is shown again on every path,
       * before any image is decoded or encoded.
       */
      async run(args) {
        const tabId = args.tab_id;
        const budget = args.budget;
        return lifecycle.withLease(tabId, async () => {
          const hiddenPixels = (mayPhotograph) => {
            lifecycle.requireNoDialog(tabId);
            return worldCalls.withHidden(tabId, () => takePixels(tabId, args.clip, budget, mayPhotograph));
          };
          let taken = await hiddenPixels(true);
          if (taken.photograph) {
            const receipt = await fromPhotograph(taken.photograph, budget);
            if (receipt) return receipt;
            taken = await hiddenPixels(false);
          }
          return fromRender(taken.rendered);
        });
      }
    });
    return Object.freeze({ view, capture });
  }
  return Object.freeze({ create, outputScale, clipFor, openImage, PHOTOGRAPH, PHOTOGRAPH_MIME: MIME_PNG });
});
