import { JSONRPC_ERRORS } from "@local-chrome-mcp/shared";
import { GateError } from "./permissions.js";
import { RouterError } from "./router.js";
import { delay, messageOf } from "./util.js";

/** CDP protocol version for `chrome.debugger.attach` (TSD-04 section 7). */
const PROTOCOL_VERSION = "1.3";

/** The longest wait for the debugging infobar after the first attach (D-086). */
export const INFOBAR_WAIT_MS = 1000;
/** Time between two reads of the tab height while the extension waits for the infobar. */
export const INFOBAR_POLL_MS = 50;

/** `detachAll()` runs after this time with no bridge connection (TSD-04 section 7). */
export const BRIDGE_IDLE_DETACH_MS = 60_000;

/** Commands that run after each attach and after a re-adoption. All are idempotent. */
const ENABLE_COMMANDS: [string, Record<string, unknown>?][] = [
  ["Runtime.enable"],
  ["Log.enable"],
  ["Network.enable"],
  ["Page.enable"],
  ["Page.setInterceptFileChooserDialog", { enabled: true }],
];

/** Receives the `params` of one CDP event and the id of the tab that sent it. */
export type CdpEventHandler = (tabId: number, params: unknown) => void;

/** Receives the id of a tab whose debugger session ended, and the reason. */
export type DetachHandler = (tabId: number, reason: string) => void;

/** Receives the id of a tab where a debugger session of this extension started. */
export type AttachHandler = (tabId: number) => void;

const attached = new Set<number>();
const attaching = new Map<number, Promise<void>>();
/** Tabs whose session the user ended. The next gated call gets `DEBUGGER_DETACHED` once. */
const declined = new Set<number>();
/**
 * Tabs where the agent got `DEBUGGER_DETACHED` from `send` before the `onDetach` event arrived
 * (D-100). That event then does not mark the tab declined, so the agent gets the result once.
 */
const detachReported = new Set<number>();
/**
 * The `DEBUGGER_DETACHED` errors of `send` that did not reach the agent yet, with their tab id.
 * The router reports the error that the agent gets (B-108).
 */
const unreported = new WeakMap<Error, number>();
const eventHandlers = new Map<string, Set<CdpEventHandler>>();
const detachHandlers = new Set<DetachHandler>();
const attachHandlers = new Set<AttachHandler>();
let restored: Promise<void> | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

function isNotAttached(err: unknown): boolean {
  return /not attached/i.test(messageOf(err));
}

/** Chrome ended the session while the command ran. The command can have taken effect. */
function isDetachedDuring(err: unknown): boolean {
  return /detached while handling command/i.test(messageOf(err));
}

async function persist(): Promise<void> {
  await chrome.storage.session.set({ attachedTabIds: [...attached] });
}

function enableDomains(tabId: number): Promise<unknown[]> {
  return Promise.all(
    ENABLE_COMMANDS.map(([method, params]) =>
      chrome.debugger.sendCommand({ tabId }, method, params),
    ),
  );
}

/** Asks the tab's session for `1`. Rejects with "not attached" when this extension has no session. */
function probe(tabId: number): Promise<unknown> {
  return chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", { expression: "1" });
}

function drop(tabId: number): void {
  attached.delete(tabId);
  void persist();
}

/** Probe one tab from an earlier worker. Keep it if the session answers, drop it if not. */
async function readopt(tabId: number): Promise<void> {
  try {
    await probe(tabId);
    await enableDomains(tabId);
  } catch (err) {
    if (isNotAttached(err)) drop(tabId);
  }
}

/**
 * Re-adoption on wake (TSD-04 section 7). The stored tabs count as attached at once. Each probe
 * runs in the background: a probe on a tab with an open dialog gets no answer until the dialog
 * closes, so no call waits for it. `send` handles a session that ended while the worker slept.
 */
export function restoreAttached(): Promise<void> {
  restored ??= (async () => {
    const stored = await chrome.storage.session.get("attachedTabIds");
    const ids = (stored["attachedTabIds"] as number[] | undefined) ?? [];
    for (const id of ids) attached.add(id);
    for (const id of ids) void readopt(id);
  })();
  return restored;
}

/** Chrome refuses a debugger on a page that holds a frame of another extension (D-094). */
const OTHER_EXTENSION_FRAME = /cannot access a chrome-extension:\/\/ url of different extension/i;

function attachError(message: string, options?: ErrorOptions): GateError {
  if (OTHER_EXTENSION_FRAME.test(message)) {
    return new GateError(
      "DEBUGGER_BLOCKED",
      `Chrome refuses the debugger, because another extension has a frame in the page: ${message}`,
      options,
    );
  }
  if (/cannot access/i.test(message)) {
    return new GateError("RESTRICTED_URL", `The debugger cannot attach: ${message}`);
  }
  return new GateError("DEBUGGER_ATTACH_FAILED", `The debugger cannot attach: ${message}`);
}

/**
 * Wait until the tab height differs from `before`, for at most 1000 ms (D-086). The first
 * debugger session shows the infobar, which makes the viewport shorter.
 */
