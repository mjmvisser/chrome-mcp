import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import {
  parseAuthSubprotocol,
  PROTOCOL_VERSION,
  computeServerProof,
} from "@local-chrome-mcp/shared";
import { WebSocket, WebSocketServer } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import {
  BridgeServer,
  takeoverReason,
  type BridgeServerOptions,
} from "../src/bridge/BridgeServer.js";
import { Ownership, type OwnershipOptions } from "../src/bridge/ownership.js";
import { createLogger } from "../src/log.js";
import { textResult } from "../src/tools/format.js";
import { handlers } from "../src/tools/handlers.js";
import { dispatch } from "../src/tools/dispatch.js";
import type { ToolHandlers } from "../src/tools/context.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";
const OTHER_TOKEN = "ZbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";
const EXT_PROTOCOL = "local-chrome-mcp.v1";
const CONTROL_PROTOCOL = "local-chrome-mcp.control.v1";
const ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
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

/** A free port. Tests never use the default port 18765. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface TestServer {
  bridge: BridgeServer;
  ownership: Ownership;
  lines: string[];
}

function makeServer(
  port: number,
  label: string,
  options: {
    token?: string;
    bridgeOptions?: Partial<BridgeServerOptions>;
  } & Partial<OwnershipOptions> = {},
): TestServer {
  const { token = TOKEN, bridgeOptions, ...rest } = options;
  const lines: string[] = [];
  const log = createLogger({ level: "debug", secret: () => token, write: (l) => lines.push(l) });
  const bridge = new BridgeServer({
    host: "127.0.0.1",
    port,
    token,
    imageTier: "standard",
    serverVersion: "9.9.9",
    sessionLabel: () => label,
    log,
    ...bridgeOptions,
  });
  const ownership = new Ownership({
    bridge,
    host: "127.0.0.1",
    port,
    token,
    sessionLabel: () => label,
    log,
    ...rest,
  });
  cleanups.push(() => bridge.close());
  return { bridge, ownership, lines };
}

function authProtocol(role: string, token = TOKEN): { protocol: string; nonce: string } {
  const ts = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(16).toString("base64url");
  const mac = createHmac("sha256", token)
    .update(`lcm-client|${role}|${ts}|${nonce}`)
    .digest("base64url");
  return { protocol: `lcm-auth.${ts}.${nonce}.${mac}`, nonce };
}

interface FakeExtension {
  /** Number of completed `hello` exchanges. */
  readonly hellos: number;
  readonly closes: Array<{ code: number; reason: string }>;
  /** Resolves when `hellos` is at least `count`. */
  waitHellos: (count: number, timeoutMs: number) => Promise<void>;
}

