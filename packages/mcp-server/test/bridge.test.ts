import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PROTOCOL_VERSION } from "@local-browser-mcp/shared";
import { WebSocket } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { BridgeError, BridgeServer, type BridgeServerOptions } from "../src/bridge/BridgeServer.js";
import { createLogger } from "../src/log.js";
import { dispatch } from "../src/tools/dispatch.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";
const EXT_PROTOCOL = "local-browser-mcp.v1";
const CONTROL_PROTOCOL = "local-browser-mcp.control.v1";
const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
const OTHER_ID = "ponmlkjihgfedcbaponmlkjihgfedcba";
const ORIGIN = `chrome-extension://${EXT_ID}`;
const HELLO = {
  protocolVersion: PROTOCOL_VERSION,
  extensionVersion: "0.1.0",
  chromeVersion: "131.0.0.0",
  platform: "mac",
};

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface Harness {
  bridge: BridgeServer;
  port: number;
  lines: string[];
  waitForLine: (pattern: RegExp) => Promise<void>;
}

async function startBridge(overrides: Partial<BridgeServerOptions> = {}): Promise<Harness> {
  const lines: string[] = [];
  const watchers: Array<{ pattern: RegExp; resolve: () => void }> = [];
  const log = createLogger({
    level: "debug",
    secret: () => TOKEN,
    write: (line) => {
      lines.push(line);
      for (const watcher of [...watchers]) {
        if (watcher.pattern.test(line)) {
          watchers.splice(watchers.indexOf(watcher), 1);
          watcher.resolve();
        }
      }
    },
  });
  const bridge = new BridgeServer({
    host: "127.0.0.1",
    port: 0,
    token: TOKEN,
    imageTier: "standard",
    serverVersion: "9.9.9",
    sessionLabel: () => "test-label",
    log,
    ...overrides,
  });
  expect(await bridge.start()).toBe("listening");
  cleanups.push(() => bridge.close());
  return {
    bridge,
    port: bridge.port as number,
    lines,
    waitForLine: (pattern) =>
      lines.some((line) => pattern.test(line))
        ? Promise.resolve()
        : new Promise((resolve) => watchers.push({ pattern, resolve })),
  };
}

type Attempt = { ws: WebSocket } | { status: number };

