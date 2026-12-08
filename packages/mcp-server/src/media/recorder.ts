import { setTimeout as delay } from "node:timers/promises";
import {
  CaptureScreenshotResultSchema,
  methodTimeoutMs,
  type ToolArgs,
} from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { BridgeLike, ToolEnv } from "../tools/context.js";
import type { Frame } from "./gif.js";
import { screenshots } from "./screenshots.js";

/** Frames a recording keeps. The oldest frame goes when a new one passes the limit. */
export const MAX_FRAMES = 300;
/** Time between a `computer` action and its frame capture, so the page can repaint. */
export const FRAME_DELAY_MS = 150;
/** Frame capture parameters (TSD-03 section 5, D-025). Frames are not used for coordinates. */
export const FRAME_QUALITY = 60;
export const FRAME_MAX_EDGE = 1280;

/** The one recording of this server process (TSD-03 section 5). */
export class GifRecorder {
  tabId: number | undefined;
  recording = false;
  frames: Frame[] = [];
  dropped = 0;
  /** Goes up at each start, so a capture that started before can see the restart. */
  generation = 0;

  constructor(private readonly limit = MAX_FRAMES) {}

  /** Clears the old frames and starts with `frame`. */
  start(tabId: number, frame: Frame): void {
    this.tabId = tabId;
    this.recording = true;
    this.generation++;
    this.frames = [];
    this.dropped = 0;
    this.add(frame);
  }

  stop(): void {
    this.recording = false;
  }

  add(frame: Frame): void {
    this.frames.push(frame);
    if (this.frames.length > this.limit) {
      this.frames.shift();
      this.dropped++;
    }
  }

  isRecording(tabId: number | undefined): boolean {
    return this.recording && tabId !== undefined && tabId === this.tabId;
  }
}

export const recorder = new GifRecorder();

/** Captures one frame with `capture.screenshot` (TSD-06 section 5.1). */
export async function captureFrame(bridge: BridgeLike | undefined, tabId: number): Promise<Frame> {
  if (!bridge) throw new Error("the bridge is not started");
  const raw = await bridge.request(
    "capture.screenshot",
    { tabId, format: "jpeg", quality: FRAME_QUALITY, maxEdge: FRAME_MAX_EDGE },
    { timeoutMs: methodTimeoutMs("capture.screenshot") },
  );
  const r = CaptureScreenshotResultSchema.parse(raw);
  return {
    base64: r.base64,
    mimeType: r.mimeType,
    width: r.width,
    height: r.height,
    at: Date.now(),
  };
}

/**
 * The full-size image of a `screenshot` result as a frame, from the store by its `imageId`. With
 * the `scale` option, the result has the smaller image, so the frame does not use it (D-161).
 * Undefined if the result has no `imageId` or the store has no image for it.
 */
function frameFromScreenshot(result: CallToolResult): Frame | undefined {
  const text = result.content.find((c) => c.type === "text");
  const id = text && /^imageId=(img_\d+) /.exec(text.text)?.[1];
  const image = id ? screenshots.get(id) : undefined;
  if (!image) return undefined;
  return {
    base64: image.base64,
    mimeType: image.mimeType,
    width: image.width,
    height: image.height,
    at: Date.now(),
  };
}

/**
 * The recorder hook after a `computer` action that did not fail (TSD-03 section 3.3). It adds a
 * frame if the action ran on the recorded tab, and the same recording still runs. A failed
 * capture is logged and does not change the result of the action.
 */
export async function afterComputerAction(
  args: ToolArgs<"computer">,
  result: CallToolResult,
  env: ToolEnv,
  target: GifRecorder = recorder,
): Promise<void> {
  if (args.action === "wait" || args.action === "handle_dialog") return;
  const tabId = args.tabId;
  if (!target.isRecording(tabId)) return;
  const generation = target.generation;
  try {
    let frame = args.action === "screenshot" ? frameFromScreenshot(result) : undefined;
    if (!frame) {
      await delay(FRAME_DELAY_MS);
      frame = await captureFrame(env.bridge, tabId as number);
    }
    // The recording can stop, move to another tab, or restart during the capture.
    if (target.isRecording(tabId) && target.generation === generation) target.add(frame);
  } catch (error) {
    env.log.warn(
      `gif_creator: frame capture failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
