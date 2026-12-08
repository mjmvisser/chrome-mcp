import {
  CaptureScreenshotResultSchema,
  CaptureZoomResultSchema,
  DialogHandleResultSchema,
  InputDragResultSchema,
  InputKeyResultSchema,
  InputMouseResultSchema,
  InputScrollResultSchema,
  InputScrollToResultSchema,
  InputTypeResultSchema,
  methodTimeoutMs,
  parseKeys,
  type TimedMethod,
  type ToolArgs,
} from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { screenshots } from "../media/screenshots.js";
import type { DispatchContext, ToolHandler } from "./context.js";
import { errorResult, imageResult, textResult } from "./format.js";

/** `wait` longer than this is clamped (TSD-02 section 3.7, D-078). */
export const MAX_WAIT_S = 30;

type Args = ToolArgs<"computer">;
type Point = [number, number];

function request(ctx: DispatchContext, method: TimedMethod, params: object): Promise<unknown> {
  return (
    ctx.env.bridge?.request(method, params, { timeoutMs: methodTimeoutMs(method) }) ??
    Promise.reject(new Error("the bridge is not started"))
  );
}

const point = (p: readonly number[]): string => `(${p.join(",")})`;

/** `wait` runs in the server and needs no bridge. */
async function wait(args: Args): Promise<CallToolResult> {
  const asked = args.duration ?? 0;
  const seconds = Math.min(asked, MAX_WAIT_S);
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  return textResult(
    asked > MAX_WAIT_S ? `Waited ${seconds} s (clamped from ${asked} s)` : `Waited ${seconds} s`,
  );
}

async function mouse(args: Args, ctx: DispatchContext): Promise<CallToolResult> {
  const raw = await request(ctx, "input.mouse", {
    tabId: args.tabId,
    action: args.action,
    ...(args.ref === undefined ? { coordinate: args.coordinate } : { ref: args.ref }),
    modifiers: args.modifiers ?? [],
  });
  const result = InputMouseResultSchema.parse(raw);
  let text = `${args.action} at ${point([result.x, result.y])}`;
  if (result.target !== undefined) text += ` hit ${result.target}`;
  if (result.warning !== undefined) text += `\nwarning: ${result.warning}`;
  return textResult(text);
}

async function handleDialog(args: Args, ctx: DispatchContext): Promise<CallToolResult> {
  const accept = args.accept === true;
  const raw = await request(ctx, "dialog.handle", {
    tabId: args.tabId,
    accept,
    ...(args.text === undefined ? {} : { text: args.text }),
  });
  const result = DialogHandleResultSchema.parse(raw);
  // TSD-06 section 7.
  return textResult(
    `Dialog ${result.type} ${JSON.stringify(result.message)} ${accept ? "accepted" : "dismissed"}`,
  );
}

/** The `scale` option below 1 as bridge params (D-161). At 1 the params do not change. */
function imageScaleParam(args: Args): { imageScale?: number } {
  const scale = args.scale ?? 1;
  return scale < 1 ? { imageScale: scale } : {};
}

/**
 * The size fields of the image text (D-163). Without `scaled`, only `size`. With `scaled`, the
 * agent gets the smaller image, and `full` gives the full-size image in the store.
 */
function sizeText(
  full: { width: number; height: number },
  scaled: { width: number; height: number } | undefined,
  args: Args,
): string {
  if (scaled === undefined) return `size=${full.width}x${full.height}`;
  return `size=${scaled.width}x${scaled.height} full=${full.width}x${full.height} imageScale=${args.scale}`;
}

/** `screenshot` (TSD-06 section 5.1): the full-size image goes to the store and gets an `imageId`. */
async function screenshot(args: Args, ctx: DispatchContext): Promise<CallToolResult> {
  const tabId = args.tabId as number;
  const raw = await request(ctx, "capture.screenshot", {
    tabId,
    format: args.format ?? "jpeg",
    quality: args.quality ?? 80,
    tier: ctx.env.config.imageTier,
    ...imageScaleParam(args),
  });
  const { scaled, ...r } = CaptureScreenshotResultSchema.parse(raw);
  const imageId = screenshots.add({ tabId, ...r, createdAt: Date.now() });
  let text = `imageId=${imageId} ${sizeText(r, scaled, args)} scale=${r.scale}`;
  if (scaled !== undefined) {
    text += `\nDivide a position in this image by ${args.scale} to get screenshot px.`;
  }
  const image = scaled ?? r;
  return imageResult(image.base64, image.mimeType, text);
}

