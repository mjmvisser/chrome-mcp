import { methodTimeoutMs, TabsCloseResultSchema } from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

export const tabsCloseMcp: ToolHandler<"tabs_close_mcp"> = async (args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "tabs.close",
    { tabId: args.tabId },
    { timeoutMs: methodTimeoutMs("tabs.close") },
  );
  const result = TabsCloseResultSchema.parse(raw);
  return textResult(`Closed tabId ${args.tabId}: ${result.url}`);
};
