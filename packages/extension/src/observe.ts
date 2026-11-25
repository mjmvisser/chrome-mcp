import type {
  ConsoleEntry,
  ConsoleReadParams,
  ConsoleReadResult,
  NetworkEntry,
  NetworkReadParams,
  NetworkReadResult,
} from "@local-chrome-mcp/shared";
import { on, onAttached, onDetached, send } from "./debugger.js";
import type { RemoteObject } from "./js.js";
import { GateError } from "./permissions.js";
import { RouterError } from "./router.js";
import { messageOf } from "./util.js";

/** Console entries kept per tab (TSD-07 section 4). */
export const MAX_CONSOLE_ENTRIES = 1000;
/** Text cap of one console entry in characters (TSD-07 section 4). */
export const MAX_TEXT_CHARS = 2000;
/** Network entries kept per tab (TSD-07 section 4). */
export const MAX_NETWORK_ENTRIES = 1000;

/** The CDP `ObjectPreview` fields that this module reads. */
interface ObjectPreview {
  subtype?: string;
  overflow: boolean;
  properties: { name: string; type: string; subtype?: string; value?: string }[];
}

/** A console argument: a `RemoteObject` with the preview that Chrome adds to console arguments. */
export interface ConsoleArg extends RemoteObject {
  preview?: ObjectPreview;
}

interface CallFrame {
  url: string;
  lineNumber: number;
  columnNumber: number;
}

interface StackTrace {
  callFrames: CallFrame[];
}

interface ConsoleApiCalledParams {
  type: string;
  args: ConsoleArg[];
  executionContextId: number;
  timestamp: number;
  stackTrace?: StackTrace;
}

interface ExceptionThrownParams {
  timestamp: number;
  exceptionDetails: {
    text: string;
    lineNumber: number;
    columnNumber: number;
    url?: string;
    executionContextId?: number;
    exception?: ConsoleArg;
    stackTrace?: StackTrace;
  };
}

interface LogEntryAddedParams {
  entry: {
    level: string;
    text: string;
    timestamp: number;
    url?: string;
    lineNumber?: number;
    stackTrace?: StackTrace;
  };
}

interface ExecutionContextCreatedParams {
  context: { id: number; origin: string; auxData?: { type?: string } };
}

interface ExecutionContextDestroyedParams {
  executionContextId: number;
}

interface CdpResponse {
  status: number;
  mimeType: string;
  encodedDataLength: number;
  fromDiskCache?: boolean;
  fromPrefetchCache?: boolean;
}

interface RequestWillBeSentParams {
  requestId: string;
  /** The loader of the document that made the request. */
  loaderId: string;
  /** The frame of the request. The main frame id is the id of the tab's debugger target. */
  frameId?: string;
  request: { url: string; method: string; hasPostData?: boolean };
  /** Monotonic time in s. */
  timestamp: number;
  /** Time since epoch in s. */
  wallTime: number;
  type?: string;
  redirectResponse?: CdpResponse;
  initiator?: { url?: string; stack?: StackTrace };
}

interface ResponseReceivedParams {
  requestId: string;
  response: CdpResponse;
}

interface LoadingFinishedParams {
  requestId: string;
  timestamp: number;
  encodedDataLength: number;
}

interface LoadingFailedParams {
  requestId: string;
  timestamp: number;
  errorText: string;
}

interface FrameNavigatedParams {
  frame: { id: string; parentId?: string; url: string; loaderId: string };
}

/** An entry whose `pageUrl` is unknown until the first `chrome.tabs.get` of the tab resolves. */
type PendingEntry = Omit<ConsoleEntry, "pageUrl"> & { pageUrl?: string };

interface Stored {
  entry: PendingEntry;
  /** The dedupe key of a Runtime event (TSD-07 section 2.1). */
  key?: string | undefined;
}

/** A request entry whose `pageUrl` is unknown until the first page URL is known. */
type PendingRequest = Omit<NetworkEntry, "pageUrl" | "requestBody" | "responseBody"> & {
  pageUrl?: string;
};

