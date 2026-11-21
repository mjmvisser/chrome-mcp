import {
  isTimedMethod,
  JSONRPC_ERRORS,
  methodTimeoutMs,
  type ErrorCode,
} from "@local-chrome-mcp/shared";
import type { ZodType } from "zod";
import { attach, attachIfPossible } from "./debugger.js";
import { assertNoDialog, watchInterruptions } from "./dialogs.js";
import { gateTab } from "./permissions.js";

/** An error with an explicit JSON-RPC number. `connection.ts` maps it to a Failure. */
export class RouterError extends Error {
  constructor(
    readonly rpcCode: number,
    message: string,
    readonly errorCode?: ErrorCode,
  ) {
    super(message);
    this.name = "RouterError";
  }
}

/** What the router tells a handler about the call. */
export interface CallContext {
  /** Time in ms that the call waited in the per-tab queue (D-051). */
  waitedMs: number;
}

interface MethodDef {
  gated: boolean;
  /** The handler checks the target URL, so the gate skips the checks on the current URL (D-047). */
  checksTargetUrl?: boolean | undefined;
  params: ZodType;
  handler: (params: unknown, context: CallContext) => Promise<unknown>;
}

/**
 * Methods that skip the per-tab queue, so they work while a call waits on a dialog (D-034).
 * They also pass gate step 6 while a dialog is open (TSD-04 section 6).
 */
const UNQUEUED = new Set(["dialog.handle", "capture.screenshot"]);

const methods = new Map<string, MethodDef>();
const queues = new Map<number, Promise<void>>();

/** Gated methods with a `tabId` param run in the FIFO queue of that tab (D-034). */
export function registerMethod<P>(
  name: string,
  def: {
    gated: boolean;
    checksTargetUrl?: boolean;
    params: ZodType<P>;
    handler: (params: P, context: CallContext) => Promise<unknown>;
  },
): void {
  methods.set(name, def as MethodDef);
}

function tabIdOf(params: unknown): number | undefined {
  const id = (params as { tabId?: unknown } | null | undefined)?.tabId;
  return typeof id === "number" ? id : undefined;
}

async function run(
  method: string,
  def: MethodDef,
  params: unknown,
  waitedMs = 0,
): Promise<unknown> {
  const tabId = tabIdOf(params);
  if (def.gated && tabId !== undefined) {
    await (def.checksTargetUrl ? gateTab(tabId, { skipUrlChecks: true }) : gateTab(tabId));
    if (!UNQUEUED.has(method)) await assertNoDialog(tabId);
    // The debugger attaches on the first gated call, so dialogs from any call reach the
    // extension (D-026). `tabs.navigate` must work on pages that refuse a debugger (D-082).
    await (def.checksTargetUrl ? attachIfPossible(tabId) : attach(tabId));
  }
  return def.handler(params, { waitedMs });
}

function enqueue(tabId: number, task: () => Promise<unknown>): Promise<unknown> {
  const previous = queues.get(tabId) ?? Promise.resolve();
  const result = previous.then(task);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  queues.set(tabId, tail);
  void tail.then(() => {
    if (queues.get(tabId) === tail) queues.delete(tabId);
  });
  return result;
}

function formatIssue(issue: { path: PropertyKey[]; message: string }): string {
  const path = issue.path.map(String).join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

export function route(method: string, params: unknown): Promise<unknown> {
  const def = methods.get(method);
  if (!def) {
    return Promise.reject(
      new RouterError(JSONRPC_ERRORS.METHOD_NOT_FOUND, `Method not found: ${method}`),
    );
  }
  const parsed = def.params.safeParse(params);
  if (!parsed.success) {
    return Promise.reject(
      new RouterError(
        JSONRPC_ERRORS.INVALID_PARAMS,
        parsed.error.issues.map(formatIssue).join("; "),
      ),
    );
  }
  const tabId = tabIdOf(parsed.data);
  if (def.gated && tabId !== undefined && !UNQUEUED.has(method)) {
    const arrivedAt = Date.now();
    // A dialog or file chooser resolves the call at once, also while it waits in the queue.
    // The abandoned work goes on and its late result is dropped (TSD-04 section 8, D-083).
    const watch = watchInterruptions(tabId);
    const queued = enqueue(tabId, () => {
      // An interrupted call that has not started does not run (D-083).
      if (watch.fired) return watch.promise;
      // The server gave up on this call when its timer ran out. Running it now would repeat
      // an action that the agent has already seen fail (D-051).
      const waitedMs = Date.now() - arrivedAt;
      const timeoutMs = isTimedMethod(method)
        ? methodTimeoutMs(method, parsed.data as { timeoutMs?: number })
        : undefined;
      if (timeoutMs !== undefined && waitedMs >= timeoutMs) {
        throw new RouterError(
          JSONRPC_ERRORS.APPLICATION,
          `${method} waited ${waitedMs} ms in the tab queue and passed its ${timeoutMs} ms deadline.`,
          "TIMEOUT",
        );
      }
      return Promise.race([run(method, def, parsed.data, waitedMs), watch.promise]);
    });
    return Promise.race([queued, watch.promise]).finally(watch.cancel);
  }
  return run(method, def, parsed.data);
}

/** Forget all methods and queues. Tests call it between cases. */
export function resetRouterForTests(): void {
  methods.clear();
  queues.clear();
}
