import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { on, onDetached, send, sendIfAttached } from "../src/debugger.js";
import {
  capOutput,
  crashIfStuck,
  initJs,
  jsEvaluate,
  mapEvaluateResult,
  MAX_ARRAY_ITEMS,
  MAX_DEPTH,
  MAX_OUTPUT_CHARS,
  safeStringify,
} from "../src/js.js";
import type { CallContext, RouterError } from "../src/router.js";

vi.mock("../src/debugger.js", () => ({
  send: vi.fn(),
  sendIfAttached: vi.fn(),
  on: vi.fn(() => () => undefined),
  onDetached: vi.fn(),
}));

/** The CDP calls of `send` and `sendIfAttached` in call order, as `[method, params]`. */
const calls = (): [string, Record<string, unknown>][] =>
  [vi.mocked(send).mock, vi.mocked(sendIfAttached).mock]
    .flatMap((mock) =>
      mock.calls.map(
        ([, method, params], i) =>
          [mock.invocationCallOrder[i] ?? 0, method, params ?? {}] as const,
      ),
    )
    .sort((a, b) => a[0] - b[0])
    .map(([, method, params]) => [method, params]);

/** The methods sent with `sendIfAttached`: cleanup commands that never attach (B-104). */
const cleanups = (): string[] => vi.mocked(sendIfAttached).mock.calls.map(([, method]) => method);

/** A call that arrived at the extension at `arrivedAt` (D-096), with no approval wait. */
const at = (arrivedAt: number): CallContext => ({
  requestId: 1,
  elapsedMs: () => Date.now() - arrivedAt,
  remainingMs: () => undefined,
  useTab: () => undefined,
});

/** A call that arrived at the extension now (D-096). */
const now = (): CallContext => at(Date.now());

const stringify = (value: unknown): string => safeStringify.call(value, MAX_DEPTH, MAX_ARRAY_ITEMS);

beforeEach(() => {
  vi.mocked(send).mockReset();
  vi.mocked(send).mockResolvedValue({});
  vi.mocked(sendIfAttached).mockReset();
  vi.mocked(sendIfAttached).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("safeStringify", () => {
  it("gives [Circular] for a cycle, but not for an object seen twice in different branches", () => {
    const shared = { x: 1 };
    const a: Record<string, unknown> = { n: 1, left: shared, right: shared };
    a["self"] = a;
    expect(stringify(a)).toBe('{"n":1,"left":{"x":1},"right":{"x":1},"self":"[Circular]"}');
  });

  it("stops at depth 6", () => {
    // The top-level object is depth 1, so `f` and the sixth array are depth 7.
    const deep = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } }, list: [[[[[[[1]]]]]]] };
    expect(stringify(deep)).toBe(
      '{"a":{"b":{"c":{"d":{"e":{"f":"[Object]"}}}}},"list":[[[[["[Array]"]]]]]}',
    );
  });

  it("keeps 2000 array items and counts the rest", () => {
    const parsed = JSON.parse(stringify(Array.from({ length: 2005 }, (_, i) => i))) as unknown[];
    expect(parsed).toHaveLength(2001);
    expect(parsed[1999]).toBe(1999);
    expect(parsed[2000]).toBe("[5 more items]");
  });

  it("writes a BigInt as <digits>n and uses toJSON", () => {
    expect(stringify({ big: 12n, when: new Date(0) })).toBe(
      '{"big":"12n","when":"1970-01-01T00:00:00.000Z"}',
    );
  });

  it("follows JSON for undefined and functions", () => {
    expect(stringify({ u: undefined, f: () => 1, list: [undefined, () => 1] })).toBe(
      '{"list":[null,null]}',
    );
  });

  it("writes a getter that throws as [Thrown: ...]", () => {
    const obj = {
      get bad(): never {
        throw new Error("no");
      },
    };
    expect(stringify(obj)).toBe('{"bad":"[Thrown: Error: no]"}');
  });
});

describe("capOutput", () => {
  it("keeps 20000 characters and adds the shared truncation marker", () => {
    expect(capOutput("x".repeat(MAX_OUTPUT_CHARS))).toHaveLength(MAX_OUTPUT_CHARS);
    expect(capOutput("x".repeat(MAX_OUTPUT_CHARS + 7))).toBe(
      `${"x".repeat(MAX_OUTPUT_CHARS)}\n[truncated: 7 more characters; return a smaller value or a part of it]`,
    );
  });
});

