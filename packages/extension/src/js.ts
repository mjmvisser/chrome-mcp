import {
  JSONRPC_ERRORS,
  type JsEvaluateParams,
  type JsEvaluateResult,
} from "@local-chrome-mcp/shared";
import { on, onDetached, send, sendIfAttached } from "./debugger.js";
import { RouterError, type CallContext } from "./router.js";

/** Output cap of `javascript_tool` in characters (TSD-02 section 3.6). */
export const MAX_OUTPUT_CHARS = 20000;
/** `safeStringify` limits (TSD-06 section 6). */
export const MAX_DEPTH = 6;
export const MAX_ARRAY_ITEMS = 2000;

/** The CDP `RemoteObject` fields that this module reads. */
export interface RemoteObject {
  type: string;
  subtype?: string;
  className?: string;
  value?: unknown;
  unserializableValue?: string;
  description?: string;
  objectId?: string;
}

interface ExceptionDetails {
  text: string;
  exception?: RemoteObject;
}

interface EvaluateResult {
  result: RemoteObject;
  exceptionDetails?: ExceptionDetails;
}

/** Subtypes that return `description` (TSD-06 section 6, step 3). */
const DESCRIBED_SUBTYPES = new Set([
  "node",
  "function",
  "error",
  "regexp",
  "date",
  "promise",
  "proxy",
  "weakmap",
  "weakset",
]);

/**
 * Runs in the page with `this` bound to the object (`Runtime.callFunctionOn`). It must not use
 * names from outside its body. Cycles give `[Circular]`. Objects deeper than `maxDepth` give
 * `[Object]` or `[Array]`. Arrays keep `maxItems` items and then a count of the rest. A BigInt
 * gives `<digits>n`.
 */
export function safeStringify(this: unknown, maxDepth: number, maxItems: number): string {
  const ancestors: object[] = [];
  const walk = (value: unknown, depth: number): unknown => {
    if (typeof value === "bigint") return `${value.toString()}n`;
    if (value === null || typeof value !== "object") return value;
    const toJSON = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === "function") return walk(toJSON.call(value), depth);
    if (ancestors.includes(value)) return "[Circular]";
    if (depth > maxDepth) return Array.isArray(value) ? "[Array]" : "[Object]";
    ancestors.push(value);
    let out: unknown;
    if (Array.isArray(value)) {
      const items = value.slice(0, maxItems).map((item: unknown) => {
        const mapped = walk(item, depth + 1);
        // JSON gives null for these array items.
        return mapped === undefined || typeof mapped === "function" || typeof mapped === "symbol"
          ? null
          : mapped;
      });
      if (value.length > maxItems) items.push(`[${value.length - maxItems} more items]`);
      out = items;
    } else {
      const record: Record<string, unknown> = {};
      for (const key of Object.keys(value)) {
        let item: unknown;
        try {
          item = (value as Record<string, unknown>)[key];
        } catch (err) {
          item = `[Thrown: ${String(err)}]`;
        }
        record[key] = walk(item, depth + 1);
      }
      out = record;
    }
    ancestors.pop();
    return out;
  };
  const json = JSON.stringify(walk(this, 1));
  return json === undefined ? "undefined" : json;
}

/** The `type` part of the output: the class name of an object, else the CDP type. */
function typeOf(object: RemoteObject): string {
  if (object.subtype === "null") return "null";
  return object.className ?? object.type;
}

