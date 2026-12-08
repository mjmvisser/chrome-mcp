import {
  scaleFor,
  scaledSize,
  zoomRegionError,
  type CaptureScreenshotParams,
  type CaptureScreenshotResult,
  type CaptureZoomParams,
  type CaptureZoomResult,
} from "@local-chrome-mcp/shared";
import { attachIfPossible, send } from "./debugger.js";
import { GateError } from "./permissions.js";
import { storedTier } from "./pageRead.js";
import { delay, messageOf } from "./util.js";

/** Time between two `captureVisibleTab` calls (TSD-06 section 5.3). Chrome allows 2 calls per second. */
export const CAPTURE_INTERVAL_MS = 550;
/** Wait for paint after the tab becomes active (TSD-06 section 5.1, step 2). */
export const PAINT_WAIT_MS = 100;
/** The time limit of one `captureVisibleTab` call and of one CDP capture (D-093). An estimate. */
export const CAPTURE_TIME_LIMIT_MS = 2000;

let lastCaptureAt = Number.NEGATIVE_INFINITY;
let queueTail: Promise<void> = Promise.resolve();

/**
 * Run `task` in the one global FIFO capture queue (TSD-06 section 5.3). `task` calls `throttle`
 * just before `captureVisibleTab`: it waits until 550 ms have passed since the previous capture.
 * Tab activation runs inside the queue too, so a later capture cannot activate another tab
 * between the activation and the capture of this one.
 */
export function enqueueCapture<T>(task: (throttle: () => Promise<void>) => Promise<T>): Promise<T> {
  const throttle = async (): Promise<void> => {
    const wait = lastCaptureAt + CAPTURE_INTERVAL_MS - Date.now();
    if (wait > 0) await delay(wait);
    lastCaptureAt = Date.now();
  };
  const result = queueTail.then(() => task(throttle));
  queueTail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/** Forget the time of the last capture. Tests call it between cases. */
export function resetCaptureQueueForTests(): void {
  lastCaptureAt = Number.NEGATIVE_INFINITY;
  queueTail = Promise.resolve();
}

/**
 * Settle with `promise`, or fail with `TIMEOUT` after 2000 ms. A hung capture then does not hold
 * the global queue. Its late result is dropped (D-093).
 */
function withTimeLimit<T>(promise: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new GateError("TIMEOUT", `${what} did not answer within ${CAPTURE_TIME_LIMIT_MS} ms.`),
      );
    }, CAPTURE_TIME_LIMIT_MS);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

/**
 * The fallback after `captureVisibleTab` failed with `original` (D-093): CDP
 * `Page.captureScreenshot` gives the viewport in device px, as `captureVisibleTab` does. It
 * attaches only if possible, and a declined tab stays declined (D-095). Without a debugger
 * session, or when the CDP capture fails too, the call fails with the code of `original`.
 */
async function captureWithCdp(
  tabId: number,
  format: "jpeg" | "png",
  quality: number,
  original: unknown,
): Promise<string> {
  if (!(await attachIfPossible(tabId))) throw original;
  try {
    const { data } = await withTimeLimit(
      send<{ data: string }>(
        tabId,
        "Page.captureScreenshot",
        format === "jpeg" ? { format, quality } : { format },
      ),
      "Page.captureScreenshot",
    );
    return `data:image/${format};base64,${data}`;
  } catch (err) {
    const message = `${messageOf(original)} The CDP capture failed too: ${messageOf(err)}`;
    if (original instanceof GateError) {
      throw new GateError(original.code, message, { cause: err });
    }
    throw new Error(message, { cause: err });
  }
}

interface Captured {
  bitmap: ImageBitmap;
  /** The CSS viewport. */
  cssW: number;
  cssH: number;
}

/** Steps 2-7 of TSD-06 section 5.1. The router ran the permission gate (step 1). */
function captureTab(tabId: number, format: "jpeg" | "png", quality: number): Promise<Captured> {
  return enqueueCapture(async (throttle) => {
    let tab = await chrome.tabs.get(tabId);
    // The tab's own window: the agent window or a popup window of an MCP tab (D-085). The window
    // is not focused.
    if (!tab.active) {
      await chrome.tabs.update(tabId, { active: true });
      await delay(PAINT_WAIT_MS);
    }
    const win = await chrome.windows.get(tab.windowId);
    if (win.state === "minimized") {
      throw new GateError(
        "WINDOW_MINIMIZED",
        `The window ${tab.windowId} of tab ${tabId} is minimized, so it cannot be captured.`,
      );
    }
    // The throttle is for `captureVisibleTab` only. Chrome does not limit the CDP capture.
    await throttle();
    let dataUrl: string;
    try {
      dataUrl = await withTimeLimit(
        chrome.tabs.captureVisibleTab(tab.windowId, { format, quality }),
        "captureVisibleTab",
      );
    } catch (err) {
      dataUrl = await captureWithCdp(tabId, format, quality, err);
    }
    // The tab size and the zoom come from the browser, not the renderer, so they work while a
    // dialog blocks the page (step 6).
    tab = await chrome.tabs.get(tabId);
    const zoom = await chrome.tabs.getZoom(tabId);
    const cssW = (tab.width ?? 0) / zoom;
    const cssH = (tab.height ?? 0) / zoom;
    const bitmap = await createImageBitmap(dataUrlToBlob(dataUrl));
    return { bitmap, cssW, cssH };
  });
}

