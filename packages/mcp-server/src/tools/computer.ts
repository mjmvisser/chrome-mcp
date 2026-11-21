import { DialogHandleResultSchema, methodTimeoutMs } from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { errorResult, textResult } from "./format.js";

/**
 * `computer` (TSD-02 section 3.7). Only `handle_dialog` is here yet. The input and capture
 * tasks (B-052 to B-056) add the other actions.
 */
export const computer: ToolHandler<"computer"> = async (args, ctx) => {
  if (args.action !== "handle_dialog") return errorResult("INTERNAL", "not implemented");
  // `dispatch` checked the cross-field rules: `tabId` and `accept` are set.
  const accept = args.accept === true;
  const raw = await ctx.env.bridge?.request(
    "dialog.handle",
    { tabId: args.tabId, accept, ...(args.text === undefined ? {} : { text: args.text }) },
    { timeoutMs: methodTimeoutMs("dialog.handle") },
  );
  const result = DialogHandleResultSchema.parse(raw);
  // TSD-06 section 7.
  return textResult(
    `Dialog ${result.type} ${JSON.stringify(result.message)} ${accept ? "accepted" : "dismissed"}`,
  );
};
