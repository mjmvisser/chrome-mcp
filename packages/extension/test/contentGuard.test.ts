import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContentError } from "../src/content/error.js";
import { handleMessage, startContent } from "../src/content/guard.js";
import { ops } from "../src/content/ops.js";

type Listener = (message: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown;

let listeners: Set<Listener>;

beforeEach(() => {
  listeners = new Set();
  vi.stubGlobal("chrome", {
    runtime: {
      onMessage: {
        addListener: vi.fn((l: Listener) => listeners.add(l)),
        removeListener: vi.fn((l: Listener) => listeners.delete(l)),
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.__lcmContent = undefined;
  for (const op of Object.keys(ops)) delete ops[op];
});

describe("startContent", () => {
  it("adds one listener and records the build id", () => {
    startContent("build-a");
    expect(listeners.size).toBe(1);
    expect(globalThis.__lcmContent?.buildId).toBe("build-a");
  });

  it("returns early when the same build already runs", () => {
    startContent("build-a");
    const [first] = listeners;
    startContent("build-a");
    expect(listeners.size).toBe(1);
    expect([...listeners][0]).toBe(first);
    expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
  });

  it("replaces an instance of another build", () => {
    startContent("build-a");
    const [old] = listeners;
    startContent("build-b");
    expect(listeners.size).toBe(1);
    expect(listeners.has(old as Listener)).toBe(false);
    expect(globalThis.__lcmContent?.buildId).toBe("build-b");
  });

  it("answers a message through sendResponse and keeps the channel open", async () => {
    ops["test.echo"] = (params) => params;
    startContent("build-a");
    const [listener] = listeners;
    const reply = new Promise((resolve) => {
      expect(listener?.({ op: "test.echo", params: { a: 1 } }, {}, resolve)).toBe(true);
    });
    await expect(reply).resolves.toEqual({ ok: true, result: { a: 1 } });
  });
});

describe("handleMessage", () => {
  it("returns an async op result", async () => {
    ops["test.async"] = () => Promise.resolve(5);
    await expect(handleMessage({ op: "test.async" })).resolves.toEqual({ ok: true, result: 5 });
  });

  it("replies with an error for an unknown op", async () => {
    await expect(handleMessage({ op: "page.nope" })).resolves.toEqual({
      ok: false,
      code: "INTERNAL",
      message: "Unknown content op: page.nope",
    });
  });

  it("keeps the code of a content error", async () => {
    ops["test.ref"] = () => {
      throw new ContentError("REF_NOT_FOUND", "ref_9 is gone.");
    };
    await expect(handleMessage({ op: "test.ref" })).resolves.toEqual({
      ok: false,
      code: "REF_NOT_FOUND",
      message: "ref_9 is gone.",
    });
  });

  it("maps other errors to INTERNAL", async () => {
    ops["test.bug"] = () => Promise.reject(new TypeError("x is undefined"));
    await expect(handleMessage({ op: "test.bug" })).resolves.toEqual({
      ok: false,
      code: "INTERNAL",
      message: "x is undefined",
    });
  });
});
