import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsoleReadParams } from "@local-chrome-mcp/shared";
import { on, onAttached, onDetached } from "../src/debugger.js";
import {
  argText,
  capText,
  consoleRead,
  formatArgs,
  handleConsoleApiCalled,
  handleExceptionThrown,
  handleExecutionContextCreated,
  handleExecutionContextDestroyed,
  handleExecutionContextsCleared,
  handleFrameNavigated,
  handleLogEntryAdded,
  initObserve,
  MAX_TEXT_CHARS,
  resetObserveForTests,
  type ConsoleArg,
} from "../src/observe.js";
import type { GateError } from "../src/permissions.js";

vi.mock("../src/debugger.js", () => ({
  on: vi.fn(() => () => undefined),
  onAttached: vi.fn(() => () => undefined),
  onDetached: vi.fn(() => () => undefined),
}));

const TAB = 7;

const str = (value: string): ConsoleArg => ({ type: "string", value });
const num = (value: number): ConsoleArg => ({ type: "number", value, description: String(value) });

/** A `Runtime.consoleAPICalled` event. Each call gets a new timestamp unless one is given. */
let clock = 1_700_000_000_000;
function log(
  text: string,
  extra: { type?: string; ts?: number; contextId?: number; urls?: string[] } = {},
): void {
  clock += 1;
  const urls = extra.urls ?? ["http://a.test/app.js"];
  handleConsoleApiCalled(TAB, {
    type: extra.type ?? "log",
    args: [str(text)],
    executionContextId: extra.contextId ?? 1,
    timestamp: extra.ts ?? clock,
    stackTrace: { callFrames: urls.map((url) => ({ url, lineNumber: 40, columnNumber: 6 })) },
  });
}

const EXT = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

function params(p: Partial<ConsoleReadParams> = {}): ConsoleReadParams {
  return { tabId: TAB, onlyErrors: false, limit: 100, clear: false, ...p };
}

const texts = async (p: Partial<ConsoleReadParams> = {}): Promise<string[]> =>
  (await consoleRead(params(p))).entries.map((e) => e.text);

beforeEach(() => {
  resetObserveForTests();
  vi.mocked(on).mockClear();
  vi.mocked(onAttached).mockClear();
  vi.mocked(onDetached).mockClear();
  vi.stubGlobal("chrome", {
    tabs: { get: vi.fn(() => Promise.resolve({ url: "http://a.test/start" })) },
    debugger: { getTargets: vi.fn(() => Promise.resolve([])) },
  });
});

describe("formatArgs", () => {
  it("OB-8: applies %s and %d and drops %c with its argument", () => {
    expect(formatArgs([str("%s has %d items"), str("cart"), num(3.7)])).toBe("cart has 3 items");
    expect(formatArgs([str("%cstyled%c text"), str("color: red"), str(""), str("tail")])).toBe(
      "styled text tail",
    );
  });

  it("applies %i, %f, %o, %O, keeps a specifier without an argument, and appends the rest", () => {
    expect(formatArgs([str("%i|%f"), num(-2.9), num(1.5)])).toBe("-2|1.5");
    expect(formatArgs([str("%d"), str("x")])).toBe("NaN");
    const obj: ConsoleArg = {
      type: "object",
      preview: { overflow: false, properties: [{ name: "a", type: "number", value: "1" }] },
    };
    expect(formatArgs([str("%o and %O"), obj, obj])).toBe("{a: 1} and {a: 1}");
    expect(formatArgs([str("left %s %s"), str("one")])).toBe("left one %s");
    expect(formatArgs([num(1), str("two"), { type: "undefined" }])).toBe("1 two undefined");
  });

  it("gives a literal % for %%, which uses no argument", () => {
    expect(formatArgs([str("100%% of %s"), str("tests")])).toBe("100% of tests");
    expect(formatArgs([str("%%s"), str("x")])).toBe("%s x");
    expect(formatArgs([str("%%%d"), num(5)])).toBe("%5");
  });
});

describe("argText", () => {
  it("uses the preview of plain objects and arrays, and description for other objects", () => {
    expect(
      argText({
        type: "object",
        preview: {
          overflow: true,
          properties: [
            { name: "a", type: "number", value: "1" },
            { name: "b", type: "string", value: "x" },
            { name: "c", type: "object", subtype: "null", value: "null" },
          ],
        },
      }),
    ).toBe('{a: 1, b: "x", c: null, …}');
    expect(
      argText({
        type: "object",
        subtype: "array",
        preview: {
          subtype: "array",
          overflow: false,
          properties: [
            { name: "0", type: "number", value: "1" },
            { name: "1", type: "object", value: "Object" },
          ],
        },
      }),
    ).toBe("[1, Object]");
    expect(
      argText({
        type: "object",
        subtype: "error",
        description: "Error: x\n    at f",
        preview: { subtype: "error", overflow: false, properties: [] },
      }),
    ).toBe("Error: x\n    at f");
    expect(argText({ type: "object", subtype: "null", value: null })).toBe("null");
    expect(argText({ type: "bigint", unserializableValue: "5n" })).toBe("5n");
    expect(argText({ type: "boolean", value: false })).toBe("false");
  });
});

