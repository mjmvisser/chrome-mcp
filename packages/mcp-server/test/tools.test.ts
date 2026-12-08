import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SERVER_INSTRUCTIONS,
  SERVER_INSTRUCTIONS_MAX_CHARS,
  TOOL_NAMES,
} from "@local-chrome-mcp/shared";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/BridgeError.js";
import type { DispatchContext, ToolEnv, ToolHandlers } from "../src/tools/context.js";
import { dispatch } from "../src/tools/dispatch.js";
import {
  capText,
  errorText,
  imageResult,
  textResult,
  truncationMarker,
} from "../src/tools/format.js";
import { handlers } from "../src/tools/handlers.js";

const serverFile = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";
const temps: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "lcm-tools-"));
  temps.push(dir);
  return dir;
}

/** Every client transport. A test that times out cannot leave a server behind. */
const transports = new Set<StdioClientTransport>();

afterEach(async () => {
  const open = [...transports];
  transports.clear();
  await Promise.all(open.map((transport) => transport.close().catch(() => undefined)));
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

async function withClient<T>(
  extra: Record<string, string>,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("LOCAL_CHROME_MCP_")) env[key] = value;
  }
  const dataDir = tempDir();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverFile],
    env: {
      ...env,
      LOCAL_CHROME_MCP_DATA_DIR: dataDir,
      LOCAL_CHROME_MCP_PORT: String(await freePort()),
      LOCAL_CHROME_MCP_CONNECT_GRACE_MS: "100",
      ...extra,
    },
    cwd: dataDir,
    stderr: "ignore",
  });
  transports.add(transport);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(transport);
  try {
    return await run(client);
  } finally {
    await client.close();
  }
}

function text(result: { content: unknown }): string {
  const [first] = result.content as { type: string; text?: string }[];
  return first?.text ?? "";
}

describe("MS-1 listTools", () => {
  it("returns 17 tools with object input schemas", async () => {
    await withClient({}, async (client) => {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(17);
      expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
      for (const tool of tools) {
        expect(tool.inputSchema.type).toBe("object");
        expect(tool.description?.length).toBeGreaterThan(20);
      }
      const computer = tools.find((tool) => tool.name === "computer");
      expect(computer?.inputSchema.required).toEqual(["action"]);
    });
  });
});

describe("MS-14 server instructions", () => {
  it("sends the shared instructions text in the initialize result (D-162)", async () => {
    await withClient({}, async (client) => {
      const instructions = client.getInstructions();
      expect(instructions).toBe(SERVER_INSTRUCTIONS);
      expect(instructions?.length).toBeLessThanOrEqual(SERVER_INSTRUCTIONS_MAX_CHARS);
    });
  });
});

describe("MS-10 cross-field checks over MCP", () => {
  it("rejects left_click with neither coordinate nor ref", async () => {
    await withClient({}, async (client) => {
      const result = await client.callTool({
        name: "computer",
        arguments: { action: "left_click", tabId: 1 },
      });
      expect(result.isError).toBe(true);
      expect(text(result)).toMatch(/^INVALID_ARGUMENT: .*coordinate or ref/);
    });
  });

  it("rejects upload_image with two sources", async () => {
    await withClient({}, async (client) => {
      const result = await client.callTool({
        name: "upload_image",
        arguments: { tabId: 1, imageId: "img_1", base64: "AAAA", ref: "ref_1" },
      });
      expect(result.isError).toBe(true);
      expect(text(result)).toMatch(/^INVALID_ARGUMENT: .*exactly one source/);
    });
  });

  it("reports a schema violation from the SDK without calling the handler", async () => {
    await withClient({}, async (client) => {
      const result = await client.callTool({
        name: "read_page",
        arguments: { tabId: 1, depth: 500 },
      });
      expect(result.isError).toBe(true);
      expect(text(result)).toContain("Input validation error");
    });
  });
});

