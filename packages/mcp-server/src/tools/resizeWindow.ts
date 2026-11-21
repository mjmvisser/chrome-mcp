import { methodTimeoutMs, WindowResizeResultSchema } from "@local-browser-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

export const resizeWindow: ToolHandler<"resize_window"> = async (args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "window.resize",
    { tabId: args.tabId, width: args.width, height: args.height },
    { timeoutMs: methodTimeoutMs("window.resize") },
  );
  const result = WindowResizeResultSchema.parse(raw);
  const viewport =
    result.viewportWidth !== undefined && result.viewportHeight !== undefined
      ? `viewport ${result.viewportWidth}x${result.viewportHeight}`
      : "viewport unknown";
  return textResult(
    `Window ${result.windowId} resized to ${result.width}x${result.height} (${viewport})`,
  );
};
