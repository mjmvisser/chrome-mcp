// Soak test (B-092). Run it with `npm run soak` (Playwright Chromium in the container) or
// `npm run soak -- --real` (the real Chrome on the configured port). Procedure: docs/PLAN.md 5.1.
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  envWithoutServerSettings,
  openMcpTab,
  startHarness,
  startServer,
  type McpServer,
} from "./harness.js";
import { builtExtensionDir } from "./launch.js";
import { checkServerSockets } from "./privacy-sockets.js";
import {
  CALL_INTERVAL_MS,
  activeClient,
  continues,
  parseSoakArgs,
  resultCode,
  stopTimes,
  summarize,
  thrownCode,
  verdict,
  type CallRecord,
} from "./soak-stats.js";
import { assertStdoutClean } from "./stdout-check.js";

const serverFile = fileURLToPath(new URL("../packages/mcp-server/dist/index.js", import.meta.url));
const repoDir = fileURLToPath(new URL("..", import.meta.url));

type CallTool = McpServer["callTool"];

interface Setup {
  clients: [CallTool, CallTool];
  tabId: number;
  /** Stop the service worker (container), or wait until the user stops it (real Chrome). */
  stopWorker(): Promise<string>;
}

const cleanups: (() => Promise<void>)[] = [];

async function cleanUp(): Promise<void> {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup().catch(() => undefined);
}

async function soakServer(env: Record<string, string>, cwd: string, name: string) {
  const server = await startServer(env, cwd, name);
  cleanups.push(server.close);
  return server;
}

/** Playwright Chromium with the built extension. Server A is the harness server. */
async function containerSetup(): Promise<Setup> {
  const { harness, stop } = await startHarness();
  cleanups.push(stop);
  const tabId = await openMcpTab(harness, "article.html");
  const b = await soakServer(
    {
      ...envWithoutServerSettings(),
      LOCAL_CHROME_MCP_DATA_DIR: harness.dataDir,
      LOCAL_CHROME_MCP_PORT: String(harness.bridgePort),
    },
    harness.dataDir,
    "soak-b",
  );
  const browser = harness.context.browser();
  if (!browser) throw new Error("the persistent context has no browser object");
  const workerUrl = harness.worker.url();
  // The container stand-in for the manual stop: close the worker target, as EX-4 does.
  const stopWorker = async (): Promise<string> => {
    const session = await browser.newBrowserCDPSession();
    try {
      const { targetInfos } = (await session.send("Target.getTargets")) as {
        targetInfos: { targetId: string; type: string; url: string }[];
      };
      const target = targetInfos.find((t) => t.type === "service_worker" && t.url === workerUrl);
      if (!target) return "worker-stop: no worker target (the worker was not running)";
      await session.send("Target.closeTarget", { targetId: target.targetId });
      return "worker-stop: worker target closed";
    } finally {
      await session.detach().catch(() => undefined);
    }
  };
  return { clients: [harness.callTool, b.callTool], tabId, stopWorker };
}

/** The soak page of the real Chrome (D-137). The user serves `e2e/fixtures/site` on port 8080. */
const REAL_PAGE = "http://localhost:8080/article.html";
/** Text of the `h1` of the soak page. */
const REAL_PAGE_MARKER = "How the tide tables are computed";

