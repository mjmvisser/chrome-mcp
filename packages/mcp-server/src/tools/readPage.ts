import { methodTimeoutMs, PageReadResultSchema } from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

/** The content script builds the whole `read_page` text, header and marker included (TSD-05 section 4). */
export const readPage: ToolHandler<"read_page"> = async (args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "page.read",
    {
      tabId: args.tabId,
      filter: args.filter,
      depth: args.depth,
      refId: args.ref_id,
      maxChars: args.max_chars,
    },
    { timeoutMs: methodTimeoutMs("page.read") },
  );
  return textResult(PageReadResultSchema.parse(raw).text);
};
