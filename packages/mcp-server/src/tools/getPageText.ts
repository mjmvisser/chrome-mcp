import { methodTimeoutMs, PageTextResultSchema } from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

/** Header lines, a blank line, then the text (TSD-02 section 3.5). */
export const getPageText: ToolHandler<"get_page_text"> = async (args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "page.text",
    { tabId: args.tabId, maxChars: args.max_chars },
    { timeoutMs: methodTimeoutMs("page.text") },
  );
  const result = PageTextResultSchema.parse(raw);
  return textResult(
    `title: ${result.title}\nurl: ${result.url}\nsource: ${result.source}\n\n${result.text}`,
  );
};
