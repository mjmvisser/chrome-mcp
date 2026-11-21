import { methodTimeoutMs, TabsCreateResultSchema } from "@local-browser-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

export const tabsCreateMcp: ToolHandler<"tabs_create_mcp"> = async (args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "tabs.create",
    { url: args.url, active: args.active },
    { timeoutMs: methodTimeoutMs("tabs.create") },
  );
  const result = TabsCreateResultSchema.parse(raw);
  const url = result.tab.url || args.url || "about:blank";
  return textResult(`Created tabId ${result.tab.tabId} in MCP group ${result.groupId}: ${url}`);
};
