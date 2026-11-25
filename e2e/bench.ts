// NFR-3 benchmark (B-064). Run it with `npm run bench` (Playwright Chromium in the
// container) or `npm run bench -- --real` (the real Chrome on port 18765).
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { formatTable, metricRow, parseBenchArgs, type Metric } from "./bench-stats.js";
import { builtExtensionDir } from "./launch.js";
import { assertStdoutClean } from "./stdout-check.js";
import {
  envWithoutServerSettings,
  openMcpTab,
  startHarness,
  startServer,
  type McpServer,
} from "./harness.js";

const serverFile = fileURLToPath(new URL("../packages/mcp-server/dist/index.js", import.meta.url));
const repoDir = fileURLToPath(new URL("..", import.meta.url));

const ROUND_TRIPS = 1000;
const SCREENSHOTS = 20;
/** Wait after each screenshot. More than the 550 ms capture throttle (TSD-06 section 5.3). */
const SCREENSHOT_GAP_MS = 600;
const TAKEOVERS = 10;

type CallTool = McpServer["callTool"];

/** Call a tool and fail the benchmark on a tool error. */
async function mustCall(call: CallTool, name: string, args: Record<string, unknown> = {}) {
  const result = await call(name, args);
  if (result.isError) throw new Error(`${name} failed: ${result.text}`);
  return result;
}

async function timeCall(call: CallTool, name: string, args: Record<string, unknown> = {}) {
  const start = performance.now();
  await mustCall(call, name, args);
  return performance.now() - start;
}

/**
 * Measure the three NFR-3 metrics. `a` owns the bridge and `tabId` is a tab in the MCP group.
 * `b` is a second server on the same port and token.
 */
async function measure(a: CallTool, b: CallTool, tabId: number): Promise<Metric[]> {
  const roundTrips: number[] = [];
  for (let i = 0; i < ROUND_TRIPS; i++) roundTrips.push(await timeCall(a, "tabs_context_mcp"));

  const screenshot = { action: "screenshot", tabId };
  await mustCall(a, "computer", screenshot); // Warm-up: the first capture of a tab can be slow.
  const screenshots: number[] = [];
  for (let i = 0; i < SCREENSHOTS; i++) {
    await delay(SCREENSHOT_GAP_MS);
    screenshots.push(await timeCall(a, "computer", screenshot));
  }

  // `a` owns the port. Each call goes to the server that does not own it (D-008).
  const takeovers: number[] = [];
  for (let i = 0; i < TAKEOVERS; i++) {
    takeovers.push(await timeCall(i % 2 === 0 ? b : a, "tabs_context_mcp"));
  }

  return [
    { name: "bridge round trip", samples: roundTrips, limitOn: "p50", limitMs: 20 },
    { name: "screenshot", samples: screenshots, limitOn: "p50", limitMs: 500 },
    { name: "takeover", samples: takeovers, limitOn: "max", limitMs: 1500 },
  ];
}

/** The tab id of the active tab in a `tabs_context_mcp` result, else of the first tab. */
function groupTabId(text: string): number {
  const match = /^- tabId (\d+) \[active\]/m.exec(text) ?? /^- tabId (\d+)/m.exec(text);
  if (!match) throw new Error(`No tab in the MCP group: ${text}`);
  return Number(match[1]);
}

const cleanups: (() => Promise<void>)[] = [];

async function cleanUp(): Promise<void> {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup().catch(() => undefined);
}

/** Start a server for the benchmark and register its stop. */
async function benchServer(env: Record<string, string>, cwd: string, name: string) {
  const server = await startServer(env, cwd, name);
  cleanups.push(server.close);
  return server;
}

/** Playwright Chromium with the built extension, on a free port. */
async function containerRun(): Promise<Metric[]> {
  // Device scale factor 2, as on a Retina display, so a capture has as many device px.
  const { harness, stop } = await startHarness({ browserArgs: ["--force-device-scale-factor=2"] });
  cleanups.push(stop);
  const tabId = await openMcpTab(harness, "article.html");
  const b = await benchServer(
    {
      ...envWithoutServerSettings(),
      LOCAL_CHROME_MCP_DATA_DIR: harness.dataDir,
      LOCAL_CHROME_MCP_PORT: String(harness.bridgePort),
    },
    harness.dataDir,
    "bench-b",
  );
  return measure(harness.callTool, b.callTool, tabId);
}

/** The real Chrome. Both servers use the configuration of the session's server. */
async function realRun(): Promise<Metric[]> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  const a = await benchServer(env, repoDir, "bench-a");
  const b = await benchServer(env, repoDir, "bench-b");
  // The first call takes over the bridge. It opens the agent window if no MCP group exists.
  const context = await mustCall(a.callTool, "tabs_context_mcp", { createIfEmpty: true });
  return measure(a.callTool, b.callTool, groupTabId(context.text));
}

async function main(): Promise<void> {
  const args = parseBenchArgs(process.argv.slice(2));
  const missing = [serverFile, ...(args.real ? [] : [`${builtExtensionDir}/manifest.json`])].filter(
    (file) => !existsSync(file),
  );
  if (missing.length > 0) {
    throw new Error(`Missing ${missing.join(", ")}. Run "npm run build" first.`);
  }
  if (args.real) {
    console.error(
      "Warning: the benchmark takes the browser from the Claude Code session (takeover, D-008).\n" +
        "The session gets the browser back on its next browser tool call.",
    );
  }
  console.error(
    `Mode: ${args.real ? "real Chrome on the port of the popup" : "Playwright Chromium, headless"}. ` +
      "Measuring.",
  );
  const metrics = await (args.real ? realRun() : containerRun());
  console.log(formatTable(metrics.map(metricRow)));
  console.log(
    [
      "",
      "Each time is one MCP tool call, from callTool in the MCP client to its result. It includes",
      "the stdio JSON-RPC, the server, the WebSocket bridge, the extension, and the Chrome APIs.",
      `- bridge round trip: tabs_context_mcp, ${ROUND_TRIPS} calls one after the other.`,
      `- screenshot: computer screenshot of one MCP tab, ${SCREENSHOTS} captures, ` +
        `${SCREENSHOT_GAP_MS} ms wait before each, after 1 warm-up capture.`,
      `- takeover: tabs_context_mcp on the server that does not own the port, ${TAKEOVERS} switches` +
        " between 2 servers. The time includes the bind and the extension reconnect.",
    ].join("\n"),
  );
}

// Each server also stops when its stdin closes, so it stops when this process exits, also
// after the process.exit in Playwright's own SIGINT handler.
for (const [signal, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const) {
  process.once(signal, () => {
    void cleanUp().finally(() => process.exit(code));
  });
}

try {
  await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await cleanUp();
}
// MS-3: a benchmark server must write only JSON-RPC to stdout.
try {
  assertStdoutClean();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
