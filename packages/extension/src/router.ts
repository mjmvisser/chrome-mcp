import {
  isTimedMethod,
  JSONRPC_ERRORS,
  methodTimeoutMs,
  type ErrorCode,
} from "@local-chrome-mcp/shared";
import type { ZodType } from "zod";
import { cancelWait, stoppedMs } from "./approvals.js";
import { attach, attachIfPossible, reportDetached } from "./debugger.js";
import { assertNoDialog, watchInterruptions, type InterruptionWatch } from "./dialogs.js";
import { CancelledError, gateTab, loadAndWait, type GateCall } from "./permissions.js";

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
export interface CallContext extends GateCall {
  /**
   * The time in ms since the call arrived at the extension (D-096), without the time while its
   * tab had an approval wait (D-152).
   */
  elapsedMs(): number;
  /** `tabs.create`: the clock of the call stops during the approval waits of its new tab. */
  useTab(tabId: number): void;
}

/**
 * The clock of a call (D-051, D-152). It runs from the arrival of the call and stops while the
 * tab of the call has an approval wait.
 */
export function callClock(
  requestId: number,
  tabId: number | undefined,
  budgetMs: number | undefined,
  arrivedAt = Date.now(),
): CallContext {
  let tab = tabId;
  let base = tab === undefined ? 0 : stoppedMs(tab);
  const elapsedMs = (): number =>
    Date.now() - arrivedAt - (tab === undefined ? 0 : stoppedMs(tab) - base);
  return {
    requestId,
    elapsedMs,
    remainingMs: () => (budgetMs === undefined ? undefined : budgetMs - elapsedMs()),
    useTab: (id) => {
      tab = id;
      base = stoppedMs(id);
    },
  };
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
  /** The gate skips the checks on the current URL, and no URL is checked (`tabs.close`, D-159). */
  skipUrlChecks?: boolean | undefined;
  /** Default `attach`. */
  debugger?: DebuggerUse | undefined;
  params: ZodType;
  handler: (params: unknown, context: CallContext) => Promise<unknown>;
}

/**
 * Methods that skip the per-tab queue, so they work while a call waits on a dialog (D-034).
 * They also pass gate step 6 while a dialog is open (TSD-04 section 6). `tabs.close` must not
 * wait behind a call that waits for an approval, because that wait has no time limit (D-151).
 */
const UNQUEUED = new Set(["dialog.handle", "capture.screenshot", "tabs.close"]);

const methods = new Map<string, MethodDef>();
const queues = new Map<number, Promise<void>>();

