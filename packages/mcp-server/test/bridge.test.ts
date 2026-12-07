import { createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PROTOCOL_VERSION } from "@local-chrome-mcp/shared";
import type { ServerContext } from "@modelcontextprotocol/server";
import { WebSocket } from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BridgeError,
  BridgeServer,
  PROGRESS_INTERVAL_MS,
  progressMessage,
  type BridgeServerOptions,
} from "../src/bridge/BridgeServer.js";
import { createLogger, type Logger } from "../src/log.js";
import { dispatch } from "../src/tools/dispatch.js";
import { progressSender } from "../src/tools/register.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";
const EXT_PROTOCOL = "local-chrome-mcp.v1";
const CONTROL_PROTOCOL = "local-chrome-mcp.control.v1";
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

/**
 * `rawLog` records every message as the bridge passes it to the logger, with no
 * redaction, so a leak in the bridge shows in the lines.
 */
async function startBridge(
  overrides: Partial<BridgeServerOptions> = {},
  rawLog = false,
): Promise<Harness> {
  const lines: string[] = [];
  const watchers: Array<{ pattern: RegExp; resolve: () => void }> = [];
  const write = (line: string): void => {
    lines.push(line);
    for (const watcher of [...watchers]) {
      if (watcher.pattern.test(line)) {
        watchers.splice(watchers.indexOf(watcher), 1);
        watcher.resolve();
      }
    }
  };
  const raw = (level: string) => (message: string) => write(`${level} ${message}\n`);
  const rawLogger: Logger = {
    error: raw(" error"),
    warn: raw(" warn"),
    info: raw(" info"),
    debug: raw(" debug"),
  };
  const log = rawLog ? rawLogger : createLogger({ level: "debug", secret: () => TOKEN, write });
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

interface AuthOptions {
  token?: string;
  ts?: number;
  nonce?: string;
}

/** An auth subprotocol made with node:crypto, independent of the shared helpers. */
function auth(role: string, options: AuthOptions = {}): { protocol: string; nonce: string } {
  const ts = options.ts ?? Math.floor(Date.now() / 1000);
  const nonce = options.nonce ?? randomBytes(16).toString("base64url");
  const mac = createHmac("sha256", options.token ?? TOKEN)
    .update(`lcm-client|${role}|${ts}|${nonce}`)
    .digest("base64url");
  return { protocol: `lcm-auth.${ts}.${nonce}.${mac}`, nonce };
}

/** The server proof an honest server returns for this nonce. */
function serverProof(nonce: string): string {
  return createHmac("sha256", TOKEN).update(`lcm-server|${nonce}`).digest("base64url");
}

/** Fresh protocols with a new nonce: the server accepts each nonce once. */
function extProtocols(options: AuthOptions = {}): string[] {
  return [EXT_PROTOCOL, auth(EXT_PROTOCOL, options).protocol];
}

function controlProtocols(options: AuthOptions = {}): string[] {
  return [CONTROL_PROTOCOL, auth(CONTROL_PROTOCOL, options).protocol];
}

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
  const offered = auth(EXT_PROTOCOL);
  const ws = await connect(port, [EXT_PROTOCOL, offered.protocol], headers);
  const messages = inbox(ws);
  ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: HELLO }));
  const reply = await messages.next();
  return { ws, messages, reply, nonce: offered.nonce };
}

/** Track a request, so a test can see whether it settled. */
function track(promise: Promise<unknown>): { error: unknown; settled: boolean } {
  const state: { error: unknown; settled: boolean } = { error: undefined, settled: false };
  promise.then(
    () => (state.settled = true),
    (err: unknown) => {
      state.settled = true;
      state.error = err;
    },
  );
  return state;
}

/** Send notifications, then wait for the pong of a ping: the server handled them. */
async function notify(
  ws: WebSocket,
  messages: { next: () => Promise<Msg> },
  notes: [string, object][],
): Promise<void> {
  for (const [method, params] of notes) {
    ws.send(JSON.stringify({ jsonrpc: "2.0", method, params }));
  }
  ws.send(JSON.stringify({ jsonrpc: "2.0", method: "ping" }));
  expect(await messages.next()).toMatchObject({ method: "pong" });
}

