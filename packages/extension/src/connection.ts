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
  RequestCancelParamsSchema,
  RequestSchema,
  SUBPROTOCOL_EXTENSION,
  SuccessSchema,
  type ErrorCode,
  type HelloParams,
} from "@local-chrome-mcp/shared";
import { setSessionId } from "./approvals.js";
import { updateBadge, type ConnectionStateName } from "./badge.js";
import { getSettings, type Settings } from "./settings.js";

export const KEEPALIVE_ALARM = "lcm-keepalive";

// TSD-01 section 7.
export const BACKOFF_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 16000, 30000];
const JITTER = 0.2;
const FAILURES_BEFORE_HINT = 3;
export const AUTH_FAILED_TEXT = "The server failed authentication: check the token";
export const PROTOCOL_MISMATCH_TEXT = "Protocol mismatch: rebuild the extension or the server";
export const REPLACED_TEXT = "Another browser profile connected";
/** TSD-01 section 6: after a 4001 close, retry every 250 ms for 5 s, then use the backoff. */
export const FAST_RECONNECT_INTERVAL_MS = 250;
export const FAST_RECONNECT_WINDOW_MS = 5000;
/** Close code for a failed server proof (RFC 6455 policy violation). */
const CLOSE_POLICY = 1008;
/**
 * D-107: the extension closes a socket whose hello result it has not verified within this time.
 * An estimate.
 */
export const CONNECT_DEADLINE_MS = 10_000;
export const CANNOT_CONNECT_TEXT =
  "Cannot connect: check the port, the token, and the VS Code port forward";

export interface ConnectionState {
  state: ConnectionStateName;
  lastError: string | undefined;
  sessionLabel: string | undefined;
  serverVersion: string | undefined;
  /** Close code of the last closed socket. B-021 reads it to apply the 4001, 4002, and 4003 rules. */
  lastCloseCode: number | undefined;
  /** Label from the reason of the last 4001 close. The popup owner label comes from the next hello. */
  newOwner: string | undefined;
}

/**
 * `callId` is the id of the call in the extension. It is unique in the service worker, also across
 * sockets. The request ids of the server start at 1 on each socket (TSD-01 section 3), so a call of
 * an old socket can have the same request id as a call of the current socket.
 */
export type RequestHandler = (method: string, params: unknown, callId: number) => Promise<unknown>;

const HELLO_ID = 1;
/** Session storage key that only `onHello` writes: the session label of the last accepted hello. */
const LAST_HELLO_LABEL_KEY = "lastHelloLabel";
/** Session storage key: 4002 or 4003 after a close with that code. Survives a service worker restart. */
const STOP_CODE_KEY = "stopCode";

/** `nonce` is the nonce of this socket's auth subprotocol. The `serverProof` covers it. */
let current: { id: number; ws: WebSocket; nonce: string } | null = null;
let nextSocketId = 1;
let starting = false;
let generation = 0;
let opened = false;
/** Id of the socket whose hello result was accepted. Server requests run only on this socket. */
let helloSocketId: number | null = null;
/** The running `serverProof` check of a socket. Requests on that socket wait for it (D-090). */
let helloCheck: { id: number; done: Promise<void> } | null = null;
let failures = 0;
let attempt = 0;
/** End of the 4001 fast reconnect window (ms since epoch). 0 when there is none. */
let fastUntil = 0;
/** The last write of the stop code. The gate waits for it. */
let stopWrite: Promise<unknown> = Promise.resolve();
let backoffTimer: ReturnType<typeof setTimeout> | undefined;
let pingTimer: ReturnType<typeof setInterval> | undefined;
let pongTimer: ReturnType<typeof setTimeout> | undefined;
/** The D-107 deadline of the current socket. Runs from `new WebSocket` to the verified hello. */
let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
let handler: RequestHandler | null = null;
let cancelHandler: ((callId: number) => void) | null = null;
/**
 * The server requests that have no response yet, by call id. `cancelled` is set when
 * `request.cancel` named the request. It then gets no response (TSD-01 section 9.2).
 */
const activeCalls = new Map<number, { socketId: number; requestId: number; cancelled: boolean }>();
let nextCallId = 1;
let stateListener: ((state: ConnectionStateName) => void) | null = null;
let lastSettings: Pick<Settings, "port" | "token"> = { port: 0, token: "" };

const status: ConnectionState = {
  state: "disconnected",
  lastError: undefined,
  sessionLabel: undefined,
  serverVersion: undefined,
  lastCloseCode: undefined,
  newOwner: undefined,
};

export function getConnectionState(): Readonly<ConnectionState> {
  return { ...status };
}

/** Register the handler for server requests. The router (B-019) calls this. Pass null to remove it. */
export function setRequestHandler(fn: RequestHandler | null): void {
  handler = fn;
}

/**
 * Register the handler for `request.cancel` (TSD-01 section 9.2). It gets the call id. Pass null
 * to remove it.
 */
export function setCancelHandler(fn: ((callId: number) => void) | null): void {
  cancelHandler = fn;
}