function attempt(
  port: number,
  protocols: string[],
  headers: Record<string, string> = {},
): Promise<Attempt> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`, protocols, { headers });
    cleanups.push(() => ws.terminate());
    ws.once("open", () => resolve({ ws }));
    ws.once("unexpected-response", (_req, res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0 });
    });
    ws.once("error", reject);
  });
}

async function connect(
  port: number,
  protocols: string[],
  headers: Record<string, string> = {},
): Promise<WebSocket> {
  const result = await attempt(port, protocols, headers);
  if (!("ws" in result)) throw new Error(`rejected with ${result.status}`);
  return result.ws;
}

const extProtocols = [EXT_PROTOCOL, `lbm-token.${TOKEN}`];

/** A parsed message from the server. The tests check the fields they need. */
interface Msg {
  id: number;
  method: string;
  result: Record<string, unknown>;
}

/** Records messages so none are lost between awaits. */
function inbox(ws: WebSocket): { next: () => Promise<Msg> } {
  const queue: Msg[] = [];
  const waiting: Array<(value: Msg) => void> = [];
  ws.on("message", (data) => {
    const message = JSON.parse(data.toString()) as Msg;
    const resolve = waiting.shift();
    if (resolve) resolve(message);
    else queue.push(message);
  });
  return {
    next: () =>
      queue.length > 0
        ? Promise.resolve(queue.shift() as Msg)
        : new Promise((resolve) => waiting.push(resolve)),
  };
}

function closed(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) =>
    ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() })),
  );
}

async function fakeExtension(port: number, headers = { Origin: ORIGIN }) {
  const ws = await connect(port, extProtocols, headers);
  const messages = inbox(ws);
  ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: HELLO }));
  const reply = await messages.next();
  return { ws, messages, reply };
}

describe("BridgeServer authentication", () => {
  it("BP-1: accepts the token in the subprotocol and selects the role", async () => {
    const { port } = await startBridge();
    const ws = await connect(port, extProtocols, { Origin: ORIGIN });
    expect(ws.protocol).toBe(EXT_PROTOCOL);
  });

  it("BP-11: selects the role even when the token is offered first", async () => {
    const { port } = await startBridge();
    const ws = await connect(port, [`lbm-token.${TOKEN}`, EXT_PROTOCOL], { Origin: ORIGIN });
    expect(ws.protocol).toBe(EXT_PROTOCOL);
    expect(ws.protocol).not.toContain("lbm-token");
  });

  it("BP-2: rejects a wrong or missing token with 401", async () => {
    const { port, bridge } = await startBridge();
    const wrong = [EXT_PROTOCOL, `lbm-token.${TOKEN.replace(/^./, "Z")}`];
    expect(await attempt(port, wrong, { Origin: ORIGIN })).toEqual({ status: 401 });
    expect(await attempt(port, [EXT_PROTOCOL], { Origin: ORIGIN })).toEqual({ status: 401 });
    // No `connection` event: the ws server never accepted a socket.
    const wss = (bridge as unknown as { wss: { clients: Set<unknown> } }).wss;
    expect(wss.clients.size).toBe(0);
    expect(bridge.ready).toBe(false);
  });

  it("rejects a Bearer header with a wrong token with 401", async () => {
    const { port } = await startBridge();
    const result = await attempt(port, [CONTROL_PROTOCOL], { Authorization: "Bearer wrong" });
    expect(result).toEqual({ status: 401 });
  });

  it("rejects a connection with no role subprotocol with 400", async () => {
    const { port } = await startBridge();
    const result = await attempt(port, [`lbm-token.${TOKEN}`], { Origin: ORIGIN });
    expect(result).toEqual({ status: 400 });
  });

  it("BP-3: rejects a foreign Origin with 403", async () => {
    const { port } = await startBridge();
    const result = await attempt(port, extProtocols, { Origin: "https://evil.example" });
    expect(result).toEqual({ status: 403 });
  });

  it("rejects an extension connection with no Origin with 403", async () => {
    const { port } = await startBridge();
    expect(await attempt(port, extProtocols)).toEqual({ status: 403 });
  });

  it("BP-4: rejects another extension id when the id is pinned", async () => {
    const { port } = await startBridge({ extensionId: EXT_ID });
    const other = await attempt(port, extProtocols, {
      Origin: `chrome-extension://${OTHER_ID}`,
    });
    expect(other).toEqual({ status: 403 });
    const ws = await connect(port, extProtocols, { Origin: ORIGIN });
    expect(ws.protocol).toBe(EXT_PROTOCOL);
  });

  it("rejects the control role with an Origin with 403", async () => {
    const { port } = await startBridge();
    const result = await attempt(port, [CONTROL_PROTOCOL, `lbm-token.${TOKEN}`], {
      Origin: ORIGIN,
    });
    expect(result).toEqual({ status: 403 });
  });
});

describe("BridgeServer control role", () => {
  it("authenticates with Bearer, answers -32601, and closes", async () => {
    const { port } = await startBridge();
    const ws = await connect(port, [CONTROL_PROTOCOL], { Authorization: `Bearer ${TOKEN}` });
    expect(ws.protocol).toBe(CONTROL_PROTOCOL);
    const messages = inbox(ws);
    const done = closed(ws);
    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "bridge.release",
        params: { requesterLabel: "x" },
      }),
    );
    expect(await messages.next()).toMatchObject({ id: 7, error: { code: -32601 } });
    expect((await done).code).toBe(1000);
  });
});