/** Gated methods with a `tabId` param run in the FIFO queue of that tab (D-034). */
export function registerMethod<P>(
  name: string,
  def: {
    gated: boolean;
    checksTargetUrl?: boolean;
    skipUrlChecks?: boolean;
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

/**
 * Reload a discarded tab and wait for the main-frame load or load error, until the deadline. A
 * discarded tab answers no CDP command until it loads (D-091).
 */
function reloadDiscarded(tabId: number, context: CallContext): Promise<void> {
  return loadAndWait(
    tabId,
    () => chrome.tabs.reload(tabId),
    context.remainingMs(),
    `Tab ${tabId} was discarded, and its reload did not finish before the deadline.`,
  );
}

async function run(
  method: string,
  def: MethodDef,
  params: unknown,
  context: CallContext,
): Promise<unknown> {
  const tabId = tabIdOf(params);
  if (def.gated && tabId !== undefined) {
    const skipUrlChecks = def.checksTargetUrl === true || def.skipUrlChecks === true;
    const tab = await gateTab(tabId, { skipUrlChecks }, context);
    if (!UNQUEUED.has(method)) await assertNoDialog(tabId);
    // The debugger attaches on the first gated call, so dialogs from any call reach the
    // extension (D-026). Some methods must work on pages that refuse a debugger (D-082, D-094),
    // and screenshots do not attach at all (D-095). A discarded tab answers CDP commands only
    // after it loads (D-091): `tabs.navigate` loads it without the debugger, and other methods
    // reload it first.
    const use = def.debugger ?? "attach";
    if (use !== "none" && !(def.checksTargetUrl && tab.discarded)) {
      if (tab.discarded) await reloadDiscarded(tabId, context);
      await (use === "ifPossible" ? attachIfPossible(tabId) : attach(tabId));
    }
  }
  return def.handler(params, context);
}

/** The time in ms after which the server gives up on the call (D-051). */
function budgetOf(method: string, params: unknown): number | undefined {
  if (!isTimedMethod(method)) return undefined;
  return methodTimeoutMs(method, params as { timeoutMs?: number });
}

/**
 * The calls that have not ended, by call id (`GateCall.requestId`), for `request.cancel` (TSD-01
 * section 9.2).
 */
const calls = new Map<number, { cancelled: boolean }>();
/** Call ids for calls without one (tests). They are negative, so they never match a call id. */
let nextLocalId = -1;

/**
 * `request.cancel` (TSD-01 section 9.2, D-155). A call in the tab queue does not run. A call
 * that waits for an approval stops the wait. A call that runs continues. An unknown id does
 * nothing. `connection.ts` sends no response for the request.
 */
export function cancelRequest(requestId: number): void {
  const call = calls.get(requestId);
  if (!call) return;
  call.cancelled = true;
  cancelWait(requestId);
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
  context: CallContext,
  watch?: InterruptionWatch,
): Promise<unknown> {
  return call().catch((err: unknown) => {
    const remaining = context.remainingMs();
    const waited = !watch?.fired && (remaining === undefined || remaining > 0);
    if (waited) reportDetached(err);
    throw err;
  });
}

function formatIssue(issue: { path: PropertyKey[]; message: string }): string {
  const path = issue.path.map(String).join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

export function route(
  method: string,
  params: unknown,
  requestId = nextLocalId--,
): Promise<unknown> {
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
  const budget = budgetOf(method, parsed.data);
  const context = callClock(requestId, def.gated ? tabId : undefined, budget);
  const call = { cancelled: false };
  calls.set(requestId, call);
  const result = routeParsed(method, def, parsed.data, tabId, budget, context, call);
  void result.then(
    () => calls.delete(requestId),
    () => calls.delete(requestId),
  );
  return result;
}

function routeParsed(
  method: string,
  def: MethodDef,
  params: unknown,
  tabId: number | undefined,
  budget: number | undefined,
  context: CallContext,
  call: { cancelled: boolean },
): Promise<unknown> {
  if (def.gated && tabId !== undefined && !UNQUEUED.has(method)) {
    // A dialog or file chooser resolves the call at once, also while it waits in the queue.
    // The abandoned work goes on and its late result is dropped (TSD-04 section 8, D-083).
    const watch = watchInterruptions(tabId);
    const queued = enqueue(tabId, () => {
      // A cancelled call leaves the queue and does not run (D-155).
      if (call.cancelled) throw new CancelledError(context.requestId);
      // An interrupted call that has not started does not run (D-083).
      if (watch.fired) return watch.promise;
      // The server gave up on this call when its timer ran out. Running it now would repeat
      // an action that the agent has already seen fail (D-051). The time while the tab had an
      // approval wait does not count (D-152).
      const waitedMs = context.elapsedMs();
      if (budget !== undefined && waitedMs >= budget) {
        throw new RouterError(
          JSONRPC_ERRORS.APPLICATION,
          `${method} waited ${waitedMs} ms in the tab queue and passed its ${budget} ms deadline.`,
          "TIMEOUT",
        );
      }
      return Promise.race([
        runAndReport(() => run(method, def, params, context), context, watch),
        watch.promise,
      ]);
    });
    return Promise.race([queued, watch.promise]).finally(watch.cancel);
  }
  return runAndReport(() => run(method, def, params, context), context);
}

/** Forget all methods and queues. Tests call it between cases. */
export function resetRouterForTests(): void {
  methods.clear();
  queues.clear();
  calls.clear();
}