/**
 * Send a notification about a call to the server (`approval.waitStarted` and
 * `approval.waitStopped`, TSD-01 section 9.1). `params.requestId` is the call id. The message
 * contains the request id of the call instead. The message goes only to the socket of the call,
 * if that socket completed a verified hello and is open.
 */
export function sendNotification(method: string, params: Record<string, unknown>): void {
  if (!current || current.id !== helloSocketId || current.ws.readyState !== WebSocket.OPEN) return;
  const call = activeCalls.get(params["requestId"] as number);
  if (call?.socketId !== current.id) return;
  send(current.ws, { jsonrpc: "2.0", method, params: { ...params, requestId: call.requestId } });
}

/**
 * `request.cancel` on the socket `socketId`. It names a request of that socket. An unknown or
 * answered request id does nothing.
 */
function onCancel(socketId: number, params: unknown): void {
  const parsed = RequestCancelParamsSchema.safeParse(params);
  if (!parsed.success) return;
  for (const [callId, call] of activeCalls) {
    if (call.socketId !== socketId || call.requestId !== parsed.data.requestId) continue;
    call.cancelled = true;
    cancelHandler?.(callId);
    return;
  }
}

/** Register a listener for state changes. `background.ts` calls this. Pass null to remove it. */
export function setStateListener(fn: ((state: ConnectionStateName) => void) | null): void {
  stateListener = fn;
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
  stateListener?.(state);
  return publish();
}

function stopHeartbeat(): void {
  clearInterval(pingTimer);
  clearTimeout(pongTimer);
  pingTimer = pongTimer = undefined;
}

function clearDeadline(): void {
  clearTimeout(deadlineTimer);
  deadlineTimer = undefined;
}

function detach(): void {
  const old = current;
  current = null;
  stopHeartbeat();
  clearDeadline();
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
  backoffTimer = setTimeout(
    () => {
      backoffTimer = undefined;
      void connectNow();
    },
    Date.now() < fastUntil ? FAST_RECONNECT_INTERVAL_MS : backoffDelay(),
  );
}

function writeStopCode(code: number | undefined): void {
  stopWrite = (
    code === undefined
      ? chrome.storage.session.remove(STOP_CODE_KEY)
      : chrome.storage.session.set({ [STOP_CODE_KEY]: code })
  ).catch((err: unknown) => console.error("connection: cannot store the stop code", err));
}

async function readStopCode(): Promise<unknown> {
  await stopWrite;
  try {
    return (await chrome.storage.session.get(STOP_CODE_KEY))[STOP_CODE_KEY];
  } catch (err) {
    console.error("connection: cannot read the stop code", err);
    return undefined;
  }
}

