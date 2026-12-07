import { createHmac } from "node:crypto";
import { setImmediate as realTick } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BACKOFF_DELAYS_MS,
  CANNOT_CONNECT_TEXT,
  connectNow,
  connectUnlessReplaced,
  CONNECT_DEADLINE_MS,
  ensureKeepAlive,
  FAST_RECONNECT_INTERVAL_MS,
  FAST_RECONNECT_WINDOW_MS,
  parseNewOwner,
  PROTOCOL_MISMATCH_TEXT,
  reconnectNow,
  REPLACED_TEXT,
  getConnectionState,
  handleAlarm,
  handleSettingsChange,
  KEEPALIVE_ALARM,
  resetConnectionForTests,
  sendNotification,
  setCancelHandler,
  setRequestHandler,
} from "../src/connection.js";
import { RouterError } from "../src/router.js";
import { DEFAULT_SETTINGS, handleStorageChanged } from "../src/settings.js";

class FakeWebSocket {
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.OPEN;
  readonly sent: Record<string, unknown>[] = [];
  closed = false;
  closeCode: number | undefined;
  private listeners = new Map<string, ((ev: unknown) => void)[]>();
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeWebSocket.instances.push(this);
  }
  addEventListener(type: string, fn: (ev: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(code?: number): void {
    this.closed = true;
    this.closeCode = code;
  }
  emit(type: string, ev: unknown = {}): void {
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
  open(): void {
    this.emit("open");
  }
  /** The nonce in the offered auth subprotocol. */
  get nonce(): string {
    return this.protocols.find((p) => p.startsWith("lcm-auth."))!.split(".")[2]!;
  }
  /** A hello result with the proof of a server that knows the token. */
  receiveHello(label?: string): void {
    this.receive(helloResult(proofFor(this.nonce), label));
  }
  receive(msg: unknown): void {
    this.emit("message", { data: JSON.stringify(msg) });
  }
  serverClose(code: number): void {
    this.emit("close", { code });
  }
}

function area(): { data: Record<string, unknown> } & Record<string, unknown> {
  const data: Record<string, unknown> = {};
  return {
    data,
    get: vi.fn((key: string) => Promise.resolve(key in data ? { [key]: data[key] } : {})),
    set: vi.fn((items: Record<string, unknown>) => {
      Object.assign(data, items);
      return Promise.resolve();
    }),
    remove: vi.fn((key: string) => {
      delete data[key];
      return Promise.resolve();
    }),
  };
}

let local: ReturnType<typeof area>;
let session: ReturnType<typeof area>;
let badge: { text: string; title: string; color: string };
let alarms: Map<string, { name: string; periodInMinutes?: number }>;

function installChrome(): void {
  local = area();
  session = area();
  badge = { text: "", title: "", color: "" };
  alarms = new Map();
  vi.stubGlobal("chrome", {
    storage: { local, session },
    alarms: {
      get: vi.fn((name: string) => Promise.resolve(alarms.get(name))),
      create: vi.fn((name: string, info: { periodInMinutes?: number }) => {
        alarms.set(name, { name, ...info });
        return Promise.resolve();
      }),
    },
    action: {
      setBadgeText: vi.fn(({ text }: { text: string }) => {
        badge.text = text;
        return Promise.resolve();
      }),
      setBadgeBackgroundColor: vi.fn(({ color }: { color: string }) => {
        badge.color = color;
        return Promise.resolve();
      }),
      setTitle: vi.fn(({ title }: { title: string }) => {
        badge.title = title;
        return Promise.resolve();
      }),
    },
    runtime: {
      getManifest: () => ({ version: "0.1.0" }),
      getPlatformInfo: () => Promise.resolve({ os: "mac" }),
    },
  });
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 Chrome/131.0.6778.86 Safari/537.36" });
  vi.stubGlobal("WebSocket", FakeWebSocket);
}

const token = "t".repeat(43);

function setSettings(patch: Record<string, unknown>): void {
  local.data["settings"] = { ...DEFAULT_SETTINGS, token, ...patch };
}

/** Computed with node:crypto, independent of the WebCrypto code under test. */
const proofFor = (nonce: string): string =>
  createHmac("sha256", token).update(`lcm-server|${nonce}`).digest("base64url");

const helloResult = (serverProof: string | undefined, label = "claude-code chrome-mcp#1") => ({
  jsonrpc: "2.0",
  id: 1,
  result: {
    protocolVersion: 1,
    serverVersion: "0.1.0",
    sessionLabel: label,
    sessionId: "S".repeat(22),
    imageTier: "high",
    ...(serverProof === undefined ? {} : { serverProof }),
  },
});

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
}

/** WebCrypto promises that started and may still run on the thread pool. */
let cryptoWork: Promise<unknown>[] = [];

function trackCrypto(): void {
  for (const name of ["importKey", "sign"] as const) {
    const real = crypto.subtle[name].bind(crypto.subtle) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    vi.spyOn(crypto.subtle, name).mockImplementation(((...args: unknown[]) => {
      const work = real(...args);
      cryptoWork.push(work.catch(() => undefined));
      return work;
    }) as never);
  }
}

/** Flush fake timers and wait for the WebCrypto calls that the code under test started. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(0);
    await realTick();
    if (cryptoWork.length === 0) {
      if (i >= 2) return;
      continue;
    }
    const work = cryptoWork;
    cryptoWork = [];
    await Promise.all(work);
  }
}

async function connectFully(label?: string): Promise<FakeWebSocket> {
  await connectNow();
  const ws = FakeWebSocket.instances.at(-1)!;
  ws.open();
  await flush();
  ws.receiveHello(label);
  await flush();
  return ws;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5); // jitter factor 1.0
  FakeWebSocket.instances = [];
  cryptoWork = [];
  resetConnectionForTests();
  installChrome();
  trackCrypto();
});

afterEach(() => {
  resetConnectionForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("connection", () => {
  it("BP-11: offers the role first, then lcm-auth with a valid mac and no raw token", async () => {
    setSettings({ port: 19000 });
    await connectNow();
    const ws = FakeWebSocket.instances[0]!;
    expect(ws.url).toBe("ws://127.0.0.1:19000/");
    expect(ws.protocols).toHaveLength(2);
    expect(ws.protocols[0]).toBe("local-chrome-mcp.v1");
    const [prefix, ts, nonce, mac] = ws.protocols[1]!.split(".");
    expect(prefix).toBe("lcm-auth");
    expect(Math.abs(Number(ts) - Date.now() / 1000)).toBeLessThan(5);
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(mac).toBe(
      createHmac("sha256", token)
        .update(`lcm-client|local-chrome-mcp.v1|${ts}|${nonce}`)
        .digest("base64url"),
    );
    expect(ws.protocols.join(",")).not.toContain(token);
    await handleSettingsChange({ port: 19000, token }, { port: 19001, token });
    expect(FakeWebSocket.instances[1]!.nonce).not.toBe(nonce);
  });

  it("sends hello on open, then shows connected, ON, tooltip, and stores imageTier", async () => {
    setSettings({});
    await connectNow();
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    await flush();
    expect(getConnectionState().state).toBe("handshaking");
    expect(ws.sent).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        method: "hello",
        params: {
          protocolVersion: 1,
          extensionVersion: "0.1.0",
          chromeVersion: "131.0.6778.86",
          platform: "mac",
        },
      },
    ]);
    ws.receiveHello();
    await flush();
    expect(getConnectionState().state).toBe("connected");
    expect(badge.text).toBe("ON");
    expect(badge.color).toBe("#1a7f37");
    expect(badge.title).toBe("Connected to claude-code chrome-mcp#1 on port 18765");
    expect(session.data["imageTier"]).toBe("high");
    expect(session.data["approvals"]).toEqual({
      sessionId: "S".repeat(22),
      allowOnce: [],
      denied: [],
    });
    expect(session.data["connection"]).toEqual({
      state: "connected",
      lastError: undefined,
      sessionLabel: "claude-code chrome-mcp#1",
      serverVersion: "0.1.0",
    });
  });

  it("EX-16a: the alarm fires while the backoff timer's connect waits on settings", async () => {
    setSettings({});
    await connectNow();
    FakeWebSocket.instances[0]!.serverClose(1006); // schedules a backoff timer of 500 ms
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
    // Hold `getSettings` so the connect of the backoff timer stays in flight.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const realGet = local["get"] as (key: string) => Promise<unknown>;
    local["get"] = vi.fn(async (key: string) => {
      await gate;
      return realGet(key);
    });
    await advance(500); // the timer fires: connectNow waits on the gate
    const alarm = handleAlarm(KEEPALIVE_ALARM); // fires while the first connect waits
    release();
    await alarm;
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("EX-16b: connectNow and handleAlarm back to back open one socket", async () => {
    setSettings({});
    await Promise.all([connectNow(), handleAlarm(KEEPALIVE_ALARM)]);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("ignores events from a stale socket after a reconnect", async () => {
    setSettings({});
    await connectNow();
    const stale = FakeWebSocket.instances[0]!;
    setSettings({ port: 19001 });
    await handleSettingsChange({ port: 18765, token }, { port: 19001, token });
    expect(stale.closed).toBe(true);
    const fresh = FakeWebSocket.instances[1]!;
    fresh.open();
    await flush();
    stale.open();
    stale.receiveHello("stale");
    stale.serverClose(1006);
    await flush();
    expect(getConnectionState().state).toBe("handshaking");
    expect(getConnectionState().sessionLabel).toBeUndefined();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("follows the backoff sequence within 20% and resets after hello", async () => {
    setSettings({});
    vi.mocked(Math.random).mockReturnValue(0); // factor 0.8: the shortest delay
    await connectNow();
    const low = [500, 1000, 2000, 4000, 8000, 16000, 30000, 30000];
    expect(BACKOFF_DELAYS_MS).toEqual(low.slice(0, 7));
    for (let i = 0; i < low.length; i++) {
      const count = FakeWebSocket.instances.length;
      FakeWebSocket.instances.at(-1)!.serverClose(1006);
      await flush();
      const delay = low[i]! * 0.8;
      await advance(delay - 1);
      expect(FakeWebSocket.instances).toHaveLength(count);
      await advance(1);
      expect(FakeWebSocket.instances).toHaveLength(count + 1);
    }
    // Longest jitter: 1.2 times the base.
    vi.mocked(Math.random).mockReturnValue(1);
    const ws = FakeWebSocket.instances.at(-1)!;
    ws.open();
    await flush();
    ws.receiveHello();
    await flush();
    const before = FakeWebSocket.instances.length;
    ws.serverClose(1000);
    await flush();
    await advance(500 * 1.2 - 1);
    expect(FakeWebSocket.instances).toHaveLength(before);
    await advance(1);
    expect(FakeWebSocket.instances).toHaveLength(before + 1);
  });

  it("sets the popup error after 3 failures before open", async () => {
    setSettings({});
    await connectNow();
    for (let i = 0; i < 3; i++) {
      expect(getConnectionState().lastError).toBeUndefined();
      FakeWebSocket.instances.at(-1)!.serverClose(1006);
      // Advance by the backoff step only. A longer advance can pass the D-107 deadline of the
      // next socket, and that deadline also counts as a failure (B-113).
      await advance(BACKOFF_DELAYS_MS[i]!);
      expect(FakeWebSocket.instances).toHaveLength(i + 2);
    }
    expect(getConnectionState().lastError).toBe(CANNOT_CONNECT_TEXT);
    expect(session.data["connection"]).toMatchObject({ lastError: CANNOT_CONNECT_TEXT });
  });

  it("closes the socket and opens a new one at once on a port change", async () => {
    setSettings({});
    await connectNow();
    const first = FakeWebSocket.instances[0]!;
    setSettings({ port: 19002 });
    await handleSettingsChange({ port: 18765, token }, { port: 19002, token });
    expect(first.closed).toBe(true);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[1]!.url).toBe("ws://127.0.0.1:19002/");
  });

  it("maps a storage change event to a settings change", () => {
    const listener = vi.fn();
    handleStorageChanged(
      { settings: { oldValue: { port: 1 }, newValue: { port: 2, token: "x" } } },
      "local",
      listener,
    );
    handleStorageChanged({ settings: { newValue: {} } }, "session", listener);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]![0]).toMatchObject({
      oldValue: { port: 1, allowlistMode: "allowlist" },
      newValue: { port: 2, token: "x" },
    });
  });

  it("opens no socket without a token and shows OFF", async () => {
    await connectNow();
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(badge.text).toBe("OFF");
    expect(badge.title).toBe("Paste the token in the popup");
    expect(badge.color).toBe("#cf222e");
  });

  it("EX-13 (unit): clears the plan on a new session label and keeps it on the same label", async () => {
    setSettings({});
    const ws = await connectFully("label-a");
    session.data["plan"] = { steps: ["b"] };
    ws.serverClose(1000);
    await advance(600);
    const ws2 = FakeWebSocket.instances.at(-1)!;
    ws2.open();
    await flush();
    ws2.receiveHello("label-a");
    await flush();
    expect(session.data["plan"]).toEqual({ steps: ["b"] });
    ws2.serverClose(1000);
    await advance(600);
    const ws3 = FakeWebSocket.instances.at(-1)!;
    ws3.open();
    await flush();
    ws3.receiveHello("label-b");
    await flush();
    expect(session.data["plan"]).toBeUndefined();
  });

  it("EX-13 (unit): keeps the plan decision across a service worker restart", async () => {
    setSettings({});
    await connectFully("label-a");
    for (const [label, kept] of [
      ["label-a", true],
      ["label-b", false],
    ] as const) {
      // A restart: module state is gone, session storage stays. Publishing clears the stored label.
      resetConnectionForTests();
      session.data["plan"] = { steps: ["b"] };
      await connectNow();
      const ws = FakeWebSocket.instances.at(-1)!;
      ws.open();
      await flush();
      ws.receiveHello(label);
      await flush();
      expect(session.data["plan"]).toEqual(kept ? { steps: ["b"] } : undefined);
    }
  });

  it("reports error, not connecting, when the WebSocket constructor throws", async () => {
    setSettings({});
    vi.stubGlobal(
      "WebSocket",
      class {
        constructor() {
          throw new Error("bad url");
        }
      },
    );
    await connectNow();
    expect(getConnectionState()).toMatchObject({ state: "error", lastError: "bad url" });
    expect(session.data["connection"]).toMatchObject({ state: "error", lastError: "bad url" });
  });

  it("answers a request before the hello result with -32600 and runs no handler", async () => {
    setSettings({});
    const handlerFn = vi.fn(() => Promise.resolve("done"));
    await connectNow();
    setRequestHandler(handlerFn);
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    await flush();
    expect(getConnectionState().state).toBe("handshaking");
    ws.receive({ jsonrpc: "2.0", id: 5, method: "tabs.context", params: {} });
    await flush();
    expect(handlerFn).not.toHaveBeenCalled();
    expect(ws.sent.at(-1)).toMatchObject({ jsonrpc: "2.0", id: 5, error: { code: -32600 } });
    ws.receiveHello();
    await flush();
    ws.receive({ jsonrpc: "2.0", id: 6, method: "tabs.context", params: {} });
    await flush();
    expect(handlerFn).toHaveBeenCalledTimes(1);
  });

  it("answers an unknown server request with -32601", async () => {
    setSettings({});
    const ws = await connectFully();
    ws.receive({ jsonrpc: "2.0", id: 7, method: "nope", params: {} });
    await flush();
    expect(ws.sent.at(-1)).toMatchObject({ jsonrpc: "2.0", id: 7, error: { code: -32601 } });
  });

  it("routes a request to the registered handler and maps errors to data.code", async () => {
    setSettings({});
    const ws = await connectFully();
    setRequestHandler((method) =>
      method === "ok"
        ? Promise.resolve({ fine: true })
        : Promise.reject(Object.assign(new Error("gone"), { code: "TAB_NOT_FOUND" })),
    );
    ws.receive({ jsonrpc: "2.0", id: 8, method: "ok" });
    ws.receive({ jsonrpc: "2.0", id: 9, method: "bad" });
    await flush();
    expect(ws.sent).toContainEqual({ jsonrpc: "2.0", id: 8, result: { fine: true } });
    expect(ws.sent).toContainEqual({
      jsonrpc: "2.0",
      id: 9,
      error: { code: -32000, message: "gone", data: { code: "TAB_NOT_FOUND" } },
    });
  });

  it("BP-22: request.cancel calls the cancel handler, and the request gets no response", async () => {
    setSettings({});
    const ws = await connectFully();
    let finish!: (value: unknown) => void;
    let callId: number | undefined;
    setRequestHandler((_method, _params, id) => {
      callId = id;
      return new Promise((resolve) => (finish = resolve));
    });
    const cancelled: number[] = [];
    setCancelHandler((id) => cancelled.push(id));
    ws.receive({ jsonrpc: "2.0", id: 8, method: "slow" });
    await flush();
    ws.receive({ jsonrpc: "2.0", method: "request.cancel", params: { requestId: 8 } });
    ws.receive({ jsonrpc: "2.0", method: "request.cancel", params: { requestId: 99 } });
    expect(cancelled).toEqual([callId]);
    const before = ws.sent.length;
    finish({ late: true });
    await flush();
    expect(ws.sent.slice(before)).toEqual([]);
  });

  it("sends approval wait notifications only on a socket with a verified hello", async () => {
    setSettings({});
    sendNotification("approval.waitStarted", { requestId: 1, tabId: 2, host: "a.test" });
    const ws = await connectFully();
    let callId = 0;
    setRequestHandler((_method, _params, id) => {
      callId = id;
      return new Promise(() => undefined);
    });
    ws.receive({ jsonrpc: "2.0", id: 5, method: "slow" });
    await flush();
    expect(callId).not.toBe(0);
    expect(ws.sent.some((m) => m.method === "approval.waitStarted")).toBe(false);
    sendNotification("approval.waitStopped", { requestId: callId, tabId: 2 });
    expect(ws.sent.at(-1)).toEqual({
      jsonrpc: "2.0",
      method: "approval.waitStopped",
      params: { requestId: 5, tabId: 2 },
    });
  });

  describe("B-145: request ids of an old socket after a reconnect or a takeover", () => {
    /** Each call that the handler got: the id that it got, and the function that ends it. */
    let calls: { id: number; finish: (value: unknown) => void }[];
    let cancelled: number[];

    beforeEach(() => {
      calls = [];
      cancelled = [];
      setRequestHandler(
        (_method, _params, id) => new Promise((resolve) => calls.push({ id, finish: resolve })),
      );
      setCancelHandler((id) => cancelled.push(id));
    });

    /** Socket 1 gets request 2, then a takeover replaces it with socket 2, which gets request 2. */
    async function sameIdOnTwoSockets(): Promise<FakeWebSocket> {
      setSettings({});
      const ws1 = await connectFully();
      ws1.receive({ jsonrpc: "2.0", id: 2, method: "old" });
      await flush();
      ws1.serverClose(4001);
      await flush();
      const ws2 = await connectFully("claude-code chrome-mcp#2");
      ws2.receive({ jsonrpc: "2.0", id: 2, method: "new" });
      await flush();
      expect(calls).toHaveLength(2);
      return ws2;
    }

    it("request.cancel of socket 2 cancels the call of socket 2, not the old call", async () => {
      const ws2 = await sameIdOnTwoSockets();
      const [old, current] = calls as [(typeof calls)[0], (typeof calls)[0]];
      ws2.receive({ jsonrpc: "2.0", method: "request.cancel", params: { requestId: 2 } });
      expect(cancelled).toEqual([current.id]);
      expect(cancelled).not.toContain(old.id);
      // The old call ends first. The cancelled call of socket 2 still gets no response.
      old.finish("old result");
      await flush();
      current.finish("new result");
      await flush();
      expect(ws2.sent.filter((m) => m.id === 2)).toEqual([]);
    });

    it("request.cancel of socket 2 works after the old call with the same id ended", async () => {
      const ws2 = await sameIdOnTwoSockets();
      const [old, current] = calls as [(typeof calls)[0], (typeof calls)[0]];
      old.finish("old result");
      await flush();
      ws2.receive({ jsonrpc: "2.0", method: "request.cancel", params: { requestId: 2 } });
      expect(cancelled).toEqual([current.id]);
      current.finish("new result");
      await flush();
      expect(ws2.sent.filter((m) => m.id === 2)).toEqual([]);
    });

    it("sends the approval wait notifications of a call only on the socket of that call", async () => {
      const ws2 = await sameIdOnTwoSockets();
      const [old, current] = calls as [(typeof calls)[0], (typeof calls)[0]];
      const before = ws2.sent.length;
      sendNotification("approval.waitStarted", { requestId: old.id, tabId: 7, host: "a.test" });
      expect(ws2.sent.slice(before)).toEqual([]);
      sendNotification("approval.waitStarted", { requestId: current.id, tabId: 8, host: "b.test" });
      expect(ws2.sent.slice(before)).toEqual([
        {
          jsonrpc: "2.0",
          method: "approval.waitStarted",
          params: { requestId: 2, tabId: 8, host: "b.test" },
        },
      ]);
    });
  });

  it("maps a RouterError and a plain error to the right Failure", async () => {
    setSettings({});
    const ws = await connectFully();
    setRequestHandler((method) =>
      method === "rpc"
        ? Promise.reject(new RouterError(-32602, "bad params"))
        : method === "named"
          ? Promise.reject(new RouterError(-32000, "no tab", "TAB_NOT_FOUND"))
          : method === "hinted"
            ? Promise.reject(new RouterError(-32000, "late", "TIMEOUT", "Try again."))
            : Promise.reject(new Error("plain")),
    );
    ws.receive({ jsonrpc: "2.0", id: 23, method: "hinted" });
    ws.receive({ jsonrpc: "2.0", id: 20, method: "rpc" });
    ws.receive({ jsonrpc: "2.0", id: 21, method: "named" });
    ws.receive({ jsonrpc: "2.0", id: 22, method: "other" });
    await flush();
    expect(ws.sent).toContainEqual({
      jsonrpc: "2.0",
      id: 20,
      error: { code: -32602, message: "bad params" },
    });
    expect(ws.sent).toContainEqual({
      jsonrpc: "2.0",
      id: 21,
      error: { code: -32000, message: "no tab", data: { code: "TAB_NOT_FOUND" } },
    });
    expect(ws.sent).toContainEqual({
      jsonrpc: "2.0",
      id: 22,
      error: { code: -32000, message: "plain", data: { code: "INTERNAL" } },
    });
    expect(ws.sent).toContainEqual({
      jsonrpc: "2.0",
      id: 23,
      error: { code: -32000, message: "late", data: { code: "TIMEOUT", hint: "Try again." } },
    });
  });

  it("pings every 20 s and reconnects after 45 s without a pong", async () => {
    setSettings({});
    const ws = await connectFully();
    await advance(20_000);
    expect(ws.sent.filter((m) => m["method"] === "ping")).toHaveLength(1);
    ws.receive({ jsonrpc: "2.0", method: "pong" }); // resets the 45 s timer at t=20 s
    await advance(44_000); // t=64 s
    expect(ws.closed).toBe(false);
    await advance(1_000); // t=65 s: 45 s after the pong
    expect(ws.closed).toBe(true);
    expect(getConnectionState().state).toBe("disconnected");
    await advance(600);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("keeps the close code in state", async () => {
    setSettings({});
    const ws = await connectFully();
    ws.serverClose(4001);
    await flush();
    expect(getConnectionState().lastCloseCode).toBe(4001);
  });

  it("does nothing on an alarm while connected", async () => {
    setSettings({});
    await connectFully();
    await handleAlarm(KEEPALIVE_ALARM);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});

describe("B-021: close codes 4001, 4002, 4003", () => {
  const closeWith = (ws: FakeWebSocket, code: number, reason?: string): void => {
    ws.emit("close", { code, reason });
  };

  it("EX-15: 4002 shows the text, sets no timer, and the alarm reconnects", async () => {
    setSettings({});
    closeWith(await connectFully(), 4002);
    await flush();
    expect(getConnectionState()).toMatchObject({
      state: "error",
      lastError: PROTOCOL_MISMATCH_TEXT,
    });
    expect(PROTOCOL_MISMATCH_TEXT).toBe("Protocol mismatch: rebuild the extension or the server");
    await advance(120_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    await handleAlarm(KEEPALIVE_ALARM);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("EX-15: 4003 shows the text, sets no timer, and the alarm does not reconnect", async () => {
    setSettings({});
    closeWith(await connectFully(), 4003);
    await flush();
    expect(getConnectionState()).toMatchObject({ state: "error", lastError: REPLACED_TEXT });
    await advance(120_000);
    await handleAlarm(KEEPALIVE_ALARM);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(session.data["stopCode"]).toBe(4003);
  });

  it("EX-15: 4003 from an unverified socket is a normal close with backoff", async () => {
    setSettings({});
    await connectNow();
    const ws = FakeWebSocket.instances.at(-1)!;
    ws.open();
    await flush(); // no hello result: the server is not verified
    closeWith(ws, 4003);
    await flush();
    expect(session.data["stopCode"]).toBeUndefined();
    expect(getConnectionState().lastError).not.toBe(REPLACED_TEXT);
    await advance(500 - 1);
    expect(FakeWebSocket.instances).toHaveLength(1);
    await advance(1); // the backoff timer fires
    expect(FakeWebSocket.instances).toHaveLength(2);
    closeWith(FakeWebSocket.instances.at(-1)!, 4003);
    await flush();
    await handleAlarm(KEEPALIVE_ALARM);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(3);
  });

  it("EX-15: after 4003 plain popup open does not connect, popup-reconnect does", async () => {
    setSettings({});
    closeWith(await connectFully(), 4003);
    await flush();
    await connectUnlessReplaced();
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
    await reconnectNow();
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(session.data["stopCode"]).toBeUndefined();
  });

  it("EX-15: a settings change after 4003 reconnects", async () => {
    setSettings({});
    closeWith(await connectFully(), 4003);
    await flush();
    await handleSettingsChange({ port: 1, token }, { port: 2, token });
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("EX-15: after a worker restart 4003 blocks boot and the alarm, 4002 does not", async () => {
    setSettings({});
    closeWith(await connectFully(), 4003);
    await flush();
    resetConnectionForTests(); // The session storage stays.
    await connectUnlessReplaced(); // boot()
    await handleAlarm(KEEPALIVE_ALARM);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
    await reconnectNow();
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);

    closeWith(FakeWebSocket.instances.at(-1)!, 4002);
    await flush();
    resetConnectionForTests();
    await connectUnlessReplaced(); // boot()
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(3);
    resetConnectionForTests();
    await handleAlarm(KEEPALIVE_ALARM);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(4);
  });

  it("an accepted hello clears the stop code", async () => {
    setSettings({});
    closeWith(await connectFully(), 4002);
    await flush();
    expect(session.data["stopCode"]).toBe(4002);
    await handleAlarm(KEEPALIVE_ALARM);
    await flush();
    const ws = FakeWebSocket.instances.at(-1)!;
    ws.open();
    await flush();
    ws.receiveHello();
    await flush();
    expect(session.data["stopCode"]).toBeUndefined();
  });

  it("4001 retries every 250 ms for 5 s, then uses the backoff", async () => {
    setSettings({});
    closeWith(await connectFully(), 4001, '{"newOwner":"other"}');
    await flush();
    expect(getConnectionState().newOwner).toBe("other");
    const steps = FAST_RECONNECT_WINDOW_MS / FAST_RECONNECT_INTERVAL_MS;
    for (let i = 0; i < steps - 1; i++) {
      const count = FakeWebSocket.instances.length;
      await advance(FAST_RECONNECT_INTERVAL_MS - 1);
      expect(FakeWebSocket.instances).toHaveLength(count);
      await advance(1);
      expect(FakeWebSocket.instances).toHaveLength(count + 1);
      FakeWebSocket.instances.at(-1)!.serverClose(1006);
      await flush();
      // 3 or more failed fast retries inside the window show no hint.
      expect(getConnectionState().state).not.toBe("error");
      expect(getConnectionState().lastError).not.toBe(CANNOT_CONNECT_TEXT);
    }
    // The window is over now: the next delay is the first backoff step, 500 ms.
    await advance(FAST_RECONNECT_INTERVAL_MS);
    const count = FakeWebSocket.instances.length;
    FakeWebSocket.instances.at(-1)!.serverClose(1006);
    await flush();
    await advance(FAST_RECONNECT_INTERVAL_MS);
    expect(FakeWebSocket.instances).toHaveLength(count);
    await advance(500 - FAST_RECONNECT_INTERVAL_MS);
    expect(FakeWebSocket.instances).toHaveLength(count + 1);
    // After the window the failures count: the hint appears after 3 failures.
    for (let i = 0; i < 2; i++) {
      FakeWebSocket.instances.at(-1)!.serverClose(1006);
      await flush();
      // Advance by the backoff step only. A longer advance can pass the D-107 deadline of the
      // next socket, and that deadline also counts as a failure (B-119).
      await advance(BACKOFF_DELAYS_MS[i + 1]!);
      expect(FakeWebSocket.instances).toHaveLength(count + 2 + i);
    }
    FakeWebSocket.instances.at(-1)!.serverClose(1006);
    await flush();
    expect(getConnectionState()).toMatchObject({ state: "error", lastError: CANNOT_CONNECT_TEXT });
  });

  it("4001 stops the fast retries after a successful connect", async () => {
    setSettings({});
    closeWith(await connectFully(), 4001);
    await flush();
    await advance(FAST_RECONNECT_INTERVAL_MS);
    const ws = FakeWebSocket.instances.at(-1)!;
    ws.open();
    await flush();
    ws.receiveHello();
    await flush();
    const count = FakeWebSocket.instances.length;
    ws.serverClose(1000); // Still inside the 5 s window.
    await flush();
    await advance(FAST_RECONNECT_INTERVAL_MS);
    expect(FakeWebSocket.instances).toHaveLength(count);
    await advance(500);
    expect(FakeWebSocket.instances).toHaveLength(count + 1);
  });

  it("parses the 4001 reason without throwing", () => {
    expect(parseNewOwner('{"newOwner":"a b"}')).toBe("a b");
    expect(parseNewOwner("{not json")).toBeUndefined();
    expect(parseNewOwner("{}")).toBeUndefined();
    expect(parseNewOwner('{"newOwner":5}')).toBeUndefined();
    expect(parseNewOwner("null")).toBeUndefined();
    expect(parseNewOwner("")).toBeUndefined();
    expect(parseNewOwner(undefined)).toBeUndefined();
    const prefix = '{"newOwner":"';
    const reason = prefix + "x".repeat(123 - prefix.length - 2) + '"}';
    expect(new TextEncoder().encode(reason).length).toBe(123);
    expect(parseNewOwner(reason)).toHaveLength(123 - prefix.length - 2);
    expect(parseNewOwner(reason.slice(0, 100))).toBeUndefined(); // truncated JSON
  });
});

describe("BP-17: server proof", () => {
  async function rejectedProof(serverProof: string | undefined): Promise<FakeWebSocket> {
    setSettings({});
    const handlerFn = vi.fn(() => Promise.resolve("done"));
    setRequestHandler(handlerFn);
    await connectNow();
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    await flush();
    ws.receive(helloResult(serverProof));
    ws.receive({ jsonrpc: "2.0", id: 5, method: "tabs.context", params: {} });
    await flush();
    expect(handlerFn).not.toHaveBeenCalled();
    return ws;
  }

  function expectRejected(ws: FakeWebSocket): void {
    expect(ws.closeCode).toBe(1008);
    expect(getConnectionState()).toMatchObject({
      state: "error",
      lastError: "The server failed authentication: check the token",
      sessionLabel: undefined,
    });
    expect(badge.text).not.toBe("ON");
    expect(session.data["imageTier"]).toBeUndefined();
    expect(session.data["lastHelloLabel"]).toBeUndefined();
    expect(session.data["approvals"]).toBeUndefined();
    expect(ws.sent.some((m) => "result" in m)).toBe(false);
  }

  it("closes with 1008 on a wrong proof", async () => {
    const ws = await rejectedProof("x".repeat(43));
    expectRejected(ws);
  });

  it("closes with 1008 on a proof for another nonce", async () => {
    const ws = await rejectedProof(proofFor("A".repeat(22)));
    expectRejected(ws);
  });

  it("closes with 1008 on a missing proof", async () => {
    const ws = await rejectedProof(undefined);
    expectRejected(ws);
  });

  it("reconnects with the backoff after a failed proof", async () => {
    const ws = await rejectedProof("x".repeat(43));
    await advance(600);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[1]!.nonce).not.toBe(ws.nonce);
  });

  it("gives no answer to a request that waited for a failed proof (D-090)", async () => {
    const ws = await rejectedProof("x".repeat(43));
    expect(ws.sent.filter((m) => m["id"] === 5)).toEqual([]);
  });

  it("runs a request that arrives during the check of a correct proof (B-098, D-090)", async () => {
    setSettings({});
    const handlerFn = vi.fn(() => Promise.resolve("done"));
    setRequestHandler(handlerFn);
    await connectNow();
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    await flush();
    ws.receiveHello();
    ws.receive({ jsonrpc: "2.0", id: 5, method: "tabs.context", params: {} });
    ws.receive({ jsonrpc: "2.0", id: 6, method: "tabs.context", params: {} });
    await flush();
    expect(handlerFn).toHaveBeenCalledTimes(2);
    expect(ws.sent.filter((m) => m["id"] === 5 || m["id"] === 6)).toEqual([
      { jsonrpc: "2.0", id: 5, result: "done" },
      { jsonrpc: "2.0", id: 6, result: "done" },
    ]);
  });

  it("connects when the proof is correct", async () => {
    setSettings({});
    const ws = await connectFully();
    expect(getConnectionState().state).toBe("connected");
    expect(badge.text).toBe("ON");
    expect(ws.closeCode).toBeUndefined();
  });
});

describe("BP-18, D-107: connect deadline and keep-alive check", () => {
  it("closes a socket that hangs before open, counts a failure, and the backoff retries", async () => {
    setSettings({});
    await connectNow();
    const ws = FakeWebSocket.instances[0]!;
    await advance(CONNECT_DEADLINE_MS - 1);
    expect(ws.closed).toBe(false);
    expect(getConnectionState().state).toBe("connecting");
    await advance(1);
    expect(ws.closed).toBe(true);
    expect(ws.closeCode).toBe(1000);
    expect(getConnectionState()).toMatchObject({ state: "disconnected", lastCloseCode: 1000 });
    await advance(500 - 1); // first backoff step, jitter factor 1.0
    expect(FakeWebSocket.instances).toHaveLength(1);
    await advance(1);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("closes a socket that hangs in the handshake and retries with the backoff", async () => {
    setSettings({});
    await connectNow();
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    await flush();
    expect(getConnectionState().state).toBe("handshaking");
    await advance(CONNECT_DEADLINE_MS);
    expect(ws.closed).toBe(true);
    expect(getConnectionState().state).toBe("disconnected");
    await advance(500);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  for (const [name, opens] of [
    ["before open", false],
    ["in the handshake, after open (D-109)", true],
  ] as const) {
    it(`counts deadline failures toward the popup hint: attempts that hang ${name}`, async () => {
      setSettings({});
      await connectNow();
      for (let i = 0; i < 3; i++) {
        expect(getConnectionState().lastError).toBeUndefined();
        if (opens) {
          FakeWebSocket.instances.at(-1)!.open();
          await flush();
          expect(getConnectionState().state).toBe("handshaking");
        }
        await advance(CONNECT_DEADLINE_MS);
        await advance(BACKOFF_DELAYS_MS[i]!);
      }
      expect(FakeWebSocket.instances).toHaveLength(4);
      expect(getConnectionState().lastError).toBe(CANNOT_CONNECT_TEXT);
    });
  }

  it("a verified hello resets the failure count, an open does not (D-109)", async () => {
    setSettings({});
    await connectNow();
    await advance(CONNECT_DEADLINE_MS); // failure 1
    await advance(BACKOFF_DELAYS_MS[0]!);
    FakeWebSocket.instances.at(-1)!.open();
    await flush();
    await advance(CONNECT_DEADLINE_MS); // failure 2, after open
    await advance(BACKOFF_DELAYS_MS[1]!);
    const ws = FakeWebSocket.instances.at(-1)!;
    ws.open();
    await flush();
    ws.receiveHello();
    await flush();
    expect(getConnectionState().state).toBe("connected");
    ws.serverClose(1006);
    await flush();
    for (let i = 0; i < 2; i++) {
      await advance(BACKOFF_DELAYS_MS[i]!);
      await advance(CONNECT_DEADLINE_MS); // failures 1 and 2 after the reset
      expect(getConnectionState().lastError).toBeUndefined();
    }
    expect(FakeWebSocket.instances).toHaveLength(5);
  });

  const triggers: [string, () => Promise<void>][] = [
    ["the alarm", () => handleAlarm(KEEPALIVE_ALARM)],
    ["a popup open", () => connectUnlessReplaced()],
  ];
  for (const [name, trigger] of triggers) {
    it(`${name} starts no attempt while one hangs, and a new one after the deadline`, async () => {
      setSettings({});
      await connectNow();
      await trigger();
      await flush();
      expect(FakeWebSocket.instances).toHaveLength(1);
      expect(FakeWebSocket.instances[0]!.closed).toBe(false);
      await advance(CONNECT_DEADLINE_MS);
      expect(FakeWebSocket.instances[0]!.closed).toBe(true);
      await trigger();
      await flush();
      expect(FakeWebSocket.instances).toHaveLength(2);
      expect(FakeWebSocket.instances[1]!.closed).toBe(false);
    });
  }

  it("a settings change replaces a hung attempt at once, before the deadline", async () => {
    setSettings({});
    await connectNow();
    await advance(1000);
    setSettings({ port: 19001 });
    await handleSettingsChange({ port: 18765, token }, { port: 19001, token });
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[0]!.closed).toBe(true);
    expect(FakeWebSocket.instances[1]!.closed).toBe(false);
    expect(FakeWebSocket.instances[1]!.url).toBe("ws://127.0.0.1:19001/");
  });

  it("a verified hello clears the deadline", async () => {
    setSettings({});
    const ws = await connectFully();
    await advance(CONNECT_DEADLINE_MS + 1000);
    expect(ws.closed).toBe(false);
    expect(getConnectionState().state).toBe("connected");
  });

  it("a close clears the deadline timer", async () => {
    setSettings({});
    await connectNow();
    expect(vi.getTimerCount()).toBe(1); // the deadline
    await advance(1000);
    FakeWebSocket.instances[0]!.serverClose(1006);
    await flush();
    expect(vi.getTimerCount()).toBe(1); // only the backoff timer
    await advance(500); // the backoff opens socket 2 at 1.5 s; its deadline is at 11.5 s
    const next = FakeWebSocket.instances[1]!;
    await advance(CONNECT_DEADLINE_MS - 1);
    expect(next.closed).toBe(false);
    await advance(1);
    expect(next.closed).toBe(true);
  });

  it("a hung attempt in the 4001 window ends after the window: the backoff follows", async () => {
    setSettings({});
    (await connectFully()).emit("close", { code: 4001, reason: '{"newOwner":"other"}' });
    await flush();
    await advance(FAST_RECONNECT_INTERVAL_MS);
    const hung = FakeWebSocket.instances.at(-1)!;
    await advance(CONNECT_DEADLINE_MS);
    expect(hung.closed).toBe(true);
    const count = FakeWebSocket.instances.length;
    await advance(FAST_RECONNECT_INTERVAL_MS);
    expect(FakeWebSocket.instances).toHaveLength(count);
    await advance(500 - FAST_RECONNECT_INTERVAL_MS);
    expect(FakeWebSocket.instances).toHaveLength(count + 1);
  });

  it("a deadline during the serverProof hold closes the socket; the held request gets no answer (D-090)", async () => {
    setSettings({});
    const handlerFn = vi.fn(() => Promise.resolve("done"));
    setRequestHandler(handlerFn);
    await connectNow();
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    await flush();
    // Hold the hello check after the proof, at its first storage read.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const realGet = session["get"] as (key: string) => Promise<unknown>;
    session["get"] = vi.fn(async (key: string) => {
      await gate;
      return realGet(key);
    });
    ws.receiveHello();
    ws.receive({ jsonrpc: "2.0", id: 5, method: "tabs.context", params: {} });
    await advance(CONNECT_DEADLINE_MS);
    expect(ws.closed).toBe(true);
    release();
    await flush();
    expect(handlerFn).not.toHaveBeenCalled();
    expect(ws.sent.filter((m) => m["id"] === 5)).toEqual([]);
    expect(getConnectionState().state).not.toBe("connected");
  });

  it("creates the keep-alive alarm at worker start when it is missing", async () => {
    await ensureKeepAlive();
    expect(chrome.alarms.create).toHaveBeenCalledWith(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  });

  it("keeps an existing keep-alive alarm", async () => {
    alarms.set(KEEPALIVE_ALARM, { name: KEEPALIVE_ALARM, periodInMinutes: 0.5 });
    await ensureKeepAlive();
    expect(chrome.alarms.create).not.toHaveBeenCalled();
  });
});
