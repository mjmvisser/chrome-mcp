import { Client, type ProgressCallback } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { expect, test as base, type BrowserContext, type Worker } from "@playwright/test";
import type { ChildProcess } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { builtExtensionDir, launchExtension } from "./launch.js";
import {
  StdoutChecker,
  assertNoViolations,
  assertStdoutClean,
  trackStdout,
} from "./stdout-check.js";

// Assumes `npm run build` ran before the E2E tests.
const serverFile = fileURLToPath(new URL("../packages/mcp-server/dist/index.js", import.meta.url));
const siteDir = fileURLToPath(new URL("./fixtures/site/", import.meta.url));
const nodeModules = fileURLToPath(new URL("../node_modules/", import.meta.url));

/** Browser builds that fixture pages load from `/vendor/`. A fixed list: no path pass-through. */
const vendorFiles: Record<string, string> = {
  "/vendor/react.js": "react/umd/react.production.min.js",
  "/vendor/react-dom.js": "react-dom/umd/react-dom.production.min.js",
  "/vendor/vue.js": "vue/dist/vue.global.prod.js",
};

/** Test-only domains: Chromium maps every `*.test` host to the fixture server. */
export const hostResolverRules = "MAP *.test 127.0.0.1";

const CONNECT_TIMEOUT_MS = 30_000;

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
};

export interface ToolResult {
  isError: boolean;
  /** Text of the first content item, or "". */
  text: string;
  content: unknown[];
}

/**
 * `signal` cancels the tool call: the client sends `notifications/cancelled`. `onprogress` makes
 * the client send a `progressToken` and receive the progress messages of the call.
 */
export interface CallOptions {
  signal?: AbortSignal;
  onprogress?: ProgressCallback;
}

export interface Harness {
  context: BrowserContext;
  worker: Worker;
  dataDir: string;
  /** Port of the bridge. */
  bridgePort: number;
  /** Port of the fixture HTTP server. */
  fixturePort: number;
  /** URL on the fixture server. `host` may be a `*.test` name, for example `blocked.test`. */
  fixtureUrl(path: string, host?: string): string;
  callTool(
    name: string,
    args?: Record<string, unknown>,
    options?: CallOptions,
  ): Promise<ToolResult>;
  /** Close the MCP client. The server sees the end of stdin and exits. */
  stopServer(): Promise<void>;
}

export interface HarnessOptions {
  /** Extra environment variables for the server. */
  serverEnv: Record<string, string>;
  /** The unpacked extension to load. Default: `builtExtensionDir`. */
  extensionDir: string;
  /** Extra Chromium command line flags, for example `--force-device-scale-factor=2`. */
  browserArgs: string[];
  /** More unpacked extensions to load, without a service worker. */
  otherExtensionDirs: string[];
  /** False turns off "Allow access to file URLs" for the extension. Default: on. */
  fileAccess: boolean;
}

async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** JSON reply of the `/api/data` route (OB-5). */
export const API_DATA_BODY = '{"items":[1,2,3],"ok":true}';

/**
 * Serve `siteDir`, `vendorFiles`, a `/redirect?to=<url>` route that answers 302, an
 * `/api/data` route that answers `API_DATA_BODY` for each method, and an `/api/slow?ms=<n>`
 * route that answers `API_DATA_BODY` after `n` ms (OB-10).
 */