/** Connects like the extension. It reconnects 250 ms after a 4001 and 50 ms after other closes. */
function fakeExtension(port: number): FakeExtension {
  let stopped = false;
  let current: WebSocket | undefined;
  const state = { hellos: 0 };
  const closes: Array<{ code: number; reason: string }> = [];
  const listeners = new Set<() => void>();
  const notify = (): void => listeners.forEach((l) => l());

  let lastCode = 0;
  const once = (): Promise<void> =>
    new Promise((resolve) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${port}/`,
        [EXT_PROTOCOL, authProtocol(EXT_PROTOCOL).protocol],
        { headers: { Origin: ORIGIN } },
      );
      current = ws;
      ws.on("error", () => resolve());
      ws.on("unexpected-response", (_req, res) => {
        res.resume();
        resolve();
      });
      ws.on("open", () =>
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: HELLO })),
      );
      ws.on("message", (data) => {
        const message = JSON.parse(data.toString()) as { id?: number; result?: unknown };
        if (message.id === 1 && message.result) {
          state.hellos++;
          notify();
        }
      });
      ws.on("close", (code, reason) => {
        closes.push({ code, reason: reason.toString() });
        lastCode = code;
        resolve();
      });
    });

  void (async () => {
    while (!stopped) {
      await once();
      if (!stopped)
        await new Promise((resolve) => setTimeout(resolve, lastCode === 4001 ? 250 : 50));
    }
  })();
  cleanups.push(() => {
    stopped = true;
    current?.terminate();
  });

  return {
    get hellos() {
      return state.hellos;
    },
    closes,
    waitHellos: (count, timeoutMs) =>
      new Promise((resolve, reject) => {
        if (state.hellos >= count) return resolve();
        const timer = setTimeout(() => {
          listeners.delete(check);
          reject(new Error(`no hello number ${count} within ${timeoutMs} ms`));
        }, timeoutMs);
        const check = (): void => {
          if (state.hellos < count) return;
          clearTimeout(timer);
          listeners.delete(check);
          resolve();
        };
        listeners.add(check);
      }),
  };
}

/** Starts a server, binds it as owner, and checks the result. */
async function startOwner(port: number, label: string, options = {}): Promise<TestServer> {
  const server = makeServer(port, label, options);
  expect(await server.ownership.start()).toBe("listening");
  expect(server.ownership.state).toBe("owner");
  return server;
}

async function startNonOwner(port: number, label: string, options = {}): Promise<TestServer> {
  const server = makeServer(port, label, options);
  expect(await server.ownership.start()).toBe("in-use");
  expect(server.ownership.state).toBe("nonOwner");
  return server;
}

/** A listener with no bridge. `onUpgrade` gets the raw socket of each upgrade request. */
async function rawHolder(onUpgrade: (socket: Duplex) => void): Promise<number> {
  const server = createServer((_req, res) => {
    res.statusCode = 404;
    res.end();
  });
  server.on("upgrade", (_req, socket) => onUpgrade(socket));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  return (server.address() as AddressInfo).port;
}

/** A WebSocket holder of the control role. `onConnection` decides what it does. */
async function wsHolder(
  onConnection: (ws: WebSocket, nonce: string) => void,
): Promise<{ port: number; connections: () => number }> {
  const holder = new WebSocketServer({
    host: "127.0.0.1",
    port: 0,
    handleProtocols: () => CONTROL_PROTOCOL,
  });
  await new Promise<void>((resolve) => holder.on("listening", resolve));
  cleanups.push(() => new Promise((resolve) => holder.close(() => resolve())));
  let connections = 0;
  holder.on("connection", (ws, req) => {
    connections++;
    const offers = String(req.headers["sec-websocket-protocol"]).split(/,\s*/);
    const auth = offers.map((o) => parseAuthSubprotocol(o)).find((a) => a !== undefined);
    onConnection(ws, auth?.nonce ?? "");
  });
  return { port: (holder.address() as AddressInfo).port, connections: () => connections };
}

/**
 * A bridge whose startup bind says in-use and whose later binds succeed. It stands for a
 * server that gets the port once the holder has released it.
 */
function bindsAfterStartup(): Pick<BridgeServer, "start" | "listening" | "markNonceUsed"> {
  let binds = 0;
  let listening = false;
  return {
    get listening() {
      return listening;
    },
    start: () => {
      binds++;
      if (binds === 1) return Promise.resolve("in-use" as const);
      listening = true;
      return Promise.resolve("listening" as const);
    },
    markNonceUsed: () => undefined,
  };
}

function ownershipFor(
  port: number,
  bridge: OwnershipOptions["bridge"],
  options: Partial<OwnershipOptions> = {},
): { ownership: Ownership; lines: string[] } {
  const lines: string[] = [];
  const ownership = new Ownership({
    bridge,
    host: "127.0.0.1",
    port,
    token: TOKEN,
    sessionLabel: () => "label-b",
    log: createLogger({ level: "debug", write: (l) => lines.push(l) }),
    bindWindowMs: 200,
    bindRetryMs: 20,
    ...options,
  });
  return { ownership, lines };
}

/** A raw control connection with a fresh auth proof. */
function controlSocket(port: number): { ws: WebSocket; protocol: string } {
  const { protocol } = authProtocol(CONTROL_PROTOCOL);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, [CONTROL_PROTOCOL, protocol]);
  cleanups.push(() => ws.terminate());
  return { ws, protocol };
}

function nextMessage(ws: WebSocket): Promise<{ error?: { code: number } }> {
  return new Promise((resolve) =>
    ws.once("message", (data) =>
      resolve(JSON.parse(data.toString()) as { error?: { code: number } }),
    ),
  );
}

function closeOf(ws: WebSocket): Promise<number> {
  return new Promise((resolve) => ws.once("close", (code) => resolve(code)));
}

function release(requesterLabel: unknown, extra: object = {}): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "bridge.release",
    params: { requesterLabel, ...extra },
  });
}

describe("takeoverReason", () => {
  it("keeps a short label whole", () => {
    expect(takeoverReason("a b")).toBe('{"newOwner":"a b"}');
  });

  it("cuts a long label at 123 bytes and keeps valid JSON", () => {
    for (const label of ["x".repeat(300), "é".repeat(300), "😀".repeat(100), '"\\'.repeat(100)]) {
      const reason = takeoverReason(label);
      expect(Buffer.byteLength(reason)).toBeLessThanOrEqual(123);
      const parsed = JSON.parse(reason) as { newOwner: string };
      expect(label.startsWith(parsed.newOwner)).toBe(true);
      expect(parsed.newOwner.length).toBeGreaterThan(20);
      // No cut inside a code point.
      expect(Buffer.from(parsed.newOwner).toString("utf8")).toBe(parsed.newOwner);
    }
  });
});

describe("takeoverReason with long input", () => {
  it("is linear: 10 000 characters finish fast and give valid JSON of at most 123 bytes", () => {
    for (const label of ["x".repeat(10_000), "\u0001".repeat(10_000), '"'.repeat(10_000)]) {
      const started = performance.now();
      const reason = takeoverReason(label);
      expect(performance.now() - started).toBeLessThan(50);
      expect(Buffer.byteLength(reason)).toBeLessThanOrEqual(123);
      const parsed = JSON.parse(reason) as { newOwner: string };
      expect(label.startsWith(parsed.newOwner)).toBe(true);
      expect(parsed.newOwner.length).toBeGreaterThan(15);
    }
  });
});

describe("ownership", () => {
  it("BP-8: B calls a tool, A releases, B owns, the extension reconnects to B", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const b = await startNonOwner(port, "label-b");
    const extension = fakeExtension(port);
    await extension.waitHellos(1, 2000);
    expect(a.bridge.ready).toBe(true);

    // The budget counts the bind retries too.
    const started = Date.now();
    await b.ownership.ensure();
    expect(b.ownership.state).toBe("owner");
    expect(a.ownership.state).toBe("nonOwner");
    expect(a.lines.join("")).toMatch(/warn takeover: releasing the bridge to "label-b"/);

    await extension.waitHellos(2, 1500);
    expect(Date.now() - started).toBeLessThan(1500);
    await b.bridge.waitReady(1500);
    expect(extension.closes[0]?.code).toBe(4001);
    expect(JSON.parse(extension.closes[0]?.reason ?? "")).toEqual({ newOwner: "label-b" });
    expect(extension.hellos).toBe(2);
  });

  it("ensure on an owner does nothing", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    await a.ownership.ensure();
    expect(a.ownership.state).toBe("owner");
    expect(a.lines.join("")).not.toMatch(/takeover/);
  });

  it("BP-9: a holder that answers HTTP 404 gives PORT_IN_USE at once", async () => {
    const port = await rawHolder((socket) =>
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n"),
    );
    const b = await startNonOwner(port, "label-b");
    const started = Date.now();
    await expect(b.ownership.ensure()).rejects.toMatchObject({ code: "PORT_IN_USE" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(b.lines.join("")).toMatch(/release request: HTTP 404/);
    expect(b.ownership.state).toBe("nonOwner");
  });

  it("BP-9: a silent holder gives PORT_IN_USE through the release timeout", async () => {
    // A bare HTTP server never answers an upgrade request.
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise((resolve) => {
          blocker.closeAllConnections();
          blocker.close(() => resolve());
        }),
    );
    const port = (blocker.address() as AddressInfo).port;
    const b = await startNonOwner(port, "label-b", { releaseTimeoutMs: 200 });
    const started = Date.now();
    await expect(b.ownership.ensure()).rejects.toMatchObject({ code: "PORT_IN_USE" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(190);
    expect(b.lines.join("")).toMatch(/release request: timed out/);
    expect(b.ownership.state).toBe("nonOwner");
  });

  it("BP-12: a 300-byte label gives a close reason of at most 123 bytes", async () => {
    const port = await freePort();
    await startOwner(port, "label-a");
    const label = "é".repeat(150);
    expect(Buffer.byteLength(label)).toBe(300);
    const b = await startNonOwner(port, label);
    const extension = fakeExtension(port);
    await extension.waitHellos(1, 2000);
    await b.ownership.ensure();
    await extension.waitHellos(2, 1500);
    const reason = extension.closes[0]?.reason ?? "";
    expect(extension.closes[0]?.code).toBe(4001);
    expect(Buffer.byteLength(reason)).toBeLessThanOrEqual(123);
    const parsed = JSON.parse(reason) as { newOwner: string };
    expect(label.startsWith(parsed.newOwner)).toBe(true);
  });

  it("BP-13: three servers, two calls at the same moment, neither gets PORT_IN_USE", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const b = await startNonOwner(port, "label-b");
    const c = await startNonOwner(port, "label-c");
    expect(a.bridge.listening).toBe(true);
    const extension = fakeExtension(port);
    await extension.waitHellos(1, 2000);
    const handled: ToolHandlers = {
      ...handlers,
      tabs_context_mcp: () => textResult("handled"),
    };
    const call = (server: TestServer) =>
      dispatch(
        "tabs_context_mcp",
        {},
        {
          depth: 0,
          signal: new AbortController().signal,
          env: {
            config: {
              token: { ok: true, token: TOKEN },
              connectGraceMs: 2000,
              dataDir: "/unused",
              imageTier: "standard",
            },
            log: createLogger({ level: "error", write: () => {} }),
            bridge: server.bridge,
            ownership: server.ownership,
          },
        },
        handled,
      );
    const results = await Promise.all([call(b), call(c)]);
    for (const result of results) {
      const text = (result.content[0] as { text: string }).text;
      expect(text).not.toMatch(/^PORT_IN_USE/);
      expect(text).toMatch(/^(handled|BRIDGE_TAKEN_OVER: )/);
    }
    // One server holds the port at the end.
    expect([a, b, c].filter((s) => s.bridge.listening)).toHaveLength(1);
  }, 15_000);

  it("BP-14: a server with another token gets TOKEN_MISMATCH, A keeps the extension", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const extension = fakeExtension(port);
    await extension.waitHellos(1, 2000);
    const b = await startNonOwner(port, "label-b", { token: OTHER_TOKEN });
    await expect(b.ownership.ensure()).rejects.toMatchObject({ code: "TOKEN_MISMATCH" });
    expect(a.ownership.state).toBe("owner");
    expect(a.bridge.ready).toBe(true);
    expect(extension.closes).toHaveLength(0);
  });

  it("rejects the in-flight request of A with BRIDGE_TAKEN_OVER", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const b = await startNonOwner(port, "label-b");
    const extension = fakeExtension(port);
    await extension.waitHellos(1, 2000);
    const inFlight = a.bridge.request("tabs_context", {}, { timeoutMs: 10_000 });
    const outcome = inFlight.catch((error: unknown) => error);
    await b.ownership.ensure();
    expect(await outcome).toMatchObject({ code: "BRIDGE_TAKEN_OVER" });
  });

  it("A takes the bridge back with its next tool call", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const b = await startNonOwner(port, "label-b");
    const extension = fakeExtension(port);
    await extension.waitHellos(1, 2000);
    await b.ownership.ensure();
    await extension.waitHellos(2, 1500);
    await a.ownership.ensure();
    expect(a.ownership.state).toBe("owner");
    expect(b.ownership.state).toBe("nonOwner");
    await extension.waitHellos(3, 1500);
    await a.bridge.waitReady(1500);
    expect(b.lines.join("")).toMatch(/warn takeover: releasing the bridge to "label-a"/);
  });

  it("concurrent ensure calls share one acquiring state and one control connection", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const b = await startNonOwner(port, "label-b");
    const first = b.ownership.ensure();
    expect(b.ownership.state).toBe("acquiring");
    await Promise.all([first, b.ownership.ensure(), b.ownership.ensure()]);
    expect(b.ownership.state).toBe("owner");
    const releases = a.lines.filter((line) => line.includes("takeover: releasing"));
    expect(releases).toHaveLength(1);
  });

  it("does not trust a holder that returns a wrong serverProof", async () => {
    const holder = new WebSocketServer({
      host: "127.0.0.1",
      port: 0,
      handleProtocols: () => CONTROL_PROTOCOL,
    });
    await new Promise<void>((resolve) => holder.on("listening", resolve));
    cleanups.push(() => new Promise((resolve) => holder.close(() => resolve())));
    const port = (holder.address() as AddressInfo).port;
    let released = 0;
    holder.on("connection", (ws) =>
      ws.on("message", (data) => {
        released++;
        const { id } = JSON.parse(data.toString()) as { id: number };
        ws.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: { released: true, previousLabel: "fake", serverProof: "x".repeat(43) },
          }),
        );
      }),
    );
    const b = await startNonOwner(port, "label-b");
    await expect(b.ownership.ensure()).rejects.toMatchObject({ code: "PORT_IN_USE" });
    expect(released).toBe(1);
    expect(b.ownership.state).toBe("nonOwner");
  });

  it("retries the bind in two rounds, then gives PORT_IN_USE", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    // A bridge whose port another process always wins: every bind says in-use.
    let binds = 0;
    const lost = {
      listening: false,
      start: () => {
        binds++;
        return Promise.resolve("in-use" as const);
      },
      markNonceUsed: () => undefined,
    };
    const lines: string[] = [];
    const ownership = new Ownership({
      bridge: lost,
      host: "127.0.0.1",
      port,
      token: TOKEN,
      sessionLabel: () => "label-b",
      log: createLogger({ level: "debug", write: (l) => lines.push(l) }),
      bindWindowMs: 300,
      bindRetryMs: 20,
    });
    expect(await ownership.start()).toBe("in-use");
    await expect(ownership.ensure()).rejects.toMatchObject({ code: "PORT_IN_USE" });
    expect(a.bridge.listening).toBe(false);
    // The initial bind, then retries in two rounds of 300 ms at 20 ms.
    expect(binds).toBeGreaterThan(10);
    expect(lines.filter((l) => l.includes("lost the race"))).toHaveLength(2);
    expect(ownership.state).toBe("nonOwner");
  });

  it("connect refused goes straight to the bind retries", async () => {
    const port = await freePort();
    const holder = await startOwner(port, "label-holder");
    const c = await startNonOwner(port, "label-c");
    await holder.bridge.close();
    // The port is free now, so the control connect is refused.
    await c.ownership.ensure();
    expect(c.ownership.state).toBe("owner");
    expect(c.lines.join("")).not.toMatch(/release request/);
  });
});

describe("D-043 release outcomes", () => {
  const reply503 = "HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n";
  const reply426 = "HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\n\r\n";
  const reply500 = "HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n";
  const reply401 = "HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n";

  it.each([
    ["HTTP 503", (socket: Duplex) => socket.end(reply503)],
    ["HTTP 426", (socket: Duplex) => socket.end(reply426)],
    ["a reset during the upgrade", (socket: Duplex) => socket.destroy()],
  ])("%s goes to the bind retries", async (_name, onUpgrade) => {
    const port = await rawHolder(onUpgrade);
    const bridge = bindsAfterStartup();
    const { ownership } = ownershipFor(port, bridge);
    expect(await ownership.start()).toBe("in-use");
    await ownership.ensure();
    expect(bridge.listening).toBe(true);
  });

  it("a close 1000 with no reply goes to the bind retries", async () => {
    const { port } = await wsHolder((ws) => ws.close(1000));
    const bridge = bindsAfterStartup();
    const { ownership } = ownershipFor(port, bridge);
    await ownership.start();
    await ownership.ensure();
    expect(bridge.listening).toBe(true);
  });

  it("HTTP 401 gives TOKEN_MISMATCH", async () => {
    const port = await rawHolder((socket) => socket.end(reply401));
    const { ownership } = ownershipFor(port, bindsAfterStartup());
    await ownership.start();
    await expect(ownership.ensure()).rejects.toMatchObject({ code: "TOKEN_MISMATCH" });
  });

  it("another HTTP code gives PORT_IN_USE", async () => {
    const port = await rawHolder((socket) => socket.end(reply500));
    const bridge = bindsAfterStartup();
    const { ownership } = ownershipFor(port, bridge);
    await ownership.start();
    await expect(ownership.ensure()).rejects.toMatchObject({ code: "PORT_IN_USE" });
    expect(bridge.listening).toBe(false);
  });

  it("a close with another code and no reply gives PORT_IN_USE", async () => {
    const { port } = await wsHolder((ws) => ws.close(1011));
    const bridge = bindsAfterStartup();
    const { ownership } = ownershipFor(port, bridge);
    await ownership.start();
    await expect(ownership.ensure()).rejects.toMatchObject({ code: "PORT_IN_USE" });
    expect(bridge.listening).toBe(false);
  });

  it("a handshake held in verifyClient while another request releases gets refused, not PORT_IN_USE", async () => {
    const port = await freePort();
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let entered!: () => void;
    const held = new Promise<void>((resolve) => (entered = resolve));
    let calls = 0;
    const verifyHook = async (): Promise<void> => {
      calls++;
      if (calls > 1) return;
      entered();
      await gate;
    };
    const fast = { bindWindowMs: 300, bindRetryMs: 20 };
    const a = await startOwner(port, "label-a", { bridgeOptions: { verifyHook } });
    const b = await startNonOwner(port, "label-b", fast);
    const c = await startNonOwner(port, "label-c", fast);
    // The handshake of c waits inside the verifyClient of a. The request of b passes.
    const second = c.ownership.ensure();
    await held;
    await b.ownership.ensure();
    expect(a.bridge.listening).toBe(false);
    // Now the held handshake ends on a closed listener: HTTP 503 from `ws`.
    open();
    await second;
    expect(c.bridge.listening).toBe(true);
  }, 15_000);

  it("BP-13: two ensure calls within a few ms never give PORT_IN_USE (5 rounds)", async () => {
    for (let round = 0; round < 5; round++) {
      const port = await freePort();
      const a = await startOwner(port, "label-a");
      const fast = { bindWindowMs: 300, bindRetryMs: 20 };
      const b = await startNonOwner(port, "label-b", fast);
      const c = await startNonOwner(port, "label-c", fast);
      const first = b.ownership.ensure();
      await new Promise((resolve) => setTimeout(resolve, round));
      const second = c.ownership.ensure();
      const results = await Promise.allSettled([first, second]);
      for (const result of results) {
        if (result.status === "rejected") {
          expect((result.reason as { code?: string }).code).not.toBe("PORT_IN_USE");
        }
      }
      expect([a, b, c].filter((s) => s.bridge.listening)).toHaveLength(1);
      await Promise.all([a, b, c].map((s) => s.bridge.close()));
    }
  }, 30_000);
});

describe("control connections", () => {
  it("the requester fails on a reply larger than 4096 bytes", async () => {
    // A valid reply with a 10 KB label. Without a payload limit it counts as released.
    const { port } = await wsHolder((ws, nonce) =>
      ws.on("message", (data) => {
        const { id } = JSON.parse(data.toString()) as { id: number };
        void computeServerProof(TOKEN, nonce).then((serverProof) =>
          ws.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id,
              result: { released: true, previousLabel: "x".repeat(10_000), serverProof },
            }),
          ),
        );
      }),
    );
    const bridge = bindsAfterStartup();
    const { ownership } = ownershipFor(port, bridge);
    await ownership.start();
    await expect(ownership.ensure()).rejects.toMatchObject({ code: "PORT_IN_USE" });
    expect(bridge.listening).toBe(false);
  });

  it("the server closes a control connection whose first message exceeds 4096 bytes", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const { ws } = controlSocket(port);
    const closed = closeOf(ws);
    ws.on("open", () => ws.send(release("label-b", { pad: "x".repeat(5000) })));
    expect(await closed).toBe(1009);
    expect(a.bridge.listening).toBe(true);
    expect(a.lines.join("")).not.toMatch(/takeover/);
  });

  it("a 257-character requesterLabel gives -32602 and the server stays the owner", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const { ws } = controlSocket(port);
    const reply = nextMessage(ws);
    ws.on("open", () => ws.send(release("x".repeat(257))));
    expect((await reply).error?.code).toBe(-32602);
    expect(a.bridge.listening).toBe(true);
    expect(a.ownership.state).toBe("owner");
  });

  it("the holder cuts a 200-character requesterLabel to 100 bytes before it logs it", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const { ws } = controlSocket(port);
    const reply = nextMessage(ws);
    ws.on("open", () => ws.send(release("y".repeat(200))));
    await reply;
    expect(a.lines.join("")).toMatch(/releasing the bridge to "y{100}"/);
  });

  it("invalid params give -32602 and the listener stays bound", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const { ws } = controlSocket(port);
    const reply = nextMessage(ws);
    ws.on("open", () => ws.send(release(42)));
    expect((await reply).error?.code).toBe(-32602);
    expect(a.bridge.listening).toBe(true);
  });

  it("closes an authenticated control socket that sends nothing", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a", { bridgeOptions: { controlIdleMs: 150 } });
    const { ws } = controlSocket(port);
    const started = Date.now();
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));
    await closeOf(ws);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(a.bridge.listening).toBe(true);
  });

  it("a recorded control proof of the requester gets 401 on the new owner", async () => {
    const port = await freePort();
    let recorded = "";
    const a = await startOwner(port, "label-a", {
      bridgeOptions: {
        verifyHook: (req: IncomingMessage) => {
          recorded = String(req.headers["sec-websocket-protocol"]);
        },
      },
    });
    const b = await startNonOwner(port, "label-b");
    await b.ownership.ensure();
    expect(a.bridge.listening).toBe(false);
    expect(recorded).toMatch(/lcm-auth\./);
    const status = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/`, recorded.split(/,\s*/));
      cleanups.push(() => ws.terminate());
      ws.once("open", () => resolve(101));
      ws.once("unexpected-response", (_req, res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      ws.once("error", reject);
    });
    expect(status).toBe(401);
  });
});