interface StoredRequest {
  entry: PendingRequest;
  /** CDP `timestamp` of `requestWillBeSent`, in s. The durations use it. */
  startMono: number;
  hasPostData: boolean;
  finished: boolean;
  /** A redirect closed this entry. Its bodies are not asked for (TSD-07 section 3.3). */
  redirected: boolean;
  /** `responseReceived` arrived. It ends the document request of an iframe (D-108). */
  responded: boolean;
  frameId: string | undefined;
  document: boolean;
}

/** A request in flight (TSD-07 section 3.4). */
interface InFlightRequest {
  loaderId: string;
  frameId: string | undefined;
  document: boolean;
  /** `responseReceived` arrived. It ends the document request of an iframe (D-108). */
  responded: boolean;
}

/**
 * The capture state of one tab. The first event of the session or the end of the attach
 * creates it, so `captureSince` is the attach time (TSD-07 section 1).
 */
interface TabCapture {
  captureSince: number;
  /** The URL of the page now. Undefined until the first value is known. */
  pageUrl: string | undefined;
  /**
   * Resolves when the entries captured before the first page URL have their `pageUrl`.
   * Undefined until the page URL lookup starts.
   */
  ready: Promise<void> | undefined;
  console: Stored[];
  consoleKeys: Set<string>;
  consoleDropped: number;
  /**
   * The execution contexts of extensions, by id: content script isolated worlds and
   * `chrome-extension:` documents. Their console entries are dropped (D-131).
   */
  extensionContexts: Set<number>;
  network: StoredRequest[];
  /** Entries that wait for more events, by `requestId`. A redirect hop leaves this map. */
  networkOpen: Map<string, StoredRequest>;
  networkDropped: number;
  /**
   * The requests in flight, by `requestId` (TSD-07 section 3.4). It does not use the buffer, so
   * a dropped entry or a `clear` does not change the count.
   */
  inFlight: Map<string, InFlightRequest>;
  /** The frame id of the main frame. Undefined until it is known. */
  mainFrameId: string | undefined;
  /**
   * Resolves when the main frame id lookup is done (TSD-07 section 3.1). Undefined until the
   * lookup starts.
   */
  mainFrameReady: Promise<void> | undefined;
}

const captures = new Map<number, TabCapture>();

/**
 * The capture state of the tab, created on first use: the first event of the session or the
 * end of the attach. A worker that re-adopted a session has no attach, so there the first
 * event or read creates it.
 */
function captureOf(tabId: number): TabCapture {
  const existing = captures.get(tabId);
  if (existing) return existing;
  const capture: TabCapture = {
    captureSince: Date.now(),
    pageUrl: undefined,
    ready: undefined,
    console: [],
    consoleKeys: new Set(),
    consoleDropped: 0,
    extensionContexts: new Set(),
    network: [],
    networkOpen: new Map(),
    networkDropped: 0,
    inFlight: new Map(),
    mainFrameId: undefined,
    mainFrameReady: undefined,
  };
  captures.set(tabId, capture);
  return capture;
}

/**
 * Start the page URL lookup once, and give the promise that resolves when it is done. It
 * starts at the end of the attach: after `Page.enable`, each later commit sends
 * `Page.frameNavigated`, so the URL cannot be older than the events. A worker that re-adopted
 * a session starts it at the first read.
 */
function pageUrlReady(tabId: number, capture: TabCapture): Promise<void> {
  const fill = (url: string): void => {
    for (const stored of capture.console) stored.entry.pageUrl ??= url;
    for (const stored of capture.network) stored.entry.pageUrl ??= url;
    capture.pageUrl ??= url;
  };
  capture.ready ??= chrome.tabs.get(tabId).then(
    (tab) => fill(tab.url ?? ""),
    () => fill(""),
  );
  return capture.ready;
}

/** Add an entry. A key already in the buffer means a replayed message (OB-11). */
function push(tabId: number, entry: Omit<ConsoleEntry, "pageUrl">, key?: string): void {
  const capture = captureOf(tabId);
  if (key !== undefined) {
    if (capture.consoleKeys.has(key)) return;
    capture.consoleKeys.add(key);
  }
  capture.console.push({ entry: { ...entry, pageUrl: capture.pageUrl }, key });
  if (capture.console.length <= MAX_CONSOLE_ENTRIES) return;
  const oldest = capture.console.shift();
  if (oldest?.key !== undefined) capture.consoleKeys.delete(oldest.key);
  capture.consoleDropped += 1;
}

