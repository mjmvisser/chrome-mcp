import {
  buildAuthSubprotocol,
  CLOSE_CODES,
  computeServerProof,
  generateNonce,
  ErrorCodeSchema,
  EXTENSION_PONG_TIMEOUT_MS,
  FailureSchema,
  HelloResultSchema,
  JSONRPC_ERRORS,
  NotificationSchema,
  PING_INTERVAL_MS,
  PROTOCOL_VERSION,
  RequestSchema,
  SUBPROTOCOL_EXTENSION,
  SuccessSchema,
  type ErrorCode,
  type HelloParams,
} from "@local-browser-mcp/shared";
import { updateBadge, type ConnectionStateName } from "./badge.js";
import { getSettings, type Settings } from "./settings.js";

export const KEEPALIVE_ALARM = "lbm-keepalive";

// TSD-01 section 7.
export const BACKOFF_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 16000, 30000];
const JITTER = 0.2;
const FAILURES_BEFORE_HINT = 3;
export const AUTH_FAILED_TEXT = "The server failed authentication: check the token";
/** Close code for a failed server proof (RFC 6455 policy violation). */
const CLOSE_POLICY = 1008;
export const CANNOT_CONNECT_TEXT =
  "Cannot connect: check the port, the token, and the VS Code port forward";

export interface ConnectionState {
  state: ConnectionStateName;
  lastError: string | undefined;
  sessionLabel: string | undefined;
  serverVersion: string | undefined;
  /** Close code of the last closed socket. B-021 reads it to apply the 4001, 4002, and 4003 rules. */
  lastCloseCode: number | undefined;
}

export type RequestHandler = (method: string, params: unknown) => Promise<unknown>;

const HELLO_ID = 1;
/** Session storage key that only `onHello` writes: the session label of the last accepted hello. */
const LAST_HELLO_LABEL_KEY = "lastHelloLabel";

/** `nonce` is the nonce of this socket's auth subprotocol. The `serverProof` covers it. */
let current: { id: number; ws: WebSocket; nonce: string } | null = null;
let nextSocketId = 1;
let starting = false;
let generation = 0;
let opened = false;
/** Id of the socket whose hello result was accepted. Server requests run only on this socket. */
let helloSocketId: number | null = null;
let failures = 0;
let attempt = 0;
let backoffTimer: ReturnType<typeof setTimeout> | undefined;
let pingTimer: ReturnType<typeof setInterval> | undefined;
let pongTimer: ReturnType<typeof setTimeout> | undefined;
let handler: RequestHandler | null = null;
let lastSettings: Pick<Settings, "port" | "token"> = { port: 0, token: "" };

const status: ConnectionState = {
  state: "disconnected",
  lastError: undefined,
  sessionLabel: undefined,
  serverVersion: undefined,
  lastCloseCode: undefined,
};

export function getConnectionState(): Readonly<ConnectionState> {
  return { ...status };
}

/** Register the handler for server requests. The router (B-019) calls this. Pass null to remove it. */
export function setRequestHandler(fn: RequestHandler | null): void {
  handler = fn;
}

async function publish(): Promise<void> {
  try {
    await chrome.storage.session.set({
      connection: {
        state: status.state,
        lastError: status.lastError,
        sessionLabel: status.sessionLabel,
        serverVersion: status.serverVersion,
      },
    });
    await updateBadge({
      state: status.state,
      lastError: status.lastError,
      sessionLabel: status.sessionLabel,
      port: lastSettings.port,
      hasToken: lastSettings.token !== "",
    });
  } catch (err) {
    console.error("connection: cannot publish state", err);
  }
}

function setState(state: ConnectionStateName, lastError?: string): Promise<void> {
  status.state = state;
  status.lastError = lastError;
  return publish();
}

function stopHeartbeat(): void {
  clearInterval(pingTimer);
  clearTimeout(pongTimer);
  pingTimer = pongTimer = undefined;
}

function detach(): void {
  const old = current;
  current = null;
  stopHeartbeat();
  if (!old) return;
  try {
    old.ws.close(CLOSE_CODES.NORMAL);
  } catch {
    // The socket is already closed.
  }
}

function backoffDelay(): number {
  const base = BACKOFF_DELAYS_MS[Math.min(attempt, BACKOFF_DELAYS_MS.length - 1)] ?? 30000;
  attempt += 1;
  return base * (1 - JITTER + 2 * JITTER * Math.random());
}

function scheduleReconnect(): void {
  clearTimeout(backoffTimer);
  backoffTimer = setTimeout(() => {
    backoffTimer = undefined;
    void connectNow();
  }, backoffDelay());
}

function send(ws: WebSocket, message: unknown): void {
  ws.send(JSON.stringify(message));
}

function chromeVersion(): string {
  return /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? "unknown";
}