/** `zoom` (TSD-06 section 5.2). The extension checks the region (D-080). */
async function zoom(args: Args, ctx: DispatchContext): Promise<CallToolResult> {
  const tabId = args.tabId as number;
  const raw = await request(ctx, "capture.zoom", {
    tabId,
    region: args.region,
    format: args.format ?? "jpeg",
    quality: args.quality ?? 80,
    ...imageScaleParam(args),
  });
  const { scaled, ...r } = CaptureZoomResultSchema.parse(raw);
  const imageId = screenshots.add({ tabId, ...r, scale: undefined, createdAt: Date.now() });
  const image = scaled ?? r;
  return imageResult(
    image.base64,
    image.mimeType,
    `imageId=${imageId} ${sizeText(r, scaled, args)}`,
  );
}

/**
 * `computer` (TSD-02 section 3.7). `dispatch` checked the cross-field rules: the fields that
 * each action needs are set. `format`, `quality`, and `scale` apply to `screenshot` and `zoom` only
 * (D-079).
 */
export const computer: ToolHandler<"computer"> = async (args, ctx) => {
  switch (args.action) {
    case "screenshot":
      return screenshot(args, ctx);
    case "zoom":
      return zoom(args, ctx);
    case "wait":
      return wait(args);
    case "handle_dialog":
      return handleDialog(args, ctx);
    case "left_click":
    case "right_click":
    case "double_click":
    case "triple_click":
    case "hover":
      return mouse(args, ctx);
    case "left_click_drag": {
      const raw = await request(ctx, "input.drag", {
        tabId: args.tabId,
        from: args.start_coordinate,
        to: args.coordinate,
        modifiers: args.modifiers ?? [],
      });
      const { mode } = InputDragResultSchema.parse(raw);
      const from = args.start_coordinate as Point;
      const to = args.coordinate as Point;
      return textResult(`left_click_drag from ${point(from)} to ${point(to)} mode: ${mode}`);
    }
    case "type": {
      const raw = await request(ctx, "input.type", { tabId: args.tabId, text: args.text });
      const { length, warning } = InputTypeResultSchema.parse(raw);
      const text = `type: inserted ${length} characters`;
      return textResult(warning === undefined ? text : `${text}\nwarning: ${warning}`);
    }
    case "key": {
      const keys = args.text ?? "";
      const parsed = parseKeys(keys);
      if (!parsed.ok) return errorResult("INVALID_ARGUMENT", parsed.message);
      const repeat = args.repeat ?? 1;
      const raw = await request(ctx, "input.key", { tabId: args.tabId, keys, repeat });
      const { pressed } = InputKeyResultSchema.parse(raw);
      return textResult(`key ${pressed.map((combo) => `${combo} x${repeat}`).join(", ")}`);
    }
    case "scroll": {
      const direction = args.scroll_direction;
      const amount = args.scroll_amount ?? 3;
      const raw = await request(ctx, "input.scroll", {
        tabId: args.tabId,
        direction,
        amount,
        ...(args.coordinate === undefined ? {} : { coordinate: args.coordinate }),
      });
      const r = InputScrollResultSchema.parse(raw);
      return textResult(
        `scroll ${direction} ${amount} at ${point([r.x, r.y])}: scrollX=${r.scrollX} scrollY=${r.scrollY} (CSS px)`,
      );
    }
    case "scroll_to": {
      const raw = await request(ctx, "input.scrollTo", { tabId: args.tabId, ref: args.ref });
      const { rect } = InputScrollToResultSchema.parse(raw);
      return textResult(`scroll_to ${args.ref}: box ${point(rect)}`);
    }
  }
};
