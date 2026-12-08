import { tools } from "@local-chrome-mcp/shared";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import type { ProgressSender } from "../bridge/BridgeServer.js";
import type { ToolEnv } from "./context.js";
import { dispatch } from "./dispatch.js";

/**
 * The sender of `notifications/progress` for a tool call, or undefined when the call has no
 * `progressToken` in `_meta` (TSD-01 section 9.1, D-152).
 */
export function progressSender(mcpCtx: ServerContext, env: ToolEnv): ProgressSender | undefined {
  const progressToken = mcpCtx.mcpReq._meta?.progressToken;
  if (progressToken === undefined) return undefined;
  return (progress, message) => {
    mcpCtx.mcpReq
      .notify({ method: "notifications/progress", params: { progressToken, progress, message } })
      .catch((error: unknown) => {
        env.log.debug(`cannot send a progress message: ${String(error)}`);
      });
  };
}

/** Registers all 17 tools (D-033, D-142, D-159, D-160). Call it before the transport connects. */
export function registerTools(server: McpServer, env: ToolEnv): void {
  for (const { name, description, inputSchema } of tools) {
    server.registerTool(name, { description, inputSchema }, (args, mcpCtx) =>
      dispatch(name, args, {
        signal: mcpCtx.mcpReq.signal,
        progress: progressSender(mcpCtx, env),
        env,
      }),
    );
  }
}