/** The real Chrome. Both servers use the configuration of the session's server, as the benchmark. */
async function realSetup(): Promise<Setup> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  const a = await soakServer(env, repoDir, "soak-a");
  const b = await soakServer(env, repoDir, "soak-b");
  // The first call takes over the bridge. It opens the agent window if no MCP group exists.
  const context = await a.callTool("tabs_context_mcp", { createIfEmpty: true });
  if (context.isError) throw new Error(`tabs_context_mcp failed: ${context.text}`);
  const created = await a.callTool("tabs_create_mcp", { url: "about:blank" });
  const match = /^Created tabId (\d+) /.exec(created.text);
  if (created.isError || !match) throw new Error(`tabs_create_mcp failed: ${created.text}`);
  const tabId = Number(match[1]);
  // D-137: `read_page` needs a content script, so the soak tab shows the fixture page.
  const loaded = await a.callTool("navigate", { tabId, url: REAL_PAGE, waitUntil: "load" });
  const text = loaded.isError ? undefined : await a.callTool("get_page_text", { tabId });
  if (!text || text.isError || !text.text.includes(REAL_PAGE_MARKER)) {
    throw new Error(
      `The soak page ${REAL_PAGE} did not load: ${(text ?? loaded).text}\n` +
        "Start the fixture server with `python3 -m http.server 8080 -d e2e/fixtures/site`, " +
        "and forward port 8080 in VS Code. Docs: docs/PLAN.md 5.1.",
    );
  }
  // D-141: one line reader for the whole soak. A line counts only while a prompt waits, so an
  // Enter typed between prompts cannot confirm the next one. `terminal: false` keeps the terminal
  // in line mode, so Ctrl+C still sends SIGINT. If stdin closes (Ctrl+D), the soak ends.
  const rl = createInterface({ input: process.stdin, terminal: false });
  cleanups.push(async () => {
    rl.removeAllListeners("close"); // A close at cleanup is not a Ctrl+D.
    rl.close();
  });
  let confirm: (() => void) | undefined;
  rl.on("line", () => confirm?.());
  rl.on("close", () => stopController.abort());
  const stopWorker = (): Promise<string> =>
    new Promise((resolve) => {
      const done = (line: string): void => {
        confirm = undefined;
        stopController.signal.removeEventListener("abort", onAbort);
        resolve(line);
      };
      const onAbort = (): void =>
        done("worker-stop: interrupted before the user confirmed the stop");
      if (stopController.signal.aborted) return onAbort();
      stopController.signal.addEventListener("abort", onAbort);
      confirm = () => done("worker-stop: the user confirmed the stop");
      console.error(
        ">>> Stop the service worker now: chrome://serviceworker-internals, Agent Bridge, Stop." +
          " Then press Enter.",
      );
    });
  return { clients: [a.callTool, b.callTool], tabId, stopWorker };
}

/** The tools of the 3-call rotation. Each is safe in a real browser. */
function toolCall(index: number, tabId: number): [string, Record<string, unknown>] {
  const calls: [string, Record<string, unknown>][] = [
    ["tabs_context_mcp", {}],
    ["computer", { action: "screenshot", tabId }],
    ["read_page", { tabId }],
  ];
  return calls[index % calls.length] as [string, Record<string, unknown>];
}

const stopController = new AbortController();

