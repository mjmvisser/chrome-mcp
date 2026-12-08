import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { attach, attachIfPossible } from "../src/debugger.js";
import {
  FILE_CHOOSER_NOTE,
  handleDialogClosed,
  handleDialogOpening,
  handleFileChooserOpened,
  resetDialogsForTests,
} from "../src/dialogs.js";
import { endWait, resetApprovalsForTests, startWait } from "../src/approvals.js";
import { CancelledError, gateTab, type GateCall } from "../src/permissions.js";
import {
  cancelRequest,
  registerMethod,
  resetRouterForTests,
  route,
  RouterError,
} from "../src/router.js";

vi.mock("../src/permissions.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/permissions.js")>()),
  gateTab: vi.fn(() => Promise.resolve({})),
}));
vi.mock("../src/debugger.js", () => ({
  attach: vi.fn(() => Promise.resolve()),
  attachIfPossible: vi.fn(() => Promise.resolve(true)),
  on: vi.fn(),
  onDetached: vi.fn(),
  reportDetached: vi.fn(),
  send: vi.fn(() => Promise.resolve({})),
}));

// `dialogs.ts` mirrors its state to `chrome.storage.session`.
beforeEach(() => {
  resetDialogsForTests();
  vi.mocked(attach).mockClear();
  vi.mocked(attachIfPossible).mockClear();
  resetApprovalsForTests();
  vi.stubGlobal("chrome", {
    storage: {
      session: { get: vi.fn(() => Promise.resolve({})), set: vi.fn(() => Promise.resolve()) },
    },
    // `startWait` looks for a tab that shows the approval prompt.
    tabs: { query: vi.fn(() => Promise.resolve([])), update: vi.fn(() => Promise.resolve()) },
    runtime: { getURL: (path: string) => `chrome-extension://abc/${path}` },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const tabParams = z.object({ tabId: z.number() });
const callParams = z.object({ tabId: z.number(), label: z.string() });

interface Gate {
  resolve: () => void;
  reject: () => void;
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("router", () => {
  let log: string[];
  let gates: Map<string, Gate>;
  beforeEach(() => {
    vi.mocked(gateTab).mockClear();
    resetRouterForTests();
    log = [];
    gates = new Map();
  });

  /** Register a method whose calls stay pending until the test settles them. */
  function register(name: string, gated: boolean): void {
    registerMethod(name, {
      gated,
      params: callParams,
      handler: (p) => {
        log.push(`start ${p.label}`);
        return new Promise<unknown>((resolve, reject) => {
          gates.set(p.label, {
            resolve: () => {
              log.push(`end ${p.label}`);
              resolve("done");
            },
            reject: () => {
              log.push(`end ${p.label}`);
              reject(new Error("boom"));
            },
          });
        });
      },
    });
  }

  it("runs two gated calls on one tab in order", async () => {
    register("g", true);
    const a = route("g", { tabId: 1, label: "a" });
    const b = route("g", { tabId: 1, label: "b" });
    await tick();
    expect(log).toEqual(["start a"]);
    gates.get("a")?.resolve();
    await a;
    await tick();
    expect(log).toEqual(["start a", "end a", "start b"]);
    gates.get("b")?.resolve();
    await b;
  });

  it("runs gated calls on two tabs in parallel", async () => {
    register("g", true);
    const a = route("g", { tabId: 1, label: "a" });
    const b = route("g", { tabId: 2, label: "b" });
    await tick();
    expect([...log].sort()).toEqual(["start a", "start b"]);
    gates.get("a")?.resolve();
    gates.get("b")?.resolve();
    await Promise.all([a, b]);
  });

  it("lets dialog.handle, capture.screenshot, and tabs.close skip the queue", async () => {
    register("g", true);
    register("dialog.handle", true);
    register("capture.screenshot", true);
    register("tabs.close", true);
    const a = route("g", { tabId: 1, label: "a" });
    const d = route("dialog.handle", { tabId: 1, label: "d" });
    const s = route("capture.screenshot", { tabId: 1, label: "s" });
    const c = route("tabs.close", { tabId: 1, label: "c" });
    await tick();
    expect([...log].sort()).toEqual(["start a", "start c", "start d", "start s"]);
    for (const k of ["a", "d", "s", "c"]) gates.get(k)?.resolve();
    await Promise.all([a, d, s, c]);
  });

  it("does not block the queue after a rejected call", async () => {
    register("g", true);
    const a = route("g", { tabId: 1, label: "a" });
    const b = route("g", { tabId: 1, label: "b" });
    const aResult = a.catch((e: unknown) => e);
    await tick();
    gates.get("a")?.reject();
    expect(await aResult).toMatchObject({ message: "boom" });
    await tick();
    expect(log).toContain("start b");
    gates.get("b")?.resolve();
    await expect(b).resolves.toBe("done");
  });

  it("does not block the queue after a handler throws", async () => {
    registerMethod("t", {
      gated: true,
      params: tabParams,
      handler: () => {
        throw new Error("sync");
      },
    });
    await expect(route("t", { tabId: 1 })).rejects.toThrow("sync");
    await expect(route("t", { tabId: 1 })).rejects.toThrow("sync");
  });

  it("does not queue ungated methods", async () => {
    register("u", false);
    const a = route("u", { tabId: 1, label: "a" });
    const b = route("u", { tabId: 1, label: "b" });
    await tick();
    expect([...log].sort()).toEqual(["start a", "start b"]);
    gates.get("a")?.resolve();
    gates.get("b")?.resolve();
    await Promise.all([a, b]);
  });

  it("answers an unknown method with -32601", async () => {
    await expect(route("nope", {})).rejects.toMatchObject({ rpcCode: -32601 });
  });

  it("answers invalid params with -32602 and the issue text", async () => {
    registerMethod("t", { gated: false, params: tabParams, handler: () => Promise.resolve(1) });
    const err = (await route("t", { tabId: "x" }).catch((e: unknown) => e)) as RouterError;
    expect(err).toBeInstanceOf(RouterError);
    expect(err.rpcCode).toBe(-32602);
    expect(err.message).toContain("tabId");
    expect(err.message).toContain("expected number");
  });

  it("runs the gate for a gated method with a tabId, before the handler", async () => {
    vi.mocked(gateTab).mockRejectedValueOnce(new Error("blocked"));
    register("g", true);
    await expect(route("g", { tabId: 5, label: "a" })).rejects.toThrow("blocked");
    expect(gateTab).toHaveBeenCalledWith(
      5,
      { skipUrlChecks: false },
      expect.objectContaining({ requestId: expect.any(Number) as unknown }),
    );
    expect(log).toEqual([]);
  });

  it("D-047: a method with checksTargetUrl runs the gate with skipUrlChecks", async () => {
    registerMethod("n", {
      gated: true,
      checksTargetUrl: true,
      params: callParams,
      handler: () => Promise.resolve("ok"),
    });
    await route("n", { tabId: 5, label: "a" }, 42);
    expect(gateTab).toHaveBeenCalledWith(
      5,
      { skipUrlChecks: true },
      expect.objectContaining({ requestId: 42 }),
    );
  });

  it("D-159: a method with skipUrlChecks runs the gate with skipUrlChecks", async () => {
    registerMethod("c", {
      gated: true,
      skipUrlChecks: true,
      params: callParams,
      handler: () => Promise.resolve("ok"),
    });
    await route("c", { tabId: 5, label: "a" }, 43);
    expect(gateTab).toHaveBeenCalledWith(
      5,
      { skipUrlChecks: true },
      expect.objectContaining({ requestId: 43 }),
    );
  });

  it("skips the gate for an ungated method", async () => {
    register("u", false);
    const call = route("u", { tabId: 5, label: "a" });
    await tick();
    gates.get("a")?.resolve();
    await call;
    expect(gateTab).not.toHaveBeenCalled();
  });
});

describe("gate steps 6 and 7", () => {
  beforeEach(() => {
    vi.mocked(gateTab).mockClear();
    resetRouterForTests();
    for (const name of ["g", "dialog.handle", "capture.screenshot", "tabs.close"]) {
      registerMethod(name, {
        gated: true,
        params: tabParams,
        handler: () => Promise.resolve(name),
      });
    }
  });

  it("step 6: an open dialog fails gated calls with DIALOG_OPEN, except dialog.handle, capture.screenshot, and tabs.close", async () => {
    await handleDialogOpening(1, { type: "confirm", message: "Sure?" });
    await expect(route("g", { tabId: 1 })).rejects.toMatchObject({ code: "DIALOG_OPEN" });
    await expect(route("g", { tabId: 2 })).resolves.toBe("g");
    await expect(route("dialog.handle", { tabId: 1 })).resolves.toBe("dialog.handle");
    await expect(route("capture.screenshot", { tabId: 1 })).resolves.toBe("capture.screenshot");
    await expect(route("tabs.close", { tabId: 1 })).resolves.toBe("tabs.close");
    await handleDialogClosed(1);
    await expect(route("g", { tabId: 1 })).resolves.toBe("g");
  });

  it("step 7: a gated call attaches the debugger before the handler", async () => {
    vi.mocked(attach).mockRejectedValueOnce(new Error("attach failed"));
    const handler = vi.fn(() => Promise.resolve("x"));
    registerMethod("h", { gated: true, params: tabParams, handler });
    await expect(route("h", { tabId: 3 })).rejects.toThrow("attach failed");
    expect(attach).toHaveBeenCalledWith(3);
    expect(handler).not.toHaveBeenCalled();
  });

  it("D-082: tabs.navigate (ifPossible) uses attachIfPossible", async () => {
    registerMethod("n", {
      gated: true,
      checksTargetUrl: true,
      debugger: "ifPossible",
      params: tabParams,
      handler: () => Promise.resolve("ok"),
    });
    await route("n", { tabId: 4 });
    expect(attachIfPossible).toHaveBeenCalledWith(4);
    expect(attach).not.toHaveBeenCalled();
  });

  it("D-094: a DOM tool (ifPossible) runs when the attach fails", async () => {
    vi.mocked(attachIfPossible).mockResolvedValueOnce(false);
    registerMethod("page.read", {
      gated: true,
      debugger: "ifPossible",
      params: tabParams,
      handler: () => Promise.resolve("tree"),
    });
    await expect(route("page.read", { tabId: 4 })).resolves.toBe("tree");
    expect(attachIfPossible).toHaveBeenCalledWith(4);
    expect(attach).not.toHaveBeenCalled();
  });

  it("D-095: screenshots (none) do not attach", async () => {
    resetRouterForTests();
    for (const name of ["capture.screenshot", "capture.zoom"]) {
      registerMethod(name, {
        gated: true,
        debugger: "none",
        params: tabParams,
        handler: () => Promise.resolve(name),
      });
      await expect(route(name, { tabId: 4 })).resolves.toBe(name);
    }
    expect(gateTab).toHaveBeenCalledTimes(2);
    expect(attach).not.toHaveBeenCalled();
    expect(attachIfPossible).not.toHaveBeenCalled();
  });

  it("does not attach for an ungated method", async () => {
    registerMethod("u", { gated: false, params: tabParams, handler: () => Promise.resolve("u") });
    await route("u", { tabId: 4 });
    expect(attach).not.toHaveBeenCalled();
    expect(attachIfPossible).not.toHaveBeenCalled();
  });
});

describe("TSD-04 section 8: interruptions", () => {
  let started: string[];
  let pending: Map<string, (value: unknown) => void>;

  beforeEach(() => {
    vi.mocked(gateTab).mockClear();
    resetRouterForTests();
    started = [];
    pending = new Map();
    registerMethod("g", {
      gated: true,
      params: callParams,
      handler: (p) => {
        started.push(p.label);
        return new Promise((resolve) => pending.set(p.label, resolve));
      },
    });
  });

  it("a dialog resolves the running call and the queued call; the queued call never runs", async () => {
    const a = route("g", { tabId: 1, label: "a" });
    const b = route("g", { tabId: 1, label: "b" });
    const other = route("g", { tabId: 2, label: "c" });
    await tick();
    expect(started).toEqual(["a", "c"]);
    await handleDialogOpening(1, { type: "prompt", message: "Name?", defaultPrompt: "x" });
    const dialog = { dialog: { type: "prompt", message: "Name?", defaultPrompt: "x" } };
    await expect(a).resolves.toEqual(dialog);
    await expect(b).resolves.toEqual(dialog);
    await tick();
    expect(started).toEqual(["a", "c"]);
    // A late result of the abandoned call is dropped, and the queue is free.
    pending.get("a")?.("late");
    await handleDialogClosed(1);
    const d = route("g", { tabId: 1, label: "d" });
    await tick();
    expect(started).toEqual(["a", "c", "d"]);
    pending.get("d")?.("done");
    await expect(d).resolves.toBe("done");
    pending.get("c")?.("other");
    await expect(other).resolves.toBe("other");
  });

  it("the queue does not wait for an abandoned call", async () => {
    const a = route("g", { tabId: 1, label: "a" });
    await tick();
    await handleDialogOpening(1, { type: "alert", message: "Hi" });
    await expect(a).resolves.toEqual({ dialog: { type: "alert", message: "Hi" } });
    await handleDialogClosed(1);
    const b = route("g", { tabId: 1, label: "b" });
    await tick();
    expect(started).toEqual(["a", "b"]);
    pending.get("b")?.("done");
    await expect(b).resolves.toBe("done");
  });

  it("a dialog before the call does not resolve it: the gate fails it", async () => {
    await handleDialogOpening(1, { type: "alert", message: "Hi" });
    await expect(route("g", { tabId: 1, label: "a" })).rejects.toMatchObject({
      code: "DIALOG_OPEN",
    });
    expect(started).toEqual([]);
  });

  it("a file chooser resolves the running call with the note", async () => {
    const a = route("g", { tabId: 1, label: "a" });
    await tick();
    handleFileChooserOpened(1);
    await expect(a).resolves.toEqual({ fileChooser: { note: FILE_CHOOSER_NOTE } });
    // A file chooser leaves no state: the next call runs.
    const b = route("g", { tabId: 1, label: "b" });
    await tick();
    expect(started).toEqual(["a", "b"]);
    pending.get("b")?.("done");
    await b;
  });

  it("dialog.handle is not interrupted", async () => {
    registerMethod("dialog.handle", {
      gated: true,
      params: tabParams,
      handler: () => new Promise((resolve) => setTimeout(() => resolve("handled"), 5)),
    });
    const call = route("dialog.handle", { tabId: 1 });
    await handleDialogOpening(1, { type: "alert", message: "Next" });
    await expect(call).resolves.toBe("handled");
  });
});

describe("D-051: queue deadline", () => {
  const slowParams = z.object({ tabId: z.number(), label: z.string(), timeoutMs: z.number() });
  let handled: { label: string; waitedMs: number }[];
  let release: (() => void)[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.mocked(gateTab).mockClear();
    resetRouterForTests();
    handled = [];
    release = [];
    for (const name of ["tabs.navigate", "window.resize"]) {
      registerMethod(name, {
        gated: true,
        params: slowParams,
        handler: (p, context) => {
          handled.push({ label: p.label, waitedMs: context.elapsedMs() });
          return new Promise<unknown>((resolve) => release.push(() => resolve("done")));
        },
      });
    }
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a navigate that starts after timeoutMs + 2 s fails with TIMEOUT, without gate or handler", async () => {
    const first = route("tabs.navigate", { tabId: 1, label: "a", timeoutMs: 1000 });
    const second = route("tabs.navigate", { tabId: 1, label: "b", timeoutMs: 1000 });
    const failure = second.catch((e: unknown) => e);
    await tick();
    vi.advanceTimersByTime(3000);
    release[0]?.();
    await first;
    expect(await failure).toMatchObject({ errorCode: "TIMEOUT", rpcCode: -32000 });
    expect(handled.map((h) => h.label)).toEqual(["a"]);
    expect(gateTab).toHaveBeenCalledTimes(1);
  });

  it("a navigate that starts in time gets the time since its arrival (D-096)", async () => {
    const first = route("tabs.navigate", { tabId: 1, label: "a", timeoutMs: 1000 });
    const second = route("tabs.navigate", { tabId: 1, label: "b", timeoutMs: 1000 });
    await tick();
    vi.advanceTimersByTime(2999);
    release[0]?.();
    await first;
    await tick();
    expect(handled).toEqual([
      { label: "a", waitedMs: 0 },
      { label: "b", waitedMs: 2999 },
    ]);
    release[1]?.();
    await second;
  });

  it("a resize queued for 6 s fails with TIMEOUT (5 s default)", async () => {
    const first = route("window.resize", { tabId: 1, label: "a", timeoutMs: 0 });
    const second = route("window.resize", { tabId: 1, label: "b", timeoutMs: 0 });
    const failure = second.catch((e: unknown) => e);
    await tick();
    vi.advanceTimersByTime(6000);
    release[0]?.();
    await first;
    expect(await failure).toMatchObject({ errorCode: "TIMEOUT" });
    expect(handled.map((h) => h.label)).toEqual(["a"]);
  });

  it("a failed deadline does not block the next call in the queue", async () => {
    const first = route("window.resize", { tabId: 1, label: "a", timeoutMs: 0 });
    const second = route("window.resize", { tabId: 1, label: "b", timeoutMs: 0 });
    const failure = second.catch((e: unknown) => e);
    await tick();
    vi.advanceTimersByTime(6000);
    release[0]?.();
    await first;
    await failure;
    const third = route("window.resize", { tabId: 1, label: "c", timeoutMs: 0 });
    await tick();
    expect(handled.map((h) => h.label)).toEqual(["a", "c"]);
    release[1]?.();
    await third;
  });
});

describe("EX-25: discarded tab (D-091)", () => {
  type NavListener = (d: { tabId: number; frameId: number; error?: string }) => void;
  let completed: Set<NavListener>;
  let errored: Set<NavListener>;
  let reload: ReturnType<typeof vi.fn>;
  const order: string[] = [];

  const event = (set: Set<NavListener>) => ({
    addListener: (fn: NavListener) => set.add(fn),
    removeListener: (fn: NavListener) => set.delete(fn),
  });
  const fire = (set: Set<NavListener>, d: { tabId: number; frameId: number; error?: string }) => {
    for (const fn of [...set]) fn(d);
  };

  beforeEach(() => {
    resetRouterForTests();
    order.length = 0;
    completed = new Set();
    errored = new Set();
    reload = vi.fn(() => {
      order.push("reload");
      return Promise.resolve();
    });
    vi.mocked(gateTab).mockResolvedValue({ discarded: true } as chrome.tabs.Tab);
    vi.mocked(attach).mockImplementation(() => {
      order.push("attach");
      return Promise.resolve();
    });
    vi.stubGlobal("chrome", {
      storage: {
        session: { get: vi.fn(() => Promise.resolve({})), set: vi.fn(() => Promise.resolve()) },
      },
      tabs: { reload, onRemoved: event(new Set()) },
      webNavigation: { onCompleted: event(completed), onErrorOccurred: event(errored) },
    });
    registerMethod("g", {
      gated: true,
      params: tabParams,
      handler: () => {
        order.push("handler");
        return Promise.resolve("ok");
      },
    });
  });

  afterEach(() => {
    vi.mocked(gateTab).mockResolvedValue({} as chrome.tabs.Tab);
    vi.mocked(attach).mockImplementation(() => Promise.resolve());
    vi.useRealTimers();
  });

  it("reloads the tab and attaches after the main-frame load of that tab", async () => {
    const call = route("g", { tabId: 5 });
    await tick();
    expect(order).toEqual(["reload"]);
    expect(reload).toHaveBeenCalledWith(5);
    fire(completed, { tabId: 5, frameId: 2 });
    fire(completed, { tabId: 6, frameId: 0 });
    fire(errored, { tabId: 5, frameId: 0, error: "net::ERR_ABORTED" });
    await tick();
    expect(order).toEqual(["reload"]);
    fire(completed, { tabId: 5, frameId: 0 });
    expect(await call).toBe("ok");
    expect(order).toEqual(["reload", "attach", "handler"]);
    expect(completed.size + errored.size).toBe(0);
  });

  it("a main-frame load error also ends the wait", async () => {
    const call = route("g", { tabId: 5 });
    await tick();
    fire(errored, { tabId: 5, frameId: 0, error: "net::ERR_CONNECTION_REFUSED" });
    expect(await call).toBe("ok");
    expect(order).toEqual(["reload", "attach", "handler"]);
  });

  it("fails with TIMEOUT at the call deadline when the load does not finish", async () => {
    vi.useFakeTimers({ now: 0 });
    registerMethod("input.scroll", {
      gated: true,
      params: tabParams,
      handler: () => Promise.resolve("ok"),
    });
    const call = route("input.scroll", { tabId: 5 });
    const failed = expect(call).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(4999);
    expect(order).toEqual(["reload"]);
    await vi.advanceTimersByTimeAsync(1);
    await failed;
    expect(order).toEqual(["reload"]);
    expect(completed.size + errored.size).toBe(0);
  });

  it("tabs.navigate (checksTargetUrl) neither reloads nor attaches a discarded tab", async () => {
    registerMethod("n", {
      gated: true,
      checksTargetUrl: true,
      debugger: "ifPossible",
      params: tabParams,
      handler: () => Promise.resolve("ok"),
    });
    expect(await route("n", { tabId: 5 })).toBe("ok");
    expect(reload).not.toHaveBeenCalled();
    expect(attachIfPossible).not.toHaveBeenCalled();
  });

  it("a DOM tool (ifPossible) reloads, then uses attachIfPossible", async () => {
    vi.mocked(attachIfPossible).mockImplementationOnce(() => {
      order.push("attachIfPossible");
      return Promise.resolve(false);
    });
    registerMethod("d", {
      gated: true,
      debugger: "ifPossible",
      params: tabParams,
      handler: () => {
        order.push("handler");
        return Promise.resolve("ok");
      },
    });
    const call = route("d", { tabId: 5 });
    await tick();
    fire(completed, { tabId: 5, frameId: 0 });
    expect(await call).toBe("ok");
    expect(order).toEqual(["reload", "attachIfPossible", "handler"]);
  });

  it("a screenshot (none) neither reloads nor attaches a discarded tab", async () => {
    registerMethod("capture.screenshot", {
      gated: true,
      debugger: "none",
      params: tabParams,
      handler: () => Promise.resolve("ok"),
    });
    expect(await route("capture.screenshot", { tabId: 5 })).toBe("ok");
    expect(reload).not.toHaveBeenCalled();
    expect(order).toEqual([]);
  });

  it("does not reload a tab that is not discarded", async () => {
    vi.mocked(gateTab).mockResolvedValue({ discarded: false } as chrome.tabs.Tab);
    expect(await route("g", { tabId: 5 })).toBe("ok");
    expect(order).toEqual(["attach", "handler"]);
  });
});

describe("request.cancel (TSD-01 section 9.2, D-155)", () => {
  let started: string[];
  let release: Map<string, () => void>;

  beforeEach(() => {
    vi.mocked(gateTab).mockReset();
    vi.mocked(gateTab).mockResolvedValue({} as chrome.tabs.Tab);
    resetRouterForTests();
    started = [];
    release = new Map();
    registerMethod("g", {
      gated: true,
      params: callParams,
      handler: (p) => {
        started.push(p.label);
        return new Promise<unknown>((resolve) => release.set(p.label, () => resolve(p.label)));
      },
    });
  });

  it("a queued call leaves the queue and does not run", async () => {
    const a = route("g", { tabId: 1, label: "a" }, 1);
    const b = route("g", { tabId: 1, label: "b" }, 2).catch((err: unknown) => err);
    const c = route("g", { tabId: 1, label: "c" }, 3);
    await tick();
    cancelRequest(2);
    release.get("a")?.();
    expect(await a).toBe("a");
    expect(await b).toBeInstanceOf(CancelledError);
    await tick();
    expect(started).toEqual(["a", "c"]);
    release.get("c")?.();
    expect(await c).toBe("c");
  });

  it("a running call continues to its end; an unknown id does nothing", async () => {
    const a = route("g", { tabId: 1, label: "a" }, 1);
    await tick();
    cancelRequest(1);
    cancelRequest(99);
    release.get("a")?.();
    expect(await a).toBe("a");
  });

  it("a call that waits for an approval stops the wait", async () => {
    vi.mocked(gateTab).mockImplementationOnce(async (tabId: number, _o, call: GateCall) => {
      const end = await startWait(call.requestId, tabId, "https://blocked.test/");
      if (end === "cancelled") throw new CancelledError(call.requestId);
      return {} as chrome.tabs.Tab;
    });
    const a = route("g", { tabId: 1, label: "a" }, 7).catch((err: unknown) => err);
    await tick();
    cancelRequest(7);
    expect(await a).toBeInstanceOf(CancelledError);
    expect(started).toEqual([]);
  });
});

describe("D-152: the deadline stops while the tab has an approval wait", () => {
  const slowParams = z.object({ tabId: z.number(), label: z.string(), timeoutMs: z.number() });
  let handled: { label: string; waitedMs: number }[];
  let release: (() => void)[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.mocked(gateTab).mockReset();
    vi.mocked(gateTab).mockResolvedValue({} as chrome.tabs.Tab);
    resetRouterForTests();
    handled = [];
    release = [];
    registerMethod("tabs.navigate", {
      gated: true,
      params: slowParams,
      handler: (p, context) => {
        handled.push({ label: p.label, waitedMs: context.elapsedMs() });
        return new Promise<unknown>((resolve) => release.push(() => resolve("done")));
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a queued call runs after a long wait and gets the time without the wait", async () => {
    // timeoutMs 1000 gives a deadline of 3000 ms.
    const first = route("tabs.navigate", { tabId: 1, label: "a", timeoutMs: 1000 });
    const second = route("tabs.navigate", { tabId: 1, label: "b", timeoutMs: 1000 });
    await tick();
    vi.advanceTimersByTime(1000);
    void startWait(99, 1, "https://blocked.test/");
    vi.advanceTimersByTime(60_000);
    // A wait on another tab does not stop this clock.
    void startWait(98, 2, "https://blocked.test/");
    endWait(99, "allowOnce");
    vi.advanceTimersByTime(1500);
    release[0]?.();
    await first;
    await tick();
    expect(handled).toEqual([
      { label: "a", waitedMs: 0 },
      { label: "b", waitedMs: 2500 },
    ]);
    release[1]?.();
    await second;
  });

  it("after the wait, a queued call fails with TIMEOUT when its remaining time ends", async () => {
    const first = route("tabs.navigate", { tabId: 1, label: "a", timeoutMs: 1000 });
    const second = route("tabs.navigate", { tabId: 1, label: "b", timeoutMs: 1000 });
    const failure = second.catch((e: unknown) => e);
    await tick();
    void startWait(99, 1, "https://blocked.test/");
    vi.advanceTimersByTime(60_000);
    endWait(99, "allowOnce");
    vi.advanceTimersByTime(3000);
    release[0]?.();
    await first;
    expect(await failure).toMatchObject({ errorCode: "TIMEOUT" });
    expect(handled.map((h) => h.label)).toEqual(["a"]);
  });
});