describe("BridgeServer authentication", () => {
  it("BP-1: accepts a valid auth subprotocol and selects the role", async () => {
    const { port } = await startBridge();
    const ws = await connect(port, extProtocols(), { Origin: ORIGIN });
    expect(ws.protocol).toBe(EXT_PROTOCOL);
  });

  it("BP-11: selects the role even when the auth subprotocol is offered first", async () => {
    const { port } = await startBridge();
    const [role, authProtocol] = extProtocols() as [string, string];
    const ws = await connect(port, [authProtocol, role], { Origin: ORIGIN });
    expect(ws.protocol).toBe(EXT_PROTOCOL);
    expect(ws.protocol).not.toContain("lcm-auth");
    expect(authProtocol).toMatch(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/);
  });

  it("BP-11: the token, the nonce, and the mac may contain - and _", async () => {
    const token = "-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-";
    const { port } = await startBridge({ token });
    const protocols = extProtocols({ token, nonce: "-_-_-_-_-_-_-_-_-_-_-_" });
    const ws = await connect(port, protocols, { Origin: ORIGIN });
    expect(ws.protocol).toBe(EXT_PROTOCOL);
  });

  it("BP-2: rejects a wrong mac or missing auth with 401", async () => {
    const { port, bridge } = await startBridge();
    const wrong = extProtocols({ token: TOKEN.replace(/^./, "Z") });
    expect(await attempt(port, wrong, { Origin: ORIGIN })).toEqual({ status: 401 });
    expect(await attempt(port, [EXT_PROTOCOL], { Origin: ORIGIN })).toEqual({ status: 401 });
    const twice = [...extProtocols(), auth(EXT_PROTOCOL).protocol];
    expect(await attempt(port, twice, { Origin: ORIGIN })).toEqual({ status: 401 });
    // No `connection` event: the ws server never accepted a socket.
    const wss = (bridge as unknown as { wss: { clients: Set<unknown> } }).wss;
    expect(wss.clients.size).toBe(0);
    expect(bridge.ready).toBe(false);
  });

  it("rejects a mac made for the other role with 401", async () => {
    const { port } = await startBridge();
    const result = await attempt(port, [CONTROL_PROTOCOL, auth(EXT_PROTOCOL).protocol]);
    expect(result).toEqual({ status: 401 });
  });

  it("rejects a connection with no role subprotocol with 400", async () => {
    const { port } = await startBridge();
    const result = await attempt(port, [auth(EXT_PROTOCOL).protocol], { Origin: ORIGIN });
    expect(result).toEqual({ status: 400 });
  });

  describe("BP-16", () => {
    it("rejects the same auth subprotocol twice, the first use opens", async () => {
      const { port } = await startBridge();
      const protocols = extProtocols();
      const first = await connect(port, protocols, { Origin: ORIGIN });
      expect(first.protocol).toBe(EXT_PROTOCOL);
      expect(await attempt(port, protocols, { Origin: ORIGIN })).toEqual({ status: 401 });
    });

    it("rejects a ts 121 s old, accepts 119 s old and 119 s ahead", async () => {
      let nowMs = 1_700_000_000_000;
      const { port } = await startBridge({ now: () => nowMs });
      const ts = nowMs / 1000;
      const old = extProtocols({ ts: ts - 121 });
      expect(await attempt(port, old, { Origin: ORIGIN })).toEqual({ status: 401 });
      const ahead = extProtocols({ ts: ts + 121 });
      expect(await attempt(port, ahead, { Origin: ORIGIN })).toEqual({ status: 401 });
      const ok = await connect(port, extProtocols({ ts: ts - 119 }), { Origin: ORIGIN });
      expect(ok.protocol).toBe(EXT_PROTOCOL);
      const ok2 = await connect(port, extProtocols({ ts: ts + 119 }), { Origin: ORIGIN });
      expect(ok2.protocol).toBe(EXT_PROTOCOL);
      nowMs += 1000;
    });

    it("keeps a nonce for 300 s, then drops it, and does not store a failed attempt", async () => {
      let nowMs = 1_700_000_000_000;
      const { port, bridge } = await startBridge({ now: () => nowMs });
      const cache = (bridge as unknown as { seenNonces: Map<string, number> }).seenNonces;
      const nonce = randomBytes(16).toString("base64url");
      // A wrong mac does not consume the nonce.
      const bad = extProtocols({ token: "x".repeat(43), nonce, ts: nowMs / 1000 });
      expect(await attempt(port, bad, { Origin: ORIGIN })).toEqual({ status: 401 });
      expect(cache.size).toBe(0);
      const protocols = extProtocols({ nonce, ts: nowMs / 1000 });
      await connect(port, protocols, { Origin: ORIGIN });
      expect(cache.has(nonce)).toBe(true);
      nowMs += 119_000;
      await connect(port, extProtocols({ ts: nowMs / 1000 }), { Origin: ORIGIN });
      expect(cache.has(nonce)).toBe(true);
      nowMs += 182_000; // 301 s after the first use
      await connect(port, extProtocols({ ts: nowMs / 1000 }), { Origin: ORIGIN });
      expect(cache.has(nonce)).toBe(false);
    });

    it("rejects a mac made with another token", async () => {
      const { port } = await startBridge();
      const other = extProtocols({ token: "o".repeat(43) });
      expect(await attempt(port, other, { Origin: ORIGIN })).toEqual({ status: 401 });
    });

    it("rejects a raw lcm-token subprotocol and a Bearer header", async () => {
      const { port } = await startBridge();
      const raw = [EXT_PROTOCOL, `lcm-token.${TOKEN}`];
      expect(await attempt(port, raw, { Origin: ORIGIN })).toEqual({ status: 401 });
      const bearer = await attempt(port, [CONTROL_PROTOCOL], {
        Authorization: `Bearer ${TOKEN}`,
      });
      expect(bearer).toEqual({ status: 401 });
      const both = await attempt(port, [EXT_PROTOCOL, `lcm-token.${TOKEN}`], {
        Origin: ORIGIN,
        Authorization: `Bearer ${TOKEN}`,
      });
      expect(both).toEqual({ status: 401 });
    });

    it("returns a serverProof that matches an independent HMAC", async () => {
      const { port } = await startBridge();
      const { reply, nonce } = await fakeExtension(port);
      expect(reply.result["serverProof"]).toBe(serverProof(nonce));
      expect(reply.result["serverProof"]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });

    it("gives each connection the proof of its own nonce", async () => {
      const { port } = await startBridge();
      const first = await fakeExtension(port);
      const second = await fakeExtension(port);
      expect(first.reply.result["serverProof"]).toBe(serverProof(first.nonce));
      expect(second.reply.result["serverProof"]).toBe(serverProof(second.nonce));
      expect(first.nonce).not.toBe(second.nonce);
    });
  });

  it("BP-3: rejects a foreign Origin with 403", async () => {
    const { port } = await startBridge();
    const result = await attempt(port, extProtocols(), { Origin: "https://evil.example" });
    expect(result).toEqual({ status: 403 });
  });

  it("rejects an extension connection with no Origin with 403", async () => {
    const { port } = await startBridge();
    expect(await attempt(port, extProtocols())).toEqual({ status: 403 });
  });

  it("BP-4: rejects another extension id when the id is pinned", async () => {
    const { port } = await startBridge({ extensionId: EXT_ID });
    const other = await attempt(port, extProtocols(), {
      Origin: `chrome-extension://${OTHER_ID}`,
    });
    expect(other).toEqual({ status: 403 });
    const ws = await connect(port, extProtocols(), { Origin: ORIGIN });
    expect(ws.protocol).toBe(EXT_PROTOCOL);
  });

  it("rejects the control role with an Origin with 403", async () => {
    const { port } = await startBridge();
    const result = await attempt(port, controlProtocols(), { Origin: ORIGIN });
    expect(result).toEqual({ status: 403 });
  });
});

describe("BridgeServer control role", () => {
  it("authenticates with the auth subprotocol, answers -32601 to another method, and closes", async () => {
    const { port } = await startBridge();
    const ws = await connect(port, controlProtocols());
    expect(ws.protocol).toBe(CONTROL_PROTOCOL);
    const messages = inbox(ws);
    const done = closed(ws);
    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "hello",
        params: {},
      }),
    );
    expect(await messages.next()).toMatchObject({ id: 7, error: { code: -32601 } });
    expect((await done).code).toBe(1000);
  });
});