/** Cut the text at 2000 characters and add the truncation marker (TSD-02 section 1). */
export function capText(text: string): string {
  if (text.length <= MAX_TEXT_CHARS) return text;
  const rest = text.length - MAX_TEXT_CHARS;
  return `${text.slice(0, MAX_TEXT_CHARS)} [truncated: ${rest} more characters; read the value with javascript_tool]`;
}

function previewValue(property: ObjectPreview["properties"][number]): string {
  if (property.type === "string") return JSON.stringify(property.value ?? "");
  if (property.type === "undefined") return "undefined";
  if (property.subtype === "null") return "null";
  return property.value ?? property.type;
}

/** `{a: 1, b: "x", …}` for an object, `[1, 2, …]` for an array. */
function previewText(preview: ObjectPreview): string {
  const isArray = preview.subtype === "array";
  const items = preview.properties.map((p) =>
    isArray ? previewValue(p) : `${p.name}: ${previewValue(p)}`,
  );
  if (preview.overflow) items.push("…");
  return isArray ? `[${items.join(", ")}]` : `{${items.join(", ")}}`;
}

/**
 * The text of one argument (TSD-07 section 2.2). Only plain objects and arrays use the
 * preview; errors, nodes, dates, and other subtypes use `description`.
 */
export function argText(arg: ConsoleArg): string {
  if (arg.type === "undefined") return "undefined";
  if (arg.unserializableValue !== undefined) return arg.unserializableValue;
  if (arg.subtype === "null") return "null";
  if (arg.type === "string" || arg.type === "number" || arg.type === "boolean") {
    return String(arg.value);
  }
  if (arg.preview && (arg.subtype === undefined || arg.subtype === "array")) {
    return previewText(arg.preview);
  }
  return arg.description ?? arg.type;
}

function numberOf(arg: ConsoleArg): number {
  if (arg.type !== "number") return NaN;
  return typeof arg.value === "number" ? arg.value : Number(arg.unserializableValue);
}

/** The text that one format specifier gives for its argument. `%c` gives nothing. */
function applySpecifier(spec: string, arg: ConsoleArg): string {
  switch (spec) {
    case "d":
    case "i": {
      const n = numberOf(arg);
      return Number.isFinite(n) ? String(Math.trunc(n)) : "NaN";
    }
    case "f":
      return String(numberOf(arg));
    case "c":
      return "";
    default:
      return argText(arg);
  }
}

/**
 * The text of a console call: the specifiers `%s %d %i %f %o %O %c` in a first string argument
 * use the next arguments, and the arguments that are left follow, separated by spaces. A
 * specifier without an argument stays as it is. `%%` gives `%` and uses no argument.
 */
export function formatArgs(args: ConsoleArg[]): string {
  const [first, ...rest] = args;
  if (!first) return "";
  let next = 0;
  const parts: string[] = [];
  if (first.type === "string" && typeof first.value === "string") {
    parts.push(
      first.value.replace(/%([sdifoOc%])/g, (match, spec: string) => {
        if (spec === "%") return "%";
        const arg = rest[next];
        if (!arg) return match;
        next += 1;
        return applySpecifier(spec, arg);
      }),
    );
  } else {
    parts.push(argText(first));
  }
  for (const arg of rest.slice(next)) parts.push(argText(arg));
  return parts.join(" ");
}

/** CDP lines and columns start at 0. Entries use 1, as DevTools shows them. */
function locationOf(
  url: string | undefined,
  lineNumber: number | undefined,
  columnNumber?: number,
): Pick<ConsoleEntry, "url" | "line" | "column"> {
  if (!url) return {};
  return {
    url,
    ...(lineNumber === undefined ? {} : { line: lineNumber + 1 }),
    ...(columnNumber === undefined ? {} : { column: columnNumber + 1 }),
  };
}

const CONSOLE_LEVELS: Record<string, ConsoleEntry["level"]> = {
  warning: "warn",
  error: "error",
  info: "info",
  debug: "debug",
};

