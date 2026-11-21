import { timingSafeEqual } from "node:crypto";
import {
  BridgeReleaseResultSchema,
  buildAuthSubprotocol,
  computeServerProof,
  generateNonce,
  JSONRPC_ERRORS,
  SUBPROTOCOL_CONTROL,
} from "@local-browser-mcp/shared";
import { WebSocket } from "ws";
import type { Logger } from "../log.js";
import type { BridgeServer, StartResult } from "./BridgeServer.js";
import { BridgeError } from "./BridgeError.js";

export type OwnershipState = "owner" | "nonOwner" | "acquiring";

export interface OwnershipOptions {
  bridge: Pick<BridgeServer, "start" | "listening" | "markNonceUsed">;
  host: string;
  port: number;
  token: string;
  /** The session label. It goes in `bridge.release` (TSD-03 section 8). */
  sessionLabel: () => string;
  log: Logger;
  /** Timeout for one release request, from connect to response. Default 2000. */
  releaseTimeoutMs?: number;
  /** Delay between bind retries. Default 100. */
  bindRetryMs?: number;
  /** How long the bind retries run after a release. Default 2000. */
  bindWindowMs?: number;
}

/** The outcome of one `bridge.release` request. */
type ReleaseOutcome = "released" | "refused" | "tokenMismatch" | "failed";

const RELEASE_REQUEST_ID = 1;

/** A control connection gets one small reply, so the requester limits the frame size. */
const CONTROL_MAX_PAYLOAD = 4096;

