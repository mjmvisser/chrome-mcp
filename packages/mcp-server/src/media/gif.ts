import { createRequire } from "node:module";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { Gifenc } from "gifenc";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

/** One recorded frame (TSD-03 section 5). A reused `screenshot` image can be PNG. */
export interface Frame {
  base64: string;
  mimeType: string;
  width: number;
  height: number;
  /** Epoch ms of the capture. */
  at: number;
}

// The package has a CommonJS and an ES build with different default exports. `require` gives
// the CommonJS build in Node and in Vitest.
const gifenc = createRequire(import.meta.url)("gifenc") as Gifenc;

/** Frame delay limits and the delay of the last frame, in ms (TSD-03 section 5). */
export const MIN_DELAY_MS = 200;
export const MAX_DELAY_MS = 2000;
export const LAST_DELAY_MS = 1500;
/** Number of frames that the global palette is built from. */
const PALETTE_SAMPLE_FRAMES = 8;
/** Most pixels that go into `quantize`. It limits the time and memory of the palette step. */
const PALETTE_MAX_PIXELS = 250_000;
/** Color bins of `quantize` (D-116). 4096 bins keep `quantize` short on many-color frames. */
const PALETTE_FORMAT = "rgb444";
/**
 * Cache bins of `applyPalette`. It maps each pixel to the nearest palette color, so this format
 * does not need to match `PALETTE_FORMAT`. Finer bins give about half the error on text (D-116).
 */
const LOOKUP_FORMAT = "rgb565";

interface Rgba {
  width: number;
  height: number;
  data: Uint8Array;
}

function decodeFrame(frame: Frame): Rgba {
  const bytes = Buffer.from(frame.base64, "base64");
  if (frame.mimeType === "image/png") {
    const png = PNG.sync.read(bytes);
    return { width: png.width, height: png.height, data: png.data };
  }
  return jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
}

/** Bilinear resize of RGBA pixels to `width` x `height`. */
export function resizeBilinear(src: Rgba, width: number, height: number): Rgba {
  if (src.width === width && src.height === height) return src;
  const out = new Uint8Array(width * height * 4);
  const sx = src.width / width;
  const sy = src.height / height;
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, (y + 0.5) * sy - 0.5);
    const y0 = Math.min(Math.floor(fy), src.height - 1);
    const y1 = Math.min(y0 + 1, src.height - 1);
    const wy = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, (x + 0.5) * sx - 0.5);
      const x0 = Math.min(Math.floor(fx), src.width - 1);
      const x1 = Math.min(x0 + 1, src.width - 1);
      const wx = fx - x0;
      const a = (y0 * src.width + x0) * 4;
      const b = (y0 * src.width + x1) * 4;
      const c = (y1 * src.width + x0) * 4;
      const d = (y1 * src.width + x1) * 4;
      const o = (y * width + x) * 4;
      for (let i = 0; i < 4; i++) {
        const top = (src.data[a + i] ?? 0) * (1 - wx) + (src.data[b + i] ?? 0) * wx;
        const bottom = (src.data[c + i] ?? 0) * (1 - wx) + (src.data[d + i] ?? 0) * wx;
        out[o + i] = Math.round(top * (1 - wy) + bottom * wy);
      }
    }
  }
  return { width, height, data: out };
}

/**
 * Scales the frame to fit `width` x `height` without upscaling (D-114) and centers it on black.
 * Frames of another size occur after `resize_window` or from a reused `screenshot` image.
 */
export function fitFrame(src: Rgba, width: number, height: number): Uint8Array {
  const scale = Math.min(width / src.width, height / src.height, 1);
  let w = Math.max(1, Math.round(src.width * scale));
  let h = Math.max(1, Math.round(src.height * scale));
  // The export height is rounded, so a frame with the export aspect ratio can miss the target
  // by a few px (up to 0.5 x frame width / frame height). It fills the target and gets no black line. A narrower frame is not upscaled.
  if (src.width >= width && Math.round((src.height * width) / src.width) === height) {
    w = width;
    h = height;
  }
  const resized = resizeBilinear(src, w, h);
  if (w === width && h === height) return resized.data;
  const out = new Uint8Array(width * height * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const left = Math.floor((width - w) / 2);
  const top = Math.floor((height - h) / 2);
  for (let y = 0; y < h; y++) {
    const row = resized.data.subarray(y * w * 4, (y + 1) * w * 4);
    out.set(row, ((top + y) * width + left) * 4);
  }
  return out;
}

/** Delay of each frame: time to the next frame, clamped, and `LAST_DELAY_MS` for the last. */
export function frameDelays(frames: readonly Pick<Frame, "at">[]): number[] {
  return frames.map((frame, i) => {
    const next = frames[i + 1];
    if (!next) return LAST_DELAY_MS;
    return Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, next.at - frame.at));
  });
}

export interface EncodedGif {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/**
 * Encodes the frames as one GIF89a that loops forever (TSD-03 section 5). The width is the
 * smaller of `maxWidth` and the first frame width (D-114). The height keeps the first frame
 * aspect ratio. All frames share one palette from a sample of frames. `frames` is not empty.
 */
export async function encodeGif(frames: readonly Frame[], maxWidth: number): Promise<EncodedGif> {
  const first = frames[0] as Frame;
  const width = Math.min(maxWidth, first.width);
  const height = Math.max(1, Math.round((first.height * width) / first.width));
  const pixels = (frame: Frame): Uint8Array => fitFrame(decodeFrame(frame), width, height);

  const step = Math.max(1, Math.ceil(frames.length / PALETTE_SAMPLE_FRAMES));
  const sampleCount = Math.ceil(frames.length / step);
  const framePixels = width * height;
  // Takes every `stride`-th pixel of the sample frames into the palette input.
  const stride = Math.max(1, Math.ceil((sampleCount * framePixels) / PALETTE_MAX_PIXELS));
  const sampled = new Uint8Array(Math.ceil((sampleCount * framePixels) / stride) * 4);
  // The pixels of the sample frames, kept for the encode pass so they are decoded once.
  const kept = new Map<number, Uint8Array>();
  let next = 0;
  let out = 0;
  for (let i = 0; i < frames.length; i += step) {
    const data = pixels(frames[i] as Frame);
    kept.set(i, data);
    for (; next < framePixels; next += stride, out += 4) {
      sampled.set(data.subarray(next * 4, next * 4 + 4), out);
    }
    next -= framePixels;
    // Lets the bridge and MCP messages run between frames.
    await nextTurn();
  }
  // `gifenc` reads the whole ArrayBuffer, so `sampled` has exactly `out` bytes.
  const palette = gifenc.quantize(sampled, 256, { format: PALETTE_FORMAT });
  await nextTurn();

  const encoder = gifenc.GIFEncoder();
  const delays = frameDelays(frames);
  for (const [i, frame] of frames.entries()) {
    const data = kept.get(i) ?? pixels(frame);
    kept.delete(i);
    const index = gifenc.applyPalette(data, palette, LOOKUP_FORMAT);
    encoder.writeFrame(index, width, height, {
      delay: delays[i] ?? LAST_DELAY_MS,
      ...(i === 0 ? { palette } : {}),
    });
    await nextTurn();
  }
  encoder.finish();
  return { bytes: encoder.bytes(), width, height };
}
