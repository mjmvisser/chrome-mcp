import { methodTimeoutMs, PageFindResultSchema } from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

/** Output: one line per match, best first (TSD-02 section 3.4). */
export const find: ToolHandler<"find"> = async (args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "page.find",
    { tabId: args.tabId, query: args.query, limit: args.limit },
    { timeoutMs: methodTimeoutMs("page.find") },
  );
  const { matches } = PageFindResultSchema.parse(raw);
  if (matches.length === 0) return textResult(`No elements match "${args.query}".`);
  const lines = matches.map((m) => {
    const name = m.name ? ` "${m.name}"` : "";
    const flag = m.offscreen ? " offscreen" : "";
    return `[${m.ref}] ${m.role}${name} box=(${m.box.join(",")}) score=${m.score.toFixed(2)}${flag}`;
  });
  return textResult(lines.join("\n"));
};
