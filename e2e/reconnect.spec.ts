import { createServer, connect, type Server, type Socket } from "node:net";
import { expect, envWithoutServerSettings, startServer, test, type Harness } from "./harness.js";

/** TSD-01 section 7 (D-107): the connect deadline, then the second backoff step (1 s) +20% jitter. */
const DEADLINE_MS = 10_000;
const NEXT_STEP_MAX_MS = 1_000 * 1.2;
/**
 * TSD-01 section 10, BP-18: browser timers fire no earlier than their delay, but can fire late
 * in a loaded service worker. An estimate. The unit tests check the exact deadline.
 */
const SCHEDULING_ALLOWANCE_MS = 1_000;

interface Forward {
  server: Server;
  port: number;
  sockets: Set<Socket>;
  /** Each accepted browser connection: the accept time, and whether the target refused it. */
  accepted: { at: number; refused: boolean }[];
}

/**
 * A stand-in for a port forward (B-112). It accepts each connection and pipes it to `target`.
 * When `target` refuses, it keeps the browser socket open and sends nothing.
 */
async function startHangingForward(target: number): Promise<Forward> {
  const sockets = new Set<Socket>();
  const accepted: Forward["accepted"] = [];
  const server = createServer((local) => {
    const entry = { at: Date.now(), refused: false };
    accepted.push(entry);
    sockets.add(local);
    local.on("close", () => sockets.delete(local));
    local.pause();
    local.on("error", () => undefined);
    const remote = connect(target, "127.0.0.1", () => {
      remote.on("close", () => local.destroy());
      local.on("close", () => remote.destroy());
      remote.pipe(local);
      local.pipe(remote);
      local.resume();
    });
    remote.on("error", () => (entry.refused = true));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { server, port, sockets, accepted };
}

/** The bridge state that the extension mirrors to `chrome.storage.session`. */
function connectionState(harness: Harness): Promise<string | undefined> {
  return harness.worker.evaluate(async () => {
    const stored = await chrome.storage.session.get("connection");
    return (stored["connection"] as { state?: string } | undefined)?.state;
  });
}

test("BP-18: an attempt that hangs in a port forward ends at the deadline; the retry connects", async ({
  harness,
}) => {
  const forward = await startHangingForward(harness.bridgePort);
  const next: { close(): Promise<void> }[] = [];
  try {
    await harness.worker.evaluate(async (port) => {
      const stored = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({ settings: { ...(stored.settings as object), port } });
    }, forward.port);
    // Until the settings change runs `reconnectNow`, the state is that of the direct socket. The
    // extension writes "connecting" in the same task as `new WebSocket`, so a read after the
    // accept cannot get the old state.
    await expect.poll(() => forward.accepted.length).toBeGreaterThan(0);
    await expect.poll(() => connectionState(harness)).toBe("connected");

    // The server closes the socket with 1000 and exits. The next attempt hangs in the forward.
    await harness.stopServer();
    await expect
      .poll(() => forward.accepted.findIndex((c) => c.refused), { timeout: 5_000 })
      .toBeGreaterThanOrEqual(0);
    const hung = forward.accepted.findIndex((c) => c.refused);

    // A new server on the same port, as when the session server binds again (D-018).
    const server = await startServer(
      {
        ...envWithoutServerSettings(),
        LOCAL_CHROME_MCP_DATA_DIR: harness.dataDir,
        LOCAL_CHROME_MCP_PORT: String(harness.bridgePort),
      },
      harness.dataDir,
    );
    next.push(server);

    await expect.poll(() => connectionState(harness), { timeout: 20_000 }).toBe("connected");
    // The accept times of the forward stand for the starts of the attempts (`new WebSocket`).
    const retry = forward.accepted[hung + 1];
    expect(retry, JSON.stringify(forward.accepted)).toBeDefined();
    const gap = retry!.at - forward.accepted[hung]!.at;
    expect(gap).toBeGreaterThanOrEqual(DEADLINE_MS);
    expect(gap).toBeLessThanOrEqual(DEADLINE_MS + NEXT_STEP_MAX_MS + SCHEDULING_ALLOWANCE_MS);
    const result = await server.callTool("tabs_context_mcp");
    expect(result.isError, result.text).toBe(false);
  } finally {
    for (const server of next) await server.close().catch(() => undefined);
    const closed = new Promise<void>((resolve) => forward.server.close(() => resolve()));
    for (const socket of forward.sockets) socket.destroy();
    await closed;
  }
});
