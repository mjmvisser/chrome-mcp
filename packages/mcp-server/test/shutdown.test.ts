import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildAuthSubprotocol } from "@local-chrome-mcp/shared";
import { WebSocket } from "ws";
import { afterAll, afterEach, describe, expect, it } from "vitest";

const serverFile = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";
const EXT_PROTOCOL = "local-chrome-mcp.v1";
const temps: string[] = [];
const parentFile = fileURLToPath(new URL("./helpers/orphan-parent.mjs", import.meta.url));
/** Every spawned process. A test that times out cannot leave one behind. */
const children = new Set<ChildProcess>();
const serverPids = new Set<number>();

afterEach(() => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  children.clear();
  for (const pid of serverPids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // The server already exited.
    }
  }
  serverPids.clear();
});

afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface Running {
  child: ChildProcess;
  port: number;
  exit: Promise<{ code: number | null; at: number }>;
  /** Everything the server wrote to stderr so far. */
  stderr: () => string;
}

/** Starts a server with an env token and waits for "bridge listening". */
async function startListening(): Promise<Running> {
  const port = await freePort();
  const dataDir = mkdtempSync(join(tmpdir(), "lcm-shutdown-"));
  temps.push(dataDir);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("LOCAL_CHROME_MCP_")) env[key] = value;
  }
  const child = spawn(process.execPath, [serverFile], {
    env: {
      ...env,
      LOCAL_CHROME_MCP_PORT: String(port),
      LOCAL_CHROME_MCP_DATA_DIR: dataDir,
      LOCAL_CHROME_MCP_TOKEN: TOKEN,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  children.add(child);
  const exit = new Promise<{ code: number | null; at: number }>((resolve) => {
    child.once("close", (code) => resolve({ code, at: performance.now() }));
  });
  let stderr = "";
  await new Promise<void>((resolve, reject) => {
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
      if (stderr.includes("bridge listening")) resolve();
    });
    void exit.then(() => reject(new Error(`exited early: ${stderr}`)));
  });
  return { child, port, exit, stderr: () => stderr };
}

/** Connects an authenticated fake extension. Resolves when the socket is open. */
async function connectExtension(port: number): Promise<WebSocket> {
  const protocol = await buildAuthSubprotocol({
    token: TOKEN,
    role: EXT_PROTOCOL,
    ts: Math.floor(Date.now() / 1000),
    nonce: randomBytes(16).toString("base64url"),
  });
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, [EXT_PROTOCOL, protocol], {
    headers: { origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" },
  });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return ws;
}

async function expectBindable(port: number): Promise<void> {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(port, "127.0.0.1", resolve);
  });
  await new Promise<void>((resolve) => probe.close(() => resolve()));
}

describe("MS-8 graceful shutdown", () => {
  it("SIGTERM exits 0 within 1 s and frees the port", async () => {
    const { child, port, exit, stderr } = await startListening();
    const ws = await connectExtension(port);
    const closed = new Promise<number>((resolve) => ws.once("close", (code) => resolve(code)));
    const start = performance.now();
    child.kill("SIGTERM");
    expect(await closed).toBe(1000);
    const result = await exit;
    expect(stderr()).toContain("shutting down: SIGTERM");
    expect(result.code).toBe(0);
    expect(result.at - start).toBeLessThan(1000);
    await expectBindable(port);
  });

  it("SIGINT exits 0 within 1 s", async () => {
    const { child, exit } = await startListening();
    const start = performance.now();
    child.kill("SIGINT");
    const result = await exit;
    expect(result.code).toBe(0);
    expect(result.at - start).toBeLessThan(1000);
  });

  it("stdin end closes the extension socket with 1000 and exits 0 within 1 s", async () => {
    const { child, port, exit } = await startListening();
    const ws = await connectExtension(port);
    const closed = new Promise<number>((resolve) => ws.once("close", (code) => resolve(code)));
    const start = performance.now();
    child.stdin?.end();
    expect(await closed).toBe(1000);
    const result = await exit;
    expect(result.code).toBe(0);
    expect(result.at - start).toBeLessThan(1000);
  });
});

describe("B-107 the server exits when the MCP transport closes without a stdin end", () => {
  it("exits 0 within 1 s when a write to stdout fails", async () => {
    const { child, exit } = await startListening();
    const stdout = child.stdout;
    if (!stdout || !child.stdin) throw new Error("no stdio pipes");
    // A parent that closed its read end of stdout but keeps stdin open: the write fails with
    // EPIPE or ECONNRESET, the transport closes, and stdin never reports an end.
    stdout.destroy();
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "b-107", version: "0.0.0" },
        },
      }) + "\n",
    );
    const start = performance.now();
    const result = await exit;
    expect(result.code).toBe(0);
    expect(result.at - start).toBeLessThan(1000);
  });
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("B-026 the server exits when its parent process dies", () => {
  // The preload delays every listen() by 500 ms, so the bridge bind is still pending.
  const delay = encodeURIComponent(
    "import net from 'node:net';const l=net.Server.prototype.listen;" +
      "net.Server.prototype.listen=function(...a){setTimeout(()=>l.apply(this,a),500);return this};",
  );
  const cases: { mode: "raw" | "sdk"; stage: string; preload: string; name: string }[] = [
    { mode: "raw", stage: "start", preload: "", name: "raw spawn, before initialize" },
    { mode: "raw", stage: "initialized", preload: "", name: "raw spawn, after initialize" },
    { mode: "raw", stage: "initialized", preload: delay, name: "raw spawn, bind delayed" },
    { mode: "raw", stage: "listening", preload: "", name: "raw spawn, bridge listening" },
    { mode: "sdk", stage: "start", preload: "", name: "StdioClientTransport, before initialize" },
    {
      mode: "sdk",
      stage: "initialized",
      preload: "",
      name: "StdioClientTransport, after initialize",
    },
    {
      mode: "sdk",
      stage: "initialized",
      preload: delay,
      name: "StdioClientTransport, bind delayed",
    },
    {
      mode: "sdk",
      stage: "listening",
      preload: "",
      name: "StdioClientTransport, bridge listening",
    },
  ];

  for (const { mode, stage, preload, name } of cases) {
    it(`SIGKILL of the parent ends the server within 2 s: ${name}`, async () => {
      const dataDir = mkdtempSync(join(tmpdir(), "lcm-shutdown-"));
      temps.push(dataDir);
      const env: Record<string, string> = {};
      for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined && !key.startsWith("LOCAL_CHROME_MCP_")) env[key] = value;
      }
      const parent = spawn(process.execPath, [parentFile, serverFile, mode, stage, preload], {
        env: {
          ...env,
          LOCAL_CHROME_MCP_PORT: String(await freePort()),
          LOCAL_CHROME_MCP_DATA_DIR: dataDir,
          LOCAL_CHROME_MCP_TOKEN: TOKEN,
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      children.add(parent);
      const pid = await new Promise<number>((resolve, reject) => {
        let out = "";
        parent.stdout?.setEncoding("utf8");
        parent.stdout?.on("data", (chunk: string) => {
          out += chunk;
          const match = /pid (\d+)/.exec(out);
          if (match) resolve(Number(match[1]));
        });
        parent.once("close", () => reject(new Error(`parent exited early: ${out}`)));
      });
      serverPids.add(pid);
      expect(isAlive(pid)).toBe(true);
      parent.kill("SIGKILL");
      const deadline = performance.now() + 2000;
      while (isAlive(pid) && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(isAlive(pid), "the server is still running after its parent died").toBe(false);
    });
  }
});
