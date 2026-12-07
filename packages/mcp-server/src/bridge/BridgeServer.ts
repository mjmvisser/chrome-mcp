import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import {
  AUTH_REPLAY_SECONDS,
  AUTH_SUBPROTOCOL_PREFIX,
  AUTH_WINDOW_SECONDS,
  ApprovalWaitStartedParamsSchema,
  ApprovalWaitStoppedParamsSchema,
  BridgeReleaseParamsSchema,
  CLOSE_CODES,
  computeClientMac,
  computeServerProof,
  ErrorCodeSchema,
  FailureSchema,
  HelloParamsSchema,
  JSONRPC_ERRORS,
  MAX_CLOSE_REASON_BYTES,
  MAX_PAYLOAD_BYTES,
  MessageSchema,
  PROTOCOL_VERSION,
  SuccessSchema,
  SERVER_IDLE_TIMEOUT_MS,
  SUBPROTOCOL_CONTROL,
  SUBPROTOCOL_EXTENSION,
  parseAuthSubprotocol,
  type BridgeReleaseResult,
  type HelloResult,
  type ImageTier,
} from "@local-chrome-mcp/shared";
import { z } from "zod";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import type { Logger } from "../log.js";
import { BridgeError } from "./BridgeError.js";
import { truncateUtf8 } from "../label.js";
import { NOT_OWNER } from "./ownership.js";

export { BridgeError } from "./BridgeError.js";

export interface BridgeServerOptions {
  host: string;
  port: number;
  token: string;
  /** Pins the extension Origin to `chrome-extension://<id>`. */
  extensionId?: string | undefined;
  imageTier: ImageTier;
  serverVersion: string;
  /** Called at `hello` time, so it can use the MCP clientInfo. */
  sessionLabel: () => string;
  log: Logger;
  /** Close the extension socket after this long with no message. Tests lower it. */
  idleTimeoutMs?: number;
  maxPayload?: number;
  /** Clock in milliseconds for the `ts` window and the replay cache. Tests inject it. */
  now?: () => number;
  /** A control connection that sends nothing is closed after this long. Default 5000. */
  controlIdleMs?: number;
  /** Test only: runs at the start of the handshake check, so a test can hold a handshake. */
  verifyHook?: (req: IncomingMessage) => Promise<void> | void;
}

/** The interval of the progress messages during an approval wait (TSD-01 section 9.1, D-152). */
export const PROGRESS_INTERVAL_MS = 60_000;

/** Sends one MCP progress message on the tool call of a request (TSD-01 section 9.1). */
export type ProgressSender = (progress: number, message: string) => void;

/** The `message` of a progress message (TSD-01 section 9.1). */
export function progressMessage(host: string): string {
  return `Waiting for the user to answer the approval prompt for ${host} in Chrome.`;
}

export interface RequestOptions {
  timeoutMs: number;
  /**
   * The cancel signal of the MCP tool call. On abort, the request rejects, and the server sends
   * `request.cancel` to the extension (TSD-01 section 9.2).
   */
  signal?: AbortSignal | undefined;
  /**
   * Set only when the tool call has a `progressToken`. The server calls it while the clock of
   * the request is stopped (TSD-01 section 9.1, D-152).
   */
  progress?: ProgressSender | undefined;
}

export interface StartOptions {
  /** Log an occupied port at debug, not warn. The ownership retry loop uses it. */
  quiet?: boolean;
}

export type StartResult = "listening" | "in-use" | { failed: string };