describe("BridgeServer hello", () => {
  it("replies with versions, label, and image tier", async () => {
    const { port, bridge } = await startBridge({ imageTier: "high" });
    const { reply, nonce } = await fakeExtension(port);
    expect(reply).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        serverVersion: "9.9.9",
        sessionLabel: "test-label",
        sessionId: bridge.sessionId,
        imageTier: "high",
        serverProof: serverProof(nonce),
      },
    });
    expect(bridge.ready).toBe(true);
  });

  it("BP-19: sends one session ID per server process, also after a reconnect", async () => {
    const { port, bridge } = await startBridge();
    expect(bridge.sessionId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const first = await fakeExtension(port);
    const firstClosed = closed(first.ws);
    first.ws.close();
    await firstClosed;
    const second = await fakeExtension(port);
    expect(first.reply.result.sessionId).toBe(bridge.sessionId);
    expect(second.reply.result.sessionId).toBe(bridge.sessionId);
    const other = await startBridge();
    const third = await fakeExtension(other.port);
    expect(third.reply.result.sessionId).not.toBe(bridge.sessionId);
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
    const ws = await connect(port, extProtocols(), { Origin: ORIGIN });
    const messages = inbox(ws);
    ws.send(JSON.stringify({ jsonrpc: "2.0", method: "ping" }));
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: 5, method: "other" }));
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: HELLO }));
    // Messages arrive in order, so a reply to ping or id 5 would come first.
    expect(await messages.next()).toMatchObject({ id: 1, result: { sessionLabel: "test-label" } });
  });

  it("returns -32602 for invalid hello params and stays not ready", async () => {
    const { port, bridge } = await startBridge();
    const ws = await connect(port, extProtocols(), { Origin: ORIGIN });
    const messages = inbox(ws);
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: { x: 1 } }));
    expect(await messages.next()).toMatchObject({ id: 1, error: { code: -32602 } });
    expect(bridge.ready).toBe(false);
  });

  it("BP-15: closes with 4002 on a protocol mismatch and a tool call returns PROTOCOL_MISMATCH", async () => {
    const { port, bridge } = await startBridge();
    const ws = await connect(port, extProtocols(), { Origin: ORIGIN });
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
        signal: new AbortController().signal,
        env: {
          config: {
            token: { ok: true, token: TOKEN },
            connectGraceMs: 1000,
            dataDir: "/unused",
            imageTier: "standard",
          },
          log: createLogger({ level: "error", write: () => {} }),
          bridge,
          ownership: { ensure: () => Promise.resolve() },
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

describe("BridgeServer protocol mismatch", () => {
  it("rejects a waiter that is already in waitReady with PROTOCOL_MISMATCH", async () => {
    const { port, bridge } = await startBridge();
    const waiting = bridge.waitReady(2000);
    const result = waiting.catch((e: unknown) => e);
    const ws = await connect(port, extProtocols(), { Origin: ORIGIN });
    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "hello",
        params: { ...HELLO, protocolVersion: 2 },
      }),
    );
    // The waiter would only settle after the grace period (NOT_CONNECTED) without the fix.
    expect(await result).toMatchObject({ code: "PROTOCOL_MISMATCH" });
  });

  it("closes with 4002 when another version sends another hello shape", async () => {
    const { port } = await startBridge();
    const ws = await connect(port, extProtocols(), { Origin: ORIGIN });
    const done = closed(ws);
    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "hello",
        params: { protocolVersion: 2, client: { name: "future" } },
      }),
    );
    expect((await done).code).toBe(4002);
  });
});

