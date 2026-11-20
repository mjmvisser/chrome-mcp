import { tools } from "@local-browser-mcp/shared";
import type { McpServer } from "@modelcontextprotocol/server";
import type { ToolEnv } from "./context.js";
import { dispatch } from "./dispatch.js";

/** Registers all 18 tools (D-033). Call it before the transport connects. */
export function registerTools(server: McpServer, env: ToolEnv): void {
  for (const { name, description, inputSchema } of tools) {
    server.registerTool(name, { description, inputSchema }, (args, mcpCtx) =>
      dispatch(name, args, { depth: 0, signal: mcpCtx.mcpReq.signal, env }),
    );
  }
}
