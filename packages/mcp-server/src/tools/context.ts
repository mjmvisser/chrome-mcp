import type { ToolArgs, ToolName } from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { BridgeServer, ProgressSender } from "../bridge/BridgeServer.js";
import type { Ownership } from "../bridge/ownership.js";
import type { Config } from "../config.js";
import type { Logger } from "../log.js";

/**
 * What the tools need from the bridge. `ready` (owner with a connected extension) is optional,
 * so a test bridge can leave it out. Only `update_plan` reads it (TSD-03 section 3.2).
 */
export type BridgeLike = Pick<BridgeServer, "waitReady" | "request"> &
  Partial<Pick<BridgeServer, "ready">>;

/** Process-wide state that the tool layer reads. `index.ts` fills the bridge fields when it starts the bridge. */
export interface ToolEnv {
  config: Pick<Config, "token" | "connectGraceMs" | "dataDir" | "imageTier">;
  log: Logger;
  /** Undefined when the token is invalid. */
  bridge?: BridgeLike | undefined;
  /** Port ownership (TSD-01 section 8). Undefined when the token is invalid. */
  ownership?: Pick<Ownership, "ensure"> | undefined;
}

export interface DispatchContext {
  /** Aborts when the MCP request is cancelled. */
  signal: AbortSignal;
  /**
   * Sends `notifications/progress` with the `progressToken` of the tool call. Undefined when the
   * tool call has no `progressToken` (TSD-03 section 3.3, TSD-01 section 9.1).
   */
  progress?: ProgressSender | undefined;
  env: ToolEnv;
}

export type ToolHandler<N extends ToolName> = (
  args: ToolArgs<N>,
  ctx: DispatchContext,
) => CallToolResult | Promise<CallToolResult>;

export type ToolHandlers = { [N in ToolName]: ToolHandler<N> };
