import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/BridgeError.js";
import { encodeGif, fitFrame, frameDelays, type Frame } from "../src/media/gif.js";
import {
  afterComputerAction,
  FRAME_MAX_EDGE,
  FRAME_QUALITY,
  GifRecorder,
  MAX_FRAMES,
  recorder,
} from "../src/media/recorder.js";
import type { DispatchContext } from "../src/tools/context.js";
import { dispatch } from "../src/tools/dispatch.js";
import { filenameError } from "../src/tools/gifCreator.js";

/** A JPEG frame of one color. */
function jpegFrame(width: number, height: number, rgb: number[], at: number): Frame {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i);
  const encoded = jpeg.encode({ width, height, data }, 90);
  return { base64: encoded.data.toString("base64"), mimeType: "image/jpeg", width, height, at };
}

/** A PNG frame of one color. */
function pngFrame(width: number, height: number, rgb: number[], at: number): Frame {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([...rgb, 255], i);
  const base64 = PNG.sync.write(png).toString("base64");
  return { base64, mimeType: "image/png", width, height, at };
}

interface ParsedGif {
  version: string;
  width: number;
  height: number;
  /** Image descriptors in order. */
  frames: number;
  /** Graphic control extension delays in 1/100 s. */
  delays: number[];
}

/** Walks the GIF blocks: header, screen descriptor, color table, extensions, images, trailer. */
function parseGif(bytes: Uint8Array): ParsedGif {
  const buf = Buffer.from(bytes);
  const version = buf.toString("ascii", 0, 6);
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  const packed = buf[10] ?? 0;
  let pos = 13;
  if (packed & 0x80) pos += 3 * 2 ** ((packed & 7) + 1);
  const skipSubBlocks = (): void => {
    while ((buf[pos] ?? 0) !== 0) pos += (buf[pos] ?? 0) + 1;
    pos++;
  };
  let frames = 0;
  const delays: number[] = [];
  for (;;) {
    const block = buf[pos++];
    if (block === 0x3b) break;
    if (block === 0x21) {
      const label = buf[pos++];
      if (label === 0xf9) delays.push(buf.readUInt16LE(pos + 2));
      skipSubBlocks();
    } else if (block === 0x2c) {
      frames++;
      const local = buf[pos + 8] ?? 0;
      pos += 9;
      if (local & 0x80) pos += 3 * 2 ** ((local & 7) + 1);
      pos++; // LZW minimum code size
      skipSubBlocks();
    } else {
      throw new Error(`unexpected block 0x${block?.toString(16)} at ${pos - 1}`);
    }
  }
  return { version, width, height, frames, delays };
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

let dataDir = "";
afterAll(async () => {
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/** A context whose bridge answers `capture.screenshot` with a 640x400 frame. */
async function setup(captureFails = false): Promise<{
  ctx: DispatchContext;
  request: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
}> {
  dataDir ||= await mkdtemp(join(tmpdir(), "lcm-gif-"));
  let n = 0;
  const request = vi.fn((method: string) => {
    if (method === "capture.screenshot") {
      if (captureFails && n > 0) return Promise.reject(new Error("image readback failed"));
      const f = jpegFrame(640, 400, [n * 40, 100, 200], 0);
      n++;
      return Promise.resolve({ ...f, scale: 2 });
    }
    if (method === "input.mouse") return Promise.resolve({ x: 10, y: 20 });
    return Promise.reject(new Error(`unexpected ${method}`));
  });
  const warn = vi.fn();
  const ctx = {
    signal: new AbortController().signal,
    env: {
      config: { token: { ok: true }, connectGraceMs: 0, dataDir, imageTier: "standard" },
      log: { error: vi.fn(), warn, info: vi.fn(), debug: vi.fn() },
      bridge: { request, waitReady: vi.fn(() => Promise.resolve()) },
    },
  } as unknown as DispatchContext;
  return { ctx, request, warn };
}

const click = { tabId: 7, action: "left_click", coordinate: [10, 20] };
const captures = (request: ReturnType<typeof vi.fn>): number =>
  request.mock.calls.filter(([method]) => method === "capture.screenshot").length;

beforeEach(() => {
  recorder.stop();
  recorder.frames = [];
  recorder.dropped = 0;
});

describe("GIF export", () => {
  it("MS-6: 3 synthetic frames give a valid GIF89a with 3 frames", async () => {
    const frames = [
      jpegFrame(320, 200, [255, 0, 0], 0),
      jpegFrame(320, 200, [0, 255, 0], 500),
      pngFrame(320, 200, [0, 0, 255], 1000),
    ];
    const gif = await encodeGif(frames, 800);
    const parsed = parseGif(gif.bytes);
    expect(parsed).toMatchObject({ version: "GIF89a", width: 320, height: 200, frames: 3 });
    expect(parsed.delays).toEqual([50, 50, 150]);
  });

  it("D-114: the width is the smaller of width and the frame width, with the same aspect ratio", async () => {
    const frames = [jpegFrame(640, 400, [10, 20, 30], 0)];
    expect(await encodeGif(frames, 800)).toMatchObject({ width: 640, height: 400 });
    const small = await encodeGif(frames, 320);
    expect(small).toMatchObject({ width: 320, height: 200 });
    expect(parseGif(small.bytes)).toMatchObject({ width: 320, height: 200, frames: 1 });
  });

  it("fits a frame of another size into the size of the first frame", async () => {
    const frames = [jpegFrame(400, 200, [10, 20, 30], 0), jpegFrame(200, 400, [200, 0, 0], 300)];
    const gif = await encodeGif(frames, 800);
    expect(parseGif(gif.bytes)).toMatchObject({ width: 400, height: 200, frames: 2 });
  });

  it("scales a frame of another size down and centers it on black", () => {
    // 200x400 red into 400x200: scale 0.5 gives 100x200 at x = 150-249.
    const data = new Uint8Array(200 * 400 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([200, 0, 0, 255], i);
    const out = fitFrame({ width: 200, height: 400, data }, 400, 200);
    const pixel = (x: number, y: number): number[] => {
      const i = (y * 400 + x) * 4;
      return Array.from(out.subarray(i, i + 4));
    };
    expect(out).toHaveLength(400 * 200 * 4);
    for (const [x, y] of [
      [0, 0],
      [149, 100],
      [250, 100],
      [399, 199],
    ] as const) {
      expect(pixel(x, y), `${x},${y}`).toEqual([0, 0, 0, 255]);
    }
    for (const [x, y] of [
      [150, 0],
      [200, 100],
      [249, 199],
    ] as const) {
      expect(pixel(x, y), `${x},${y}`).toEqual([200, 0, 0, 255]);
    }
  });

  it("fills the export size with a frame of almost the same aspect ratio (no black column)", () => {
    // 1280x719 at width 800 gives height 449. The fit scale 449/719 alone gives 799x449.
    const data = new Uint8Array(1280 * 719 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([200, 100, 50, 255], i);
    const out = fitFrame({ width: 1280, height: 719, data }, 800, 449);
    expect(out).toHaveLength(800 * 449 * 4);
    for (const [x, y] of [
      [0, 0],
      [799, 0],
      [0, 448],
      [799, 448],
      [400, 224],
    ] as const) {
      const i = (y * 800 + x) * 4;
      expect(Array.from(out.subarray(i, i + 4)), `${x},${y}`).toEqual([200, 100, 50, 255]);
    }
  });

  it("fills the export size with a wide frame of the export aspect ratio", () => {
    // 3000x703 at width 800 gives height 187. The fit scale 187/703 alone gives 798x187.
    const data = new Uint8Array(3000 * 703 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([200, 100, 50, 255], i);
    const out = fitFrame({ width: 3000, height: 703, data }, 800, 187);
    for (const x of [0, 799]) {
      const i = (93 * 800 + x) * 4;
      expect(Array.from(out.subarray(i, i + 4)), `${x}`).toEqual([200, 100, 50, 255]);
    }
  });

  it("does not upscale a frame that is 1 px narrower than the export (D-114)", () => {
    const data = new Uint8Array(799 * 449 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([200, 100, 50, 255], i);
    const out = fitFrame({ width: 799, height: 449, data }, 800, 449);
    // Centered at x 0-798, so column 799 is black.
    const i = (224 * 800 + 799) * 4;
    expect(Array.from(out.subarray(i, i + 4))).toEqual([0, 0, 0, 255]);
  });

  it("does not upscale a narrower frame of the export aspect ratio (D-114)", () => {
    const data = new Uint8Array(400 * 225 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([200, 100, 50, 255], i);
    const out = fitFrame({ width: 400, height: 225, data }, 800, 450);
    // Centered at x 200-599 and y 112-336.
    const at = (x: number, y: number) =>
      Array.from(out.subarray((y * 800 + x) * 4, (y * 800 + x) * 4 + 4));
    expect(at(0, 224)).toEqual([0, 0, 0, 255]);
    expect(at(400, 224)).toEqual([200, 100, 50, 255]);
  });

  it("clamps frame delays to 200-2000 ms; the last frame shows for 1500 ms", () => {
    const delays = frameDelays([{ at: 0 }, { at: 50 }, { at: 1050 }, { at: 9000 }]);
    expect(delays).toEqual([200, 1000, 2000, 1500]);
  });
});

describe("GIF recorder", () => {
  it(`keeps ${MAX_FRAMES} frames and counts the dropped ones`, () => {
    const r = new GifRecorder();
    r.start(1, jpegFrame(8, 8, [0, 0, 0], 0));
    for (let i = 1; i < MAX_FRAMES + 5; i++) r.add({ ...jpegFrame(8, 8, [0, 0, 0], i) });
    expect(r.frames).toHaveLength(MAX_FRAMES);
    expect(r.dropped).toBe(5);
    expect(r.frames[0]?.at).toBe(5);
  });

  it("drops the frame of a capture that ran while the recording restarted", async () => {
    const r = new GifRecorder();
    r.start(7, jpegFrame(8, 8, [0, 0, 0], 0));
    const restart = jpegFrame(8, 8, [0, 0, 0], 1);
    const request = vi.fn(() => {
      // start_recording on the same tab during the capture.
      r.start(7, restart);
      return Promise.resolve({ ...jpegFrame(8, 8, [0, 0, 0], 2), scale: 1 });
    });
    const env = {
      bridge: { request, waitReady: vi.fn() },
      log: { warn: vi.fn() },
    } as unknown as Parameters<typeof afterComputerAction>[2];
    const result = { content: [{ type: "text" as const, text: "left_click at (10,20)" }] };
    await afterComputerAction(
      { tabId: 7, action: "left_click", coordinate: [10, 20] } as Parameters<
        typeof afterComputerAction
      >[0],
      result,
      env,
      r,
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(r.frames).toEqual([restart]);
  });
});

describe("gif_creator", () => {
  it("D-111: accepts strict basenames that end in .gif", () => {
    for (const ok of ["a.gif", "Run_1-final.GIF", "a..gif", `${"x".repeat(96)}.gif`]) {
      expect(filenameError(ok), ok).toBeUndefined();
    }
    for (const bad of [
      "",
      ".gif",
      ".hidden.gif",
      "a.png",
      "a.gif.txt",
      "../a.gif",
      "sub/a.gif",
      "a\\b.gif",
      "a b.gif",
      "été.gif",
      `${"x".repeat(97)}.gif`,
    ]) {
      expect(filenameError(bad), bad).toBeDefined();
    }
  });

  it("D-111: export with a bad filename fails with INVALID_ARGUMENT and writes nothing", async () => {
    const { ctx } = await setup();
    await dispatch("gif_creator", { action: "start_recording", tabId: 7 }, ctx);
    const result = await dispatch(
      "gif_creator",
      { action: "export", filename: "../escape.gif" },
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: filename "\.\.\/escape\.gif" is not allowed/);
    expect(existsSync(join(dataDir, "escape.gif"))).toBe(false);
  });

  it("export with no frames fails with INVALID_ARGUMENT", async () => {
    const { ctx } = await setup();
    const result = await dispatch("gif_creator", { action: "export" }, ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: nothing to export/);
  });

  it("start_recording captures a frame with maxEdge 1280; a click adds a frame", async () => {
    const { ctx, request } = await setup();
    const started = await dispatch("gif_creator", { action: "start_recording", tabId: 7 }, ctx);
    expect(text(started)).toBe("Recording tabId 7: frames=1");
    expect(request).toHaveBeenCalledWith(
      "capture.screenshot",
      { tabId: 7, format: "jpeg", quality: FRAME_QUALITY, maxEdge: FRAME_MAX_EDGE },
      expect.anything(),
    );
    expect(text(await dispatch("computer", click, ctx))).toBe("left_click at (10,20)");
    const stopped = await dispatch("gif_creator", { action: "stop_recording" }, ctx);
    expect(text(stopped)).toBe("Stopped recording tabId 7: frames=2 dropped=0");
    // No frame after the recording stopped.
    await dispatch("computer", click, ctx);
    expect(recorder.frames).toHaveLength(2);
  });

  it("skips wait, actions on other tabs, and reuses the image of a screenshot action", async () => {
    const { ctx, request } = await setup();
    await dispatch("gif_creator", { action: "start_recording", tabId: 7 }, ctx);
    await dispatch("computer", { action: "wait", duration: 0 }, ctx);
    await dispatch("computer", { ...click, tabId: 8 }, ctx);
    expect(recorder.frames).toHaveLength(1);
    const shot = await dispatch("computer", { tabId: 7, action: "screenshot" }, ctx);
    expect(shot.isError).toBeFalsy();
    expect(captures(request)).toBe(2);
    expect(recorder.frames).toHaveLength(2);
    expect(recorder.frames[1]).toMatchObject({ width: 640, height: 400 });
  });

  it("IN-23: a screenshot with scale 0.5 adds the full-size image as the frame (D-161)", async () => {
    const { ctx, request } = await setup();
    await dispatch("gif_creator", { action: "start_recording", tabId: 7 }, ctx);
    const full = jpegFrame(640, 400, [0, 0, 0], 1);
    const small = jpegFrame(320, 200, [0, 0, 0], 1);
    request.mockImplementationOnce(() => Promise.resolve({ ...full, scale: 1, scaled: small }));
    const shot = await dispatch("computer", { tabId: 7, action: "screenshot", scale: 0.5 }, ctx);
    expect((shot.content[0] as { data: string }).data).toBe(small.base64);
    expect(captures(request)).toBe(2);
    expect(recorder.frames[1]).toMatchObject({ base64: full.base64, width: 640, height: 400 });
  });

  it("a failed frame capture does not fail the computer action", async () => {
    const { ctx, warn } = await setup(true);
    await dispatch("gif_creator", { action: "start_recording", tabId: 7 }, ctx);
    const result = await dispatch("computer", click, ctx);
    expect(result.isError).toBeFalsy();
    expect(text(result)).toBe("left_click at (10,20)");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("image readback failed"));
    expect(recorder.frames).toHaveLength(1);
  });

  it("adds no frame when the computer action returns isError", async () => {
    const { ctx, request } = await setup();
    await dispatch("gif_creator", { action: "start_recording", tabId: 7 }, ctx);
    const answer = request.getMockImplementation() as (method: string) => Promise<unknown>;
    request.mockImplementation((method: string) =>
      method === "input.mouse"
        ? Promise.reject(new BridgeError("TIMEOUT", "input.mouse timed out"))
        : answer(method),
    );
    const result = await dispatch("computer", click, ctx);
    expect(result.isError).toBe(true);
    expect(recorder.frames).toHaveLength(1);
    expect(captures(request)).toBe(1);
  });

  it("adds no frame for handle_dialog", async () => {
    const { ctx, request } = await setup();
    await dispatch("gif_creator", { action: "start_recording", tabId: 7 }, ctx);
    const answer = request.getMockImplementation() as (method: string) => Promise<unknown>;
    request.mockImplementation((method: string) =>
      method === "dialog.handle"
        ? Promise.resolve({ type: "alert", message: "hi" })
        : answer(method),
    );
    const result = await dispatch(
      "computer",
      { tabId: 7, action: "handle_dialog", accept: true },
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(text(result)).toBe('Dialog alert "hi" accepted');
    expect(recorder.frames).toHaveLength(1);
    expect(captures(request)).toBe(1);
  });

  it("D-113 and D-112: export during a recording keeps it; a second export replaces the file", async () => {
    const { ctx } = await setup();
    await dispatch("gif_creator", { action: "start_recording", tabId: 7 }, ctx);
    const args = { action: "export", filename: "run.gif", width: 320 };
    const first = await dispatch("gif_creator", args, ctx);
    const path = join(dataDir, "recordings", "run.gif");
    expect(text(first)).toBe(
      `Exported ${path}: frames=1 size=320x200 bytes=${statSync(path).size} dropped=0`,
    );
    expect(recorder.recording).toBe(true);

    await dispatch("computer", click, ctx);
    const second = await dispatch("gif_creator", args, ctx);
    expect(text(second)).toMatch(/: frames=2 size=320x200 .*\nreplaced an existing file$/);
    expect(parseGif(readFileSync(path)).frames).toBe(2);
    expect(recorder.recording).toBe(true);
  });

  it("export gives the dropped count of the frames it copied", async () => {
    const { ctx } = await setup();
    await dispatch("gif_creator", { action: "start_recording", tabId: 7 }, ctx);
    const frames = recorder.frames;
    // A frame drop after the copy, during the encode, is for the next export.
    frames.slice = (...args) => {
      setImmediate(() => {
        recorder.dropped = 9;
      });
      return Array.prototype.slice.apply(frames, args) as Frame[];
    };
    const result = await dispatch("gif_creator", { action: "export", filename: "d.gif" }, ctx);
    expect(text(result)).toMatch(/ dropped=0$/);
    expect(recorder.dropped).toBe(9);
  });

  it("export uses a default name recording-<timestamp>.gif", async () => {
    const { ctx } = await setup();
    await dispatch("gif_creator", { action: "start_recording", tabId: 7 }, ctx);
    const result = await dispatch("gif_creator", { action: "export" }, ctx);
    const name = /recordings\/(recording-[^:]+\.gif):/.exec(text(result))?.[1] ?? "";
    expect(name, text(result)).toMatch(/^recording-\d{4}-\d\d-\d\dT[\d-]+Z\.gif$/);
    expect(filenameError(name)).toBeUndefined();
  });
});