async function startFixtureServer(): Promise<{ server: Server; port: number }> {
  const server = createHttpServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://fixture.invalid");
      if (url.pathname === "/redirect") {
        const to = url.searchParams.get("to");
        if (!to) {
          res.writeHead(400).end("missing to");
          return;
        }
        res.writeHead(302, { location: to }).end();
        return;
      }
      if (url.pathname === "/api/slow") {
        const ms = Number(url.searchParams.get("ms") ?? "0");
        setTimeout(() => {
          res.writeHead(200, { "content-type": "application/json" }).end(API_DATA_BODY);
        }, ms);
        return;
      }
      if (url.pathname === "/api/data") {
        res.writeHead(200, { "content-type": "application/json" }).end(API_DATA_BODY);
        return;
      }
      const vendor = vendorFiles[url.pathname];
      if (vendor) {
        res.writeHead(200, { "content-type": contentTypes[".js"] });
        createReadStream(join(nodeModules, vendor)).pipe(res);
        return;
      }
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = normalize(join(siteDir, relative));
      if (!file.startsWith(siteDir.endsWith(sep) ? siteDir : siteDir + sep)) {
        res.writeHead(403).end();
        return;
      }
      try {
        if (!(await stat(file)).isFile()) throw new Error("not a file");
      } catch {
        res.writeHead(404).end("not found");
        return;
      }
      res.writeHead(200, { "content-type": contentTypes[extname(file)] ?? "text/plain" });
      createReadStream(file).pipe(res);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return { server, port: typeof address === "object" && address ? address.port : 0 };
}

/** `process.env` without the `LOCAL_CHROME_MCP_*` variables of the developer. */
export function envWithoutServerSettings(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("LOCAL_CHROME_MCP_")) env[key] = value;
  }
  return env;
}

/** The SDK transport, plus a read-only tap on the child stdout. It does not change the data flow. */
class TappedTransport extends StdioClientTransport {
  // A plain field, not a parameter property: Node type stripping cannot run a parameter
  // property, and `npm run bench` and `npm run soak` load this file that way (D-104).
  private readonly checker: StdoutChecker;

  constructor(
    checker: StdoutChecker,
    params: ConstructorParameters<typeof StdioClientTransport>[0],
  ) {
    super(params);
    this.checker = checker;
  }

  override start(): Promise<void> {
    const started = super.start();
    // `_process` is set synchronously in `start`, so the tap sees the first byte.
    const child = (this as unknown as { _process?: ChildProcess })._process;
    // Fail loudly if an SDK change removes `_process`, so MS-3 cannot pass without a check.
    if (!child?.stdout) throw new Error("MS-3: the stdio transport has no _process.stdout to tap");
    child.stdout.on("data", (chunk: Buffer) => this.checker.feed(chunk));
    return started;
  }
}

export interface McpServer {
  callTool(
    name: string,
    args?: Record<string, unknown>,
    options?: CallOptions,
  ): Promise<ToolResult>;
  /** Close the MCP client. The server sees the end of stdin and exits. */
  close(): Promise<void>;
}

/**
 * Start the server with `env` in `cwd` and connect an MCP client to it over stdio. MS-3: a checker
 * reads the raw stdout, because the SDK drops a line that is not JSON without an error. A violation
 * fails `close` and the next `assertStdoutClean`.
 */
export async function startServer(
  env: Record<string, string>,
  cwd: string,
  clientName = "e2e-harness",
): Promise<McpServer> {
  const checker = new StdoutChecker();
  trackStdout(checker);
  const transport = new TappedTransport(checker, {
    command: process.execPath,
    args: [serverFile],
    env,
    cwd,
    stderr: "ignore",
  });
  const client = new Client({ name: clientName, version: "0.0.0" });
  try {
    await client.connect(transport);
  } catch (err) {
    await client.close().catch(() => undefined);
    throw err;
  }
  return {
    callTool: async (name, args = {}, options = {}) => {
      const result = await client.callTool({ name, arguments: args }, options);
      const content = result.content as { text?: string }[];
      return { isError: result.isError === true, text: content[0]?.text ?? "", content };
    },
    close: async () => {
      await client.close();
      checker.end();
      assertNoViolations(checker.violations);
    },
  };
}