async function waitForInfobar(tabId: number, before: number | undefined): Promise<void> {
  const end = Date.now() + INFOBAR_WAIT_MS;
  while (Date.now() < end) {
    await delay(Math.min(INFOBAR_POLL_MS, end - Date.now()));
    if ((await chrome.tabs.get(tabId)).height !== before) return;
  }
}

async function attachNow(tabId: number): Promise<void> {
  // Chrome shows the infobar when the first debugger session of the extension starts.
  const first = attached.size === 0;
  const heightBefore = first ? (await chrome.tabs.get(tabId)).height : undefined;
  let adopted = false;
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
  } catch (err) {
    const message = messageOf(err);
    // The session can be this extension's own, from a worker that lost its state.
    adopted =
      /already attached/i.test(message) &&
      (await probe(tabId).then(
        () => true,
        () => false,
      ));
    if (!adopted) throw attachError(message);
  }
  try {
    await enableDomains(tabId);
  } catch (err) {
    await chrome.debugger.detach({ tabId }).catch(() => undefined);
    // Chrome fires no `onDetach` for this detach, so the handlers run here.
    notifyDetached(tabId, "detached");
    const message = messageOf(err);
    // The frame of another extension can load between the attach and these commands (D-094).
    if (OTHER_EXTENSION_FRAME.test(message)) throw attachError(message, { cause: err });
    throw new GateError("DEBUGGER_ATTACH_FAILED", `The debugger cannot attach: ${message}`, {
      cause: err,
    });
  }
  attached.add(tabId);
  detachReported.delete(tabId);
  notifyAttached(tabId);
  await persist();
  // An adopted session already has its infobar.
  if (first && !adopted) await waitForInfobar(tabId, heightBefore);
}

/**
 * Gate step 7 (TSD-04 section 6). Idempotent: concurrent calls share one attach per tab.
 * After the user ended the session, the first call fails with `DEBUGGER_DETACHED`.
 */
export async function attach(tabId: number): Promise<void> {
  await restoreAttached();
  if (declined.delete(tabId)) {
    throw new GateError(
      "DEBUGGER_DETACHED",
      `The debugger on tab ${tabId} was detached by the user or by DevTools.`,
    );
  }
  if (attached.has(tabId)) return;
  let pending = attaching.get(tabId);
  if (!pending) {
    pending = attachNow(tabId).finally(() => attaching.delete(tabId));
    attaching.set(tabId, pending);
  }
  await pending;
}

/**
 * Gate step 7 for `tabs.navigate` and the DOM tools (D-082, D-094), and the attach of the CDP
 * capture fallback (D-095). An attach failure does not fail the call, so the agent can leave
 * a page that refuses a debugger. A declined tab stays declined. Gives true if the tab has a
 * session after the call.
 */
export async function attachIfPossible(tabId: number): Promise<boolean> {
  await restoreAttached();
  if (declined.has(tabId)) return false;
  return attach(tabId).then(
    () => true,
    () => false,
  );
}

export function isAttached(tabId: number): boolean {
  return attached.has(tabId);
}

/** Chrome can also refuse a command when a frame of another extension loads (D-094). */
async function sendCommand<T>(
  tabId: number,
  method: string,
  params: Record<string, unknown> | undefined,
): Promise<T> {
  try {
    return (await chrome.debugger.sendCommand({ tabId }, method, params)) as T;
  } catch (err) {
    const message = messageOf(err);
    if (OTHER_EXTENSION_FRAME.test(message)) throw attachError(message, { cause: err });
    throw err;
  }
}

/**
 * `DEBUGGER_DETACHED` for a command that ran when Chrome ended the session (D-100). It does not
 * change the `declined` mark: `reportDetached` does that when the agent gets the error (B-108).
 */
function detachedDuring(tabId: number, method: string, err: unknown): RouterError {
  drop(tabId);
  const error = new RouterError(
    JSONRPC_ERRORS.APPLICATION,
    `The debugger session on tab ${tabId} ended while ${method} ran: ${messageOf(err)}`,
    "DEBUGGER_DETACHED",
    "The action may have run. Examine the page (for example with `computer` `screenshot` or `read_page`) before you repeat the action.",
  );
  unreported.set(error, tabId);
  return error;
}

/**
 * The router calls it with the error of a call whose result the agent still waits for (B-108).
 * A `DEBUGGER_DETACHED` error of `send` uses up the `declined` mark, so the next gated call
 * attaches again. If `onDetach` has not arrived yet, `detachReported` stops it from marking the
 * tab. Other errors change nothing.
 */
export function reportDetached(err: unknown): void {
  if (!(err instanceof Error)) return;
  const tabId = unreported.get(err);
  if (tabId === undefined) return;
  unreported.delete(err);
  if (!declined.delete(tabId)) detachReported.add(tabId);
}

/**
 * Send a CDP command to the tab. Attaches first if needed. If Chrome says that the session is
 * gone (it ended while the worker slept), attach again and send once more: Chrome did not run
 * the first command. If the session ends while the command runs, the call fails with
 * `DEBUGGER_DETACHED` and is not sent again (D-100).
 */
