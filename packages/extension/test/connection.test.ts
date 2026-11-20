import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BACKOFF_DELAYS_MS,
  CANNOT_CONNECT_TEXT,
  connectNow,
  getConnectionState,
  handleAlarm,
  handleSettingsChange,
  KEEPALIVE_ALARM,
  resetConnectionForTests,
  setRequestHandler,
} from "../src/connection.js";
import { RouterError } from "../src/router.js";
import { DEFAULT_SETTINGS, handleStorageChanged } from "../src/settings.js";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly sent: Record<string, unknown>[] = [];
  closed = false;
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
  close(): void {
    this.closed = true;
  }
  emit(type: string, ev: unknown = {}): void {
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
  open(): void {
    this.emit("open");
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

function installChrome(): void {
  local = area();
  session = area();
  badge = { text: "", title: "", color: "" };
  vi.stubGlobal("chrome", {
    storage: { local, session },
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

const helloResult = (label = "claude-code chrome-mcp#1") => ({
  jsonrpc: "2.0",
  id: 1,
  result: { protocolVersion: 1, serverVersion: "0.1.0", sessionLabel: label, imageTier: "high" },
});

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

async function connectFully(label?: string): Promise<FakeWebSocket> {
  await connectNow();
  const ws = FakeWebSocket.instances.at(-1)!;
  ws.open();
  await flush();
  ws.receive(helloResult(label));
  await flush();
  return ws;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5); // jitter factor 1.0
  FakeWebSocket.instances = [];
  resetConnectionForTests();
  installChrome();
});

afterEach(() => {
  resetConnectionForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("connection", () => {
  it("offers the subprotocols in order, with the token", async () => {
    setSettings({ port: 19000 });
    await connectNow();
    const ws = FakeWebSocket.instances[0]!;
    expect(ws.url).toBe("ws://127.0.0.1:19000/");
    expect(ws.protocols).toEqual(["local-browser-mcp.v1", `lbm-token.${token}`]);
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
    ws.receive(helloResult());
    await flush();
    expect(getConnectionState().state).toBe("connected");
    expect(badge.text).toBe("ON");
    expect(badge.color).toBe("#1a7f37");
    expect(badge.title).toBe("Connected to claude-code chrome-mcp#1 on port 18765");
    expect(session.data["imageTier"]).toBe("high");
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
    await vi.advanceTimersByTimeAsync(500); // the timer fires: connectNow waits on the gate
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
    stale.receive(helloResult("stale"));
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
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(FakeWebSocket.instances).toHaveLength(count);
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeWebSocket.instances).toHaveLength(count + 1);
    }
    // Longest jitter: 1.2 times the base.
    vi.mocked(Math.random).mockReturnValue(1);
    const ws = FakeWebSocket.instances.at(-1)!;
    ws.open();
    await flush();
    ws.receive(helloResult());
    await flush();
    const before = FakeWebSocket.instances.length;
    ws.serverClose(1000);
    await flush();
    await vi.advanceTimersByTimeAsync(500 * 1.2 - 1);
    expect(FakeWebSocket.instances).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.instances).toHaveLength(before + 1);
  });

  it("sets the popup error after 3 failures before open", async () => {
    setSettings({});
    await connectNow();
    for (let i = 0; i < 3; i++) {
      expect(getConnectionState().lastError).toBeUndefined();
      FakeWebSocket.instances.at(-1)!.serverClose(1006);
      await vi.advanceTimersByTimeAsync(31_000);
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

  it("clears the plan on a new session label and keeps it on the same label", async () => {
    setSettings({});
    const ws = await connectFully("label-a");
    session.data["plan"] = { steps: ["b"] };
    ws.serverClose(1000);
    await vi.advanceTimersByTimeAsync(600);
    const ws2 = FakeWebSocket.instances.at(-1)!;
    ws2.open();
    await flush();
    ws2.receive(helloResult("label-a"));
    await flush();
    expect(session.data["plan"]).toEqual({ steps: ["b"] });
    ws2.serverClose(1000);
    await vi.advanceTimersByTimeAsync(600);
    const ws3 = FakeWebSocket.instances.at(-1)!;
    ws3.open();
    await flush();
    ws3.receive(helloResult("label-b"));
    await flush();
    expect(session.data["plan"]).toBeUndefined();
  });

  it("keeps the plan decision across a service worker restart (EX-13)", async () => {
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
      ws.receive(helloResult(label));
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
    ws.receive(helloResult());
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

  it("maps a RouterError and a plain error to the right Failure", async () => {
    setSettings({});
    const ws = await connectFully();
    setRequestHandler((method) =>
      method === "rpc"
        ? Promise.reject(new RouterError(-32602, "bad params"))
        : method === "named"
          ? Promise.reject(new RouterError(-32000, "no tab", "TAB_NOT_FOUND"))
          : Promise.reject(new Error("plain")),
    );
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
  });

  it("pings every 20 s and reconnects after 45 s without a pong", async () => {
    setSettings({});
    const ws = await connectFully();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ws.sent.filter((m) => m["method"] === "ping")).toHaveLength(1);
    ws.receive({ jsonrpc: "2.0", method: "pong" }); // resets the 45 s timer at t=20 s
    await vi.advanceTimersByTimeAsync(44_000); // t=64 s
    expect(ws.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000); // t=65 s: 45 s after the pong
    expect(ws.closed).toBe(true);
    expect(getConnectionState().state).toBe("disconnected");
    await vi.advanceTimersByTimeAsync(600);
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
