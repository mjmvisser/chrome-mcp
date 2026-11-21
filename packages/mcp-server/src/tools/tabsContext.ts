import { methodTimeoutMs, TabsContextResultSchema } from "@local-browser-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

export const tabsContextMcp: ToolHandler<"tabs_context_mcp"> = async (args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "tabs.context",
    { createIfEmpty: args.createIfEmpty },
    { timeoutMs: methodTimeoutMs("tabs.context") },
  );
  const result = TabsContextResultSchema.parse(raw);
  if (result.groupId === null || result.windowId === null) {
    return textResult(
      "No MCP group exists (0 tabs). Call tabs_context_mcp with createIfEmpty: true to open the agent window.",
    );
  }
  const count = result.tabs.length;
  const lines = result.tabs.map(
    (tab) =>
      `- tabId ${tab.tabId}${tab.active ? " [active]" : ""} ${JSON.stringify(tab.title)} ${tab.url}`,
  );
  const header = `MCP group ${result.groupId} in agent window ${result.windowId} (${count} ${count === 1 ? "tab" : "tabs"})`;
  return textResult([header, ...lines].join("\n"));
};