const LOG_LEVELS: Record<string, ConsoleEntry["level"]> = {
  verbose: "debug",
  info: "info",
  warning: "warn",
  error: "error",
};

const EXTENSION_SCHEME = "chrome-extension:";

/** Track the contexts of extensions: isolated worlds and `chrome-extension:` origins (D-131). */
export function handleExecutionContextCreated(tabId: number, params: unknown): void {
  const { context } = params as ExecutionContextCreatedParams;
  if (context.auxData?.type === "isolated" || context.origin.startsWith(EXTENSION_SCHEME)) {
    captureOf(tabId).extensionContexts.add(context.id);
  }
}

export function handleExecutionContextDestroyed(tabId: number, params: unknown): void {
  const { executionContextId } = params as ExecutionContextDestroyedParams;
  captures.get(tabId)?.extensionContexts.delete(executionContextId);
}

export function handleExecutionContextsCleared(tabId: number): void {
  captures.get(tabId)?.extensionContexts.clear();
}

/**
 * True if each frame of the stack has a `chrome-extension:` URL (D-134). Without stack frames,
 * `url` is the only frame. A page call through an extension wrapper keeps a page frame, so it
 * gives false. The console buffer and the network buffer use it.
 */
function hasOnlyExtensionFrames(stack: StackTrace | undefined, url: string | undefined): boolean {
  const frames = stack?.callFrames.length ? stack.callFrames.map((f) => f.url) : [url ?? ""];
  return frames.every((frameUrl) => frameUrl.startsWith(EXTENSION_SCHEME));
}

/**
 * True if the console entry comes from an extension: its execution context is the context of
 * an extension (D-131), or its stack has only extension frames (D-134).
 */
function isFromExtension(
  tabId: number,
  contextId: number | undefined,
  stack: StackTrace | undefined,
  url?: string,
): boolean {
  if (contextId !== undefined && captures.get(tabId)?.extensionContexts.has(contextId)) {
    return true;
  }
  return hasOnlyExtensionFrames(stack, url);
}

export function handleConsoleApiCalled(tabId: number, params: unknown): void {
  const p = params as ConsoleApiCalledParams;
  if (isFromExtension(tabId, p.executionContextId, p.stackTrace)) return;
  const top = p.stackTrace?.callFrames[0];
  push(
    tabId,
    {
      ts: p.timestamp,
      level: CONSOLE_LEVELS[p.type] ?? "log",
      kind: "console",
      text: capText(formatArgs(p.args)),
      ...locationOf(top?.url, top?.lineNumber, top?.columnNumber),
    },
    `console:${p.executionContextId}:${p.timestamp}`,
  );
}

/** `Runtime.enable` also replays exceptions, so they use the same dedupe. */
export function handleExceptionThrown(tabId: number, params: unknown): void {
  const p = params as ExceptionThrownParams;
  const d = p.exceptionDetails;
  if (isFromExtension(tabId, d.executionContextId, d.stackTrace, d.url)) return;
  const text = d.exception ? `${d.text} ${argText(d.exception)}` : d.text;
  const top = d.stackTrace?.callFrames[0];
  const location = d.url
    ? locationOf(d.url, d.lineNumber, d.columnNumber)
    : locationOf(top?.url, top?.lineNumber, top?.columnNumber);
  push(
    tabId,
    { ts: p.timestamp, level: "error", kind: "exception", text: capText(text), ...location },
    `exception:${d.executionContextId}:${p.timestamp}`,
  );
}

export function handleLogEntryAdded(tabId: number, params: unknown): void {
  const { entry } = params as LogEntryAddedParams;
  if (isFromExtension(tabId, undefined, entry.stackTrace, entry.url)) return;
  push(tabId, {
    ts: entry.timestamp,
    level: LOG_LEVELS[entry.level] ?? "log",
    kind: "browser",
    text: capText(entry.text),
    ...locationOf(entry.url, entry.lineNumber),
  });
}

/** Time from the start of the request to a CDP `timestamp`, in whole ms. */
function durationOf(stored: StoredRequest, timestamp: number): number {
  return Math.max(0, Math.round((timestamp - stored.startMono) * 1000));
}

