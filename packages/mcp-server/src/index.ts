#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { BridgeServer } from "./bridge/BridgeServer.js";
import { Ownership } from "./bridge/ownership.js";
import { loadConfig } from "./config.js";
import { sessionLabel } from "./label.js";
import { createLogger } from "./log.js";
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
  process.stdin.on("end", () => {
    stdinEnded = true;
    void bridge?.close();
  });
  const config = loadConfig();
  const log = createLogger({
    level: config.logLevel,
    secret: () => (config.token.ok ? config.token.token : undefined),
  });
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

  const server = new McpServer({ name: "local-browser-mcp", version: packageVersion() });
  const toolEnv: ToolEnv = { config, log };
  registerTools(server, toolEnv);
  await server.connect(new StdioServerTransport());
  const currentLabel = (): string =>
    sessionLabel(
      config.sessionLabel,
      server.server.getClientVersion()?.name,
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
    // The listener keeps the process alive, so close it when the MCP client closes stdin.
    if (stdinEnded) await bridge.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`fatal: ${describeError(error)}\n`);
  process.exit(1);
});