describe("state after a release", () => {
  it("request() rejects with BRIDGE_TAKEN_OVER, not NOT_CONNECTED", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const b = await startNonOwner(port, "label-b");
    await b.ownership.ensure();
    await expect(a.bridge.request("tabs_context", {}, { timeoutMs: 1000 })).rejects.toMatchObject({
      code: "BRIDGE_TAKEN_OVER",
    });
  });

  it("a release clears the protocol mismatch flag", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const b = await startNonOwner(port, "label-b");
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/`,
      [EXT_PROTOCOL, authProtocol(EXT_PROTOCOL).protocol],
      { headers: { Origin: ORIGIN } },
    );
    cleanups.push(() => ws.terminate());
    const closed = closeOf(ws);
    ws.on("open", () =>
      ws.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "hello",
          params: { ...HELLO, protocolVersion: 2 },
        }),
      ),
    );
    expect(await closed).toBe(4002);
    await expect(a.bridge.waitReady(100)).rejects.toMatchObject({ code: "PROTOCOL_MISMATCH" });
    await b.ownership.ensure();
    await expect(a.bridge.waitReady(100)).rejects.toMatchObject({ code: "BRIDGE_TAKEN_OVER" });
    // A takes the port back. The old mismatch must not return.
    await a.ownership.ensure();
    await expect(a.bridge.waitReady(100)).rejects.toMatchObject({ code: "NOT_CONNECTED" });
  });

  it("a tool call that waits for the extension rejects with BRIDGE_TAKEN_OVER at once", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const b = await startNonOwner(port, "label-b");
    const call = dispatch(
      "tabs_context_mcp",
      {},
      {
        depth: 0,
        signal: new AbortController().signal,
        env: {
          config: {
            token: { ok: true, token: TOKEN },
            connectGraceMs: 5000,
            dataDir: "/unused",
            imageTier: "standard",
          },
          log: createLogger({ level: "error", write: () => {} }),
          bridge: a.bridge,
          ownership: a.ownership,
        },
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    const started = Date.now();
    await b.ownership.ensure();
    const result = await call;
    expect(Date.now() - started).toBeLessThan(500);
    expect((result.content[0] as { text: string }).text).toMatch(/^BRIDGE_TAKEN_OVER: /);
  });

  it("logs owner -> nonOwner once, on the next ensure, and the requester logs at warn", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const b = await startNonOwner(port, "label-b");
    await b.ownership.ensure();
    expect(b.lines.join("")).toMatch(/warn took over the bridge/);
    expect(a.lines.join("")).not.toMatch(/owner -> nonOwner/);
    await a.ownership.ensure();
    const transitions = a.lines.filter((line) => line.includes("owner -> nonOwner"));
    expect(transitions).toHaveLength(1);
    expect(a.lines.join("")).not.toMatch(/\(released\)/);
  });
});

describe("shutdown during an ownership attempt", () => {
  it("close() in the bind retries leaves the port unbound", async () => {
    // A holder that answers 503 keeps the requester in the bind retries.
    const holderPort = await freePort();
    const holder = createServer();
    holder.on("upgrade", (_req, socket) =>
      socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n"),
    );
    await new Promise<void>((resolve) => holder.listen(holderPort, "127.0.0.1", resolve));
    let holderOpen = true;
    const closeHolder = (): Promise<void> =>
      holderOpen
        ? new Promise((resolve) => {
            holderOpen = false;
            holder.closeAllConnections();
            holder.close(() => resolve());
          })
        : Promise.resolve();
    cleanups.push(closeHolder);
    const b = await startNonOwner(holderPort, "label-b", { bindWindowMs: 3000, bindRetryMs: 20 });
    const attempt = b.ownership.ensure().catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await b.bridge.close();
    await closeHolder();
    expect(await attempt).toMatchObject({ code: "INTERNAL" });
    expect(b.bridge.listening).toBe(false);
    const probe = createServer();
    await new Promise<void>((resolve, reject) => {
      probe.once("error", reject);
      probe.listen(holderPort, "127.0.0.1", resolve);
    });
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    expect(await b.bridge.start()).toEqual({ failed: "shutting down" });
  });
});