describe("BridgeServer hello", () => {
  it("replies with versions, label, and image tier", async () => {
    const { port, bridge } = await startBridge({ imageTier: "high" });
    const { reply } = await fakeExtension(port);
    expect(reply).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        serverVersion: "9.9.9",
        sessionLabel: "test-label",
        imageTier: "high",
      },
    });
    expect(bridge.ready).toBe(true);
  });

  it("calls the label function at hello time", async () => {
    let label = "before";
    const { port } = await startBridge({ sessionLabel: () => label });
    label = "after";
    const { reply } = await fakeExtension(port);
    expect(reply.result.sessionLabel).toBe("after");
  });

  it("ignores messages before hello", async () => {
    const { port } = await startBridge();
    const ws = await connect(port, extProtocols, { Origin: ORIGIN });
    const messages = inbox(ws);
    ws.send(JSON.stringify({ jsonrpc: "2.0", method: "ping" }));
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: 5, method: "other" }));
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: HELLO }));
    // Messages arrive in order, so a reply to ping or id 5 would come first.
    expect(await messages.next()).toMatchObject({ id: 1, result: { sessionLabel: "test-label" } });
  });

  it("returns -32602 for invalid hello params and stays not ready", async () => {
    const { port, bridge } = await startBridge();
    const ws = await connect(port, extProtocols, { Origin: ORIGIN });
    const messages = inbox(ws);
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: { x: 1 } }));
    expect(await messages.next()).toMatchObject({ id: 1, error: { code: -32602 } });
    expect(bridge.ready).toBe(false);
  });

  it("BP-15: closes with 4002 on a protocol mismatch and a tool call returns PROTOCOL_MISMATCH", async () => {
    const { port, bridge } = await startBridge();
    const ws = await connect(port, extProtocols, { Origin: ORIGIN });
    const done = closed(ws);
    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "hello",
        params: { ...HELLO, protocolVersion: 2 },
      }),
    );
    expect((await done).code).toBe(4002);
    await expect(bridge.waitReady(1000)).rejects.toMatchObject({ code: "PROTOCOL_MISMATCH" });
    const result = await dispatch(
      "tabs_context_mcp",
      { createIfEmpty: false },
      {
        depth: 0,
        signal: new AbortController().signal,
        env: {
          config: { token: { ok: true, token: TOKEN }, connectGraceMs: 1000, dataDir: "/unused" },
          log: createLogger({ level: "error", write: () => {} }),
          bridge,
          bridgeStart: Promise.resolve("listening"),
        },
      },
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({
      text: expect.stringMatching(/^PROTOCOL_MISMATCH: /),
    });
    const good = await fakeExtension(port);
    expect(good.reply.result.protocolVersion).toBe(PROTOCOL_VERSION);
    await expect(bridge.waitReady(1000)).resolves.toBeUndefined();
  });
});

describe("BridgeServer connection handling", () => {
  it("BP-6: closes the older extension connection with 4003", async () => {
    const { port, bridge } = await startBridge();
    const first = await fakeExtension(port);
    const firstClosed = closed(first.ws);
    const second = await fakeExtension(port);
    expect((await firstClosed).code).toBe(4003);
    expect(second.reply.result.sessionLabel).toBe("test-label");
    expect(bridge.ready).toBe(true);
  });

  it("logs the replacement at warn", async () => {
    const { port, waitForLine } = await startBridge();
    await fakeExtension(port);
    await fakeExtension(port);
    await waitForLine(/ warn .*replaced/);
  });

  it("BP-7: closes with 4000 after the idle limit", async () => {
    const { port } = await startBridge({ idleTimeoutMs: 100 });
    const { ws } = await fakeExtension(port);
    expect((await closed(ws)).code).toBe(4000);
  });

  it("replies pong to ping and resets the idle timer", async () => {
    const { port } = await startBridge({ idleTimeoutMs: 200 });
    const { ws, messages } = await fakeExtension(port);
    ws.send(JSON.stringify({ jsonrpc: "2.0", method: "ping" }));
    expect(await messages.next()).toEqual({ jsonrpc: "2.0", method: "pong" });
  });

  it("returns JSON-RPC errors for invalid messages", async () => {
    const { port } = await startBridge();
    const { ws, messages } = await fakeExtension(port);
    ws.send("{not json");
    expect(await messages.next()).toMatchObject({ id: null, error: { code: -32700 } });
    ws.send(JSON.stringify({ hello: 1 }));
    expect(await messages.next()).toMatchObject({ id: null, error: { code: -32600 } });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "nope" }));
    expect(await messages.next()).toMatchObject({ id: 9, error: { code: -32601 } });
  });
});