async function main(): Promise<void> {
  const args = parseSoakArgs(process.argv.slice(2));
  if (args.real && !process.stdin.isTTY) {
    // D-141: each stop prompt waits for Enter, so the soak needs a terminal on stdin.
    throw new Error(
      "The real soak needs a terminal on stdin for the stop prompts. Docs: docs/PLAN.md 5.1.",
    );
  }
  const missing = [serverFile, ...(args.real ? [] : [`${builtExtensionDir}/manifest.json`])].filter(
    (file) => !existsSync(file),
  );
  if (missing.length > 0) {
    throw new Error(`Missing ${missing.join(", ")}. Run "npm run build" first.`);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const logFile = args.log ?? join(repoDir, ".local-chrome-mcp", `soak-${stamp}.log`);
  mkdirSync(dirname(logFile), { recursive: true });
  const log = (line: string): void => {
    console.error(line);
    appendFileSync(logFile, `${line}\n`);
  };
  if (args.real) {
    console.error(
      "Warning: the soak takes the browser from the Claude Code session (takeover, D-008).\n" +
        "Do not use browser tools in Claude Code during the soak.",
    );
  }
  log(
    `soak: ${args.real ? "real Chrome" : "Playwright Chromium, headless"}, ${args.minutes} min, ` +
      `switch each ${args.switchMinutes} min, worker stop each ${args.stopMinutes} min. Log: ${logFile}`,
  );

  const setup = await (args.real ? realSetup() : containerSetup());
  const totalMs = args.minutes * 60_000;
  const switchMs = args.switchMinutes * 60_000;
  const stops = stopTimes(totalMs, args.stopMinutes * 60_000);
  const records: CallRecord[] = [];
  const socketViolations: string[] = [];
  let skipped = 0;
  let lastClient = 0; // Server A owns the bridge after the setup.
  const start = performance.now();
  let pausedMs = 0; // D-141: the soak clock stops while a stop prompt waits for Enter.
  const elapsed = (): number => performance.now() - start - pausedMs;
  const stamped = (ms: number, text: string): string =>
    `${new Date().toISOString()}  +${(ms / 1000).toFixed(1).padStart(7)}s  ${text}`;

  for (let tick = 0; ; tick++) {
    const tickMs = tick * CALL_INTERVAL_MS;
    if (!continues(records, tickMs, totalMs)) break;
    if (tick > 0 && elapsed() > tickMs) {
      // The previous call ran past this tick. One call at a time, on a fixed 10 s schedule.
      skipped++;
      log(stamped(tickMs, "skipped (a call was still running)"));
      continue;
    }
    try {
      await delay(tickMs - elapsed(), undefined, { signal: stopController.signal });
    } catch {
      log(stamped(elapsed(), "interrupted"));
      break;
    }
    if (stops.length > 0 && (stops[0] as number) <= tickMs) {
      // D-141: one stop covers all stops that are due. No calls run while the prompt waits.
      while (stops.length > 0 && (stops[0] as number) <= tickMs) stops.shift();
      const waitStart = performance.now();
      const line = await setup.stopWorker();
      const waitMs = performance.now() - waitStart;
      pausedMs += waitMs;
      log(stamped(elapsed(), `${line} (soak clock paused ${(waitMs / 1000).toFixed(1)} s)`));
    }
    if (stopController.signal.aborted) break;

    const clientIndex = activeClient(tickMs, switchMs);
    const client = clientIndex === 0 ? "A" : "B";
    const takeover = clientIndex !== lastClient;
    lastClient = clientIndex;
    const [tool, toolArgs] = toolCall(tick, setup.tabId);
    const callStart = elapsed();
    let ok = false;
    let code: string | undefined;
    try {
      const result = await setup.clients[clientIndex](tool, toolArgs);
      ok = !result.isError;
      if (!ok) code = resultCode(result.text);
    } catch (err) {
      code = thrownCode(err);
    }
    const record: CallRecord = {
      startMs: callStart,
      durationMs: elapsed() - callStart,
      client,
      tool,
      ok,
      code,
      takeover,
    };
    records.push(record);
    const notes = [takeover ? "takeover" : ""];
    if (ok) {
      const before = records.slice(0, -1);
      const recovers = before.filter(
        (r, i) =>
          !r.ok &&
          verdict(before, i, callStart) === "pending" &&
          verdict(records, i, callStart) === "recovered",
      ).length;
      if (recovers > 0) notes.push(`recovers ${recovers} failures`);
    } else if (verdict(records, records.length - 1, callStart) === "unrecovered") {
      notes.push("UNRECOVERED (unexpected code)");
    }
    log(
      stamped(
        callStart,
        `${client}  ${tool.padEnd(16)}  ${ok ? "ok  " : "fail"}  ${(code ?? "").padEnd(17)}` +
          `  ${record.durationMs.toFixed(1).padStart(8)} ms  ${notes.filter(Boolean).join(", ")}`,
      ).trimEnd(),
    );

    // D-136: check the server sockets after each call.
    for (const socket of checkServerSockets().sockets) {
      if (socket.violation) {
        socketViolations.push(`${socket.violation}: ${socket.line}`);
        log(stamped(elapsed(), `SOCKET ${socket.violation}: ${socket.line}`));
      }
    }
  }

  await cleanUp();
  let stdoutViolation: string | undefined;
  try {
    assertStdoutClean(); // MS-3
  } catch (err) {
    stdoutViolation = err instanceof Error ? err.message : String(err);
  }
  log("");
  for (const [i, r] of records.entries()) {
    if (r.ok) continue;
    log(
      `failure at +${(r.startMs / 1000).toFixed(1)}s, ${r.client} ${r.tool} ${r.code}: ` +
        verdict(records, i, Infinity),
    );
  }
  const summary = summarize(records, skipped, socketViolations, stdoutViolation);
  appendFileSync(logFile, `\n${summary.text}\n`);
  console.log(summary.text);
  if (!summary.pass) process.exitCode = 1;
}

// The first SIGINT or SIGTERM ends the schedule, and the soak prints the summary of the calls so
// far. Each server also stops when its stdin closes, so a second signal can exit at once.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stopController.signal.aborted) process.exit(signal === "SIGINT" ? 130 : 143);
    stopController.abort();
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
