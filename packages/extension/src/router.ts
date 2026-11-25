import {
  isTimedMethod,
  JSONRPC_ERRORS,
  methodTimeoutMs,
  type ErrorCode,
} from "@local-chrome-mcp/shared";
import type { ZodType } from "zod";
import { attach, attachIfPossible, reportDetached } from "./debugger.js";
import { assertNoDialog, watchInterruptions, type InterruptionWatch } from "./dialogs.js";
import { gateTab } from "./permissions.js";

/** An error with an explicit JSON-RPC number. `connection.ts` maps it to a Failure. */
export class RouterError extends Error {
  constructor(
    readonly rpcCode: number,
    message: string,
    readonly errorCode?: ErrorCode,
    /** Replaces the server's default hint for the error code. */
    readonly hint?: string,
  ) {
    super(message);
    this.name = "RouterError";
  }
}

/** What the router tells a handler about the call. */
export interface CallContext {
  /** Time in ms that the call waited in the per-tab queue (D-051). */
  waitedMs: number;
  /** The time (ms since epoch) at which the call arrived at the extension (D-096). */
  arrivedAt: number;
}

/**
 * Gate step 7 (TSD-04 section 6). `attach`: an attach failure fails the call. `ifPossible`: the
 * call runs without the debugger when the attach fails (D-082, D-094). `none`: no attach (D-095).
 */
export type DebuggerUse = "attach" | "ifPossible" | "none";

interface MethodDef {
  gated: boolean;
  /** The handler checks the target URL, so the gate skips the checks on the current URL (D-047). */
  checksTargetUrl?: boolean | undefined;
  /** Default `attach`. */
  debugger?: DebuggerUse | undefined;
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
    debugger?: DebuggerUse;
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

const ABORTED = "net::ERR_ABORTED";

/**
 * Reload a discarded tab and wait for the main-frame load or load error, until `deadline` (ms
 * since epoch). A discarded tab answers no CDP command until it loads (D-091). Chrome reports
 * ERR_ABORTED for a load that a newer navigation replaces, so it does not end the wait.
 */
async function reloadDiscarded(tabId: number, deadline: number | undefined): Promise<void> {
  const done: (() => void)[] = [];
  const loaded = new Promise<void>((resolve) => {
    const onLoad = (d: { tabId: number; frameId: number }): void => {
      if (d.tabId === tabId && d.frameId === 0) resolve();
    };
    const onError = (d: { tabId: number; frameId: number; error: string }): void => {
      if (d.error !== ABORTED) onLoad(d);
    };
    chrome.webNavigation.onCompleted.addListener(onLoad);
    chrome.webNavigation.onErrorOccurred.addListener(onError);
    done.push(() => {
      chrome.webNavigation.onCompleted.removeListener(onLoad);
      chrome.webNavigation.onErrorOccurred.removeListener(onError);
    });
  });
  const expired = new Promise<never>((_, reject) => {
    if (deadline === undefined) return;
    const timer = setTimeout(
      () => {
        reject(
          new RouterError(
            JSONRPC_ERRORS.APPLICATION,
            `Tab ${tabId} was discarded, and its reload did not finish before the deadline.`,
            "TIMEOUT",
          ),
        );
      },
      Math.max(0, deadline - Date.now()),
    );
    done.push(() => clearTimeout(timer));
  });
  try {
    await chrome.tabs.reload(tabId);
    await Promise.race([loaded, expired]);
  } finally {
    for (const fn of done) fn();
  }
}

async function run(
  method: string,
  def: MethodDef,
  params: unknown,
  deadline: number | undefined,
  arrivedAt: number,
  waitedMs = 0,
): Promise<unknown> {
  const tabId = tabIdOf(params);
  if (def.gated && tabId !== undefined) {
    const tab = await (def.checksTargetUrl
      ? gateTab(tabId, { skipUrlChecks: true })
      : gateTab(tabId));
    if (!UNQUEUED.has(method)) await assertNoDialog(tabId);
    // The debugger attaches on the first gated call, so dialogs from any call reach the
    // extension (D-026). Some methods must work on pages that refuse a debugger (D-082, D-094),
    // and screenshots do not attach at all (D-095). A discarded tab answers CDP commands only
    // after it loads (D-091): `tabs.navigate` loads it without the debugger, and other methods
    // reload it first.
    const use = def.debugger ?? "attach";
    if (use !== "none" && !(def.checksTargetUrl && tab.discarded)) {
      if (tab.discarded) await reloadDiscarded(tabId, deadline);
      await (use === "ifPossible" ? attachIfPossible(tabId) : attach(tabId));
    }
  }
  return def.handler(params, { waitedMs, arrivedAt });
}

/** The time (ms since epoch) at which the server gives up on the call (D-051). */
function deadlineOf(method: string, params: unknown, arrivedAt: number): number | undefined {
  if (!isTimedMethod(method)) return undefined;
  return arrivedAt + methodTimeoutMs(method, params as { timeoutMs?: number });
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

/**
 * Run the call. If it fails while the agent still waits for its result, report the error to
 * the debugger manager, so a `DEBUGGER_DETACHED` result uses up the `declined` mark (B-108). The
 * agent no longer waits after a dialog or file chooser resolved the call (D-083), or after the
 * deadline, when the server has already given up (D-051).
 */
function runAndReport(
  call: () => Promise<unknown>,
  deadline: number | undefined,
  watch?: InterruptionWatch,
): Promise<unknown> {
  return call().catch((err: unknown) => {
    const waited = !watch?.fired && (deadline === undefined || Date.now() < deadline);
    if (waited) reportDetached(err);
    throw err;
  });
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
  const arrivedAt = Date.now();
  const deadline = deadlineOf(method, parsed.data, arrivedAt);
  if (def.gated && tabId !== undefined && !UNQUEUED.has(method)) {
    // A dialog or file chooser resolves the call at once, also while it waits in the queue.
    // The abandoned work goes on and its late result is dropped (TSD-04 section 8, D-083).
    const watch = watchInterruptions(tabId);
    const queued = enqueue(tabId, () => {
      // An interrupted call that has not started does not run (D-083).
      if (watch.fired) return watch.promise;
      // The server gave up on this call when its timer ran out. Running it now would repeat
      // an action that the agent has already seen fail (D-051).
      const waitedMs = Date.now() - arrivedAt;
      if (deadline !== undefined && Date.now() >= deadline) {
        throw new RouterError(
          JSONRPC_ERRORS.APPLICATION,
          `${method} waited ${waitedMs} ms in the tab queue and passed its ${deadline - arrivedAt} ms deadline.`,
          "TIMEOUT",
        );
      }
      return Promise.race([
        runAndReport(
          () => run(method, def, parsed.data, deadline, arrivedAt, waitedMs),
          deadline,
          watch,
        ),
        watch.promise,
      ]);
    });
    return Promise.race([queued, watch.promise]).finally(watch.cancel);
  }
  return runAndReport(() => run(method, def, parsed.data, deadline, arrivedAt), deadline);
}

/** Forget all methods and queues. Tests call it between cases. */
export function resetRouterForTests(): void {
  methods.clear();
  queues.clear();
}