/** The error message of a control reply from a server that already released the port. */
export const NOT_OWNER = "not the owner";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function proofEquals(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Port ownership of one server (TSD-01 section 8, D-008, D-018). The server binds at
 * startup and never takes over then. A tool call takes the port over with `ensure()`.
 */
export class Ownership {
  private readonly options: OwnershipOptions;
  private readonly log: Logger;
  private initial: Promise<StartResult> | undefined;
  private startResult: StartResult | undefined;
  private acquiring: Promise<void> | undefined;
  private lastState: OwnershipState | undefined;

  constructor(options: OwnershipOptions) {
    this.options = options;
    this.log = options.log;
  }

  get state(): OwnershipState {
    if (this.acquiring) return "acquiring";
    return this.options.bridge.listening ? "owner" : "nonOwner";
  }

  /** Binds at startup. A busy port gives `nonOwner`, with no takeover. */
  start(): Promise<StartResult> {
    this.initial ??= this.options.bridge.start().then((result) => {
      this.startResult = result;
      this.logState();
      return result;
    });
    return this.initial;
  }

  /**
   * Makes this server the owner, or throws a `BridgeError`: PORT_IN_USE,
   * TOKEN_MISMATCH, INTERNAL (bind failed). Concurrent calls share one attempt.
   */
  ensure(): Promise<void> {
    if (this.acquiring) return this.acquiring;
    // Wait for the startup bind. Check again after it, so `acquiring` is set at once.
    if (this.startResult === undefined) return this.start().then(() => this.ensure());
    if (typeof this.startResult === "object") {
      return Promise.reject(
        new BridgeError(
          "INTERNAL",
          `the bridge failed to bind its port (${this.startResult.failed})`,
        ),
      );
    }
    if (this.options.bridge.listening) return Promise.resolve();
    // Log owner -> nonOwner (a release since the last call) before the state is `acquiring`.
    this.logState();
    const attempt = this.acquire().finally(() => {
      this.acquiring = undefined;
      this.logState();
    });
    this.acquiring = attempt;
    this.logState();
    return attempt;
  }

  private logState(): void {
    const state = this.state;
    if (state === this.lastState) return;
    this.log.info(`ownership: ${this.lastState ?? "start"} -> ${state}`);
    this.lastState = state;
  }

  private async acquire(): Promise<void> {
    const portInUse = (why: string): BridgeError =>
      new BridgeError(
        "PORT_IN_USE",
        `the bridge port ${this.options.port} is held by another process (${why})`,
      );
    // Round 2 runs when another server won the race for the freed port.
    for (let round = 1; round <= 2; round++) {
      const outcome = await this.requestRelease();
      if (outcome === "tokenMismatch") {
        throw new BridgeError(
          "TOKEN_MISMATCH",
          "the server that holds the bridge port uses another token",
        );
      }
      if (outcome === "failed") throw portInUse("it did not release the port");
      const bound = await this.retryBind();
      if (bound === "listening") {
        this.log.warn(`took over the bridge on port ${this.options.port}`);
        return;
      }
      if (typeof bound === "object") {
        throw new BridgeError("INTERNAL", `the bridge failed to bind its port (${bound.failed})`);
      }
      this.log.warn(`lost the race for port ${this.options.port} (round ${round})`);
    }
    throw portInUse("another server took it first");
  }

  private async retryBind(): Promise<StartResult> {
    const { bridge, bindRetryMs = 100, bindWindowMs = 2000 } = this.options;
    const deadline = Date.now() + bindWindowMs;
    for (;;) {
      const result = await bridge.start({ quiet: true });
      if (result !== "in-use" || Date.now() >= deadline) return result;
      await sleep(bindRetryMs);
    }
  }

  /** One control connection: connect, `bridge.release`, check `serverProof`, close. */
  private requestRelease(): Promise<ReleaseOutcome> {
    const { host, port, token, releaseTimeoutMs = 2000 } = this.options;
    return new Promise((resolve) => {
      let ws: WebSocket | undefined;
      let done = false;
      const finish = (outcome: ReleaseOutcome, detail?: string): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (detail) this.log.warn(`release request: ${detail}`);
        ws?.terminate();
        resolve(outcome);
      };
      const timer = setTimeout(() => finish("failed", "timed out"), releaseTimeoutMs);
      const nonce = generateNonce();
      const ts = Math.floor(Date.now() / 1000);
      void buildAuthSubprotocol({ token, role: SUBPROTOCOL_CONTROL, ts, nonce }).then((auth) => {
        if (done) return;
        // After the takeover this server accepts the same proof. A recorded copy must fail.
        this.options.bridge.markNonceUsed(nonce, ts);
        const url = new URL("ws://localhost/");
        url.hostname = host.includes(":") ? `[${host}]` : host;
        url.port = String(port);
        const socket = new WebSocket(url, [SUBPROTOCOL_CONTROL, auth], {
          perMessageDeflate: false,
          maxPayload: CONTROL_MAX_PAYLOAD,
          handshakeTimeout: releaseTimeoutMs,
        });
        ws = socket;
        let replied = false;
        socket.on("unexpected-response", (_req, res) => {
          res.resume();
          const status = res.statusCode ?? 0;
          if (status === 401) finish("tokenMismatch");
          // 503 and 426: the holder closed its listener during this handshake (D-043).
          else if (status === 503 || status === 426) finish("refused");
          else finish("failed", `HTTP ${status}`);
        });
        socket.on("error", (error: NodeJS.ErrnoException) => {
          if (
            error.code === "ECONNREFUSED" ||
            error.code === "ECONNRESET" ||
            error.message === "socket hang up"
          ) {
            finish("refused");
          } else finish("failed", error.message);
        });
        // The owner closes the socket right after the reply, so a close can follow the
        // message before the proof check ends.
        socket.on("close", (code) => {
          if (replied) return;
          // Close 1000 with no reply: the holder released the port during this request.
          if (code === 1000) finish("refused");
          else finish("failed", "closed before a reply");
        });
        socket.on("open", () => {
          socket.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: RELEASE_REQUEST_ID,
              method: "bridge.release",
              params: { requesterLabel: this.options.sessionLabel() },
            }),
          );
        });
        socket.on("message", (data) => {
          replied = true;
          void this.checkReply(String(data), nonce).then((outcome) =>
            finish(
              outcome,
              outcome === "failed" ? "the holder is not a local-browser-mcp server" : undefined,
            ),
          );
        });
      });
    });
  }

  /**
   * An application error "not the owner" means another request released the port a
   * moment ago, so the port is being freed: `refused`. A result with a wrong `serverProof`
   * is `failed`.
   */
  private async checkReply(text: string, nonce: string): Promise<ReleaseOutcome> {
    try {
      const message = JSON.parse(text) as {
        id?: unknown;
        result?: unknown;
        error?: { code?: unknown; message?: unknown };
      };
      if (message.id !== RELEASE_REQUEST_ID) return "failed";
      if (
        message.error?.code === JSONRPC_ERRORS.APPLICATION &&
        message.error.message === NOT_OWNER
      ) {
        return "refused";
      }
      const result = BridgeReleaseResultSchema.safeParse(message.result);
      if (!result.success) return "failed";
      const expected = await computeServerProof(this.options.token, nonce);
      if (!proofEquals(result.data.serverProof, expected)) return "failed";
      this.log.info(`the holder "${result.data.previousLabel}" released the bridge`);
      return "released";
    } catch {
      return "failed";
    }
  }
}