describe("capText", () => {
  it("cuts the text at 2000 characters and adds the marker", () => {
    expect(capText("a".repeat(MAX_TEXT_CHARS))).toBe("a".repeat(MAX_TEXT_CHARS));
    expect(capText("a".repeat(MAX_TEXT_CHARS + 5))).toBe(
      `${"a".repeat(MAX_TEXT_CHARS)} [truncated: 5 more characters; read the value with javascript_tool]`,
    );
  });
});

describe("console buffer", () => {
  it("subscribes to the CDP events and clears the buffer of a tab whose session ends", async () => {
    initObserve();
    expect(vi.mocked(on).mock.calls.map(([method]) => method)).toEqual([
      "Runtime.consoleAPICalled",
      "Runtime.exceptionThrown",
      "Log.entryAdded",
      "Runtime.executionContextCreated",
      "Runtime.executionContextDestroyed",
      "Runtime.executionContextsCleared",
      "Network.requestWillBeSent",
      "Network.responseReceived",
      "Network.loadingFinished",
      "Network.loadingFailed",
      "Page.frameNavigated",
    ]);
    log("before detach");
    const detached = vi.mocked(onDetached).mock.calls[0]?.[0];
    detached?.(TAB, "canceled_by_user");
    const after = await consoleRead(params());
    expect(after.entries).toEqual([]);
  });

  it("maps levels, 1-based locations, exceptions, and browser entries", async () => {
    log("w", { type: "warning" });
    log("t", { type: "trace" });
    handleExceptionThrown(TAB, {
      timestamp: 5,
      exceptionDetails: {
        text: "Uncaught",
        lineNumber: 9,
        columnNumber: 2,
        url: "http://a.test/b.js",
        executionContextId: 1,
        exception: { type: "object", subtype: "error", description: "TypeError: x is undefined" },
      },
    });
    handleLogEntryAdded(TAB, {
      entry: { level: "verbose", text: "deprecated", timestamp: 6, url: "http://a.test/" },
    });
    const { entries } = await consoleRead(params());
    expect(entries.map((e) => [e.level, e.kind, e.text])).toEqual([
      ["warn", "console", "w"],
      ["log", "console", "t"],
      ["error", "exception", "Uncaught TypeError: x is undefined"],
      ["debug", "browser", "deprecated"],
    ]);
    expect(entries[0]).toMatchObject({ url: "http://a.test/app.js", line: 41, column: 7 });
    expect(entries[2]).toMatchObject({ url: "http://a.test/b.js", line: 10, column: 3 });
  });

  it("OB-9: 1500 logs keep the last 1000 and count dropped: 500", async () => {
    for (let i = 0; i < 1500; i++) log(`n${i}`);
    const result = await consoleRead(params({ limit: 1000 }));
    expect(result.entries).toHaveLength(1000);
    expect(result.entries[0]?.text).toBe("n500");
    expect(result.dropped).toBe(500);
  });

  it("OB-11: a replay of messages already in the buffer adds no duplicates", async () => {
    log("first", { ts: 100, contextId: 3 });
    log("second", { ts: 101, contextId: 3 });
    // Runtime.enable replays both, then a new message arrives.
    log("first", { ts: 100, contextId: 3 });
    log("second", { ts: 101, contextId: 3 });
    log("same time, other context", { ts: 101, contextId: 4 });
    expect(await texts()).toEqual(["first", "second", "same time, other context"]);
    const exception = {
      timestamp: 102,
      exceptionDetails: { text: "Uncaught", lineNumber: 0, columnNumber: 0, executionContextId: 3 },
    };
    handleExceptionThrown(TAB, exception);
    handleExceptionThrown(TAB, exception);
    expect(await texts({ onlyErrors: true })).toEqual(["Uncaught"]);
  });

  it("OB-12: drops the console entries and exceptions of extension contexts (D-131)", async () => {
    handleExecutionContextCreated(TAB, {
      context: { id: 1, origin: "http://a.test", auxData: { type: "default" } },
    });
    handleExecutionContextCreated(TAB, {
      context: { id: 2, origin: "http://a.test", auxData: { type: "isolated" } },
    });
    handleExecutionContextCreated(TAB, { context: { id: 3, origin: EXT } });
    log("page");
    // A content script in an isolated world: dropped by the context, also with no stack.
    log("content script", { contextId: 2, urls: [] });
    log("extension frame", { contextId: 3 });
    handleExceptionThrown(TAB, {
      timestamp: 1,
      exceptionDetails: { text: "Uncaught", lineNumber: 0, columnNumber: 0, executionContextId: 2 },
    });
    expect(await texts()).toEqual(["page"]);
    // The context ids leave the set when Chrome destroys or clears the contexts.
    handleExecutionContextDestroyed(TAB, { executionContextId: 2 });
    log("context 2 again", { contextId: 2 });
    handleExecutionContextsCleared(TAB);
    log("context 3 again", { contextId: 3 });
    expect(await texts()).toEqual(["page", "context 2 again", "context 3 again"]);
  });

  it("OB-13: drops main-world entries whose stack has only chrome-extension URLs (D-131)", async () => {
    log("injected script", { urls: [`${EXT}/inject.js`, `${EXT}/inject.js`] });
    log("page through an extension wrapper", {
      urls: [`${EXT}/inject.js`, "http://a.test/app.js"],
    });
    log("page called by an extension", { urls: ["http://a.test/app.js", `${EXT}/inject.js`] });
    log("no stack", { urls: [] });
    handleExceptionThrown(TAB, {
      timestamp: 1,
      exceptionDetails: {
        text: "Uncaught extension error",
        lineNumber: 0,
        columnNumber: 0,
        url: `${EXT}/inject.js`,
        executionContextId: 1,
      },
    });
    handleExceptionThrown(TAB, {
      timestamp: 2,
      exceptionDetails: {
        text: "Uncaught page error",
        lineNumber: 0,
        columnNumber: 0,
        url: "http://a.test/app.js",
        executionContextId: 1,
        stackTrace: {
          callFrames: [{ url: "http://a.test/app.js", lineNumber: 0, columnNumber: 0 }],
        },
      },
    });
    handleLogEntryAdded(TAB, {
      entry: { level: "error", text: "extension resource", timestamp: 3, url: `${EXT}/x.png` },
    });
    handleLogEntryAdded(TAB, {
      entry: { level: "error", text: "page resource", timestamp: 4, url: "http://a.test/x.png" },
    });
    handleLogEntryAdded(TAB, { entry: { level: "warning", text: "no url", timestamp: 5 } });
    expect(await texts()).toEqual([
      "page through an extension wrapper",
      "page called by an extension",
      "no stack",
      "Uncaught page error",
      "page resource",
      "no url",
    ]);
  });

  it("filters onlyErrors, then pattern, then keeps the last limit entries", async () => {
    log("api one", { type: "error" });
    log("API two", { type: "error" });
    log("api three");
    log("other", { type: "error" });
    log("api four", { type: "error" });
    expect(await texts({ onlyErrors: true, pattern: "^api", limit: 2 })).toEqual([
      "API two",
      "api four",
    ]);
  });

  it("gives INVALID_ARGUMENT for an invalid pattern", async () => {
    const err = (await consoleRead(params({ pattern: "(" })).catch((e: unknown) => e)) as GateError;
    expect(err.code).toBe("INVALID_ARGUMENT");
  });

  it("clear empties the buffer and dropped after the read; captureSince stays", async () => {
    for (let i = 0; i < 1001; i++) log(`n${i}`);
    const before = await consoleRead(params({ clear: true }));
    expect(before.dropped).toBe(1);
    const after = await consoleRead(params());
    expect(after).toEqual({ entries: [], dropped: 0, captureSince: before.captureSince });
  });

  it("keeps entries on navigation and records the page URL of each entry", async () => {
    log("on start");
    await consoleRead(params());
    handleFrameNavigated(TAB, { frame: { parentId: "f1", url: "http://a.test/frame" } });
    log("still on start");
    handleFrameNavigated(TAB, { frame: { url: "http://a.test/next" } });
    log("on next");
    const { entries } = await consoleRead(params());
    expect(entries.map((e) => e.pageUrl)).toEqual([
      "http://a.test/start",
      "http://a.test/start",
      "http://a.test/next",
    ]);
  });

  it("captureSince is the attach time; the page URL lookup starts at the end of the attach", async () => {
    vi.useFakeTimers({ now: 1000 });
    try {
      initObserve();
      const attached = vi.mocked(onAttached).mock.calls[0]?.[0];
      const detached = vi.mocked(onDetached).mock.calls[0]?.[0];
      // Runtime.enable replays a message before the attach ends.
      log("replayed");
      expect(chrome.tabs.get).not.toHaveBeenCalled();
      vi.setSystemTime(1010);
      attached?.(TAB);
      expect(chrome.tabs.get).toHaveBeenCalledTimes(1);
      vi.setSystemTime(5000);
      log("later");
      const first = await consoleRead(params());
      expect(first.captureSince).toBe(1000);
      expect(first.entries.map((e) => [e.text, e.pageUrl])).toEqual([
        ["replayed", "http://a.test/start"],
        ["later", "http://a.test/start"],
      ]);
      // Without events during the attach, the end of the attach starts the capture.
      detached?.(TAB, "canceled_by_user");
      vi.setSystemTime(9000);
      attached?.(TAB);
      vi.setSystemTime(9500);
      expect(await consoleRead(params())).toMatchObject({ entries: [], captureSince: 9000 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("without an attach in this worker (re-adopted session), the first read starts the capture", async () => {
    const before = Date.now();
    const result = await consoleRead(params());
    expect(result.entries).toEqual([]);
    expect(result.captureSince).toBeGreaterThanOrEqual(before);
  });
});