/** Cut `text` to the output cap and add the marker (TSD-02 section 1). */
export function capOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  const rest = text.length - MAX_OUTPUT_CHARS;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n[truncated: ${rest} more characters; return a smaller value or a part of it]`;
}

/** The value text of a `RemoteObject` (TSD-06 section 6, step 3). */
async function valueOf(tabId: number, object: RemoteObject): Promise<string> {
  if (object.type === "undefined") return "undefined";
  if (object.unserializableValue !== undefined) return object.unserializableValue;
  if (object.objectId === undefined) return JSON.stringify(object.value) ?? "undefined";
  if (
    object.type === "function" ||
    object.type === "symbol" ||
    DESCRIBED_SUBTYPES.has(object.subtype ?? "")
  ) {
    return object.description ?? "";
  }
  const stringified = await send<EvaluateResult>(tabId, "Runtime.callFunctionOn", {
    objectId: object.objectId,
    functionDeclaration: safeStringify.toString(),
    arguments: [{ value: MAX_DEPTH }, { value: MAX_ARRAY_ITEMS }],
    returnByValue: true,
  });
  if (stringified.exceptionDetails || typeof stringified.result.value !== "string") {
    return object.description ?? "";
  }
  return stringified.result.value;
}

function objectIds(result: EvaluateResult): string[] {
  return [result.result.objectId, result.exceptionDetails?.exception?.objectId].filter(
    (id): id is string => id !== undefined,
  );
}

/**
 * `Runtime.releaseObject` for each object id (TSD-06 section 6, step 4). Failures do not matter.
 * It does not attach again after the user cancelled the infobar (B-104).
 */
function release(tabId: number, result: EvaluateResult): Promise<unknown> {
  return Promise.all(
    objectIds(result).map((objectId) =>
      sendIfAttached(tabId, "Runtime.releaseObject", { objectId }).catch(() => undefined),
    ),
  );
}

/** Map the result of `Runtime.evaluate` to the `js.evaluate` result (TSD-06 section 6, steps 2-5). */
export async function mapEvaluateResult(
  tabId: number,
  evaluated: EvaluateResult,
): Promise<JsEvaluateResult> {
  try {
    const details = evaluated.exceptionDetails;
    if (details) {
      return { exception: capOutput(details.exception?.description ?? details.text) };
    }
    return {
      type: typeOf(evaluated.result),
      value: capOutput(await valueOf(tabId, evaluated.result)),
    };
  } finally {
    await release(tabId, evaluated);
  }
}

/**
 * For each tab: the `js.evaluate` calls that timed out while their `Runtime.evaluate` has not
 * returned. Code after an `await` can block the renderer (D-089).
 */
const stuck = new Map<number, Set<object>>();

function markStuck(tabId: number, call: object): void {
  let calls = stuck.get(tabId);
  if (!calls) {
    calls = new Set();
    stuck.set(tabId, calls);
  }
  calls.add(call);
}

function unmarkStuck(tabId: number, call: object): void {
  const calls = stuck.get(tabId);
  if (!calls?.delete(call) || calls.size > 0) return;
  stuck.delete(tabId);
}

/** Forget the stuck calls of a tab whose debugger session ended. `background.ts` calls it. */
export function initJs(): void {
  onDetached((tabId) => {
    stuck.delete(tabId);
  });
}

/**
 * If a timed-out `js.evaluate` still blocks the tab, crash its renderer, so that `tabs.navigate`
 * can load a page (D-089). Resolves on the `Inspector.targetCrashed` event of the tab. Chrome
 * answers `Page.crash` only when the next navigation starts, with an error, so the answer only
 * ends the wait if it comes first. A navigation that starts before the crash does not load.
 * The tab id and the debugger session stay.
 */
export function crashIfStuck(tabId: number): Promise<void> {
  if (!stuck.delete(tabId)) return Promise.resolve();
  let off = (): void => undefined;
  const crashed = new Promise<void>((resolve) => {
    off = on("Inspector.targetCrashed", (crashedTabId) => {
      if (crashedTabId === tabId) resolve();
    });
    // Without a session, nothing runs in the tab that the extension started.
    sendIfAttached(tabId, "Page.crash").then(
      () => resolve(),
      () => resolve(),
    );
  });
  return crashed.finally(() => off());
}

/**
 * `TIMEOUT` for `js.evaluate`. Without a `hint`, the server adds its hint to reload the tab,
 * because code after an `await` can still block it (D-089). Cases where the tab is not blocked
 * give their own hint.
 */
function timeoutError(timeoutMs: number, message?: string, hint?: string): RouterError {
  return new RouterError(
    JSONRPC_ERRORS.APPLICATION,
    message ?? `The code did not finish within ${timeoutMs} ms.`,
    "TIMEOUT",
    hint,
  );
}

/**
 * `js.evaluate` (TSD-06 section 6). The timer runs for `timeoutMs` minus the time since the
 * call arrived at the extension (D-096), without the time of approval waits on the tab (D-152). If no time is left, the code does not run. When the
 * timer fires, the call fails with `TIMEOUT`, and a late result is dropped. The CDP `timeout`
 * stops synchronous code; Chrome then answers with an error, which also maps to `TIMEOUT`. Code
 * that runs after an `await` keeps running: Chrome refuses `Runtime.terminateExecution` from an
 * extension. If the timer fires before `Runtime.evaluate` returns, the tab counts as stuck
 * until it returns, and `tabs.navigate` crashes its renderer first (D-089).
 */
export async function jsEvaluate(
  params: JsEvaluateParams,
  context: CallContext,
): Promise<JsEvaluateResult> {
  const { tabId, code, timeoutMs } = params;
  const waitedMs = context.elapsedMs();
  const remainingMs = timeoutMs - waitedMs;
  if (remainingMs <= 0) {
    throw timeoutError(
      timeoutMs,
      `The code did not run: the call waited ${waitedMs} ms before it could start, and its timeoutMs is ${timeoutMs} ms.`,
      "The tab is not blocked. Call javascript_tool again, with a larger timeoutMs if the tab is busy.",
    );
  }
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let returned = false;
  let timedOut = false;
  const call = {};
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      if (returned) {
        reject(
          timeoutError(
            timeoutMs,
            `The code finished, but its result was not ready within ${timeoutMs} ms.`,
            "The code ran, and the tab is not blocked. Do not run it again for the same effect. Return a smaller value.",
          ),
        );
        return;
      }
      markStuck(tabId, call);
      reject(timeoutError(timeoutMs));
    }, remainingMs);
  });
  const evaluated = send<EvaluateResult>(tabId, "Runtime.evaluate", {
    expression: code,
    awaitPromise: true,
    returnByValue: false,
    userGesture: true,
    replMode: true,
    timeout: remainingMs,
  }).then(
    (result) => {
      returned = true;
      if (timedOut) {
        unmarkStuck(tabId, call);
        void release(tabId, result);
        throw timeoutError(timeoutMs);
      }
      return result;
    },
    (err: unknown) => {
      returned = true;
      if (timedOut) unmarkStuck(tabId, call);
      throw Date.now() - started >= remainingMs ? timeoutError(timeoutMs) : err;
    },
  );
  try {
    // The mapping can pass the deadline too. It then releases the objects when it ends.
    return await Promise.race([
      evaluated.then((result) => mapEvaluateResult(tabId, result)),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
