import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, describe, expect, it } from "vitest";
import { defaultDataDir, loadConfig } from "../src/config.js";
import { sessionLabel, truncateUtf8 } from "../src/label.js";
import { createLogger, redact } from "../src/log.js";

const serverFile = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";
const temps: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "lbm-test-"));
  temps.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("LOCAL_BROWSER_MCP_")) env[key] = value;
  }
  return { ...env, ...extra };
}

async function withClient<T>(
  env: Record<string, string>,
  cwd: string,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverFile],
    env: cleanEnv(env),
    cwd,
    stderr: "ignore",
  });
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(transport);
  try {
    return await run(client);
  } finally {
    await client.close();
  }
}

describe("MS-7 token loading", () => {
  it("creates the token file with mode 0600 when no env and no file exist", () => {
    const dir = join(tempDir(), "data");
    const config = loadConfig({ LOCAL_BROWSER_MCP_DATA_DIR: dir });
    expect(config.token.ok).toBe(true);
    if (!config.token.ok) return;
    expect(config.token.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(config.token.createdAt).toBe(join(dir, "token"));
    expect(statSync(join(dir, "token")).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(dir, "token"), "utf8").trim()).toBe(config.token.token);
    const again = loadConfig({ LOCAL_BROWSER_MCP_DATA_DIR: dir });
    expect(again.token).toEqual({ ok: true, token: config.token.token });
  });

  it("rejects the literal ${LOCAL_BROWSER_MCP_TOKEN}", () => {
    const config = loadConfig({
      LOCAL_BROWSER_MCP_DATA_DIR: join(tempDir(), "data"),
      LOCAL_BROWSER_MCP_TOKEN: "${LOCAL_BROWSER_MCP_TOKEN}",
    });
    expect(config.token.ok).toBe(false);
  });

  it("accepts a valid env token without touching the data directory", () => {
    const dir = join(tempDir(), "data");
    const config = loadConfig({ LOCAL_BROWSER_MCP_DATA_DIR: dir, LOCAL_BROWSER_MCP_TOKEN: TOKEN });
    expect(config.token).toEqual({ ok: true, token: TOKEN });
    expect(() => statSync(dir)).toThrow();
  });

  it("returns a reason for a malformed token file", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "token"), "short\n");
    const config = loadConfig({ LOCAL_BROWSER_MCP_DATA_DIR: dir });
    expect(config.token.ok).toBe(false);
  });

  it("starts and lists tools when the data directory is unusable", async () => {
    // A path below a regular file fails with ENOTDIR, also for root.
    const base = tempDir();
    writeFileSync(join(base, "file"), "x");
    const env = { LOCAL_BROWSER_MCP_DATA_DIR: join(base, "file", "data") };
    expect(loadConfig(env).token.ok).toBe(false);
    await withClient(env, base, async (client) => {
      const result = await client.listTools();
      expect(Array.isArray(result.tools)).toBe(true);
    });
  });

  it("returns CONFIG_INVALID_TOKEN from a tool call that needs the bridge", async () => {
    const base = tempDir();
    writeFileSync(join(base, "file"), "x");
    const env = { LOCAL_BROWSER_MCP_DATA_DIR: join(base, "file", "data") };
    await withClient(env, base, async (client) => {
      const result = await client.callTool({ name: "tabs_context_mcp", arguments: {} });
      expect(result.isError).toBe(true);
      const [content] = result.content as { type: string; text: string }[];
      expect(content?.text).toMatch(/^CONFIG_INVALID_TOKEN: .*cannot (read|create) token file/);
      expect(content?.text).toContain("\nHint: ");
    });
  });
});

describe("config", () => {
  it("applies the SDD section 8 defaults", () => {
    const config = loadConfig({ LOCAL_BROWSER_MCP_TOKEN: TOKEN });
    expect(config).toMatchObject({
      port: 18765,
      host: "127.0.0.1",
      extensionId: undefined,
      imageTier: "standard",
      sessionLabel: undefined,
      connectGraceMs: 5000,
      logLevel: "info",
      warnings: [],
    });
  });

  it("reads every variable", () => {
    const config = loadConfig({
      LOCAL_BROWSER_MCP_TOKEN: TOKEN,
      LOCAL_BROWSER_MCP_PORT: "20000",
      LOCAL_BROWSER_MCP_HOST: "::1",
      LOCAL_BROWSER_MCP_EXTENSION_ID: "abc",
      LOCAL_BROWSER_MCP_IMAGE_TIER: "high",
      LOCAL_BROWSER_MCP_SESSION_LABEL: "me",
      LOCAL_BROWSER_MCP_CONNECT_GRACE_MS: "10",
      LOCAL_BROWSER_MCP_LOG: "debug",
    });
    expect(config).toMatchObject({
      port: 20000,
      host: "::1",
      extensionId: "abc",
      imageTier: "high",
      sessionLabel: "me",
      connectGraceMs: 10,
      logLevel: "debug",
      warnings: [],
    });
  });

  it("falls back to the default and warns on invalid values", () => {
    const config = loadConfig({
      LOCAL_BROWSER_MCP_TOKEN: TOKEN,
      LOCAL_BROWSER_MCP_PORT: "70000",
      LOCAL_BROWSER_MCP_IMAGE_TIER: "huge",
      LOCAL_BROWSER_MCP_CONNECT_GRACE_MS: "-1",
      LOCAL_BROWSER_MCP_LOG: "loud",
    });
    expect(config).toMatchObject({
      port: 18765,
      imageTier: "standard",
      connectGraceMs: 5000,
      logLevel: "info",
    });
    expect(config.warnings).toHaveLength(4);
  });
});

