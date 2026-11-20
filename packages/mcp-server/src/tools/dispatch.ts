import { checkToolArgs, needsBridgeFor, type ToolName } from "@local-browser-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { BridgeError } from "../bridge/BridgeError.js";
import type { DispatchContext, ToolHandler, ToolHandlers } from "./context.js";
import { errorResult } from "./format.js";
import { handlers as defaultHandlers } from "./handlers.js";

/** The bridge checks of TSD-03 section 3.3. Throws a `BridgeError`. */
async function requireBridge(ctx: DispatchContext): Promise<void> {
  const { config, bridge, bridgeStart } = ctx.env;
  if (!config.token.ok) {
    throw new BridgeError("CONFIG_INVALID_TOKEN", config.token.reason);
  }
  // B-020 (M2) calls `ownership.ensure()` here. It takes the bridge over if another
  // server holds the port. Until then a port in use is an error.
  const started = await bridgeStart;
  if (started === "in-use") {
    throw new BridgeError("PORT_IN_USE", "the bridge port is in use, so this server has no bridge");
  }
  if (typeof started === "object") {
    throw new BridgeError("INTERNAL", `the bridge failed to bind its port (${started.failed})`);
  }
  if (!bridge) {
    throw new BridgeError("NOT_CONNECTED", "the bridge is not started");
  }
  await bridge.waitReady(config.connectGraceMs);
}

/** The one entry point for MCP calls and shortcut steps (TSD-03 section 3.3). */
export async function dispatch(
  name: ToolName,
  args: unknown,
  ctx: DispatchContext,
  handlers: ToolHandlers = defaultHandlers,
): Promise<CallToolResult> {
  try {
    const check = checkToolArgs(name, args);
    if (!check.ok) return errorResult("INVALID_ARGUMENT", check.message);
    // "optional" (update_plan) runs without takeover. Its handler uses the bridge if it is ready.
    if (needsBridgeFor(name, args) === "always") await requireBridge(ctx);
    const handler = handlers[name] as ToolHandler<ToolName>;
    // The recorder hook (TSD-03 section 3.3) goes after the handler, in the GIF task.
    return await handler(args as never, ctx);
  } catch (error) {
    if (error instanceof BridgeError) return errorResult(error.code, error.message, error.hint);
    const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
    ctx.env.log.error(`tool ${name} failed: ${text}`);
    return errorResult("INTERNAL", error instanceof Error ? error.message : String(error));
  }
}
