import { TabsNavigateResultSchema } from "@local-browser-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

/** Time on top of `timeoutMs`, so the extension answers before the bridge gives up (TSD-01 section 5.2). */
const BRIDGE_MARGIN_MS = 2000;

export const navigate: ToolHandler<"navigate"> = async (args, ctx) => {
  const started = Date.now();
  const raw = await ctx.env.bridge?.request(
    "tabs.navigate",
    { tabId: args.tabId, url: args.url, waitUntil: args.waitUntil, timeoutMs: args.timeoutMs },
    { timeoutMs: args.timeoutMs + BRIDGE_MARGIN_MS },
  );
  const result = TabsNavigateResultSchema.parse(raw);
  const elapsed = Date.now() - started;
  const replaced =
    result.tabId === args.tabId
      ? ""
      : ` Chrome replaced the tab. Use tabId ${result.tabId} from now on.`;
  if (result.waited === "error") {
    return textResult(
      `Navigation to ${result.url} failed: ${result.error ?? "unknown error"} (error, ${elapsed} ms)${replaced}`,
    );
  }
  return textResult(
    `Navigated to ${result.url} "${result.title}" (${result.waited}, ${elapsed} ms)${replaced}`,
  );
};