/** Decode a base64 data URL with `atob`. The privacy lint bans `fetch` (step 7). */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  const mimeType = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? "application/octet-stream";
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

function base64Of(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Draw the source rectangle of `bitmap` at `width` × `height` and encode it (step 9). */
async function encode(
  bitmap: ImageBitmap,
  source: [number, number, number, number],
  width: number,
  height: number,
  format: "jpeg" | "png",
  quality: number,
): Promise<{ base64: string; mimeType: string }> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("OffscreenCanvas 2d context is not available");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, ...source, 0, 0, width, height);
  const mimeType = `image/${format}`;
  const blob = await canvas.convertToBlob({ type: mimeType, quality: quality / 100 });
  return { base64: base64Of(new Uint8Array(await blob.arrayBuffer())), mimeType };
}

/**
 * Draw the source rectangle again at the smaller size of the `scale` option (D-161, TSD-06
 * section 5.1 step 10). Undefined when `imageScale` is 1 or not given.
 */
async function encodeScaled(
  bitmap: ImageBitmap,
  source: [number, number, number, number],
  width: number,
  height: number,
  params: { format: "jpeg" | "png"; quality: number; imageScale?: number | undefined },
): Promise<{ base64: string; mimeType: string; width: number; height: number } | undefined> {
  if (params.imageScale === undefined || params.imageScale >= 1) return undefined;
  const [w, h] = scaledSize(width, height, params.imageScale);
  const image = await encode(bitmap, source, w, h, params.format, params.quality);
  return { ...image, width: w, height: h };
}

/** `capture.screenshot` (TSD-06 section 5.1). */
export async function captureScreenshot(
  params: CaptureScreenshotParams,
): Promise<CaptureScreenshotResult> {
  const { bitmap, cssW, cssH } = await captureTab(params.tabId, params.format, params.quality);
  try {
    const s =
      params.maxEdge !== undefined
        ? Math.max(1, Math.max(cssW, cssH) / params.maxEdge)
        : scaleFor(cssW, cssH, params.tier ?? (await storedTier()));
    const width = Math.round(cssW / s);
    const height = Math.round(cssH / s);
    const source: [number, number, number, number] = [0, 0, bitmap.width, bitmap.height];
    const image = await encode(bitmap, source, width, height, params.format, params.quality);
    const scaled = await encodeScaled(bitmap, source, width, height, params);
    return { ...image, width, height, scale: s, ...(scaled && { scaled }) };
  } finally {
    bitmap.close();
  }
}

/** `capture.zoom` (TSD-06 section 5.2, D-080). */
export async function captureZoom(params: CaptureZoomParams): Promise<CaptureZoomResult> {
  const { bitmap, cssW, cssH } = await captureTab(params.tabId, params.format, params.quality);
  try {
    const tier = await storedTier();
    const s = scaleFor(cssW, cssH, tier);
    const error = zoomRegionError(params.region, cssW, cssH, s);
    if (error !== undefined) throw new GateError("INVALID_ARGUMENT", error);
    // Effective device ratio r: page zoom and the screen factor (TSD-06 section 1.1).
    const r = bitmap.width / cssW;
    const [x0, y0, x1, y1] = params.region;
    const k = s * r;
    const source: [number, number, number, number] = [x0 * k, y0 * k, (x1 - x0) * k, (y1 - y0) * k];
    const cropW = Math.round(source[2]);
    const cropH = Math.round(source[3]);
    // Scale down, never up, until the crop fits the tier limits.
    const fit = scaleFor(cropW, cropH, tier);
    const width = Math.round(cropW / fit);
    const height = Math.round(cropH / fit);
    const image = await encode(bitmap, source, width, height, params.format, params.quality);
    const scaled = await encodeScaled(bitmap, source, width, height, params);
    return { ...image, width, height, ...(scaled && { scaled }) };
  } finally {
    bitmap.close();
  }
}