function applyResponse(stored: StoredRequest, response: CdpResponse): void {
  stored.entry.status = response.status;
  stored.entry.mimeType = response.mimeType;
  stored.entry.fromCache = Boolean(response.fromDiskCache || response.fromPrefetchCache);
}

/** These connections stay open, so they never end with `loadingFinished` (TSD-07 section 3.4). */
const NEVER_FINISH_TYPES = new Set(["WebSocket", "EventSource"]);

/** Callbacks that run when the in-flight count of a tab changes, by tab. */
const inFlightListeners = new Map<number, Set<() => void>>();

/**
 * A `Document` request of a frame that is not the main frame (D-108). An unknown main frame
 * or an unknown request frame gives false.
 */
function isIframeDocument(
  capture: TabCapture,
  request: { document: boolean; frameId: string | undefined },
): boolean {
  return (
    request.document &&
    capture.mainFrameId !== undefined &&
    request.frameId !== undefined &&
    request.frameId !== capture.mainFrameId
  );
}

/**
 * The requests in flight that count: all but the document requests of iframes that have their
 * response (D-108).
 */
function countOf(capture: TabCapture): number {
  let count = 0;
  for (const request of capture.inFlight.values()) {
    if (!(request.responded && isIframeDocument(capture, request))) count += 1;
  }
  return count;
}

/** Change the capture state of a tab, and tell the listeners if the in-flight count changed. */
function updateInFlight(tabId: number, change: (capture: TabCapture) => void): void {
  const capture = captures.get(tabId);
  if (!capture) return;
  const before = countOf(capture);
  change(capture);
  if (countOf(capture) === before) return;
  for (const listener of [...(inFlightListeners.get(tabId) ?? [])]) listener();
}

/** The number of requests in flight in the tab (TSD-07 section 3.4). */
export function inFlightCount(tabId: number): number {
  const capture = captures.get(tabId);
  return capture ? countOf(capture) : 0;
}

/**
 * Call `onIdle` once, after the tab has had zero requests in flight for `quietMs`. A new request
 * restarts the wait. Returns the function that stops the wait.
 */
export function whenNetworkIdle(tabId: number, quietMs: number, onIdle: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = (): void => {
    clearTimeout(timer);
    timer = inFlightCount(tabId) === 0 ? setTimeout(onIdle, quietMs) : undefined;
  };
  let listeners = inFlightListeners.get(tabId);
  if (!listeners) {
    listeners = new Set();
    inFlightListeners.set(tabId, listeners);
  }
  listeners.add(check);
  check();
  return () => {
    clearTimeout(timer);
    listeners.delete(check);
    if (listeners.size === 0) inFlightListeners.delete(tabId);
  };
}

/**
 * Data URLs and requests from extensions are not captured: a `chrome-extension:` request URL,
 * or an initiator stack with only extension frames (D-134). Without stack frames, the initiator
 * URL is the only frame.
 */
function isIgnored(p: RequestWillBeSentParams): boolean {
  const { url } = p.request;
  if (url.startsWith("data:") || url.startsWith(EXTENSION_SCHEME)) return true;
  return hasOnlyExtensionFrames(p.initiator?.stack, p.initiator?.url);
}

/**
 * A new request. A redirect reuses the `requestId`: it closes the open entry with the redirect
 * status and opens a new entry (TSD-07 section 3.1).
 */