describe("BridgeServer connection handling", () => {
  it("BP-6: closes the older extension connection with 4003", async () => {
    const { port, bridge, waitForLine } = await startBridge();
    const first = await fakeExtension(port);
    const firstClosed = closed(first.ws);
    const second = await fakeExtension(port);
    expect((await firstClosed).code).toBe(4003);
    expect(second.reply.result.sessionLabel).toBe("test-label");
    // Wait until the server has handled the close of the first socket.
    await waitForLine(/ debug extension socket closed \(code 4003\)/);
    expect(bridge.ready).toBe(true);
    const pending = bridge.request("tabs.context", {}, { timeoutMs: 5000 });
    const { id } = await second.messages.next();
    second.ws.send(JSON.stringify({ jsonrpc: "2.0", id, result: "from second" }));
    expect(await pending).toBe("from second");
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

  it("any extension message resets the idle timer", async () => {
    // Fake timers only for setTimeout, from before the connection: the idle timer is a
    // fake one, so each step is exact and no real sleep is involved.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const idle = 1000;
      const { port } = await startBridge({ idleTimeoutMs: idle });
      const { ws, messages } = await fakeExtension(port);
      const done = closed(ws);
      for (let i = 0; i < 3; i++) {
        vi.advanceTimersByTime(idle - 1);
        expect(ws.readyState).toBe(WebSocket.OPEN);
        ws.send(JSON.stringify({ jsonrpc: "2.0", method: "ping" }));
        expect(await messages.next()).toEqual({ jsonrpc: "2.0", method: "pong" });
      }
      // The pings kept the socket open for 3 * (idle - 1) ms. Now stay silent.
      vi.advanceTimersByTime(idle);
      expect((await done).code).toBe(4000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails a half-open connection at the heartbeat timeout without waiting for close", async () => {
    const { port, bridge } = await startBridge({ idleTimeoutMs: 100 });
    const { ws, messages } = await fakeExtension(port);
    const pending = bridge.request("page.read", {}, { timeoutMs: 30_000 });
    await messages.next();
    // The peer stops reading, so it never answers the close frame.
    (ws as unknown as { _socket: { pause(): void } })._socket.pause();
    await expect(pending).rejects.toMatchObject({ code: "NOT_CONNECTED" });
    expect(bridge.ready).toBe(false);
    await expect(bridge.request("page.read", {}, { timeoutMs: 1000 })).rejects.toMatchObject({
      code: "NOT_CONNECTED",
    });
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
    const second = bridge.request("plan.set", undefined, { timeoutMs: 5000 });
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

  it("maps a Failure with an unknown code or no data to INTERNAL at once", async () => {
    const { port, bridge } = await startBridge();
    const { ws, messages } = await fakeExtension(port);
    const unknown = bridge.request("page.read", {}, { timeoutMs: 3000 });
    const none = bridge.request("page.read", {}, { timeoutMs: 3000 });
    const a = await messages.next();
    const b = await messages.next();
    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: a.id,
        error: { code: -32000, message: "new", data: { code: "NEW_CODE", hint: "h" } },
      }),
    );
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: b.id, error: { code: -32000, message: "bare" } }));
    // Without the fix both wait until TIMEOUT.
    await expect(unknown).rejects.toMatchObject({ code: "INTERNAL", message: "new", hint: "h" });
    await expect(none).rejects.toMatchObject({ code: "INTERNAL", message: "bare" });
  });

  it("logs a request timeout at warn with method, id, and timeout", async () => {
    const { port, bridge, waitForLine } = await startBridge();
    const { messages } = await fakeExtension(port);
    const pending = bridge.request("page.read", {}, { timeoutMs: 30 });
    await messages.next();
    await expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    await waitForLine(/ warn request timed out: page\.read id=1 timeout=30 ms/);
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

  it("BP-22: a cancel sends request.cancel with the request id and drops a late response", async () => {
    const { port, bridge, waitForLine } = await startBridge();
    const { ws, messages } = await fakeExtension(port);
    const controller = new AbortController();
    const pending = bridge.request(
      "tabs.navigate",
      { tabId: 5 },
      { timeoutMs: 5000, signal: controller.signal },
    );
    const { id } = await messages.next();
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(BridgeError);
    expect(await messages.next()).toMatchObject({
      method: "request.cancel",
      params: { requestId: id },
    });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, result: "late" }));
    await waitForLine(/ debug dropped late response/);
  });

  it("a request with a signal that is aborted already is not sent", async () => {
    const { port, bridge } = await startBridge();
    const { ws, messages } = await fakeExtension(port);
    const controller = new AbortController();
    controller.abort();
    await expect(
      bridge.request("page.read", { tabId: 5 }, { timeoutMs: 5000, signal: controller.signal }),
    ).rejects.toBeInstanceOf(BridgeError);
    // The next message is the pong of this ping, not a request.
    ws.send(JSON.stringify({ jsonrpc: "2.0", method: "ping" }));
    expect(await messages.next()).toMatchObject({ method: "pong" });
  });

  describe("BP-20: the clocks stop during an approval wait", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("stops each pending request on the tab, also one sent during the wait, then continues", async () => {
      const { port, bridge } = await startBridge();
      const { ws, messages } = await fakeExtension(port);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      const first = track(bridge.request("page.read", { tabId: 5 }, { timeoutMs: 1000 }));
      const { id } = await messages.next();
      await vi.advanceTimersByTimeAsync(400);
      await notify(ws, messages, [
        ["approval.waitStarted", { requestId: id, tabId: 5, host: "a.test" }],
      ]);
      const second = track(bridge.request("page.read", { tabId: 5 }, { timeoutMs: 1000 }));
      const other = track(bridge.request("page.read", { tabId: 6 }, { timeoutMs: 1000 }));
      await messages.next();
      await messages.next();
      await vi.advanceTimersByTimeAsync(5000);
      expect(first.settled).toBe(false);
      expect(second.settled).toBe(false);
      expect(other.error).toMatchObject({ code: "TIMEOUT" });
      await notify(ws, messages, [["approval.waitStopped", { requestId: id, tabId: 5 }]]);
      await vi.advanceTimersByTimeAsync(599);
      expect(first.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(first.error).toMatchObject({ code: "TIMEOUT" });
      expect(second.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(400);
      expect(second.error).toMatchObject({ code: "TIMEOUT" });
    });

    it("the clocks continue only after the last wait on the tab stops", async () => {
      const { port, bridge } = await startBridge();
      const { ws, messages } = await fakeExtension(port);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      const request = track(bridge.request("page.read", { tabId: 5 }, { timeoutMs: 1000 }));
      const { id } = await messages.next();
      await notify(ws, messages, [
        ["approval.waitStarted", { requestId: id, tabId: 5, host: "a.test" }],
        ["approval.waitStarted", { requestId: 99, tabId: 5, host: "b.test" }],
        ["approval.waitStopped", { requestId: id, tabId: 5 }],
      ]);
      await vi.advanceTimersByTimeAsync(5000);
      expect(request.settled).toBe(false);
      await notify(ws, messages, [["approval.waitStopped", { requestId: 99, tabId: 5 }]]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(request.error).toMatchObject({ code: "TIMEOUT" });
    });

    it("a tabs.create request stops its clock with the tab of its wait", async () => {
      const { port, bridge } = await startBridge();
      const { ws, messages } = await fakeExtension(port);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      const created = track(bridge.request("tabs.create", { url: "a.test" }, { timeoutMs: 1000 }));
      const { id } = await messages.next();
      await notify(ws, messages, [
        ["approval.waitStarted", { requestId: id, tabId: 7, host: "a.test" }],
      ]);
      await vi.advanceTimersByTimeAsync(5000);
      expect(created.settled).toBe(false);
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, result: "ok" }));
      await vi.waitFor(() => expect(created.settled).toBe(true));
      expect(created.error).toBeUndefined();
    });
  });

  describe("BP-21: progress messages during an approval wait", () => {
    const FAKE = ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] as const;
    const MESSAGE = progressMessage("a.test");
    // The fake extension sends no heartbeat while the fake clock runs for minutes.
    const LONG_IDLE = { idleTimeoutMs: PROGRESS_INTERVAL_MS * 10 };
    const CONFIG = {
      token: { ok: true, token: TOKEN },
      connectGraceMs: 1000,
      dataDir: "/unused",
      imageTier: "standard",
    } as const;

    afterEach(() => {
      vi.useRealTimers();
    });

    it("the message names the host", () => {
      expect(MESSAGE).toBe(
        "Waiting for the user to answer the approval prompt for a.test in Chrome.",
      );
    });

    it("sends the first message when the clock stops, then one each interval, until the wait stops", async () => {
      const { port, bridge } = await startBridge(LONG_IDLE);
      const { ws, messages } = await fakeExtension(port);
      vi.useFakeTimers({ toFake: [...FAKE] });
      const progress = vi.fn();
      const request = track(
        bridge.request("tabs.navigate", { tabId: 5 }, { timeoutMs: 1000, progress }),
      );
      const { id } = await messages.next();
      expect(progress).not.toHaveBeenCalled();
      await notify(ws, messages, [
        ["approval.waitStarted", { requestId: id, tabId: 5, host: "a.test" }],
      ]);
      expect(progress.mock.calls).toEqual([[1, MESSAGE]]);
      await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS - 1);
      expect(progress).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS);
      expect(progress.mock.calls).toEqual([
        [1, MESSAGE],
        [2, MESSAGE],
        [3, MESSAGE],
      ]);
      await notify(ws, messages, [["approval.waitStopped", { requestId: id, tabId: 5 }]]);
      await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS * 3);
      expect(progress).toHaveBeenCalledTimes(3);
      expect(request.error).toMatchObject({ code: "TIMEOUT" });
    });

    it("a request without a progress sender gets no message and its clock still stops", async () => {
      const { port, bridge } = await startBridge(LONG_IDLE);
      const { ws, messages } = await fakeExtension(port);
      vi.useFakeTimers({ toFake: [...FAKE] });
      const request = track(bridge.request("tabs.navigate", { tabId: 5 }, { timeoutMs: 1000 }));
      const { id } = await messages.next();
      await notify(ws, messages, [
        ["approval.waitStarted", { requestId: id, tabId: 5, host: "a.test" }],
      ]);
      await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS * 2);
      expect(request.settled).toBe(false);
    });

    it("a queued request on the tab, also one sent during the wait, gets its own messages", async () => {
      const { port, bridge } = await startBridge(LONG_IDLE);
      const { ws, messages } = await fakeExtension(port);
      vi.useFakeTimers({ toFake: [...FAKE] });
      const waiting = vi.fn();
      const queued = vi.fn();
      const later = vi.fn();
      const other = vi.fn();
      track(bridge.request("tabs.navigate", { tabId: 5 }, { timeoutMs: 1000, progress: waiting }));
      track(bridge.request("page.read", { tabId: 5 }, { timeoutMs: 1000, progress: queued }));
      track(bridge.request("page.read", { tabId: 6 }, { timeoutMs: 60_000_000, progress: other }));
      const { id } = await messages.next();
      await messages.next();
      await messages.next();
      await notify(ws, messages, [
        ["approval.waitStarted", { requestId: id, tabId: 5, host: "a.test" }],
      ]);
      await vi.advanceTimersByTimeAsync(1000);
      track(bridge.request("page.read", { tabId: 5 }, { timeoutMs: 1000, progress: later }));
      await messages.next();
      expect(later.mock.calls).toEqual([[1, MESSAGE]]);
      await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS);
      expect(waiting.mock.calls).toEqual([
        [1, MESSAGE],
        [2, MESSAGE],
      ]);
      expect(queued.mock.calls).toEqual(waiting.mock.calls);
      expect(later.mock.calls).toEqual([
        [1, MESSAGE],
        [2, MESSAGE],
      ]);
      expect(other).not.toHaveBeenCalled();
    });

    it("the messages stop on a response, a cancel, and a socket close", async () => {
      const { port, bridge } = await startBridge(LONG_IDLE);
      const { ws, messages } = await fakeExtension(port);
      vi.useFakeTimers({ toFake: [...FAKE] });
      const answered = vi.fn();
      const cancelled = vi.fn();
      const closed = vi.fn();
      const controller = new AbortController();
      const first = track(
        bridge.request("tabs.navigate", { tabId: 5 }, { timeoutMs: 1000, progress: answered }),
      );
      const second = track(
        bridge.request(
          "page.read",
          { tabId: 5 },
          { timeoutMs: 1000, progress: cancelled, signal: controller.signal },
        ),
      );
      const third = track(
        bridge.request("page.read", { tabId: 5 }, { timeoutMs: 1000, progress: closed }),
      );
      const { id } = await messages.next();
      await messages.next();
      await messages.next();
      await notify(ws, messages, [
        ["approval.waitStarted", { requestId: id, tabId: 5, host: "a.test" }],
      ]);
      // The extension answers a request although its wait has not stopped yet.
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, result: "ok" }));
      controller.abort();
      await vi.waitFor(() => expect(first.settled && second.settled).toBe(true));
      await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS);
      expect(answered).toHaveBeenCalledTimes(1);
      expect(cancelled).toHaveBeenCalledTimes(1);
      expect(closed).toHaveBeenCalledTimes(2);
      ws.close();
      await vi.waitFor(() => expect(third.settled).toBe(true));
      await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS * 2);
      expect(closed).toHaveBeenCalledTimes(2);
    });

    it("progressSender sends notifications/progress with the progressToken, and none without one", async () => {
      const log = createLogger({ level: "error", write: () => {} });
      const notify = vi.fn(() => Promise.resolve());
      const ctx = (meta?: object): ServerContext =>
        ({ mcpReq: { _meta: meta, notify } }) as unknown as ServerContext;
      expect(progressSender(ctx(), { config: CONFIG, log })).toBeUndefined();
      expect(progressSender(ctx({}), { config: CONFIG, log })).toBeUndefined();
      progressSender(ctx({ progressToken: "t1" }), { config: CONFIG, log })?.(2, MESSAGE);
      expect(notify).toHaveBeenCalledWith({
        method: "notifications/progress",
        params: { progressToken: "t1", progress: 2, message: MESSAGE },
      });
    });

    it("dispatch passes the progress sender of the tool call to each bridge request", async () => {
      const progress = vi.fn();
      const request = vi.fn(() => Promise.resolve({ tabs: [] }));
      await dispatch(
        "tabs_context_mcp",
        {},
        {
          signal: new AbortController().signal,
          progress,
          env: {
            config: CONFIG,
            log: createLogger({ level: "error", write: () => {} }),
            bridge: { waitReady: () => Promise.resolve(), request },
          },
        },
      );
      expect(request).toHaveBeenCalledWith(
        "tabs.context",
        expect.anything(),
        expect.objectContaining({ progress }),
      );
    });

    it("the numbers continue after a second wait on the tab", async () => {
      const { port, bridge } = await startBridge(LONG_IDLE);
      const { ws, messages } = await fakeExtension(port);
      vi.useFakeTimers({ toFake: [...FAKE] });
      const progress = vi.fn();
      track(bridge.request("tabs.navigate", { tabId: 5 }, { timeoutMs: 1000, progress }));
      const { id } = await messages.next();
      await notify(ws, messages, [
        ["approval.waitStarted", { requestId: id, tabId: 5, host: "a.test" }],
        ["approval.waitStopped", { requestId: id, tabId: 5 }],
        ["approval.waitStarted", { requestId: id, tabId: 5, host: "b.test" }],
      ]);
      expect(progress.mock.calls).toEqual([
        [1, MESSAGE],
        [2, progressMessage("b.test")],
      ]);
    });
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
    // A logger with no redaction: any token in a bridge log message shows in `lines`.
    const { port, bridge, lines } = await startBridge({}, true);
    await attempt(port, [EXT_PROTOCOL, `lcm-token.${TOKEN}`], { Origin: ORIGIN });
    await attempt(port, [CONTROL_PROTOCOL], { Authorization: `Bearer ${TOKEN}` });
    const wrong = auth(EXT_PROTOCOL, { token: "w".repeat(43) });
    await attempt(port, [EXT_PROTOCOL, wrong.protocol], { Origin: ORIGIN });
    const offered = auth(EXT_PROTOCOL);
    const viaAuth = await connect(port, [EXT_PROTOCOL, offered.protocol], { Origin: ORIGIN });
    viaAuth.close();
    await closed(viaAuth);
    const { ws, messages } = await fakeExtension(port);
    const pending = bridge.request("page.read", { secret: "page content" }, { timeoutMs: 5000 });
    const { id } = await messages.next();
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, result: "page content" }));
    await pending;
    ws.close();
    await closed(ws);
    expect(lines.length).toBeGreaterThan(3);
    const mac = offered.protocol.split(".")[3] as string;
    for (const line of lines) {
      expect(line).not.toContain(TOKEN);
      expect(line).not.toContain(mac);
      expect(line).not.toContain(wrong.protocol.split(".")[3] as string);
      expect(line).not.toContain("lcm-auth");
      expect(line).not.toContain("page content");
    }
    expect(lines.some((line) => line.includes(" warn rejected connection"))).toBe(true);
    expect(lines.some((line) => / debug request page\.read id=1 size=\d+/.test(line))).toBe(true);
  });
});

describe("BridgeServer start", () => {
  it("resolves failed and logs at error when the host cannot be bound", async () => {
    const lines: string[] = [];
    const bridge = new BridgeServer({
      host: "203.0.113.1",
      port: 0,
      token: TOKEN,
      imageTier: "standard",
      serverVersion: "9.9.9",
      sessionLabel: () => "x",
      log: createLogger({ level: "debug", write: (line) => lines.push(line) }),
    });
    const result = await bridge.start();
    expect(result).toMatchObject({ failed: expect.stringContaining("EADDRNOTAVAIL") });
    expect(lines.some((line) => line.includes(" error cannot bind"))).toBe(true);
    await bridge.close();
  });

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
