import {
  checkToolArgs,
  needsBridgeFor,
  type ToolArgs,
  type ToolName,
} from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { BridgeError } from "../bridge/BridgeError.js";
import { afterComputerAction } from "../media/recorder.js";
import type { DispatchContext, ToolHandler, ToolHandlers } from "./context.js";
import { errorResult } from "./format.js";
import { handlers as defaultHandlers } from "./handlers.js";
import { Interrupted, watchBridge } from "./interruption.js";

/** The bridge checks of TSD-03 section 3.3. Throws a `BridgeError`. */
async function requireBridge(ctx: DispatchContext): Promise<void> {
  const { config, bridge, ownership } = ctx.env;
  if (!config.token.ok) {
    throw new BridgeError("CONFIG_INVALID_TOKEN", config.token.reason);
  }
  // Takes the bridge over if another server holds the port (D-008).
  await ownership?.ensure();
  if (!bridge) {
    throw new BridgeError("NOT_CONNECTED", "the bridge is not started");
  }
  await bridge.waitReady(config.connectGraceMs);
}

/** The one entry point for MCP calls (TSD-03 section 3.3). */
export async function dispatch(
  name: ToolName,
  args: unknown,
  ctx: DispatchContext,
  handlers: ToolHandlers = defaultHandlers,
): Promise<CallToolResult> {
  const result = await run(name, args, ctx, handlers);
  // The recorder hook. It adds a GIF frame if a recording runs on the tab of the action.
  if (name === "computer" && !result.isError) {
    await afterComputerAction(args as ToolArgs<"computer">, result, ctx.env);
  }
  return result;
}

async function run(
  name: ToolName,
  args: unknown,
  ctx: DispatchContext,
  handlers: ToolHandlers,
): Promise<CallToolResult> {
  try {
    const check = checkToolArgs(name, args);
    if (!check.ok) return errorResult("INVALID_ARGUMENT", check.message);
    // "optional" (update_plan) runs without takeover. Its handler uses the bridge if it is ready.
    if (needsBridgeFor(name, args) === "always") await requireBridge(ctx);
    const handler = handlers[name] as ToolHandler<ToolName>;
    // A dialog or file chooser during the call replaces the tool output (TSD-03 section 3.3).
    // browser_batch gets the bridge without the watch: each item gets the watch in its own dispatch.
    const bridge =
      name === "browser_batch"
        ? ctx.env.bridge
        : ctx.env.bridge && watchBridge(ctx.env.bridge, ctx.signal, ctx.progress);
    return await handler(args as never, { ...ctx, env: { ...ctx.env, bridge } });
  } catch (error) {
    if (error instanceof Interrupted) return error.result;
    if (error instanceof BridgeError) return errorResult(error.code, error.message, error.hint);
    const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
    ctx.env.log.error(`tool ${name} failed: ${text}`);
    return errorResult("INTERNAL", error instanceof Error ? error.message : String(error));
  }
}