export function handleRequestWillBeSent(tabId: number, params: unknown): void {
  const p = params as RequestWillBeSentParams;
  const capture = captureOf(tabId);
  // The count includes the requests that the buffer ignores: they also end with
  // `loadingFinished` or `loadingFailed`. A redirect keeps the `requestId`, so it adds nothing.
  const isDocument = p.type === "Document";
  if (!NEVER_FINISH_TYPES.has(p.type ?? "")) {
    updateInFlight(tabId, (c) =>
      c.inFlight.set(p.requestId, {
        loaderId: p.loaderId,
        frameId: p.frameId,
        document: isDocument,
        responded: false,
      }),
    );
  }
  const previous = capture.networkOpen.get(p.requestId);
  if (p.redirectResponse && previous) {
    applyResponse(previous, p.redirectResponse);
    previous.entry.durationMs = durationOf(previous, p.timestamp);
    previous.entry.encodedBytes = p.redirectResponse.encodedDataLength;
    previous.redirected = true;
    capture.networkOpen.delete(p.requestId);
  }
  if (isIgnored(p)) return;
  const stored: StoredRequest = {
    entry: {
      requestId: p.requestId,
      url: p.request.url,
      method: p.request.method,
      resourceType: p.type ?? "Other",
      startTime: p.wallTime * 1000,
      pageUrl: capture.pageUrl,
    },
    startMono: p.timestamp,
    hasPostData: p.request.hasPostData === true,
    finished: false,
    redirected: false,
    responded: false,
    frameId: p.frameId,
    document: isDocument,
  };
  capture.network.push(stored);
  capture.networkOpen.set(p.requestId, stored);
  if (capture.network.length <= MAX_NETWORK_ENTRIES) return;
  const oldest = capture.network.shift();
  if (oldest && capture.networkOpen.get(oldest.entry.requestId) === oldest) {
    capture.networkOpen.delete(oldest.entry.requestId);
  }
  capture.networkDropped += 1;
}

export function handleResponseReceived(tabId: number, params: unknown): void {
  const p = params as ResponseReceivedParams;
  updateInFlight(tabId, (c) => {
    const request = c.inFlight.get(p.requestId);
    if (request) request.responded = true;
  });
  const stored = captures.get(tabId)?.networkOpen.get(p.requestId);
  if (!stored) return;
  applyResponse(stored, p.response);
  stored.responded = true;
}

export function handleLoadingFinished(tabId: number, params: unknown): void {
  const p = params as LoadingFinishedParams;
  updateInFlight(tabId, (c) => c.inFlight.delete(p.requestId));
  const capture = captures.get(tabId);
  const stored = capture?.networkOpen.get(p.requestId);
  if (!capture || !stored) return;
  stored.finished = true;
  stored.entry.durationMs = durationOf(stored, p.timestamp);
  stored.entry.encodedBytes = p.encodedDataLength;
  capture.networkOpen.delete(p.requestId);
}

export function handleLoadingFailed(tabId: number, params: unknown): void {
  const p = params as LoadingFailedParams;
  updateInFlight(tabId, (c) => c.inFlight.delete(p.requestId));
  const capture = captures.get(tabId);
  const stored = capture?.networkOpen.get(p.requestId);
  if (!capture || !stored) return;
  stored.entry.failed = true;
  stored.entry.errorText = p.errorText;
  stored.entry.durationMs = durationOf(stored, p.timestamp);
  capture.networkOpen.delete(p.requestId);
}

/**
 * A main-frame navigation changes the page URL of later entries and gives the main frame id.
 * Buffers stay. The requests of the old document and its frames leave the in-flight count,
 * because Chrome does not always send an end event for them. The requests of the new document
 * have its `loaderId`.
 */
export function handleFrameNavigated(tabId: number, params: unknown): void {
  const { frame } = params as FrameNavigatedParams;
  if (frame.parentId !== undefined) return;
  captureOf(tabId).pageUrl = frame.url;
  updateInFlight(tabId, (c) => {
    c.mainFrameId = frame.id;
    for (const [requestId, request] of c.inFlight) {
      if (request.loaderId !== frame.loaderId) c.inFlight.delete(requestId);
    }
  });
}

/**
 * Start the main frame id lookup once, and give the promise that resolves when it is done. The
 * main frame id is the id of the tab's debugger target. The lookup starts at the end of the
 * attach. A worker that re-adopted a session starts it at the first read. A main-frame
 * `Page.frameNavigated` that came first keeps its value.
 */
function lookUpMainFrame(tabId: number, capture: TabCapture): Promise<void> {
  capture.mainFrameReady ??= chrome.debugger.getTargets().then(
    (targets) => {
      const id = targets.find((t) => t.tabId === tabId && t.type === "page")?.id;
      if (id === undefined || captures.get(tabId) !== capture) return;
      updateInFlight(tabId, (c) => {
        c.mainFrameId ??= id;
      });
    },
    () => undefined,
  );
  return capture.mainFrameReady;
}

