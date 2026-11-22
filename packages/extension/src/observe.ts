import type { ConsoleEntry, ConsoleReadParams, ConsoleReadResult } from "@local-chrome-mcp/shared";
import { on, onDetached } from "./debugger.js";
import type { RemoteObject } from "./js.js";
import { GateError } from "./permissions.js";
import { messageOf } from "./util.js";

/** Console entries kept per tab (TSD-07 section 4). */
export const MAX_CONSOLE_ENTRIES = 1000;
/** Text cap of one console entry in characters (TSD-07 section 4). */
export const MAX_TEXT_CHARS = 2000;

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
  entry: { level: string; text: string; timestamp: number; url?: string; lineNumber?: number };
}

interface FrameNavigatedParams {
  frame: { parentId?: string; url: string };
}

/** An entry whose `pageUrl` is unknown until the first `chrome.tabs.get` of the tab resolves. */
type PendingEntry = Omit<ConsoleEntry, "pageUrl"> & { pageUrl?: string };

interface Stored {
  entry: PendingEntry;
  /** The dedupe key of a Runtime event (TSD-07 section 2.1). */
  key?: string | undefined;
}

/** The capture state of one tab. It exists from the first event or read after the attach. */
interface TabCapture {
  captureSince: number;
  /** The URL of the page now. Undefined until the first value is known. */
  pageUrl: string | undefined;
  /** Resolves when the entries captured before the first page URL have their `pageUrl`. */
  ready: Promise<void>;
  console: Stored[];
  consoleKeys: Set<string>;
  consoleDropped: number;
}

const captures = new Map<number, TabCapture>();

/**
 * The capture state of the tab, created on first use. Events come only from tabs with a
 * debugger session, and a read attaches first, so creation is at the attach (TSD-07 section 1).
 */
function captureOf(tabId: number): TabCapture {
  const existing = captures.get(tabId);
  if (existing) return existing;
  const capture: TabCapture = {
    captureSince: Date.now(),
    pageUrl: undefined,
    ready: Promise.resolve(),
    console: [],
    consoleKeys: new Set(),
    consoleDropped: 0,
  };
  const fill = (url: string): void => {
    for (const stored of capture.console) stored.entry.pageUrl ??= url;
    capture.pageUrl ??= url;
  };
  capture.ready = chrome.tabs.get(tabId).then(
    (tab) => fill(tab.url ?? ""),
    () => fill(""),
  );
  captures.set(tabId, capture);
  return capture;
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
 * specifier without an argument stays as it is.
 */
export function formatArgs(args: ConsoleArg[]): string {
  const [first, ...rest] = args;
  if (!first) return "";
  let next = 0;
  const parts: string[] = [];
  if (first.type === "string" && typeof first.value === "string") {
    parts.push(
      first.value.replace(/%([sdifoOc])/g, (match, spec: string) => {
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

export function handleConsoleApiCalled(tabId: number, params: unknown): void {
  const p = params as ConsoleApiCalledParams;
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
  push(tabId, {
    ts: entry.timestamp,
    level: LOG_LEVELS[entry.level] ?? "log",
    kind: "browser",
    text: capText(entry.text),
    ...locationOf(entry.url, entry.lineNumber),
  });
}

/** A main-frame navigation changes the page URL of later entries. Buffers stay. */
export function handleFrameNavigated(tabId: number, params: unknown): void {
  const { frame } = params as FrameNavigatedParams;
  if (frame.parentId === undefined) captureOf(tabId).pageUrl = frame.url;
}

/** Subscribe to the CDP events. Buffers clear when the session ends or the tab closes. */
export function initObserve(): void {
  on("Runtime.consoleAPICalled", handleConsoleApiCalled);
  on("Runtime.exceptionThrown", handleExceptionThrown);
  on("Log.entryAdded", handleLogEntryAdded);
  on("Page.frameNavigated", handleFrameNavigated);
  onDetached((tabId) => {
    captures.delete(tabId);
  });
}

/**
 * `console.read` (TSD-07 section 2.4). Filter order: `onlyErrors`, then `pattern`, then the
 * last `limit` entries. `clear` empties the buffer and resets `dropped` after the read.
 */
export async function consoleRead(params: ConsoleReadParams): Promise<ConsoleReadResult> {
  const { tabId, pattern, onlyErrors, limit, clear } = params;
  let regex: RegExp | undefined;
  if (pattern !== undefined) {
    try {
      regex = new RegExp(pattern, "i");
    } catch (err) {
      throw new GateError(
        "INVALID_ARGUMENT",
        `pattern is not a valid regular expression: ${messageOf(err)}`,
      );
    }
  }
  const capture = captureOf(tabId);
  await capture.ready;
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

/** Forget all capture state. Tests call it between cases. */
export function resetObserveForTests(): void {
  captures.clear();
}