interface Pending {
  method: string;
  startedAt: number;
  /** The tab of the request: `params.tabId`, or the tab of its approval wait (`tabs.create`). */
  tabId: number | undefined;
  /** Undefined while the clock is stopped (TSD-01 section 9.1). */
  timer: NodeJS.Timeout | undefined;
  /** The timeout of the request in ms, without the stopped time. */
  timeoutMs: number;
  /** The time in ms that is left on the clock when it stops or starts again. */
  remainingMs: number;
  /** The time (ms since epoch) at which the clock started last. */
  runningSince: number;
  progress: ProgressSender | undefined;
  /** The number of the last progress message. It increases for each message of the request. */
  progressCount: number;
  /** Set while the server sends progress messages for the request. */
  progressTimer: NodeJS.Timeout | undefined;
  resolve: (value: unknown) => void;
  reject: (error: BridgeError) => void;
  /** Removes the abort listener of the cancel signal. */
  cleanup: () => void;
}

interface Connection {
  ws: WebSocket;
  nextId: number;
  pending: Map<number, Pending>;
  /** The approval waits of the extension, by request id (TSD-01 section 9.1). */
  waits: Map<number, { tabId: number; host: string }>;
  ready: boolean;
  /** Nonce of the auth subprotocol of this connection. The `serverProof` covers it. */
  nonce: string;
  idleTimer: NodeJS.Timeout | undefined;
}

interface Waiter {
  resolve: () => void;
  reject: (error: BridgeError) => void;
  timer: NodeJS.Timeout;
}

const DEFAULT_CONTROL_IDLE_MS = 5000;

/** A control connection carries one small request (TSD-01 section 5.3). */
const CONTROL_MAX_MESSAGE_BYTES = 4096;

/** WebSocket close code 1009 (RFC 6455). */
const CLOSE_MESSAGE_TOO_BIG = 1009;

/** The holder cuts `requesterLabel` to this many bytes (D-043). */
const REQUESTER_LABEL_MAX_BYTES = 100;

const HelloVersionSchema = z.object({ protocolVersion: z.number().int() });