/** Start a connection if no socket exists and no attempt runs. Safe to call from any trigger. */
export async function connectNow(): Promise<void> {
  if (current || starting) return;
  starting = true;
  const gen = generation;
  clearTimeout(backoffTimer);
  backoffTimer = undefined;
  try {
    const settings = await getSettings();
    if (gen !== generation) return; // A newer reconnect took over.
    lastSettings = { port: settings.port, token: settings.token };
    if (settings.token === "") {
      await setState("disconnected");
      return;
    }
    // `starting` stays set during the mac computation, so no second attempt begins.
    const nonce = generateNonce();
    let authProtocol: string;
    try {
      authProtocol = await buildAuthSubprotocol({
        token: settings.token,
        role: SUBPROTOCOL_EXTENSION,
        ts: Math.floor(Date.now() / 1000),
        nonce,
      });
    } catch (err) {
      failures += 1;
      void setState("error", err instanceof Error ? err.message : String(err));
      scheduleReconnect();
      return;
    }
    if (gen !== generation) return;
    // Open the socket before the next await, so `current` is set at once.
    if (openSocket(settings, authProtocol, nonce)) await setState("connecting", status.lastError);
  } finally {
    if (gen === generation) starting = false;
  }
}

/** Returns false when the socket cannot be created. The state is then `error` and a retry is scheduled. */
function openSocket(settings: Settings, authProtocol: string, nonce: string): boolean {
  const id = nextSocketId++;
  opened = false;
  let ws: WebSocket;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${settings.port}/`, [SUBPROTOCOL_EXTENSION, authProtocol]);
  } catch (err) {
    failures += 1;
    void setState("error", err instanceof Error ? err.message : String(err));
    scheduleReconnect();
    return false;
  }
  current = { id, ws, nonce };
  const isCurrent = (): boolean => current?.id === id;

  ws.addEventListener("open", () => {
    if (!isCurrent()) return;
    opened = true;
    failures = 0;
    void setState("handshaking");
    void sendHello(ws, id);
  });
  ws.addEventListener("message", (ev: MessageEvent) => {
    if (!isCurrent()) return;
    void onMessage(ws, id, ev.data);
  });
  ws.addEventListener("close", (ev: CloseEvent) => {
    if (!isCurrent()) return;
    onClose(ev.code);
  });
  ws.addEventListener("error", () => {
    // A close event always follows. Handle the failure there.
  });
  return true;
}

async function sendHello(ws: WebSocket, id: number): Promise<void> {
  const info = await chrome.runtime.getPlatformInfo();
  const params: HelloParams = {
    protocolVersion: PROTOCOL_VERSION,
    extensionVersion: chrome.runtime.getManifest().version,
    chromeVersion: chromeVersion(),
    platform: info.os,
  };
  if (current?.id !== id) return;
  send(ws, { jsonrpc: "2.0", id: HELLO_ID, method: "hello", params });
}

function armPongTimer(): void {
  clearTimeout(pongTimer);
  pongTimer = setTimeout(() => {
    // No pong for 45 s: drop the socket and reconnect.
    detach();
    status.lastCloseCode = CLOSE_CODES.HEARTBEAT_TIMEOUT;
    void setState("disconnected", "No pong from the server");
    scheduleReconnect();
  }, EXTENSION_PONG_TIMEOUT_MS);
}

function startHeartbeat(ws: WebSocket, id: number): void {
  clearInterval(pingTimer);
  pingTimer = setInterval(() => {
    if (current?.id === id) send(ws, { jsonrpc: "2.0", method: "ping" });
  }, PING_INTERVAL_MS);
  armPongTimer();
}

/** Wrong or missing `serverProof`: close with 1008 and use the backoff (TSD-01 section 2.3). */
async function failAuth(ws: WebSocket): Promise<void> {
  current = null;
  stopHeartbeat();
  try {
    ws.close(CLOSE_POLICY, "server proof failed");
  } catch {
    // The socket is already closed.
  }
  status.lastCloseCode = CLOSE_POLICY;
  scheduleReconnect();
  await setState("error", AUTH_FAILED_TEXT);
}

async function onHello(ws: WebSocket, id: number, result: unknown): Promise<void> {
  // The proof comes first: nothing from this result is used until it checks out.
  const nonce = current?.id === id ? current.nonce : undefined;
  if (nonce === undefined) return;
  const proof = (result as { serverProof?: unknown } | null)?.serverProof;
  const expected = await computeServerProof(lastSettings.token, nonce);
  if (current?.id !== id) return;
  if (typeof proof !== "string" || proof !== expected) {
    await failAuth(ws);
    return;
  }
  const parsed = HelloResultSchema.safeParse(result);
  if (!parsed.success) {
    detach();
    await setState("error", "Invalid hello result from the server");
    scheduleReconnect();
    return;
  }
  const hello = parsed.data;
  const stored = await chrome.storage.session.get(LAST_HELLO_LABEL_KEY);
  if (current?.id !== id) return;
  const previous = stored[LAST_HELLO_LABEL_KEY] as string | undefined;
  if (previous !== undefined && previous !== hello.sessionLabel) {
    await chrome.storage.session.remove("plan");
  }
  await chrome.storage.session.set({
    imageTier: hello.imageTier,
    [LAST_HELLO_LABEL_KEY]: hello.sessionLabel,
  });
  if (current?.id !== id) return;
  attempt = 0;
  failures = 0;
  status.sessionLabel = hello.sessionLabel;
  status.serverVersion = hello.serverVersion;
  status.lastCloseCode = undefined;
  helloSocketId = id;
  startHeartbeat(ws, id);
  await setState("connected");
}

async function onMessage(ws: WebSocket, id: number, data: unknown): Promise<void> {
  if (typeof data !== "string") return;
  let msg: unknown;
  try {
    msg = JSON.parse(data);
  } catch {
    return;
  }
  const ok = SuccessSchema.safeParse(msg);
  if (ok.success) {
    if (ok.data.id === HELLO_ID) await onHello(ws, id, ok.data.result);
    return;
  }
  const fail = FailureSchema.safeParse(msg);
  if (fail.success) {
    if (fail.data.id === HELLO_ID) {
      detach();
      await setState("error", fail.data.error.message);
      scheduleReconnect();
    }
    return;
  }
  const req = RequestSchema.safeParse(msg);
  if (req.success) {
    if (helloSocketId !== id) {
      // The hello result is not accepted yet: run nothing.
      const reply = failure(req.data.id, JSONRPC_ERRORS.INVALID_REQUEST, "Hello is not complete");
      if (current?.id === id) send(ws, reply);
      return;
    }
    await onRequest(ws, id, req.data.id, req.data.method, req.data.params);
    return;
  }
  const note = NotificationSchema.safeParse(msg);
  if (note.success && note.data.method === "pong" && current?.id === id) armPongTimer();
}

function failure(id: number, code: number, message: string, errorCode?: ErrorCode): unknown {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message, ...(errorCode ? { data: { code: errorCode } } : {}) },
  };
}

async function onRequest(
  ws: WebSocket,
  socketId: number,
  id: number,
  method: string,
  params: unknown,
): Promise<void> {
  let reply: unknown;
  if (!handler) {
    reply = failure(id, JSONRPC_ERRORS.METHOD_NOT_FOUND, `Method not found: ${method}`);
  } else {
    try {
      reply = { jsonrpc: "2.0", id, result: (await handler(method, params)) ?? null };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const e = err as { rpcCode?: unknown; errorCode?: unknown; code?: unknown } | null;
      if (typeof e?.rpcCode === "number") {
        const named = ErrorCodeSchema.safeParse(e.errorCode);
        reply = failure(id, e.rpcCode, message, named.success ? named.data : undefined);
      } else {
        const code = ErrorCodeSchema.safeParse(e?.code);
        reply = failure(
          id,
          JSONRPC_ERRORS.APPLICATION,
          message,
          code.success ? code.data : "INTERNAL",
        );
      }
    }
  }
  if (current?.id === socketId) send(ws, reply);
}

function onClose(code: number): void {
  const wasOpened = opened;
  current = null;
  stopHeartbeat();
  status.lastCloseCode = code;
  // B-021 (M2): add the 4001 (fast reconnect), 4002, and 4003 (alarm) rules here.
  // Until then every close uses the backoff.
  let error: string | undefined;
  if (!wasOpened) {
    failures += 1;
    if (failures >= FAILURES_BEFORE_HINT) error = CANNOT_CONNECT_TEXT;
  }
  void setState(error ? "error" : "disconnected", error);
  scheduleReconnect();
}

/** Close the socket and connect again at once. Call it when `port` or `token` changed. */
export async function reconnectNow(): Promise<void> {
  generation += 1;
  starting = false;
  clearTimeout(backoffTimer);
  backoffTimer = undefined;
  detach();
  attempt = 0;
  failures = 0;
  await connectNow();
}

/** Alarm trigger: connect at once if there is no socket and no attempt. */
export async function handleAlarm(name: string): Promise<void> {
  if (name !== KEEPALIVE_ALARM) return;
  // B-021 (M2): skip the connect after close code 4003.
  await connectNow();
}

/** Settings trigger: reconnect when `port` or `token` changed. */
export async function handleSettingsChange(
  oldValue: Pick<Settings, "port" | "token">,
  newValue: Pick<Settings, "port" | "token">,
): Promise<void> {
  if (oldValue.port === newValue.port && oldValue.token === newValue.token) return;
  await reconnectNow();
}

/** Forget all module state. Tests call it between cases. */
export function resetConnectionForTests(): void {
  generation += 1;
  clearTimeout(backoffTimer);
  backoffTimer = undefined;
  stopHeartbeat();
  current = null;
  starting = false;
  opened = false;
  helloSocketId = null;
  failures = 0;
  attempt = 0;
  handler = null;
  lastSettings = { port: 0, token: "" };
  Object.assign(status, {
    state: "disconnected",
    lastError: undefined,
    sessionLabel: undefined,
    serverVersion: undefined,
    lastCloseCode: undefined,
  });
}