/** Start the server, the fixture site and Chromium. Wait until the bridge is connected. */
export async function startHarness(options: Partial<HarnessOptions> = {}): Promise<{
  harness: Harness;
  stop(): Promise<void>;
}> {
  const cleanups: (() => Promise<void>)[] = [];
  const stop = async (): Promise<void> => {
    for (const cleanup of cleanups.reverse()) await cleanup().catch(() => undefined);
  };
  try {
    const dataDir = await mkdtemp(join(tmpdir(), "lcm-e2e-data-"));
    cleanups.push(() => rm(dataDir, { recursive: true, force: true }));
    const bridgePort = await freePort();
    const fixture = await startFixtureServer();
    cleanups.push(() => {
      const closed = new Promise<void>((resolve) => fixture.server.close(() => resolve()));
      fixture.server.closeAllConnections();
      return closed;
    });

    const server = await startServer(
      {
        ...envWithoutServerSettings(),
        ...options.serverEnv,
        LOCAL_CHROME_MCP_DATA_DIR: dataDir,
        LOCAL_CHROME_MCP_PORT: String(bridgePort),
      },
      dataDir,
    );
    cleanups.push(() => server.close());
    const token = (await readFile(join(dataDir, "token"), "utf8")).trim();

    const launched = await launchExtension(
      options.extensionDir ?? builtExtensionDir,
      "lcm-e2e-profile",
      [`--host-resolver-rules=${hostResolverRules}`, ...(options.browserArgs ?? [])],
      options.otherExtensionDirs,
      options.fileAccess,
    );
    cleanups.push(() => launched.close());
    const { worker, context } = launched;
    await worker.evaluate(
      async ({ port, token }) => {
        const stored = await chrome.storage.local.get("settings");
        await chrome.storage.local.set({
          settings: { ...(stored.settings as object | undefined), port, token },
        });
      },
      { port: bridgePort, token },
    );
    // The extension mirrors its state to `chrome.storage.session`. This wait needs no
    // tool call, so it has no side effect (a tool call could create the agent window).
    await expect
      .poll(
        () =>
          worker.evaluate(async () => {
            const stored = await chrome.storage.session.get("connection");
            return (stored["connection"] as { state?: string } | undefined)?.state;
          }),
        { timeout: CONNECT_TIMEOUT_MS, message: "the bridge did not connect within 30 s" },
      )
      .toBe("connected");

    const harness: Harness = {
      context,
      worker,
      dataDir,
      bridgePort,
      fixturePort: fixture.port,
      fixtureUrl: (path, host = "localhost") =>
        `http://${host}:${fixture.port}/${path.replace(/^\//, "")}`,
      callTool: server.callTool,
      stopServer: server.close,
    };
    return { harness, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

/** Open a fixture page in a new MCP tab and return the tab id. */
export async function openMcpTab(harness: Harness, path: string): Promise<number> {
  const created = await harness.callTool("tabs_create_mcp", { url: "about:blank" });
  const match = /^Created tabId (\d+) /.exec(created.text);
  expect(match, created.text).not.toBeNull();
  const tabId = Number(match?.[1]);
  const loaded = await harness.callTool("navigate", {
    tabId,
    url: harness.fixtureUrl(path),
    waitUntil: "load",
  });
  expect(loaded.isError, loaded.text).toBe(false);
  return tabId;
}

/** The ref of the first line of a tool result that matches `pattern`. */
export function refOf(text: string, pattern: RegExp): string {
  const line = text.split("\n").find((l) => pattern.test(l)) ?? "";
  const ref = /^ *\[(ref_\d+)\]/.exec(line)?.[1];
  expect(ref, text).toBeDefined();
  return ref ?? "";
}

/** Fixture `harness`: one server, one Chromium and one fixture site for each test. */
export const test = base.extend<{ harness: Harness; harnessOptions: Partial<HarnessOptions> }>({
  harnessOptions: [{}, { option: true }],
  harness: async ({ harnessOptions }, use) => {
    const { harness, stop } = await startHarness(harnessOptions);
    try {
      await use(harness);
    } finally {
      await stop();
      assertStdoutClean();
    }
  },
});

export { expect };
