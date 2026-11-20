#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { loadConfig } from "./config.js";
import { sessionLabel } from "./label.js";
import { createLogger } from "./log.js";

function packageVersion(): string {
  const url = new URL("../package.json", import.meta.url);
  return (JSON.parse(readFileSync(url, "utf8")) as { version: string }).version;
}

function describeError(error: unknown): string {
  return error instanceof Error ? (error.stack ?? error.message) : String(error);
}

async function main(): Promise<void> {
  const config = loadConfig();
  const log = createLogger({
    level: config.logLevel,
    secret: () => (config.token.ok ? config.token.token : undefined),
  });
  process.on("unhandledRejection", (reason) => {
    log.error(`unhandled rejection: ${describeError(reason)}`);
  });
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
  await server.connect(new StdioServerTransport());
  log.info(
    `server started; session label "${sessionLabel(
      config.sessionLabel,
      server.server.getClientVersion()?.name,
      process.cwd(),
      process.pid,
    )}"`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`fatal: ${describeError(error)}\n`);
  process.exit(1);
});