/** Compares two base64url macs on equal-length buffers. */
function macEquals(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function offeredProtocols(req: IncomingMessage): string[] {
  const header = req.headers["sec-websocket-protocol"];
  const raw = Array.isArray(header) ? header.join(",") : (header ?? "");
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function roleOf(protocols: Iterable<string>): string | undefined {
  const roles = [...protocols].filter(
    (p) => p === SUBPROTOCOL_EXTENSION || p === SUBPROTOCOL_CONTROL,
  );
  return roles.length === 1 ? roles[0] : undefined;
}

/**
 * The reason of a 4001 close: JSON `{"newOwner":"<label>"}` of at most 123 bytes
 * (TSD-01 section 6). It cuts the label on a code point, so the JSON stays valid.
 * One pass: it adds the escaped size of each code point until the budget is full.
 */
export function takeoverReason(label: string): string {
  const budget = MAX_CLOSE_REASON_BYTES - Buffer.byteLength(JSON.stringify({ newOwner: "" }));
  let bytes = 0;
  let kept = "";
  for (const char of label) {
    bytes += Buffer.byteLength(JSON.stringify(char)) - 2;
    if (bytes > budget) break;
    kept += char;
  }
  return JSON.stringify({ newOwner: kept });
}

function tabIdOf(params: unknown): number | undefined {
  const id = (params as { tabId?: unknown } | null | undefined)?.tabId;
  return typeof id === "number" ? id : undefined;
}

function rawToString(data: RawData): string {
  if (typeof data === "string") return data;
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data as ArrayBuffer).toString("utf8");
}

export class BridgeServer {
  /**
   * Random ID of this server process, sent in each `hello` result (D-149, TSD-01 section 2.3).
   * The process makes one `BridgeServer`, so the ID does not change on a reconnect or a takeover.
   */
  readonly sessionId = randomBytes(16).toString("base64url");
  private readonly options: BridgeServerOptions;
  private readonly log: Logger;
  private wss: WebSocketServer | undefined;
  private extension: Connection | undefined;
  private mismatch = false;
  /** True after `close()`. A closed server never binds again. */
  private closed = false;
  /** True after a `bridge.release` until the next `start`. */
  private released = false;
  private readonly waiters = new Set<Waiter>();
  /** Nonces of accepted handshakes, with the time they expire (ms). */
  private readonly seenNonces = new Map<string, number>();
  /** Nonce of each accepted upgrade request, until the `connection` event takes it. */
  private readonly requestNonces = new WeakMap<IncomingMessage, string>();

  constructor(options: BridgeServerOptions) {
    this.options = options;
    this.log = options.log;
  }

  /** The bound port. Valid after `start` resolves with "listening". */
  get port(): number | undefined {
    const address = this.wss?.address();
    return address && typeof address === "object" ? address.port : undefined;
  }

  /** True while the listener is bound: this server is the owner. */
  get listening(): boolean {
    return this.wss !== undefined;
  }

  /** True when an extension has completed `hello`. */
  get ready(): boolean {
    return this.extension?.ready === true;
  }

  /**
   * Binds the listener. On EADDRINUSE it logs at warn and resolves "in-use"
   * (no retry here; `Ownership` retries). Other bind errors (EACCES,
   * EADDRNOTAVAIL) log at error and resolve `{ failed: reason }`. It can run again
   * after a release or a failed bind.
   */
  start(options: StartOptions = {}): Promise<StartResult> {
    if (this.closed) return Promise.resolve({ failed: "shutting down" });
    if (this.wss) return Promise.resolve("listening");
    return new Promise((resolve) => {
      const wss = new WebSocketServer({
        host: this.options.host,
        port: this.options.port,
        maxPayload: this.options.maxPayload ?? MAX_PAYLOAD_BYTES,
        perMessageDeflate: false,
        verifyClient: (info, callback) => void this.verifyClient(info.req, callback),
        handleProtocols: (protocols) => roleOf(protocols) ?? false,
      });
      const onStartError = (error: NodeJS.ErrnoException): void => {
        wss.close();
        if (error.code === "EADDRINUSE") {
          const message = `port ${this.options.port} is in use; running without a bridge`;
          if (options.quiet) this.log.debug(message);
          else this.log.warn(message);
          resolve("in-use");
        } else {
          const reason = `${error.code ?? "error"}: ${error.message}`;
          this.log.error(
            `cannot bind the bridge to ${this.options.host}:${this.options.port} (${reason})`,
          );
          resolve({ failed: reason });
        }
      };
      wss.once("error", onStartError);
      wss.once("listening", () => {
        wss.removeListener("error", onStartError);
        if (this.closed) {
          // `close()` ran while the bind was in progress.
          wss.close();
          resolve({ failed: "shutting down" });
          return;
        }
        wss.on("error", (error) => this.log.error(`bridge listener error: ${error.message}`));
        this.wss = wss;
        this.released = false;
        this.mismatch = false;
        this.log.info(`bridge listening on ${this.options.host}:${this.port}`);
        resolve("listening");
      });
      wss.on("connection", (ws, req) => this.onConnection(ws, req));
    });
  }

  /** Closes all sockets and the listener. Pending requests reject with NOT_CONNECTED. */
  async close(): Promise<void> {
    this.closed = true;
    const wss = this.wss;
    this.wss = undefined;
    for (const waiter of [...this.waiters]) {
      this.settleWaiter(waiter, new BridgeError("NOT_CONNECTED", "bridge closed"));
    }
    if (!wss) return;
    for (const client of wss.clients) client.close(CLOSE_CODES.NORMAL, "server shutdown");
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  }

  /**
   * Resolves when an extension has completed `hello`. Rejects at once with
   * PROTOCOL_MISMATCH if the last extension had another protocol version,
   * else with NOT_CONNECTED after `graceMs`.
   */
  waitReady(graceMs: number): Promise<void> {
    if (this.ready) return Promise.resolve();
    if (this.mismatch) return Promise.reject(this.mismatchError());
    if (this.released) return Promise.reject(this.takenOverError());
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        timer: setTimeout(
          () =>
            this.settleWaiter(
              waiter,
              new BridgeError("NOT_CONNECTED", `no extension connected within ${graceMs} ms`),
            ),
          graceMs,
        ),
      };
      this.waiters.add(waiter);
    });
  }

  /**
   * Sends a request to the extension. Rejects with a BridgeError. The timeout clock stops while
   * the tab of the request has an approval wait (TSD-01 section 9.1, D-152).
   */
  request(method: string, params: unknown, options: RequestOptions): Promise<unknown> {
    if (this.released) return Promise.reject(this.takenOverError());
    const connection = this.extension;
    if (!connection?.ready || connection.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new BridgeError("NOT_CONNECTED", "the extension is not connected"));
    }
    const { signal } = options;
    if (signal?.aborted) return Promise.reject(this.cancelledError(method));
    const id = connection.nextId++;
    return new Promise((resolve, reject) => {
      const onAbort = (): void => this.cancel(connection, id);
      const pending: Pending = {
        method,
        startedAt: Date.now(),
        tabId: tabIdOf(params),
        timer: undefined,
        timeoutMs: options.timeoutMs,
        remainingMs: options.timeoutMs,
        runningSince: Date.now(),
        progress: options.progress,
        progressCount: 0,
        progressTimer: undefined,
        resolve,
        reject,
        cleanup: () => signal?.removeEventListener("abort", onAbort),
      };
      connection.pending.set(id, pending);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (this.tabHasWait(connection, pending.tabId)) this.startProgress(connection, pending);
      else this.startClock(connection, id, pending);
      const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
      this.log.debug(`request ${method} id=${id} size=${payload.length}`);
      connection.ws.send(payload, (error) => {
        if (!error) return;
        this.removePending(connection, id);
        reject(new BridgeError("NOT_CONNECTED", `send failed: ${error.message}`));
      });
    });
  }

  private cancelledError(method: string): BridgeError {
    return new BridgeError("INTERNAL", `the MCP client cancelled the tool call during ${method}`);
  }

  /** Removes a pending request, its timer, and its abort listener. */
  private removePending(connection: Connection, id: number): Pending | undefined {
    const pending = connection.pending.get(id);
    if (!pending) return undefined;
    connection.pending.delete(id);
    clearTimeout(pending.timer);
    this.stopProgress(pending);
    pending.cleanup();
    return pending;
  }

  /** The MCP client cancelled the tool call: send `request.cancel` (TSD-01 section 9.2). */
  private cancel(connection: Connection, id: number): void {
    const pending = this.removePending(connection, id);
    if (!pending) return;
    this.log.debug(`request cancelled: ${pending.method} id=${id}`);
    this.send(connection, { jsonrpc: "2.0", method: "request.cancel", params: { requestId: id } });
    pending.reject(this.cancelledError(pending.method));
  }

  /** The host of the first approval wait on the tab, or undefined when the tab has no wait. */
  private waitHost(connection: Connection, tabId: number | undefined): string | undefined {
    if (tabId === undefined) return undefined;
    for (const wait of connection.waits.values()) if (wait.tabId === tabId) return wait.host;
    return undefined;
  }

  private tabHasWait(connection: Connection, tabId: number | undefined): boolean {
    return this.waitHost(connection, tabId) !== undefined;
  }

  /**
   * Send a progress message now, then one each `PROGRESS_INTERVAL_MS`, until the clock of the
   * request starts again (TSD-01 section 9.1). Does nothing without a `progressToken`.
   */
  private startProgress(connection: Connection, pending: Pending): void {
    if (!pending.progress || pending.progressTimer !== undefined) return;
    const send = (): void => {
      const host = this.waitHost(connection, pending.tabId);
      if (host === undefined) return;
      pending.progressCount += 1;
      pending.progress?.(pending.progressCount, progressMessage(host));
    };
    send();
    pending.progressTimer = setInterval(send, PROGRESS_INTERVAL_MS);
  }

  private stopProgress(pending: Pending): void {
    clearInterval(pending.progressTimer);
    pending.progressTimer = undefined;
  }

  private startClock(connection: Connection, id: number, pending: Pending): void {
    this.stopProgress(pending);
    if (pending.timer !== undefined) return;
    pending.runningSince = Date.now();
    pending.timer = setTimeout(() => {
      this.removePending(connection, id);
      const { method, timeoutMs } = pending;
      this.log.warn(`request timed out: ${method} id=${id} timeout=${timeoutMs} ms`);
      pending.reject(new BridgeError("TIMEOUT", `${method} timed out after ${timeoutMs} ms`));
    }, pending.remainingMs);
  }

  private stopClock(pending: Pending): void {
    if (pending.timer === undefined) return;
    clearTimeout(pending.timer);
    pending.timer = undefined;
    pending.remainingMs = Math.max(0, pending.remainingMs - (Date.now() - pending.runningSince));
  }

  /** `approval.waitStarted`: stop the clock of each pending request on the tab (TSD-01 section 9.1). */
  private onWaitStarted(connection: Connection, params: unknown): void {
    const parsed = ApprovalWaitStartedParamsSchema.safeParse(params);
    if (!parsed.success) return;
    const { requestId, tabId, host } = parsed.data;
    connection.waits.set(requestId, { tabId, host });
    // A `tabs.create` request has no `tabId`: its tab is the new tab of its wait.
    const own = connection.pending.get(requestId);
    if (own && own.tabId === undefined) own.tabId = tabId;
    for (const pending of connection.pending.values()) {
      if (pending.tabId !== tabId) continue;
      this.stopClock(pending);
      this.startProgress(connection, pending);
    }
  }

  /** `approval.waitStopped`: after the last wait on the tab, the clocks continue. */
  private onWaitStopped(connection: Connection, params: unknown): void {
    const parsed = ApprovalWaitStoppedParamsSchema.safeParse(params);
    if (!parsed.success) return;
    const tabId = connection.waits.get(parsed.data.requestId)?.tabId;
    if (tabId === undefined) return;
    connection.waits.delete(parsed.data.requestId);
    if (this.tabHasWait(connection, tabId)) return;
    for (const [id, pending] of connection.pending) {
      if (pending.tabId === tabId) this.startClock(connection, id, pending);
    }
  }

  private mismatchError(): BridgeError {
    return new BridgeError(
      "PROTOCOL_MISMATCH",
      "the extension protocol version differs from the server",
      "Ask the user to rebuild and reload the extension.",
    );
  }

  private takenOverError(): BridgeError {
    return new BridgeError(
      "BRIDGE_TAKEN_OVER",
      "another server took over the bridge",
      "Retry. The call takes the bridge back.",
    );
  }

  private settleWaiter(waiter: Waiter, error?: BridgeError): void {
    clearTimeout(waiter.timer);
    this.waiters.delete(waiter);
    if (error) waiter.reject(error);
    else waiter.resolve();
  }

  /**
   * Puts a nonce in the replay cache, as if a handshake had used it. `Ownership` calls it
   * for the nonce of its own control request, so a recorded copy cannot be replayed here.
   */
  markNonceUsed(nonce: string, ts: number): void {
    this.seenNonces.set(nonce, ts * 1000 + AUTH_REPLAY_SECONDS * 1000);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Never pass header values to the logger. TSD-01 section 2.2 sets the order of the checks. */
  private async verifyClient(
    req: IncomingMessage,
    callback: (result: boolean, code?: number, message?: string) => void,
  ): Promise<void> {
    const protocols = offeredProtocols(req);
    const reject = (status: number, reason: string): void => {
      this.log.warn(`rejected connection: ${reason} (HTTP ${status})`);
      callback(false, status, reason);
    };
    try {
      await this.options.verifyHook?.(req);
      const authOffers = protocols.filter((p) => p.startsWith(AUTH_SUBPROTOCOL_PREFIX));
      const auth =
        authOffers.length === 1 ? parseAuthSubprotocol(authOffers[0] as string) : undefined;
      if (!auth) return reject(401, "no single well-formed auth subprotocol");
      const role = roleOf(protocols);
      if (!role) return reject(400, "no single role subprotocol");
      const nowMs = this.now();
      if (Math.abs(nowMs / 1000 - auth.ts) > AUTH_WINDOW_SECONDS) {
        return reject(401, "auth timestamp outside the window");
      }
      for (const [nonce, expires] of this.seenNonces) {
        if (expires <= nowMs) this.seenNonces.delete(nonce);
      }
      if (this.seenNonces.has(auth.nonce)) return reject(401, "auth nonce already used");
      const expected = await computeClientMac(this.options.token, role, auth.ts, auth.nonce);
      if (!macEquals(auth.mac, expected)) return reject(401, "wrong auth mac");
      // Only a valid mac fills the cache, so failed attempts cannot grow it. The check and
      // the insert run with no await between them.
      if (this.seenNonces.has(auth.nonce)) return reject(401, "auth nonce already used");
      this.seenNonces.set(auth.nonce, nowMs + AUTH_REPLAY_SECONDS * 1000);
      const origin = req.headers.origin;
      if (role === SUBPROTOCOL_EXTENSION) {
        if (origin === undefined || !origin.startsWith("chrome-extension://")) {
          return reject(403, "extension origin required");
        }
        const id = this.options.extensionId;
        if (id && origin !== `chrome-extension://${id}`) {
          return reject(403, "extension id does not match the pin");
        }
      } else if (origin !== undefined) {
        return reject(403, "control role must not send an origin");
      }
      this.requestNonces.set(req, auth.nonce);
      callback(true);
    } catch (error) {
      this.log.error(`handshake check failed: ${error instanceof Error ? error.message : "error"}`);
      callback(false, 401, "authentication failed");
    }
  }

  private onConnection(ws: WebSocket, req: IncomingMessage): void {
    const nonce = this.requestNonces.get(req) ?? "";
    ws.on("error", (error) => this.log.warn(`socket error: ${error.message}`));
    if (ws.protocol === SUBPROTOCOL_CONTROL) {
      this.onControlConnection(ws, nonce);
      return;
    }
    const previous = this.extension;
    const connection: Connection = {
      ws,
      nextId: 1,
      pending: new Map(),
      waits: new Map(),
      ready: false,
      nonce,
      idleTimer: undefined,
    };
    this.extension = connection;
    if (previous) {
      this.log.warn("a newer extension connection replaced the older one");
      previous.ws.close(CLOSE_CODES.REPLACED, "replaced by a newer connection");
    }
    this.armIdleTimer(connection);
    ws.on("message", (data) => this.onExtensionMessage(connection, data));
    ws.on("close", (code) => this.onExtensionClose(connection, code));
  }

  /** A control connection accepts only `bridge.release`, answers once, and closes. */
  private onControlConnection(ws: WebSocket, nonce: string): void {
    const idle = setTimeout(
      () => ws.terminate(),
      this.options.controlIdleMs ?? DEFAULT_CONTROL_IDLE_MS,
    );
    ws.on("close", () => clearTimeout(idle));
    ws.once("message", (data) => {
      void this.onControlMessage(ws, nonce, data).catch((error: unknown) => {
        this.log.error(
          `control request failed: ${error instanceof Error ? error.message : "error"}`,
        );
        ws.terminate();
      });
    });
  }

  private async onControlMessage(ws: WebSocket, nonce: string, data: RawData): Promise<void> {
    let id: unknown = null;
    let method: unknown;
    let params: unknown;
    const text = rawToString(data);
    if (Buffer.byteLength(text) > CONTROL_MAX_MESSAGE_BYTES) {
      // `ws` has one `maxPayload` for the whole listener, so the check runs here.
      this.log.warn("control request too large; closing");
      ws.close(CLOSE_MESSAGE_TOO_BIG);
      return;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object") {
        if ("id" in parsed) id = parsed.id;
        if ("method" in parsed) method = parsed.method;
        if ("params" in parsed) params = parsed.params;
      }
    } catch {
      // The id stays null and the method stays undefined.
    }
    const fail = (code: number, message: string): void => {
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }), () =>
        ws.close(CLOSE_CODES.NORMAL),
      );
    };
    if (method !== "bridge.release")
      return fail(JSONRPC_ERRORS.METHOD_NOT_FOUND, "method not found");
    const request = BridgeReleaseParamsSchema.safeParse(params);
    if (!request.success) return fail(JSONRPC_ERRORS.INVALID_PARAMS, "invalid params");
    const previousLabel = this.options.sessionLabel();
    const serverProof = await computeServerProof(this.options.token, nonce);
    if (!this.wss) return fail(JSONRPC_ERRORS.APPLICATION, NOT_OWNER);
    const requester = truncateUtf8(request.data.requesterLabel, REQUESTER_LABEL_MAX_BYTES);
    this.log.warn(`takeover: releasing the bridge to "${requester}"`);
    // Close the listener first, so the port is free when the requester reads the reply.
    this.release(requester);
    const result: BridgeReleaseResult = { released: true, previousLabel, serverProof };
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, result }), () => ws.close(CLOSE_CODES.NORMAL));
  }

  /** owner to nonOwner: closes the extension socket with 4001 and the listener. */
  private release(newOwner: string): void {
    const wss = this.wss;
    this.wss = undefined;
    this.released = true;
    this.mismatch = false;
    const connection = this.extension;
    this.extension = undefined;
    if (connection) {
      connection.ready = false;
      clearTimeout(connection.idleTimer);
      this.rejectPending(
        connection,
        new BridgeError("BRIDGE_TAKEN_OVER", "another server took over the bridge"),
      );
      connection.ws.close(CLOSE_CODES.TAKEOVER, takeoverReason(newOwner));
    }
    for (const waiter of [...this.waiters]) this.settleWaiter(waiter, this.takenOverError());
    wss?.close();
  }

  private armIdleTimer(connection: Connection): void {
    clearTimeout(connection.idleTimer);
    connection.idleTimer = setTimeout(() => {
      this.log.warn("extension heartbeat timeout; closing");
      // A half-open peer never answers the close frame, so `close` fires only after the
      // ws close timeout. Fail the connection now.
      connection.ready = false;
      this.rejectPending(connection);
      connection.ws.close(CLOSE_CODES.HEARTBEAT_TIMEOUT, "heartbeat timeout");
    }, this.options.idleTimeoutMs ?? SERVER_IDLE_TIMEOUT_MS);
  }

  private onExtensionClose(connection: Connection, code: number): void {
    clearTimeout(connection.idleTimer);
    this.log.debug(`extension socket closed (code ${code})`);
    this.rejectPending(connection);
    if (this.extension === connection) {
      this.extension = undefined;
      this.log.info(`extension disconnected (code ${code})`);
    }
  }

  private rejectPending(connection: Connection, error?: BridgeError): void {
    connection.waits.clear();
    for (const id of [...connection.pending.keys()]) {
      const pending = this.removePending(connection, id);
      pending?.reject(
        error ?? new BridgeError("NOT_CONNECTED", `connection closed during ${pending.method}`),
      );
    }
  }

  private send(connection: Connection, message: object): void {
    if (connection.ws.readyState === WebSocket.OPEN) connection.ws.send(JSON.stringify(message));
  }

  private sendError(connection: Connection, id: number | null, code: number, text: string): void {
    this.send(connection, { jsonrpc: "2.0", id, error: { code, message: text } });
  }

  private onExtensionMessage(connection: Connection, data: RawData): void {
    this.armIdleTimer(connection);
    const text = rawToString(data);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      this.sendError(connection, null, JSONRPC_ERRORS.PARSE, "parse error");
      return;
    }
    const parsed = MessageSchema.safeParse(json);
    if (!parsed.success) {
      this.sendError(connection, null, JSONRPC_ERRORS.INVALID_REQUEST, "invalid request");
      return;
    }
    const message = parsed.data;
    if ("method" in message) {
      if (!connection.ready && message.method !== "hello") {
        this.log.debug(`ignored ${message.method} before hello`);
        return;
      }
      const id = "id" in message ? message.id : undefined;
      this.onExtensionCall(connection, message.method, id, message.params, text.length);
    } else if (connection.ready) {
      this.onResponse(connection, message.id, json, text.length);
    } else {
      this.log.debug("ignored response before hello");
    }
  }

  private onExtensionCall(
    connection: Connection,
    method: string,
    id: number | undefined,
    params: unknown,
    size: number,
  ): void {
    this.log.debug(`received ${method}${id === undefined ? "" : ` id=${id}`} size=${size}`);
    if (method === "ping" && id === undefined) {
      this.send(connection, { jsonrpc: "2.0", method: "pong" });
    } else if (method === "approval.waitStarted" && id === undefined) {
      this.onWaitStarted(connection, params);
    } else if (method === "approval.waitStopped" && id === undefined) {
      this.onWaitStopped(connection, params);
    } else if (method === "hello" && id !== undefined) {
      void this.onHello(connection, id, params);
    } else if (id !== undefined) {
      this.sendError(
        connection,
        id,
        JSONRPC_ERRORS.METHOD_NOT_FOUND,
        `method not found: ${method}`,
      );
    }
  }

  private async onHello(connection: Connection, id: number, params: unknown): Promise<void> {
    // Another version may use another hello shape, so compare the version first.
    const version = HelloVersionSchema.safeParse(params);
    if (version.success && version.data.protocolVersion !== PROTOCOL_VERSION) {
      this.mismatch = true;
      this.log.warn(
        `protocol mismatch: extension ${version.data.protocolVersion}, server ${PROTOCOL_VERSION}`,
      );
      connection.ws.close(CLOSE_CODES.PROTOCOL_MISMATCH, "protocol version mismatch");
      for (const waiter of [...this.waiters]) this.settleWaiter(waiter, this.mismatchError());
      return;
    }
    const parsed = HelloParamsSchema.safeParse(params);
    if (!parsed.success) {
      this.sendError(connection, id, JSONRPC_ERRORS.INVALID_PARAMS, parsed.error.message);
      return;
    }
    const hello = parsed.data;
    const serverProof = await computeServerProof(this.options.token, connection.nonce);
    if (connection.ws.readyState !== WebSocket.OPEN) return;
    const result: HelloResult = {
      protocolVersion: PROTOCOL_VERSION,
      serverVersion: this.options.serverVersion,
      sessionLabel: this.options.sessionLabel(),
      sessionId: this.sessionId,
      imageTier: this.options.imageTier,
      serverProof,
    };
    connection.ready = true;
    this.mismatch = false;
    this.send(connection, { jsonrpc: "2.0", id, result });
    this.log.info(
      `extension connected: version ${hello.extensionVersion}, chrome ${hello.chromeVersion}, ` +
        `${hello.platform}, protocol ${hello.protocolVersion}`,
    );
    for (const waiter of [...this.waiters]) this.settleWaiter(waiter);
  }

  private onResponse(connection: Connection, id: number, json: unknown, size: number): void {
    const pending = this.removePending(connection, id);
    if (!pending) {
      this.log.debug(`dropped late response id=${id} size=${size}`);
      return;
    }
    this.log.debug(
      `response ${pending.method} id=${id} ms=${Date.now() - pending.startedAt} size=${size}`,
    );
    const failure = FailureSchema.safeParse(json);
    if (failure.success) {
      const { message: text, data } = failure.data.error;
      const errorCode = ErrorCodeSchema.safeParse(data?.code);
      pending.reject(
        new BridgeError(errorCode.success ? errorCode.data : "INTERNAL", text, data?.hint),
      );
    } else {
      pending.resolve(SuccessSchema.parse(json).result);
    }
  }
}
