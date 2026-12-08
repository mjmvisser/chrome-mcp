#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { SERVER_INSTRUCTIONS } from "@local-chrome-mcp/shared";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { BridgeServer } from "./bridge/BridgeServer.js";
import { Ownership } from "./bridge/ownership.js";
import { loadConfig } from "./config.js";
import { sessionLabel } from "./label.js";
import { createLogger, type Logger } from "./log.js";
import type { ToolEnv } from "./tools/context.js";
import { registerTools } from "./tools/register.js";

function packageVersion(): string {
  const url = new URL("../package.json", import.meta.url);
  return (JSON.parse(readFileSync(url, "utf8")) as { version: string }).version;
}

function describeError(error: unknown): string {
  return error instanceof Error ? (error.stack ?? error.message) : String(error);
}

async function main(): Promise<void> {
  // Subscribe before any await: an early end of stdin must not be missed.
  let stdinEnded = process.stdin.readableEnded;
  let bridge: BridgeServer | undefined;
  const mcpRef: { server?: McpServer; log?: Logger } = {};
  let shuttingDown = false;
  // Runs once. The timer is a hard deadline: TSD-03 requires exit within 1 s.
  const shutdown = (reason: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    mcpRef.log?.info(`shutting down: ${reason}`);
    setTimeout(() => process.exit(0), 900).unref();
    void (async () => {
      try {
        await bridge?.close();
        await mcpRef.server?.close();
      } catch (error) {
        mcpRef.log?.error(`shutdown error: ${describeError(error)}`);
      }
      process.exit(0);
    })();
  };
  process.stdin.on("end", () => {
    stdinEnded = true;
    shutdown("stdin ended");
  });
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  const config = loadConfig();
  const log = createLogger({
    level: config.logLevel,
    secret: () => (config.token.ok ? config.token.token : undefined),
  });
  mcpRef.log = log;
  process.on("unhandledRejection", (reason) => {
    log.error(`unhandled rejection: ${describeError(reason)}`);
  });
  log.debug(`data directory ${config.dataDir}`);
  for (const warning of config.warnings) log.warn(warning);
  if (config.token.ok) {
    if (config.token.createdAt) {
      log.info(
        `token created at ${config.token.createdAt}; run "npm run token" and paste it in the extension popup`,
      );
    }
  } else {
    log.warn(`invalid token: ${config.token.reason}`);
  }

  const mcp = new McpServer(
    { name: "local-chrome-mcp", version: packageVersion() },
    { instructions: SERVER_INSTRUCTIONS },
  );
  mcpRef.server = mcp;
  // The transport also closes on a stdin or stdout error. It then pauses stdin, so no
  // stdin "end" follows, and the bridge listener would keep the process alive (B-107).
  mcp.server.onclose = () => shutdown("transport closed");
  const toolEnv: ToolEnv = { config, log };
  registerTools(mcp, toolEnv);
  await mcp.connect(new StdioServerTransport());
  const currentLabel = (): string =>
    sessionLabel(
      config.sessionLabel,
      mcp.server.getClientVersion()?.name,
      process.cwd(),
      process.pid,
    );
  log.info(`server started; session label "${currentLabel()}"`);

  // With an invalid token no client can authenticate. The tools report CONFIG_INVALID_TOKEN.
  if (config.token.ok) {
    bridge = new BridgeServer({
      host: config.host,
      port: config.port,
      token: config.token.token,
      extensionId: config.extensionId,
      imageTier: config.imageTier,
      serverVersion: packageVersion(),
      sessionLabel: currentLabel,
      log,
    });
    toolEnv.bridge = bridge;
    const ownership = new Ownership({
      bridge,
      host: config.host,
      port: config.port,
      token: config.token.token,
      sessionLabel: currentLabel,
      log,
    });
    toolEnv.ownership = ownership;
    await ownership.start();
    // stdin ended during startup: the listener would keep the process alive.
    if (stdinEnded) shutdown("stdin ended");
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`fatal: ${describeError(error)}\n`);
  process.exit(1);
});