export async function send<T = unknown>(
  tabId: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<T> {
  await attach(tabId);
  try {
    return await sendCommand<T>(tabId, method, params);
  } catch (err) {
    if (isDetachedDuring(err)) throw detachedDuring(tabId, method, err);
    if (!isNotAttached(err)) throw err;
    drop(tabId);
    await attach(tabId);
    try {
      return await sendCommand<T>(tabId, method, params);
    } catch (retryErr) {
      if (isDetachedDuring(retryErr)) throw detachedDuring(tabId, method, retryErr);
      throw retryErr;
    }
  }
}

/**
 * Send a cleanup command only if the tab has a session (B-104). It never attaches, so it does
 * not bring the infobar back after the user cancelled it, and it does not use up the one
 * `DEBUGGER_DETACHED` result. Without a session, or when Chrome says that the session is gone
 * or ended during the command, it resolves and sends nothing more. Other CDP errors reject.
 */
export async function sendIfAttached(
  tabId: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<void> {
  await restoreAttached();
  if (!attached.has(tabId)) return;
  try {
    await sendCommand(tabId, method, params);
  } catch (err) {
    if (!isNotAttached(err) && !isDetachedDuring(err)) throw err;
    drop(tabId);
  }
}

/** Subscribe to a CDP event by method name. Returns the function that unsubscribes. */
export function on(method: string, handler: CdpEventHandler): () => void {
  let set = eventHandlers.get(method);
  if (!set) {
    set = new Set();
    eventHandlers.set(method, set);
  }
  set.add(handler);
  return () => {
    set.delete(handler);
  };
}

/** Subscribe to the end of a session, from Chrome or from `detach`. Returns the unsubscribe. */
export function onDetached(handler: DetachHandler): () => void {
  detachHandlers.add(handler);
  return () => {
    detachHandlers.delete(handler);
  };
}

/**
 * Subscribe to the start of a session: an attach, or the adoption of a session from an earlier
 * worker. The handlers run after the enable commands, so events of the session can come
 * first. Returns the unsubscribe.
 */
export function onAttached(handler: AttachHandler): () => void {
  attachHandlers.add(handler);
  return () => {
    attachHandlers.delete(handler);
  };
}

function notifyAttached(tabId: number): void {
  for (const handler of [...attachHandlers]) {
    try {
      handler(tabId);
    } catch (err) {
      console.error("debugger: attach handler failed", err);
    }
  }
}

function notifyDetached(tabId: number, reason: string): void {
  for (const handler of [...detachHandlers]) {
    try {
      handler(tabId, reason);
    } catch (err) {
      console.error("debugger: detach handler failed", err);
    }
  }
}

/** `chrome.debugger.onEvent` listener. `background.ts` registers it. */
export function handleDebuggerEvent(
  source: chrome.debugger.Debuggee,
  method: string,
  params?: object,
): void {
  const tabId = source.tabId;
  if (tabId === undefined) return;
  for (const handler of [...(eventHandlers.get(method) ?? [])]) {
    try {
      handler(tabId, params);
    } catch (err) {
      console.error(`debugger: handler for ${method} failed`, err);
    }
  }
}

/**
 * `chrome.debugger.onDetach` listener. `target_closed` drops the tab. Any other reason
 * (`canceled_by_user`, DevTools) also marks it declined, unless `send` already gave
 * `DEBUGGER_DETACHED` for this end of the session (D-100).
 */
export function handleDebuggerDetach(source: chrome.debugger.Debuggee, reason: string): void {
  const tabId = source.tabId;
  if (tabId === undefined) return;
  drop(tabId);
  const reported = detachReported.delete(tabId);
  if (reason !== "target_closed" && !reported) declined.add(tabId);
  notifyDetached(tabId, reason);
}

/** Detach from one tab. Chrome fires no `onDetach` for this, so the handlers run here. */
export async function detach(tabId: number): Promise<void> {
  await restoreAttached();
  if (!attached.has(tabId)) return;
  drop(tabId);
  await chrome.debugger.detach({ tabId }).catch(() => undefined);
  notifyDetached(tabId, "detached");
}

export async function detachAll(): Promise<void> {
  await restoreAttached();
  await Promise.all([...attached].map((tabId) => detach(tabId)));
}

/** Start the 60 s timer for `detachAll` when the bridge goes down; stop it when it comes back. */
export function bridgeConnectionChanged(connected: boolean): void {
  if (connected) {
    clearTimeout(idleTimer);
    idleTimer = undefined;
    return;
  }
  idleTimer ??= setTimeout(() => {
    idleTimer = undefined;
    void detachAll();
  }, BRIDGE_IDLE_DETACH_MS);
}

/** Forget all module state. Tests call it between cases. */
export function resetDebuggerForTests(): void {
  attached.clear();
  attaching.clear();
  declined.clear();
  detachReported.clear();
  eventHandlers.clear();
  detachHandlers.clear();
  attachHandlers.clear();
  restored = undefined;
  clearTimeout(idleTimer);
  idleTimer = undefined;
}