describe("MS-11 data directory", () => {
  it("computes the default from the module path, three levels below the root", () => {
    const url = "file:///repo/packages/mcp-server/dist/index.js";
    expect(defaultDataDir(url)).toBe("/repo/.local-browser-mcp");
  });

  it("resolves the same data directory from two working directories", async () => {
    const expected = defaultDataDir(new URL("../dist/config.js", import.meta.url).href);
    for (const cwd of [tempDir(), tempDir()]) {
      // Only let the server create the real token file when it is missing.
      const result = await withClient({}, cwd, async (client) => client.listTools());
      expect(result.tools).toBeDefined();
      expect(statSync(join(expected, "token")).isFile()).toBe(true);
      expect(() => statSync(join(cwd, ".local-browser-mcp"))).toThrow();
    }
  });
});

describe("logger", () => {
  it("redacts the subprotocol, Bearer values, and the bare token at debug level", () => {
    const lines: string[] = [];
    const log = createLogger({ level: "debug", secret: () => TOKEN, write: (l) => lines.push(l) });
    log.debug(`protocols lbm-token.${TOKEN}, local-browser-mcp.v1`);
    log.debug(`Authorization: Bearer ${TOKEN}`);
    log.debug(`bare ${TOKEN} twice ${TOKEN}`);
    log.error(`lbm-token.${TOKEN.slice(0, 10)} partial`);
    const text = lines.join("");
    expect(lines).toHaveLength(4);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(TOKEN.slice(0, 10));
    expect(text).toContain("local-browser-mcp.v1");
  });

  it("filters by level", () => {
    const lines: string[] = [];
    const log = createLogger({ level: "warn", write: (l) => lines.push(l) });
    log.error("e");
    log.warn("w");
    log.info("i");
    log.debug("d");
    expect(lines.map((l) => l.split(" ")[1])).toEqual(["error", "warn"]);
  });

  it("redact leaves other text alone", () => {
    expect(redact("plain text")).toBe("plain text");
  });
});

describe("session label", () => {
  it("uses the client name, the working directory name, and the pid", () => {
    expect(sessionLabel(undefined, "claude-code", "/a/b/proj", 42)).toBe("claude-code proj#42");
  });
  it("omits the client name before initialize", () => {
    expect(sessionLabel(undefined, undefined, "/a/b/proj", 42)).toBe("proj#42");
  });
  it("prefers the override", () => {
    expect(sessionLabel("mine", "claude-code", "/a/proj", 1)).toBe("mine");
  });
  it("cuts to 100 bytes on a UTF-8 boundary", () => {
    const label = sessionLabel("é".repeat(80), undefined, "/a", 1);
    expect(Buffer.byteLength(label)).toBe(100);
    expect(label).toBe("é".repeat(50));
    expect(Buffer.byteLength(truncateUtf8("aé", 2))).toBe(1);
    expect(truncateUtf8("\u{1F600}\u{1F600}", 5)).toBe("\u{1F600}");
  });
});

describe("stdout", () => {
  it("carries only JSON-RPC lines during initialize and listTools", async () => {
    const dataDir = join(tempDir(), "data");
    const child = spawn(process.execPath, [serverFile], {
      env: cleanEnv({ LOCAL_BROWSER_MCP_DATA_DIR: dataDir, LOCAL_BROWSER_MCP_LOG: "debug" }),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => (out += chunk));
    child.stderr.on("data", (chunk: string) => (err += chunk));
    const lines = () => out.split("\n").filter((l) => l.trim() !== "");
    const waitFor = async (count: number) => {
      const end = Date.now() + 10_000;
      while (lines().length < count && Date.now() < end)
        await new Promise((r) => setTimeout(r, 20));
      expect(lines().length).toBeGreaterThanOrEqual(count);
    };
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "raw", version: "0" },
      },
    });
    await waitFor(1);
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    await waitFor(2);
    child.stdin.end();
    await new Promise((r) => child.once("close", r));
    for (const line of lines()) {
      const parsed = JSON.parse(line) as { jsonrpc?: string };
      expect(parsed.jsonrpc).toBe("2.0");
    }
    expect(err).toContain("token created at");
    expect(err).not.toContain(readFileSync(join(dataDir, "token"), "utf8").trim());
  });
});