/** The `newOwner` label of a 4001 close reason. Returns undefined for anything else. */
export function parseNewOwner(reason: unknown): string | undefined {
  if (typeof reason !== "string" || reason === "") return undefined;
  try {
    const owner = (JSON.parse(reason) as { newOwner?: unknown } | null)?.newOwner;
    return typeof owner === "string" ? owner : undefined;
  } catch {
    return undefined;
  }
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
  clearDeadline();
  deadlineTimer = setTimeout(() => {
    deadlineTimer = undefined;
    if (isCurrent()) onDeadline();
  }, CONNECT_DEADLINE_MS);

  ws.addEventListener("open", () => {
    if (!isCurrent()) return;
    opened = true;
    // The failure count stays: only a verified hello resets it (D-109).
    void setState("handshaking");
    void sendHello(ws, id);
  });
  ws.addEventListener("message", (ev: MessageEvent) => {
    if (!isCurrent()) return;
    void onMessage(ws, id, ev.data);
  });
  ws.addEventListener("close", (ev: CloseEvent) => {
    if (!isCurrent()) return;
    onClose(ev.code, ev.reason, helloSocketId === id);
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

/**
 * D-107: no verified hello within `CONNECT_DEADLINE_MS`. Close the socket, count a failure, and
 * use the backoff. A running `serverProof` check (D-090) then finds another current socket and stops.
 */
function onDeadline(): void {
  detach();
  status.lastCloseCode = CLOSE_CODES.NORMAL;
  failures += 1;
  const error =
    failures >= FAILURES_BEFORE_HINT && Date.now() >= fastUntil ? CANNOT_CONNECT_TEXT : undefined;
  void setState(error ? "error" : "disconnected", error);
  scheduleReconnect();
}

/** Wrong or missing `serverProof`: close with 1008 and use the backoff (TSD-01 section 2.3). */
async function failAuth(ws: WebSocket): Promise<void> {
  current = null;
  stopHeartbeat();
  clearDeadline();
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
  // A new server process clears the Allow Once hosts and the denied hosts (D-149).
  await setSessionId(hello.sessionId);
  if (current?.id !== id) return;
  attempt = 0;
  failures = 0;
  status.sessionLabel = hello.sessionLabel;
  status.serverVersion = hello.serverVersion;
  status.lastCloseCode = undefined;
  status.newOwner = undefined;
  fastUntil = 0;
  writeStopCode(undefined);
  helloSocketId = id;
  clearDeadline();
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
    if (ok.data.id === HELLO_ID) {
      const done = onHello(ws, id, ok.data.result);
      helloCheck = { id, done };
      await done;
    }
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
    if (helloSocketId !== id && helloCheck?.id === id) await helloCheck.done;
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
  if (!note.success || current?.id !== id) return;
  if (note.data.method === "pong") armPongTimer();
  else if (note.data.method === "request.cancel" && helloSocketId === id)
    onCancel(id, note.data.params);
}

function failure(
  id: number,
  code: number,
  message: string,
  errorCode?: ErrorCode,
  hint?: string,
): unknown {
  const data = errorCode ? { data: { code: errorCode, ...(hint ? { hint } : {}) } } : {};
  return { jsonrpc: "2.0", id, error: { code, message, ...data } };
}

async function onRequest(
  ws: WebSocket,
  socketId: number,
  id: number,
  method: string,
  params: unknown,
): Promise<void> {
  let reply: unknown;
  const callId = nextCallId++;
  const call = { socketId, requestId: id, cancelled: false };
  activeCalls.set(callId, call);
  if (!handler) {
    reply = failure(id, JSONRPC_ERRORS.METHOD_NOT_FOUND, `Method not found: ${method}`);
  } else {
    try {
      reply = { jsonrpc: "2.0", id, result: (await handler(method, params, callId)) ?? null };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const e = err as {
        rpcCode?: unknown;
        errorCode?: unknown;
        code?: unknown;
        hint?: unknown;
      } | null;
      if (typeof e?.rpcCode === "number") {
        const named = ErrorCodeSchema.safeParse(e.errorCode);
        const hint = typeof e.hint === "string" ? e.hint : undefined;
        reply = failure(id, e.rpcCode, message, named.success ? named.data : undefined, hint);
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
  activeCalls.delete(callId);
  if (current?.id === socketId && !call.cancelled) send(ws, reply);
}

function onClose(code: number, reason: string | undefined, verified: boolean): void {
  const wasOpened = opened;
  current = null;
  stopHeartbeat();
  clearDeadline();
  status.lastCloseCode = code;
  // 4003 counts only from a socket that completed a verified hello (D-042).
  if (code === CLOSE_CODES.PROTOCOL_MISMATCH || (code === CLOSE_CODES.REPLACED && verified)) {
    // Stop: no backoff timer. The alarm retries after 4002. Nothing retries after 4003.
    clearTimeout(backoffTimer);
    backoffTimer = undefined;
    fastUntil = 0;
    writeStopCode(code);
    void setState(
      "error",
      code === CLOSE_CODES.PROTOCOL_MISMATCH ? PROTOCOL_MISMATCH_TEXT : REPLACED_TEXT,
    );
    return;
  }
  writeStopCode(undefined);
  const fast = code === CLOSE_CODES.TAKEOVER;
  if (fast) {
    status.newOwner = parseNewOwner(reason);
    fastUntil = Date.now() + FAST_RECONNECT_WINDOW_MS;
  }
  let error: string | undefined;
  if (!wasOpened) {
    failures += 1;
    if (failures >= FAILURES_BEFORE_HINT && Date.now() >= fastUntil) error = CANNOT_CONNECT_TEXT;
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
  fastUntil = 0;
  writeStopCode(undefined);
  await stopWrite;
  await connectNow();
}

/**
 * Connect unless the last close was 4003. Used by the alarm, `boot()`, and the popup open message.
 * After 4002 it connects: a cold wake from the alarm must retry (TSD-04 section 3.1).
 */
export async function connectUnlessReplaced(): Promise<void> {
  if ((await readStopCode()) === CLOSE_CODES.REPLACED) return;
  await connectNow();
}

/** Create the keep-alive alarm. `onInstalled` and `onStartup` call it (TSD-04 section 3.1). */
export function createKeepAlive(): Promise<void> {
  return chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
}

/** Worker start: create the keep-alive alarm if Chrome lost it (D-107). */
export async function ensureKeepAlive(): Promise<void> {
  try {
    if (!(await chrome.alarms.get(KEEPALIVE_ALARM))) await createKeepAlive();
  } catch (err) {
    console.error("connection: cannot check the keep-alive alarm", err);
  }
}

/** Alarm trigger: connect at once if there is no socket and no attempt, except after 4003. */
export async function handleAlarm(name: string): Promise<void> {
  if (name !== KEEPALIVE_ALARM) return;
  await connectUnlessReplaced();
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
  clearDeadline();
  current = null;
  starting = false;
  opened = false;
  helloSocketId = null;
  helloCheck = null;
  fastUntil = 0;
  stopWrite = Promise.resolve();
  failures = 0;
  attempt = 0;
  handler = null;
  cancelHandler = null;
  activeCalls.clear();
  nextCallId = 1;
  stateListener = null;
  lastSettings = { port: 0, token: "" };
  Object.assign(status, {
    state: "disconnected",
    lastError: undefined,
    sessionLabel: undefined,
    serverVersion: undefined,
    lastCloseCode: undefined,
    newOwner: undefined,
  });
}