/**
 * Subscribe to the CDP events. Buffers and the in-flight count clear when the session ends or
 * the tab closes.
 */
export function initObserve(): void {
  on("Runtime.consoleAPICalled", handleConsoleApiCalled);
  on("Runtime.exceptionThrown", handleExceptionThrown);
  on("Log.entryAdded", handleLogEntryAdded);
  on("Runtime.executionContextCreated", handleExecutionContextCreated);
  on("Runtime.executionContextDestroyed", handleExecutionContextDestroyed);
  on("Runtime.executionContextsCleared", handleExecutionContextsCleared);
  on("Network.requestWillBeSent", handleRequestWillBeSent);
  on("Network.responseReceived", handleResponseReceived);
  on("Network.loadingFinished", handleLoadingFinished);
  on("Network.loadingFailed", handleLoadingFailed);
  on("Page.frameNavigated", handleFrameNavigated);
  onAttached((tabId) => {
    const capture = captureOf(tabId);
    void pageUrlReady(tabId, capture);
    void lookUpMainFrame(tabId, capture);
  });
  onDetached((tabId) => {
    captures.delete(tabId);
  });
}

/** A case-insensitive regular expression. An invalid one gives `INVALID_ARGUMENT`. */
function regexOf(name: string, pattern: string | undefined): RegExp | undefined {
  if (pattern === undefined) return undefined;
  try {
    return new RegExp(pattern, "i");
  } catch (err) {
    throw new GateError(
      "INVALID_ARGUMENT",
      `${name} is not a valid regular expression: ${messageOf(err)}`,
    );
  }
}

/**
 * `console.read` (TSD-07 section 2.4). Filter order: `onlyErrors`, then `pattern`, then the
 * last `limit` entries. `clear` empties the buffer and resets `dropped` after the read.
 */
export async function consoleRead(params: ConsoleReadParams): Promise<ConsoleReadResult> {
  const { tabId, pattern, onlyErrors, limit, clear } = params;
  const regex = regexOf("pattern", pattern);
  const capture = captureOf(tabId);
  await pageUrlReady(tabId, capture);
  let entries = capture.console.map((stored) => stored.entry);
  if (onlyErrors) entries = entries.filter((e) => e.level === "error");
  if (regex) entries = entries.filter((e) => regex.test(e.text));
  const result: ConsoleReadResult = {
    entries: entries.slice(-limit).map((e) => ({ ...e, pageUrl: e.pageUrl ?? "" })),
    dropped: capture.consoleDropped,
    captureSince: capture.captureSince,
  };
  if (clear) {
    capture.console = [];
    capture.consoleKeys.clear();
    capture.consoleDropped = 0;
  }
  return result;
}

/** Chrome gives no response body for these types (TSD-07 section 3.3). */
const NO_BODY_TYPES = new Set(["Image", "Media", "Font", "Stylesheet"]);

const BODY_NOT_AVAILABLE = "<body not available>";