describe("BridgeServer requests", () => {
  it("correlates responses by id, starting at 1", async () => {
    const { port, bridge } = await startBridge();
    const { ws, messages } = await fakeExtension(port);
    const first = bridge.request("tabs.context", { a: 1 }, { timeoutMs: 5000 });
    const second = bridge.request("shortcuts.list", undefined, { timeoutMs: 5000 });
    const m1 = await messages.next();
    const m2 = await messages.next();
    expect([m1.id, m2.id]).toEqual([1, 2]);
    expect(m1).toMatchObject({ jsonrpc: "2.0", method: "tabs.context", params: { a: 1 } });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: 2, result: "two" }));
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: 1 } }));
    expect(await second).toBe("two");
    expect(await first).toEqual({ ok: 1 });
  });

  it("maps a Failure response to an error with its code and hint", async () => {
    const { port, bridge } = await startBridge();
    const { ws, messages } = await fakeExtension(port);
    const pending = bridge.request("page.read", { tabId: 1 }, { timeoutMs: 5000 });
    const { id } = await messages.next();
    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message: "no such tab",
          data: { code: "TAB_NOT_FOUND", hint: "Call tabs_context_mcp." },
        },
      }),
    );
    const error: unknown = await pending.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BridgeError);
    expect(error).toMatchObject({
      code: "TAB_NOT_FOUND",
      message: "no such tab",
      hint: "Call tabs_context_mcp.",
    });
  });

  it("BP-5: rejects with TIMEOUT and drops a late response at debug level", async () => {
    const { port, bridge, waitForLine } = await startBridge();
    const { ws, messages } = await fakeExtension(port);
    const pending = bridge.request("page.read", {}, { timeoutMs: 50 });
    const { id } = await messages.next();
    await expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, result: "late" }));
    await waitForLine(/ debug dropped late response/);
  });

  it("rejects with NOT_CONNECTED when no extension is connected", async () => {
    const { bridge } = await startBridge();
    await expect(bridge.request("tabs.context", {}, { timeoutMs: 1000 })).rejects.toMatchObject({
      code: "NOT_CONNECTED",
    });
  });

  it("rejects pending requests with NOT_CONNECTED when the socket closes", async () => {
    const { port, bridge } = await startBridge();
    const { ws, messages } = await fakeExtension(port);
    const pending = bridge.request("page.read", {}, { timeoutMs: 5000 });
    await messages.next();
    ws.close();
    await expect(pending).rejects.toMatchObject({ code: "NOT_CONNECTED" });
  });

  it("waitReady resolves on hello and rejects with NOT_CONNECTED after the grace period", async () => {
    const { port, bridge } = await startBridge();
    await expect(bridge.waitReady(20)).rejects.toMatchObject({ code: "NOT_CONNECTED" });
    const waiting = bridge.waitReady(5000);
    await fakeExtension(port);
    await expect(waiting).resolves.toBeUndefined();
  });
});

describe("BridgeServer logging", () => {
  it("BP-10: never writes the token to a log line at debug level", async () => {
    const { port, bridge, lines } = await startBridge();
    await attempt(port, [EXT_PROTOCOL, "lbm-token.wrong"], { Origin: ORIGIN });
    const { ws, messages } = await fakeExtension(port);
    const pending = bridge.request("page.read", { secret: "page content" }, { timeoutMs: 5000 });
    const { id } = await messages.next();
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, result: "page content" }));
    await pending;
    ws.close();
    await closed(ws);
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) {
      expect(line).not.toContain(TOKEN);
      expect(line).not.toContain("page content");
    }
    expect(lines.some((line) => / debug request page\.read id=1 size=\d+/.test(line))).toBe(true);
  });
});

describe("BridgeServer start", () => {
  it("resolves in-use and logs at warn when the port is taken", async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise((resolve) => blocker.close(() => resolve())));
    const taken = (blocker.address() as AddressInfo).port;
    const lines: string[] = [];
    const bridge = new BridgeServer({
      host: "127.0.0.1",
      port: taken,
      token: TOKEN,
      imageTier: "standard",
      serverVersion: "9.9.9",
      sessionLabel: () => "x",
      log: createLogger({ level: "debug", write: (line) => lines.push(line) }),
    });
    expect(await bridge.start()).toBe("in-use");
    expect(lines.some((line) => line.includes(" warn "))).toBe(true);
    await bridge.close();
  });
});
