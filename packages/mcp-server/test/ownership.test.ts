import { createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PROTOCOL_VERSION } from "@local-browser-mcp/shared";
import { WebSocket, WebSocketServer } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { BridgeServer, takeoverReason } from "../src/bridge/BridgeServer.js";
import { Ownership, type OwnershipOptions } from "../src/bridge/ownership.js";
import { createLogger } from "../src/log.js";
import { textResult } from "../src/tools/format.js";
import { handlers } from "../src/tools/handlers.js";
import { dispatch } from "../src/tools/dispatch.js";
import type { ToolHandlers } from "../src/tools/context.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";
const OTHER_TOKEN = "ZbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";
const EXT_PROTOCOL = "local-browser-mcp.v1";
const CONTROL_PROTOCOL = "local-browser-mcp.control.v1";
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
  options: { token?: string } & Partial<OwnershipOptions> = {},
): TestServer {
  const { token = TOKEN, ...rest } = options;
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
    .update(`lbm-client|${role}|${ts}|${nonce}`)
    .digest("base64url");
  return { protocol: `lbm-auth.${ts}.${nonce}.${mac}`, nonce };
}

interface FakeExtension {
  /** Number of completed `hello` exchanges. */
  readonly hellos: number;
  readonly closes: Array<{ code: number; reason: string }>;
  /** Resolves when `hellos` is at least `count`. */
  waitHellos: (count: number, timeoutMs: number) => Promise<void>;
}

/** Connects like the extension and reconnects every 50 ms after any close (4001 included). */
function fakeExtension(port: number): FakeExtension {
  let stopped = false;
  let current: WebSocket | undefined;
  const state = { hellos: 0 };
  const closes: Array<{ code: number; reason: string }> = [];
  const listeners = new Set<() => void>();
  const notify = (): void => listeners.forEach((l) => l());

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
        resolve();
      });
    });

  void (async () => {
    while (!stopped) {
      await once();
      if (!stopped) await new Promise((resolve) => setTimeout(resolve, 50));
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

describe("ownership", () => {
  it("BP-8: B calls a tool, A releases, B owns, the extension reconnects to B", async () => {
    const port = await freePort();
    const a = await startOwner(port, "label-a");
    const b = await startNonOwner(port, "label-b");
    const extension = fakeExtension(port);
    await extension.waitHellos(1, 2000);
    expect(a.bridge.ready).toBe(true);

    await b.ownership.ensure();
    expect(b.ownership.state).toBe("owner");
    expect(a.ownership.state).toBe("nonOwner");
    expect(a.lines.join("")).toMatch(/warn takeover: releasing the bridge to "label-b"/);

    const started = Date.now();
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

  it("BP-9: a port held by a plain HTTP server gives PORT_IN_USE", async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise((resolve) => blocker.close(() => resolve())));
    const port = (blocker.address() as AddressInfo).port;
    const b = await startNonOwner(port, "label-b");
    await expect(b.ownership.ensure()).rejects.toMatchObject({ code: "PORT_IN_USE" });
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
            config: { token: { ok: true, token: TOKEN }, connectGraceMs: 2000, dataDir: "/unused" },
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

  it("a control connection accepts only bridge.release", async () => {
    const port = await freePort();
    await startOwner(port, "label-a");
    const { protocol } = authProtocol(CONTROL_PROTOCOL);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`, [CONTROL_PROTOCOL, protocol]);
    cleanups.push(() => ws.terminate());
    const reply = new Promise<{ error?: { code: number } }>((resolve) =>
      ws.on("message", (data) =>
        resolve(JSON.parse(data.toString()) as { error?: { code: number } }),
      ),
    );
    const closed = new Promise<number>((resolve) => ws.on("close", (code) => resolve(code)));
    ws.on("open", () =>
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "hello", params: HELLO })),
    );
    expect((await reply).error?.code).toBe(-32601);
    expect(await closed).toBe(1000);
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

  it("retries the bind, makes a second release round, then gives PORT_IN_USE", async () => {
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