describe("tools over MCP without an extension", () => {
  it("MS-9: computer wait works with no token and no extension", async () => {
    await withClient({ LOCAL_CHROME_MCP_TOKEN: "bad" }, async (client) => {
      const result = await client.callTool({
        name: "computer",
        arguments: { action: "wait", duration: 0.1 },
      });
      expect(result.isError).not.toBe(true);
      expect(text(result)).toBe("Waited 0.1 s");
    });
  });

  it("MS-15: browser_batch runs each item with its own bridge checks", async () => {
    await withClient({ LOCAL_CHROME_MCP_TOKEN: "bad" }, async (client) => {
      const result = await client.callTool({
        name: "browser_batch",
        arguments: {
          actions: [
            { name: "computer", input: { action: "wait", duration: 0 } },
            { name: "tabs_close_mcp", input: { tabId: 1 } },
            { name: "computer", input: { action: "wait", duration: 0 } },
          ],
        },
      });
      expect(result.isError).not.toBe(true);
      const content = result.content as { text: string }[];
      expect(content).toHaveLength(1);
      const lines = content[0]?.text.split("\n") ?? [];
      expect(lines.slice(0, 3)).toEqual(["[1] computer", "Waited 0 s", "[2] tabs_close_mcp"]);
      expect(lines[3]).toMatch(/^CONFIG_INVALID_TOKEN: /);
      expect(lines.at(-1)).toBe("Batch stopped after item 2 of 3: item 3 did not run.");
    });
  });

  it("MS-15: browser_batch takes 1-20 items (D-160)", async () => {
    await withClient({}, async (client) => {
      const wait = { name: "computer", input: { action: "wait", duration: 0 } };
      for (const length of [0, 21]) {
        const result = await client.callTool({
          name: "browser_batch",
          arguments: { actions: Array.from({ length }, () => wait) },
        });
        expect(result.isError).toBe(true);
        expect(text(result)).toContain("Input validation error");
      }
      const result = await client.callTool({
        name: "browser_batch",
        arguments: { actions: Array.from({ length: 20 }, () => wait) },
      });
      expect(result.isError).not.toBe(true);
      const content = result.content as { text: string }[];
      expect(content).toHaveLength(1);
      const lines = content[0]?.text.split("\n") ?? [];
      expect(lines).toHaveLength(40);
      expect(lines[38]).toBe("[20] computer");
    });
  });

  it("MS-12: update_plan with no extension succeeds and says the domain check did not run", async () => {
    await withClient({}, async (client) => {
      const result = await client.callTool({
        name: "update_plan",
        arguments: {
          title: "Check out",
          steps: [{ description: "Open the cart" }],
          domains: ["example.com"],
        },
      });
      expect(result.isError).not.toBe(true);
      expect(text(result)).toBe(
        [
          "Plan: Check out (1 step)",
          "- [ ] Open the cart",
          "The extension is not connected to this server, so the popup does not show this plan and the domain check did not run.",
          "Domains (not checked): example.com. Call a browser tool such as tabs_context_mcp, then call update_plan again to check them.",
        ].join("\n"),
      );
    });
  });

  it("update_plan limits fail schema validation (D-118)", async () => {
    await withClient({}, async (client) => {
      const step = { description: "x" };
      for (const args of [
        { steps: [] },
        { steps: Array.from({ length: 51 }, () => step) },
        { title: "", steps: [step] },
        { title: "t".repeat(201), steps: [step] },
        { steps: [{ description: "" }] },
        { steps: [{ description: "d".repeat(501) }] },
        { steps: [step], domains: Array.from({ length: 21 }, (_, i) => `d${i}.example.com`) },
        { steps: [step], domains: [""] },
        { steps: [step], domains: ["a".repeat(254)] },
      ]) {
        const result = await client.callTool({ name: "update_plan", arguments: args });
        expect(result.isError, JSON.stringify(args).slice(0, 80)).toBe(true);
        expect(text(result)).toContain("Input validation error");
      }
      const edge = await client.callTool({
        name: "update_plan",
        arguments: {
          title: "t".repeat(200),
          steps: Array.from({ length: 50 }, () => ({ description: "d".repeat(500) })),
          domains: Array.from({ length: 20 }, () => "a".repeat(253)),
        },
      });
      expect(edge.isError).not.toBe(true);
    });
  });

  it("returns NOT_CONNECTED for a bridge tool when no extension connects", async () => {
    await withClient({}, async (client) => {
      const result = await client.callTool({ name: "tabs_context_mcp", arguments: {} });
      expect(text(result)).toMatch(/^NOT_CONNECTED: /);
    });
  });

  it("MS-2: NOT_CONNECTED arrives within the grace period plus 200 ms", async () => {
    const grace = 1500;
    await withClient({ LOCAL_CHROME_MCP_CONNECT_GRACE_MS: String(grace) }, async (client) => {
      // The first call binds the bridge port and then waits for the grace period. Time it.
      const start = performance.now();
      const result = await client.callTool({ name: "tabs_context_mcp", arguments: {} });
      const elapsed = performance.now() - start;
      expect(text(result)).toMatch(/^NOT_CONNECTED: /);
      // Upper bound from TSD-03 section 10. The lower bound (grace - 100 ms) shows that the
      // server waits for the grace period and does not fail early.
      expect(elapsed).toBeLessThanOrEqual(grace + 200);
      expect(elapsed).toBeGreaterThanOrEqual(grace - 100);
    });
  }, 20_000);

  it("keeps running and returns INTERNAL when the host cannot be bound", async () => {
    await withClient({ LOCAL_CHROME_MCP_HOST: "203.0.113.1" }, async (client) => {
      const result = await client.callTool({ name: "tabs_context_mcp", arguments: {} });
      expect(result.isError).toBe(true);
      expect(text(result)).toMatch(/^INTERNAL: .*failed to bind.*EADDRNOTAVAIL/);
    });
  });

  it("returns PORT_IN_USE when another process holds the port", async () => {
    // A holder that answers every request and upgrade with HTTP 404 (BP-9). A bare HTTP
    // server would never answer an upgrade, and the test would pass only through the
    // 2 s release timeout.
    const notFound = "HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n";
    const blocker = createHttpServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    blocker.on("upgrade", (_req, socket) => socket.end(notFound));
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    const address = blocker.address();
    const port = typeof address === "object" && address ? address.port : 0;
    try {
      await withClient({ LOCAL_CHROME_MCP_PORT: String(port) }, async (client) => {
        const started = Date.now();
        const result = await client.callTool({ name: "tabs_context_mcp", arguments: {} });
        expect(text(result)).toMatch(/^PORT_IN_USE: /);
        expect(Date.now() - started).toBeLessThan(1000);
      });
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });
});

type FakeBridge = NonNullable<ToolEnv["bridge"]>;

function makeCtx(overrides: {
  token?: ToolEnv["config"]["token"];
  bridge?: FakeBridge | undefined;
  /** What `ownership.ensure()` does: resolve, or throw the error that `Ownership` throws. */
  start?: "listening" | "in-use" | { failed: string } | undefined;
}): { ctx: DispatchContext; logged: string[] } {
  const logged: string[] = [];
  const env: ToolEnv = {
    config: {
      token: overrides.token ?? { ok: true, token: TOKEN },
      connectGraceMs: 50,
      dataDir: "/unused",
      imageTier: "standard",
    },
    log: {
      error: (message) => logged.push(message),
      warn: () => undefined,
      info: () => undefined,
      debug: () => undefined,
    },
    bridge: overrides.bridge,
    ownership: {
      ensure: () => {
        const start = overrides.start;
        if (start === "in-use") {
          return Promise.reject(new BridgeError("PORT_IN_USE", "the bridge port is in use"));
        }
        if (typeof start === "object") {
          return Promise.reject(
            new BridgeError("INTERNAL", `the bridge failed to bind its port (${start.failed})`),
          );
        }
        return Promise.resolve();
      },
    },
  };
  return { ctx: { signal: new AbortController().signal, env }, logged };
}

function fakeBridge(waitReady: () => Promise<void> = () => Promise.resolve()): FakeBridge {
  return { waitReady: vi.fn(waitReady), request: vi.fn() } as unknown as FakeBridge;
}

const ok = () => textResult("handled");
const custom = (handler: () => unknown): ToolHandlers =>
  ({ ...handlers, tabs_context_mcp: handler, computer: handler }) as unknown as ToolHandlers;

describe("dispatch pipeline", () => {
  it("never: skips the token and bridge checks", async () => {
    const { ctx } = makeCtx({ token: { ok: false, reason: "bad" } });
    const result = await dispatch("computer", { action: "wait", duration: 1 }, ctx, custom(ok));
    expect(result).toEqual(textResult("handled"));
  });

  it("never: still checks cross-field rules", async () => {
    const { ctx } = makeCtx({});
    const result = await dispatch("computer", { action: "wait" }, ctx, custom(ok));
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: .*duration/);
  });

  it("always: an invalid token gives CONFIG_INVALID_TOKEN with the reason", async () => {
    const bridge = fakeBridge();
    const { ctx } = makeCtx({ token: { ok: false, reason: "no good" }, bridge });
    const result = await dispatch("tabs_context_mcp", {}, ctx, custom(ok));
    expect(text(result)).toBe(errorText("CONFIG_INVALID_TOKEN", "no good"));
    expect(bridge.waitReady).not.toHaveBeenCalled();
  });

  it("always: a port in use gives PORT_IN_USE", async () => {
    const bridge = fakeBridge();
    const { ctx } = makeCtx({ bridge, start: "in-use" });
    const result = await dispatch("tabs_context_mcp", {}, ctx, custom(ok));
    expect(text(result)).toMatch(/^PORT_IN_USE: /);
    expect(bridge.waitReady).not.toHaveBeenCalled();
  });

  it("always: a failed bind gives INTERNAL naming the bind failure", async () => {
    const bridge = fakeBridge();
    const { ctx } = makeCtx({ bridge, start: { failed: "EACCES: permission denied" } });
    const result = await dispatch("tabs_context_mcp", {}, ctx, custom(ok));
    expect(text(result)).toMatch(/^INTERNAL: .*failed to bind.*EACCES/);
    expect(bridge.waitReady).not.toHaveBeenCalled();
  });

  it("always: waitReady rejection keeps its code", async () => {
    for (const code of ["NOT_CONNECTED", "PROTOCOL_MISMATCH"] as const) {
      const bridge = fakeBridge(() => Promise.reject(new BridgeError(code, "x")));
      const { ctx } = makeCtx({ bridge, start: "listening" });
      const result = await dispatch("tabs_context_mcp", {}, ctx, custom(ok));
      expect(text(result)).toMatch(new RegExp(`^${code}: x\\nHint: `));
    }
  });

  it("always: waits with the configured grace and then runs the handler", async () => {
    const bridge = fakeBridge();
    const { ctx } = makeCtx({ bridge, start: "listening" });
    const result = await dispatch("tabs_context_mcp", {}, ctx, custom(ok));
    expect(bridge.waitReady).toHaveBeenCalledWith(50);
    expect(result).toEqual(textResult("handled"));
  });

  it("each bridge request carries the cancel signal of the tool call (TSD-03 section 3.3)", async () => {
    const bridge = fakeBridge();
    vi.mocked(bridge.request).mockResolvedValue({
      groupId: 1,
      windowId: 2,
      tab: { tabId: 3, title: "", url: "about:blank", active: true },
    });
    const { ctx } = makeCtx({ bridge, start: "listening" });
    await dispatch("tabs_create_mcp", {}, ctx);
    expect(bridge.request).toHaveBeenCalledWith(
      "tabs.create",
      expect.anything(),
      expect.objectContaining({ signal: ctx.signal }),
    );
  });

  it("optional: update_plan runs without any bridge check", async () => {
    const { ctx } = makeCtx({ token: { ok: false, reason: "bad" } });
    const result = await dispatch("update_plan", { steps: [] }, ctx, {
      ...handlers,
      update_plan: ok,
    });
    expect(result).toEqual(textResult("handled"));
  });

  it("a BridgeError from a handler keeps its code and hint", async () => {
    const bridge = fakeBridge();
    const { ctx } = makeCtx({ bridge, start: "listening" });
    const throwing = custom(() => {
      throw new BridgeError("REF_NOT_FOUND", "ref_9 is gone", "Look again.");
    });
    const result = await dispatch("tabs_context_mcp", {}, ctx, throwing);
    expect(result.isError).toBe(true);
    expect(text(result)).toBe("REF_NOT_FOUND: ref_9 is gone\nHint: Look again.");
  });

  it("a BridgeError without a hint gets the default hint", async () => {
    const { ctx } = makeCtx({ bridge: fakeBridge(), start: "listening" });
    const throwing = custom(() => Promise.reject(new BridgeError("TAB_NOT_FOUND", "no tab 3")));
    const result = await dispatch("tabs_context_mcp", {}, ctx, throwing);
    expect(text(result)).toBe("TAB_NOT_FOUND: no tab 3\nHint: Call `tabs_context_mcp`.");
  });

  it("a thrown Error gives INTERNAL and logs the stack", async () => {
    const { ctx, logged } = makeCtx({ bridge: fakeBridge(), start: "listening" });
    const throwing = custom(() => {
      throw new Error("boom");
    });
    const result = await dispatch("tabs_context_mcp", {}, ctx, throwing);
    expect(text(result)).toMatch(/^INTERNAL: boom\nHint: /);
    expect(logged.join("")).toContain("boom");
    expect(logged.join("")).toContain("at ");
  });
});

describe("format helpers", () => {
  it("formats an error with a hint line", () => {
    expect(errorText("TIMEOUT", "slow", "Wait.")).toBe("TIMEOUT: slow\nHint: Wait.");
    expect(errorText("TIMEOUT", "slow")).toContain("\nHint: Retry");
  });

  it("builds the truncation marker", () => {
    expect(truncationMarker(120, "elements", "use ref_id to read a subtree")).toBe(
      "[truncated: 120 more elements; use ref_id to read a subtree]",
    );
  });

  it("caps text and appends the marker only when needed", () => {
    expect(capText("abc", 5, "raise max_chars")).toBe("abc");
    expect(capText("abcdefgh", 5, "raise max_chars")).toBe(
      "abcde\n[truncated: 3 more characters; raise max_chars]",
    );
  });

  it("returns an image and a text item", () => {
    expect(imageResult("QUJD", "image/jpeg", "imageId=img_1").content).toEqual([
      { type: "image", data: "QUJD", mimeType: "image/jpeg" },
      { type: "text", text: "imageId=img_1" },
    ]);
  });
});