/** The byte count of a base64 string, without decoding it. */
function base64Bytes(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

/**
 * The text of one body (TSD-07 section 3.3). A binary body gives `<binary, n bytes>`. A text
 * body is cut to `maxBodyBytes` UTF-8 bytes at a character start, then the marker follows.
 * `maxBodyBytes: 0` gives only `<body omitted, n bytes>` (D-098).
 */
export function bodyText(body: string, base64Encoded: boolean, maxBodyBytes: number): string {
  if (base64Encoded) return `<binary, ${base64Bytes(body)} bytes>`;
  const bytes = new TextEncoder().encode(body);
  if (maxBodyBytes === 0) return `<body omitted, ${bytes.length} bytes>`;
  if (bytes.length <= maxBodyBytes) return body;
  let end = maxBodyBytes;
  // A UTF-8 continuation byte is 10xxxxxx. The cut must not split a character.
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  const head = new TextDecoder().decode(bytes.subarray(0, end));
  return `${head}\n[truncated: ${bytes.length - end} more bytes; use a larger maxBodyBytes]`;
}

/**
 * Run one body command. A CDP error means that Chrome has no body for the request (TSD-07
 * section 3.3), which is not an error of the call. Gate and session errors stay errors.
 */
async function fetchBody(
  load: () => Promise<{ body: string; base64Encoded: boolean }>,
  maxBodyBytes: number,
): Promise<string> {
  try {
    const { body, base64Encoded } = await load();
    return bodyText(body, base64Encoded, maxBodyBytes);
  } catch (err) {
    if (err instanceof GateError || err instanceof RouterError) throw err;
    return BODY_NOT_AVAILABLE;
  }
}

/**
 * The bodies of one entry. All hops of a redirect chain share the `requestId`, so only the last
 * hop asks for its bodies.
 */
async function bodiesOf(
  tabId: number,
  stored: StoredRequest,
  maxBodyBytes: number,
): Promise<Pick<NetworkEntry, "requestBody" | "responseBody">> {
  const { requestId, resourceType } = stored.entry;
  const bodies: Pick<NetworkEntry, "requestBody" | "responseBody"> = {};
  if (stored.hasPostData) {
    bodies.requestBody = stored.redirected
      ? BODY_NOT_AVAILABLE
      : await fetchBody(async () => {
          const r = await send<{ postData: string }>(tabId, "Network.getRequestPostData", {
            requestId,
          });
          return { body: r.postData, base64Encoded: false };
        }, maxBodyBytes);
  }
  if (stored.finished && !stored.redirected && !NO_BODY_TYPES.has(resourceType)) {
    bodies.responseBody = await fetchBody(
      () =>
        send<{ body: string; base64Encoded: boolean }>(tabId, "Network.getResponseBody", {
          requestId,
        }),
      maxBodyBytes,
    );
  }
  return bodies;
}

/**
 * The request finished, failed, or was closed by a redirect. The document request of an
 * iframe also ends at its response (D-108).
 */
function isEnded(capture: TabCapture, stored: StoredRequest): boolean {
  return (
    stored.finished ||
    stored.redirected ||
    stored.entry.failed === true ||
    (stored.responded && isIframeDocument(capture, stored))
  );
}

/**
 * `network.read` (TSD-07 section 3.3). Filter order: `urlPattern`, then the last `limit`
 * entries. The body commands run one after the other: after a gate or session error, no more
 * commands run, so no command attaches again after the user ended the session. `clear` runs
 * after the body commands. It removes only the entries that had ended when the read started
 * (D-105), and subtracts the `dropped` value of the result.
 */
export async function networkRead(params: NetworkReadParams): Promise<NetworkReadResult> {
  const { tabId, urlPattern, limit, clear, includeBodies, maxBodyBytes } = params;
  const regex = regexOf("urlPattern", urlPattern);
  const capture = captureOf(tabId);
  await Promise.all([pageUrlReady(tabId, capture), lookUpMainFrame(tabId, capture)]);
  let stored = capture.network;
  if (regex) stored = stored.filter((s) => regex.test(s.entry.url));
  const copies = stored.slice(-limit).map((s) => ({
    ...s,
    entry: { ...s.entry, pageUrl: s.entry.pageUrl ?? "" },
  }));
  const ended = new Set(capture.network.filter((s) => isEnded(capture, s)));
  const dropped = capture.networkDropped;
  const requests: NetworkEntry[] = [];
  for (const s of copies) {
    requests.push(
      includeBodies ? { ...s.entry, ...(await bodiesOf(tabId, s, maxBodyBytes)) } : s.entry,
    );
  }
  if (clear) {
    capture.network = capture.network.filter((s) => !ended.has(s));
    // An iframe document request can still wait for `loadingFinished`.
    for (const s of ended) {
      if (capture.networkOpen.get(s.entry.requestId) === s) {
        capture.networkOpen.delete(s.entry.requestId);
      }
    }
    capture.networkDropped -= dropped;
  }
  return { requests, dropped, captureSince: capture.captureSince };
}

/** Forget all capture state. Tests call it between cases. */
export function resetObserveForTests(): void {
  captures.clear();
  inFlightListeners.clear();
}