describe("mapEvaluateResult (TSD-06 section 6)", () => {
  const map = (result: object, exceptionDetails?: object) =>
    mapEvaluateResult(3, {
      result: result as never,
      ...(exceptionDetails ? { exceptionDetails: exceptionDetails as never } : {}),
    });

  it("maps primitives to JSON, and unserializable values to their text", async () => {
    expect(await map({ type: "number", value: 42, description: "42" })).toEqual({
      type: "number",
      value: "42",
    });
    expect(await map({ type: "string", value: 'a"b' })).toEqual({
      type: "string",
      value: '"a\\"b"',
    });
    expect(await map({ type: "boolean", value: true })).toEqual({ type: "boolean", value: "true" });
    expect(await map({ type: "undefined" })).toEqual({ type: "undefined", value: "undefined" });
    expect(await map({ type: "object", subtype: "null", value: null })).toEqual({
      type: "null",
      value: "null",
    });
    expect(await map({ type: "bigint", unserializableValue: "10n", description: "10n" })).toEqual({
      type: "bigint",
      value: "10n",
    });
    expect(await map({ type: "number", unserializableValue: "NaN" })).toEqual({
      type: "number",
      value: "NaN",
    });
    expect(calls()).toEqual([]);
  });

  it("gives the class name and the description for a node, a function, and a symbol (D-088)", async () => {
    expect(
      await map({
        type: "object",
        subtype: "node",
        className: "HTMLBodyElement",
        description: "body",
        objectId: "o1",
      }),
    ).toEqual({ type: "HTMLBodyElement", value: "body" });
    expect(
      await map({
        type: "function",
        className: "Function",
        description: "function f(){}",
        objectId: "o2",
      }),
    ).toEqual({ type: "Function", value: "function f(){}" });
    expect(await map({ type: "symbol", description: "Symbol(x)", objectId: "o3" })).toEqual({
      type: "symbol",
      value: "Symbol(x)",
    });
    expect(calls()).toEqual([
      ["Runtime.releaseObject", { objectId: "o1" }],
      ["Runtime.releaseObject", { objectId: "o2" }],
      ["Runtime.releaseObject", { objectId: "o3" }],
    ]);
  });

  it("serializes other objects with safeStringify through Runtime.callFunctionOn, then releases them", async () => {
    vi.mocked(send).mockImplementation((_tabId, method) =>
      Promise.resolve(
        method === "Runtime.callFunctionOn" ? { result: { type: "string", value: "[1,2]" } } : {},
      ),
    );
    const result = await map({
      type: "object",
      subtype: "array",
      className: "Array",
      description: "Array(2)",
      objectId: "o4",
    });
    expect(result).toEqual({ type: "Array", value: "[1,2]" });
    expect(calls()).toEqual([
      [
        "Runtime.callFunctionOn",
        {
          objectId: "o4",
          functionDeclaration: safeStringify.toString(),
          arguments: [{ value: 6 }, { value: 2000 }],
          returnByValue: true,
        },
      ],
      ["Runtime.releaseObject", { objectId: "o4" }],
    ]);
  });

  it("falls back to the description when safeStringify throws in the page", async () => {
    vi.mocked(send).mockImplementation((_tabId, method) =>
      Promise.resolve(
        method === "Runtime.callFunctionOn"
          ? { result: { type: "object" }, exceptionDetails: { text: "Uncaught" } }
          : {},
      ),
    );
    expect(
      await map({ type: "object", className: "Object", description: "Object", objectId: "o5" }),
    ).toEqual({ type: "Object", value: "Object" });
  });

  it("returns the exception description with the stack, else the exception text, and releases both objects", async () => {
    expect(
      await map(
        { type: "object", subtype: "error", description: "Error: x", objectId: "r1" },
        {
          text: "Uncaught",
          exception: {
            type: "object",
            subtype: "error",
            description: "Error: x\n    at <anonymous>:1:7",
            objectId: "e1",
          },
        },
      ),
    ).toEqual({ exception: "Error: x\n    at <anonymous>:1:7" });
    expect(calls()).toEqual([
      ["Runtime.releaseObject", { objectId: "r1" }],
      ["Runtime.releaseObject", { objectId: "e1" }],
    ]);
    expect(
      await map(
        { type: "string", value: "bare" },
        { text: "Uncaught", exception: { type: "string", value: "bare" } },
      ),
    ).toEqual({ exception: "Uncaught" });
  });

  it("caps a long value", async () => {
    const result = await map({ type: "string", value: "y".repeat(MAX_OUTPUT_CHARS) });
    expect(result).toMatchObject({
      value: expect.stringMatching(/\n\[truncated: 2 more characters; /) as unknown,
    });
  });
});

describe("jsEvaluate", () => {
  it("calls Runtime.evaluate with the TSD-06 options", async () => {
    vi.useFakeTimers({ now: 0 });
    vi.mocked(send).mockResolvedValue({ result: { type: "number", value: 5 } });
    const result = await jsEvaluate({ tabId: 3, code: "5", timeoutMs: 1000 }, now());
    expect(result).toEqual({ type: "number", value: "5" });
    expect(calls()).toEqual([
      [
        "Runtime.evaluate",
        {
          expression: "5",
          awaitPromise: true,
          returnByValue: false,
          userGesture: true,
          replMode: true,
          timeout: 1000,
        },
      ],
    ]);
  });

  it("fails with TIMEOUT after timeoutMs, sends no terminateExecution, and releases the late result (D-087)", async () => {
    vi.useFakeTimers({ now: 0 });
    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(send).mockImplementation((_tabId, method) =>
      method === "Runtime.evaluate"
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : Promise.resolve({}),
    );
    const call = jsEvaluate({ tabId: 3, code: "await x", timeoutMs: 500 }, now());
    // No hint: the server adds its reload hint, because the tab can be blocked (D-089).
    const failed = expect(call).rejects.toMatchObject({
      errorCode: "TIMEOUT",
      message: "The code did not finish within 500 ms.",
      hint: undefined,
    } satisfies Partial<RouterError>);
    await vi.advanceTimersByTimeAsync(499);
    expect(calls().map(([method]) => method)).toEqual(["Runtime.evaluate"]);
    await vi.advanceTimersByTimeAsync(1);
    await failed;
    answer({ result: { type: "object", className: "Object", objectId: "late" } });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls().map(([method]) => method)).toEqual([
      "Runtime.evaluate",
      "Runtime.releaseObject",
    ]);
    expect(cleanups()).toEqual(["Runtime.releaseObject"]);
  });

  it("D-096: the timer and the CDP timeout get the time that is left since the call arrived", async () => {
    vi.useFakeTimers({ now: 1000 });
    vi.mocked(send).mockImplementation(() => new Promise(() => undefined));
    const call = jsEvaluate({ tabId: 3, code: "await x", timeoutMs: 500 }, at(700));
    const failed = expect(call).rejects.toMatchObject({
      errorCode: "TIMEOUT",
      message: "The code did not finish within 500 ms.",
    });
    let settled = false;
    call.catch(() => (settled = true));
    expect(calls()[0]?.[1]).toMatchObject({ timeout: 200 });
    await vi.advanceTimersByTimeAsync(199);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await failed;
  });

  it("D-096: with no time left, the call fails with TIMEOUT and the code does not run", async () => {
    vi.useFakeTimers({ now: 1000 });
    await expect(
      jsEvaluate({ tabId: 3, code: "1", timeoutMs: 500 }, at(500)),
    ).rejects.toMatchObject({
      errorCode: "TIMEOUT",
      message:
        "The code did not run: the call waited 500 ms before it could start, and its timeoutMs is 500 ms.",
      hint: expect.stringContaining("The tab is not blocked.") as unknown,
    });
    expect(calls()).toEqual([]);
  });

  it("B-104: a result that serializes past the deadline gives TIMEOUT and does not mark the tab stuck", async () => {
    vi.useFakeTimers({ now: 0 });
    vi.mocked(send).mockImplementation((_tabId, method) => {
      const after = (ms: number, value: unknown): Promise<unknown> =>
        new Promise((resolve) => setTimeout(() => resolve(value), ms));
      if (method === "Runtime.evaluate") {
        return after(400, { result: { type: "object", className: "Object", objectId: "o1" } });
      }
      return after(300, { result: { type: "string", value: "{}" } });
    });
    const call = jsEvaluate({ tabId: 21, code: "({})", timeoutMs: 500 }, now());
    const failed = expect(call).rejects.toMatchObject({
      errorCode: "TIMEOUT",
      message: "The code finished, but its result was not ready within 500 ms.",
      hint: expect.stringContaining("Do not run it again") as unknown,
    });
    await vi.advanceTimersByTimeAsync(500);
    await failed;
    await vi.advanceTimersByTimeAsync(200);
    expect(cleanups()).toEqual(["Runtime.releaseObject"]);
    await crashIfStuck(21);
    expect(cleanups()).toEqual(["Runtime.releaseObject"]);
  });

  it("maps a CDP error at the deadline (the CDP timeout stopped sync code) to TIMEOUT", async () => {
    vi.useFakeTimers({ now: 0 });
    vi.mocked(send).mockImplementation(
      () =>
        new Promise((_, reject) => {
          setTimeout(() => {
            reject(new Error("Internal error"));
          }, 500);
        }),
    );
    const call = jsEvaluate({ tabId: 3, code: "while(true){}", timeoutMs: 500 }, now());
    const failed = expect(call).rejects.toMatchObject({ errorCode: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(500);
    await failed;
  });

  it("passes a CDP error before the deadline through", async () => {
    vi.mocked(send).mockRejectedValue(new Error("No tab with given id"));
    await expect(jsEvaluate({ tabId: 3, code: "1", timeoutMs: 500 }, now())).rejects.toThrow(
      "No tab with given id",
    );
  });
});

describe("crashIfStuck (D-089)", () => {
  /** Start a call whose `Runtime.evaluate` does not return, and let it time out. */
  async function timeOut(tabId: number): Promise<(value: unknown) => void> {
    vi.useFakeTimers({ now: 0 });
    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(send).mockImplementation((_tabId, method) =>
      method === "Runtime.evaluate"
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : Promise.resolve({}),
    );
    vi.mocked(sendIfAttached).mockImplementation((_tabId, method) =>
      method === "Page.crash"
        ? new Promise(() => undefined) // Chrome answers when the next navigation starts.
        : Promise.resolve(),
    );
    const call = jsEvaluate({ tabId, code: "await x; while (true) {}", timeoutMs: 500 }, now());
    const failed = expect(call).rejects.toMatchObject({ errorCode: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(500);
    await failed;
    return answer;
  }

  /** The `Inspector.targetCrashed` handlers that are subscribed now. */
  let crashHandlers: Set<(tabId: number, params: unknown) => void>;

  beforeEach(() => {
    crashHandlers = new Set();
    vi.mocked(on).mockImplementation((method, handler) => {
      expect(method).toBe("Inspector.targetCrashed");
      crashHandlers.add(handler);
      return () => crashHandlers.delete(handler);
    });
  });

  const crashes = (): number => calls().filter(([method]) => method === "Page.crash").length;

  it("sends Page.crash once and resolves on Inspector.targetCrashed of the tab", async () => {
    await timeOut(11);
    let resolved = false;
    const crashed = crashIfStuck(11).then(() => {
      resolved = true;
    });
    expect(vi.mocked(sendIfAttached)).toHaveBeenLastCalledWith(11, "Page.crash");
    for (const handler of [...crashHandlers]) handler(99, {});
    await vi.advanceTimersByTimeAsync(0);
    expect(resolved).toBe(false);
    for (const handler of [...crashHandlers]) handler(11, {});
    await crashed;
    expect(crashHandlers.size).toBe(0);
    await crashIfStuck(11);
    expect(crashes()).toBe(1);
  });

  it("resolves when Chrome answers Page.crash with an error first", async () => {
    await timeOut(16);
    vi.mocked(sendIfAttached).mockRejectedValue(new Error("Target crashed"));
    await crashIfStuck(16);
    expect(crashes()).toBe(1);
    expect(crashHandlers.size).toBe(0);
  });

  it("sends nothing for a tab without a timeout", async () => {
    await crashIfStuck(12);
    expect(crashes()).toBe(0);
  });

  it("sends nothing after the late result of Runtime.evaluate arrives", async () => {
    const answer = await timeOut(13);
    answer({ result: { type: "undefined" } });
    await vi.advanceTimersByTimeAsync(0);
    await crashIfStuck(13);
    expect(crashes()).toBe(0);
  });

  it("keeps the tab stuck while a second timed-out call has not returned", async () => {
    const first = await timeOut(14);
    await timeOut(14);
    first({ result: { type: "undefined" } });
    await vi.advanceTimersByTimeAsync(0);
    void crashIfStuck(14);
    expect(crashes()).toBe(1);
  });

  it("sends nothing after the debugger session of the tab ended", async () => {
    initJs();
    const handler = vi.mocked(onDetached).mock.calls.at(-1)![0];
    await timeOut(15);
    handler(15, "target_closed");
    await crashIfStuck(15);
    expect(crashes()).toBe(0);
  });
});
