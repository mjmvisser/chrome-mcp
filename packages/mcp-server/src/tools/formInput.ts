import { methodTimeoutMs, PageFormInputResultSchema } from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

/** Output: `Set [ref_3] textbox "Email" = "a@b.test"` (TSD-02 section 3.8). */
export const formInput: ToolHandler<"form_input"> = async (args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "page.formInput",
    { tabId: args.tabId, ref: args.ref, value: args.value },
    { timeoutMs: methodTimeoutMs("page.formInput") },
  );
  const result = PageFormInputResultSchema.parse(raw);
  return textResult(
    `Set [${args.ref}] ${result.description} = ${JSON.stringify(result.finalValue)}`,
  );
};
