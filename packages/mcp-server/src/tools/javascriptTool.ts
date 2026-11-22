import { JsEvaluateResultSchema, methodTimeoutMs } from "@local-chrome-mcp/shared";
import { BridgeError } from "../bridge/BridgeError.js";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

/** Code after an `await` keeps running after a timeout, so the tab can stay busy (D-087). */
export const TIMEOUT_HINT =
  "Code after an `await` can still run and block the tab. Reload the tab with `navigate` `reload`.";

/**
 * `type: <type>`, then the value (TSD-06 section 6). An exception gives `isError` with the
 * exception text and the stack. The extension already capped both at 20000 characters.
 */
export const javascriptTool: ToolHandler<"javascript_tool"> = async (args, ctx) => {
  let raw: unknown;
  try {
    raw = await ctx.env.bridge?.request(
      "js.evaluate",
      { tabId: args.tabId, code: args.code, timeoutMs: args.timeoutMs },
      { timeoutMs: methodTimeoutMs("js.evaluate", { timeoutMs: args.timeoutMs }) },
    );
  } catch (error) {
    // The extension sends its own hint when the tab is not blocked (the code did not run, or
    // only its result was late). Else code after an `await` can still block the tab.
    if (error instanceof BridgeError && error.code === "TIMEOUT" && error.hint === undefined) {
      throw new BridgeError("TIMEOUT", error.message, TIMEOUT_HINT);
    }
    throw error;
  }
  const result = JsEvaluateResultSchema.parse(raw);
  if ("exception" in result) {
    return { isError: true, content: [{ type: "text", text: result.exception }] };
  }
  return textResult(`type: ${result.type}\n${result.value}`);
};
