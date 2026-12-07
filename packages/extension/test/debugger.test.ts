import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  attach,
  attachIfPossible,
  BRIDGE_IDLE_DETACH_MS,
  INFOBAR_WAIT_MS,
  bridgeConnectionChanged,
  detach,
  detachAll,
  handleDebuggerDetach,
  handleDebuggerEvent,
  isAttached,
  on,
  onAttached,
  onDetached,
  resetDebuggerForTests,
  restoreAttached,
  send,
  sendIfAttached,
} from "../src/debugger.js";
import { JsEvaluateParamsSchema } from "@local-chrome-mcp/shared";
import { handleDialogOpening, initDialogs, resetDialogsForTests } from "../src/dialogs.js";
import { inputDrag } from "../src/input.js";
import { jsEvaluate } from "../src/js.js";
import type { GateError } from "../src/permissions.js";
import { registerMethod, resetRouterForTests, route } from "../src/router.js";

vi.mock("../src/permissions.js", async (importOriginal) => ({
  GateError: (await importOriginal<typeof import("../src/permissions.js")>()).GateError,
  gateTab: vi.fn(() => Promise.resolve({})),
}));

vi.mock("../src/contentBridge.js", () => ({
  sendToContent: vi.fn(() =>
    Promise.resolve({
      innerWidth: 1280,
      innerHeight: 800,
      devicePixelRatio: 1,
      scrollX: 0,
      scrollY: 0,
    }),
  ),
}));

let session: Record<string, unknown>;
/** Tabs with a session of this extension, as Chrome sees them. */
let chromeAttached: Set<number>;
/** The error text that `chrome.debugger.attach` rejects with, or undefined. */
let attachFailure: string | undefined;
let commands: { tabId: number; method: string; params?: unknown }[];
/** Commands that never answer (a tab with an open dialog). */
let hanging: Set<string>;
let chromeMock: ReturnType<typeof makeChrome>;
/** The tab height that `chrome.tabs.get` gives: the infobar makes it shorter. */
let tabHeight: () => number;

function makeChrome() {
  return {
    tabs: {
      get: vi.fn((id: number) => Promise.resolve({ id, height: tabHeight() })),
    },
    storage: {
      session: {
        get: vi.fn((key: string) => Promise.resolve(key in session ? { [key]: session[key] } : {})),
        set: vi.fn((items: Record<string, unknown>) => {
          Object.assign(session, items);
          return Promise.resolve();
        }),
      },
    },
    debugger: {
      attach: vi.fn(({ tabId }: { tabId: number }, version: string) => {
        expect(version).toBe("1.3");
        if (attachFailure) return Promise.reject(new Error(attachFailure));
        if (chromeAttached.has(tabId)) {
          return Promise.reject(
            new Error(`Another debugger is already attached to the tab with id: ${tabId}.`),
          );
        }
        chromeAttached.add(tabId);
        return Promise.resolve();
      }),
      detach: vi.fn(({ tabId }: { tabId: number }) => {
        chromeAttached.delete(tabId);
        return Promise.resolve();
      }),
      sendCommand: vi.fn(({ tabId }: { tabId: number }, method: string, params?: unknown) => {
        commands.push({ tabId, method, params });
        if (!chromeAttached.has(tabId)) {
          return Promise.reject(
            new Error(`Debugger is not attached to the tab with id: ${tabId}.`),
          );
        }
        if (hanging.has(`${tabId} ${method}`)) return new Promise(() => undefined);
        return Promise.resolve({ method });
      }),
    },
  };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    return (err as GateError).code;
  }
  return "NONE";
}

/** The error code of a `GateError` or a `RouterError`, and the hint of a `RouterError`. */
async function failureOf(promise: Promise<unknown>): Promise<{ code: string; hint?: string }> {
  try {
    await promise;
  } catch (err) {
    const e = err as { code?: string; errorCode?: string; hint?: string };
    return { code: e.errorCode ?? e.code ?? "NONE", hint: e.hint };
  }
  return { code: "NONE" };
}

/**
 * End the session of `tabId` as the infobar Cancel button does, during a command. With
 * `when`, only a command whose params match it. Chrome fires `onDetach` before `answer`.
 */
function cancelDuring(
  tabId: number,
  method: string,
  answer: () => Promise<unknown>,
  when?: Record<string, unknown>,
  reason = "canceled_by_user",
): void {
  const original = chromeMock.debugger.sendCommand.getMockImplementation()!;
  chromeMock.debugger.sendCommand.mockImplementation((target, m, params) => {
    const matches =
      m === method && (when === undefined || JSON.stringify(params) === JSON.stringify(when));
    if (!matches) return original(target, m, params);
    commands.push({ tabId, method: m, params });
    chromeAttached.delete(tabId);
    handleDebuggerDetach({ tabId }, reason);
    return answer();
  });
}

/** Chrome ends the session during `method` and rejects it before `onDetach` arrives. */
function rejectBeforeDetach(tabId: number, method: string): void {
  const original = chromeMock.debugger.sendCommand.getMockImplementation()!;
  chromeMock.debugger.sendCommand.mockImplementation((target, m, params) => {
    if (m !== method) return original(target, m, params);
    commands.push({ tabId, method: m, params });
    chromeAttached.delete(tabId);
    return Promise.reject(new Error("Detached while handling command."));
  });
}

const DETACHED = () => Promise.reject(new Error("Detached while handling command."));

/**
 * Make `method` on `tabId` wait. The returned function ends the session as the infobar Cancel
 * button does and rejects the command. With `detachFirst`, `onDetach` comes before the rejection.
 */
function holdCommand(tabId: number, method: string): (detachFirst: boolean) => void {
  let reject: (err: Error) => void = () => undefined;
  const original = chromeMock.debugger.sendCommand.getMockImplementation()!;
  chromeMock.debugger.sendCommand.mockImplementation((target, m, params) => {
    if (m !== method) return original(target, m, params);
    commands.push({ tabId, method: m, params });
    return new Promise((_, r) => {
      reject = r;
    });
  });
  return (detachFirst) => {
    chromeAttached.delete(tabId);
    if (detachFirst) handleDebuggerDetach({ tabId }, "canceled_by_user");
    reject(new Error("Detached while handling command."));
    if (!detachFirst) handleDebuggerDetach({ tabId }, "canceled_by_user");
  };
}

/** A gated bridge call through the router whose handler sends one CDP command. */
function routed(tabId: number, method: string, params?: Record<string, unknown>): Promise<unknown> {
  return route("test.send", { tabId, method, params });
}

const ENABLES = [
  "Runtime.enable",
  "Log.enable",
  "Network.enable",
  "Page.enable",
  "Page.setInterceptFileChooserDialog",
];

beforeEach(() => {
  resetDebuggerForTests();
  session = {};
  chromeAttached = new Set();
  attachFailure = undefined;
  commands = [];
  hanging = new Set();
  tabHeight = () => (chromeAttached.size > 0 ? 745 : 800);
  chromeMock = makeChrome();
  vi.stubGlobal("chrome", chromeMock);
  resetDialogsForTests();
  resetRouterForTests();
  registerMethod("test.send", {
    gated: true,
    params: z.object({
      tabId: z.number(),
      method: z.string(),
      params: z.record(z.string(), z.unknown()).optional(),
    }),
    handler: (p) => send(p.tabId, p.method, p.params),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("attach", () => {
  it("attaches with protocol 1.3, enables the domains, and stores the tab id", async () => {
    await attach(5);
    expect(chromeMock.debugger.attach).toHaveBeenCalledWith({ tabId: 5 }, "1.3");
    expect(commands.map((c) => c.method)).toEqual(ENABLES);
    expect(commands.at(-1)?.params).toEqual({ enabled: true });
    expect(session.attachedTabIds).toEqual([5]);
    expect(isAttached(5)).toBe(true);
  });

  it("is idempotent and shares one in-flight attach", async () => {
    await Promise.all([attach(5), attach(5), attach(5)]);
    await attach(5);
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(1);
  });

  it("EX-22: another client gives DEBUGGER_ATTACH_FAILED", async () => {
    attachFailure = "Another debugger is already attached to the tab with id: 5.";
    expect(await codeOf(attach(5))).toBe("DEBUGGER_ATTACH_FAILED");
    expect(isAttached(5)).toBe(false);
  });

  it("a page that the extension cannot access gives RESTRICTED_URL", async () => {
    attachFailure = "Cannot access a chrome:// URL";
    expect(await codeOf(attach(5))).toBe("RESTRICTED_URL");
    attachFailure = 'Cannot access contents of url "chrome-extension://abc/page.html".';
    expect(await codeOf(attach(5))).toBe("RESTRICTED_URL");
  });

  it("D-094: a frame of another extension gives DEBUGGER_BLOCKED", async () => {
    attachFailure = "Cannot access a chrome-extension:// URL of different extension";
    const err = await attach(5).catch((e: unknown) => e as GateError);
    expect(err).toMatchObject({ code: "DEBUGGER_BLOCKED" });
    expect((err as GateError).message).toMatch(/another extension has a frame in the page/);
    expect(isAttached(5)).toBe(false);
  });

  it("D-094: an enable command refused for a frame of another extension gives DEBUGGER_BLOCKED", async () => {
    chromeMock.debugger.sendCommand.mockImplementationOnce(() =>
      Promise.reject(new Error("Cannot access a chrome-extension:// URL of different extension")),
    );
    expect(await codeOf(attach(5))).toBe("DEBUGGER_BLOCKED");
    expect(chromeMock.debugger.detach).toHaveBeenCalledWith({ tabId: 5 });
    expect(isAttached(5)).toBe(false);
  });

  it("adopts a session of this extension that the worker forgot", async () => {
    chromeAttached.add(5);
    await attach(5);
    expect(commands.map((c) => c.method)).toEqual(["Runtime.evaluate", ...ENABLES]);
    expect(isAttached(5)).toBe(true);
  });

  it("detaches again when the enable commands fail", async () => {
    chromeMock.debugger.sendCommand.mockImplementationOnce(() =>
      Promise.reject(new Error("Page.enable failed")),
    );
    expect(await codeOf(attach(5))).toBe("DEBUGGER_ATTACH_FAILED");
    expect(chromeMock.debugger.detach).toHaveBeenCalledWith({ tabId: 5 });
    expect(isAttached(5)).toBe(false);
  });

  it("runs the attach handlers after the enable commands, also for an adopted session", async () => {
    const seen: string[] = [];
    onAttached((tabId) => seen.push(`${tabId} after ${commands.length} commands`));
    await attach(5);
    chromeAttached.add(6);
    await attach(6);
    // The adoption sends the probe before the enable commands.
    expect(seen).toEqual(["5 after 5 commands", "6 after 11 commands"]);
  });

  it("runs the detach handlers after the detach of a failed attach", async () => {
    const seen: string[] = [];
    onAttached((tabId) => seen.push(`attached ${tabId}`));
    onDetached((tabId, reason) => seen.push(`detached ${tabId} ${reason}`));
    chromeMock.debugger.sendCommand.mockImplementationOnce(() =>
      Promise.reject(new Error("Page.enable failed")),
    );
    expect(await codeOf(attach(5))).toBe("DEBUGGER_ATTACH_FAILED");
    expect(seen).toEqual(["detached 5 detached"]);
  });

  it("does not run the attach handlers when the attach fails", async () => {
    const seen: number[] = [];
    onAttached((tabId) => seen.push(tabId));
    attachFailure = "Another debugger is already attached to the tab with id: 5.";
    expect(await codeOf(attach(5))).toBe("DEBUGGER_ATTACH_FAILED");
    expect(seen).toEqual([]);
  });
});

describe("EX-23: wait for the infobar after the first attach (D-086)", () => {
  it("continues as soon as the tab height changes", async () => {
    vi.useFakeTimers({ now: 0 });
    let infobar = false;
    tabHeight = () => (infobar ? 745 : 800);
    let done = false;
    const call = attach(5).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(false);
    infobar = true;
    await vi.advanceTimersByTimeAsync(50);
    expect(done).toBe(true);
    expect(Date.now()).toBeLessThan(300);
    await call;
  });

  it("continues after 1000 ms when the height does not change", async () => {
    vi.useFakeTimers({ now: 0 });
    tabHeight = () => 800;
    let done = false;
    const call = attach(5).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(INFOBAR_WAIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    await call;
  });

  it("does not wait when another tab already has a session", async () => {
    await attach(5);
    vi.useFakeTimers({ now: 0 });
    tabHeight = () => 745;
    const reads = chromeMock.tabs.get.mock.calls.length;
    await attach(6);
    expect(Date.now()).toBe(0);
    expect(chromeMock.tabs.get.mock.calls.length).toBe(reads);
  });

  it("does not wait for an adopted session", async () => {
    vi.useFakeTimers({ now: 0 });
    chromeAttached.add(5);
    tabHeight = () => 745;
    await attach(5);
    expect(Date.now()).toBe(0);
  });
});

describe("onDetach", () => {
  it("target_closed drops the tab state", async () => {
    await attach(5);
    const seen: string[] = [];
    onDetached((tabId, reason) => seen.push(`${tabId} ${reason}`));
    chromeAttached.delete(5);
    handleDebuggerDetach({ tabId: 5 }, "target_closed");
    expect(isAttached(5)).toBe(false);
    expect(session.attachedTabIds).toEqual([]);
    expect(seen).toEqual(["5 target_closed"]);
    await attach(5);
    expect(isAttached(5)).toBe(true);
  });

  it("EX-8: canceled_by_user gives DEBUGGER_DETACHED once, then the call after it attaches again", async () => {
    await attach(5);
    chromeAttached.delete(5);
    handleDebuggerDetach({ tabId: 5 }, "canceled_by_user");
    expect(await codeOf(attach(5))).toBe("DEBUGGER_DETACHED");
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(1);
    await attach(5);
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(2);
    expect(isAttached(5)).toBe(true);
  });

  it("any other reason (DevTools) counts as canceled_by_user", async () => {
    await attach(5);
    handleDebuggerDetach({ tabId: 5 }, "replaced_with_devtools");
    expect(await codeOf(attach(5))).toBe("DEBUGGER_DETACHED");
  });

  it("D-082: attachIfPossible ignores failures and keeps a declined tab declined", async () => {
    attachFailure = "Cannot access a chrome:// URL";
    await expect(attachIfPossible(5)).resolves.toBe(false);
    attachFailure = "Cannot access a chrome-extension:// URL of different extension";
    await expect(attachIfPossible(5)).resolves.toBe(false);
    attachFailure = undefined;
    await expect(attachIfPossible(6)).resolves.toBe(true);
    handleDebuggerDetach({ tabId: 6 }, "canceled_by_user");
    await expect(attachIfPossible(6)).resolves.toBe(false);
    expect(isAttached(6)).toBe(false);
    expect(await codeOf(attach(6))).toBe("DEBUGGER_DETACHED");
  });
});

describe("send", () => {
  it("attaches first, then sends the command", async () => {
    const result = await send<{ method: string }>(7, "Input.dispatchMouseEvent", { x: 1 });
    expect(result).toEqual({ method: "Input.dispatchMouseEvent" });
    expect(commands.at(-1)).toEqual({
      tabId: 7,
      method: "Input.dispatchMouseEvent",
      params: { x: 1 },
    });
  });

  it("attaches again and resends once when the session ended without onDetach", async () => {
    await attach(7);
    chromeAttached.delete(7);
    await send(7, "Page.reload");
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(2);
    expect(commands.filter((c) => c.method === "Page.reload")).toHaveLength(2);
  });

  it("passes other CDP errors through", async () => {
    await attach(7);
    chromeMock.debugger.sendCommand.mockImplementationOnce(() =>
      Promise.reject(new Error("Invalid parameters")),
    );
    await expect(send(7, "Input.dispatchKeyEvent")).rejects.toThrow("Invalid parameters");
  });

  it("D-094: a command refused for a frame of another extension gives DEBUGGER_BLOCKED", async () => {
    await attach(7);
    chromeMock.debugger.sendCommand.mockImplementationOnce(() =>
      Promise.reject(new Error("Cannot access a chrome-extension:// URL of different extension")),
    );
    expect(await codeOf(send(7, "Input.dispatchKeyEvent"))).toBe("DEBUGGER_BLOCKED");
  });
});

describe("EX-29 (D-100): the session ends while a command runs", () => {
  it("onDetach before the rejection gives DEBUGGER_DETACHED with the hint, and the next call attaches again", async () => {
    await attach(5);
    cancelDuring(5, "Input.insertText", DETACHED);
    const failure = await failureOf(routed(5, "Input.insertText", { text: "hi" }));
    expect(failure.code).toBe("DEBUGGER_DETACHED");
    expect(failure.hint).toBe(
      "The action may have run. Examine the page (for example with `computer` `screenshot` or `read_page`) before you repeat the action.",
    );
    expect(commands.filter((c) => c.method === "Input.insertText")).toHaveLength(1);
    expect(isAttached(5)).toBe(false);
    await attach(5);
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(2);
    expect(isAttached(5)).toBe(true);
  });

  it("the rejection before onDetach gives the same result, and the next call attaches again", async () => {
    await attach(5);
    rejectBeforeDetach(5, "Input.insertText");
    const err = await routed(5, "Input.insertText", { text: "hi" }).catch((e: unknown) => e);
    expect(err).toMatchObject({ errorCode: "DEBUGGER_DETACHED" });
    expect((err as Error).message).toBe(
      "The debugger session on tab 5 ended while Input.insertText ran: Detached while handling command.",
    );
    handleDebuggerDetach({ tabId: 5 }, "canceled_by_user");
    expect(commands.filter((c) => c.method === "Input.insertText")).toHaveLength(1);
    await attach(5);
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(2);
  });

  it("a later cancel after an attach again gives DEBUGGER_DETACHED once more", async () => {
    await attach(5);
    rejectBeforeDetach(5, "Input.insertText");
    expect((await failureOf(routed(5, "Input.insertText"))).code).toBe("DEBUGGER_DETACHED");
    handleDebuggerDetach({ tabId: 5 }, "canceled_by_user");
    await attach(5);
    handleDebuggerDetach({ tabId: 5 }, "canceled_by_user");
    expect(await codeOf(attach(5))).toBe("DEBUGGER_DETACHED");
  });

  it("target_closed gives DEBUGGER_DETACHED in both orders and leaves no mark", async () => {
    await attach(5);
    cancelDuring(5, "Input.insertText", DETACHED, undefined, "target_closed");
    expect((await failureOf(routed(5, "Input.insertText"))).code).toBe("DEBUGGER_DETACHED");
    await attach(5);
    rejectBeforeDetach(5, "Input.insertText");
    expect((await failureOf(routed(5, "Input.insertText"))).code).toBe("DEBUGGER_DETACHED");
    handleDebuggerDetach({ tabId: 5 }, "target_closed");
    await attach(5);
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(3);
  });

  it("the command sent again after a lost session can also end with DEBUGGER_DETACHED", async () => {
    await attach(5);
    // The session ended while the worker slept, then Chrome ends the new one during the resend.
    chromeAttached.delete(5);
    const original = chromeMock.debugger.sendCommand.getMockImplementation()!;
    chromeMock.debugger.sendCommand.mockImplementation((target, m, params) => {
      if (m !== "Input.insertText" || !chromeAttached.has(5)) return original(target, m, params);
      commands.push({ tabId: 5, method: m, params });
      chromeAttached.delete(5);
      return DETACHED();
    });
    expect((await failureOf(routed(5, "Input.insertText"))).code).toBe("DEBUGGER_DETACHED");
    expect(commands.filter((c) => c.method === "Input.insertText")).toHaveLength(2);
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(2);
    handleDebuggerDetach({ tabId: 5 }, "canceled_by_user");
    await attach(5);
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(3);
  });
});

describe("B-108: a late DEBUGGER_DETACHED that the agent does not get keeps the mark", () => {
  const sent = (method: string): boolean => commands.some((c) => c.method === method);

  /** The next two calls: DEBUGGER_DETACHED once, then an attach again that works. */
  async function expectOneDetachedResult(): Promise<void> {
    await tick();
    expect((await failureOf(routed(5, "Input.dispatchKeyEvent"))).code).toBe("DEBUGGER_DETACHED");
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(1);
    await expect(routed(5, "Input.dispatchKeyEvent")).resolves.toEqual({
      method: "Input.dispatchKeyEvent",
    });
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(2);
  }

  it.each([true, false])(
    "a javascript_tool call that returned TIMEOUT (onDetach first: %s)",
    async (detachFirst) => {
      registerMethod("js.evaluate", {
        gated: true,
        params: JsEvaluateParamsSchema,
        handler: jsEvaluate,
      });
      await attach(5);
      const end = holdCommand(5, "Runtime.evaluate");
      const call = route("js.evaluate", { tabId: 5, code: "1", timeoutMs: 100 });
      expect((await failureOf(call)).code).toBe("TIMEOUT");
      end(detachFirst);
      await expectOneDetachedResult();
    },
  );

  it.each([true, false])(
    "a call abandoned for a dialog (onDetach first: %s)",
    async (detachFirst) => {
      initDialogs();
      await attach(5);
      const end = holdCommand(5, "Input.insertText");
      const call = routed(5, "Input.insertText", { text: "hi" });
      await vi.waitFor(() => expect(sent("Input.insertText")).toBe(true));
      await handleDialogOpening(5, { type: "alert", message: "Hi" });
      await expect(call).resolves.toEqual({ dialog: { type: "alert", message: "Hi" } });
      end(detachFirst);
      await expectOneDetachedResult();
    },
  );

  it("a call whose rejection comes after its deadline", async () => {
    registerMethod("input.key", {
      gated: true,
      params: z.object({ tabId: z.number() }),
      handler: (p) => send(p.tabId, "Input.insertText", { text: "hi" }),
    });
    await attach(5);
    const end = holdCommand(5, "Input.insertText");
    vi.useFakeTimers({ toFake: ["Date"] });
    const call = route("input.key", { tabId: 5 });
    await vi.waitFor(() => expect(sent("Input.insertText")).toBe(true));
    // The server gave up on the call after 10 s (D-051).
    vi.setSystemTime(Date.now() + 10_001);
    end(false);
    expect((await failureOf(call)).code).toBe("DEBUGGER_DETACHED");
    vi.useRealTimers();
    await expectOneDetachedResult();
  });
});

describe("sendIfAttached (B-104)", () => {
  it("sends the command when the tab has a session", async () => {
    await attach(7);
    await sendIfAttached(7, "Runtime.releaseObject", { objectId: "o1" });
    expect(commands.at(-1)).toEqual({
      tabId: 7,
      method: "Runtime.releaseObject",
      params: { objectId: "o1" },
    });
  });

  it("does not attach and sends nothing without a session", async () => {
    await sendIfAttached(7, "Runtime.releaseObject", { objectId: "o1" });
    expect(chromeMock.debugger.attach).not.toHaveBeenCalled();
    expect(commands).toEqual([]);
  });

  it("keeps the declined mark, so the next call still gets DEBUGGER_DETACHED", async () => {
    await attach(7);
    chromeAttached.delete(7);
    handleDebuggerDetach({ tabId: 7 }, "canceled_by_user");
    await sendIfAttached(7, "Input.setInterceptDrags", { enabled: false });
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(1);
    expect(await codeOf(attach(7))).toBe("DEBUGGER_DETACHED");
  });

  it("drops the tab and resolves when the session ended without onDetach", async () => {
    await attach(7);
    chromeAttached.delete(7);
    await sendIfAttached(7, "Runtime.releaseObject", { objectId: "o1" });
    expect(isAttached(7)).toBe(false);
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(1);
  });

  it("the drag cleanup does not attach again after the user cancels the infobar", async () => {
    await attach(1);
    cancelDuring(
      1,
      "Input.setInterceptDrags",
      () => Promise.reject(new Error("Detached while handling command.")),
      { enabled: false },
    );
    await expect(
      inputDrag({ tabId: 1, from: [10, 10], to: [100, 100], modifiers: [] }),
    ).resolves.toEqual({ mode: "mouse" });
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(1);
    expect(await codeOf(attach(1))).toBe("DEBUGGER_DETACHED");
  });

  it("D-100: a cleanup that Chrome detaches during the command, before onDetach, keeps the mark", async () => {
    await attach(7);
    chromeMock.debugger.sendCommand.mockImplementationOnce(() => {
      chromeAttached.delete(7);
      return Promise.reject(new Error("Detached while handling command."));
    });
    await sendIfAttached(7, "Runtime.releaseObject", { objectId: "o1" });
    expect(isAttached(7)).toBe(false);
    handleDebuggerDetach({ tabId: 7 }, "canceled_by_user");
    expect(await codeOf(attach(7))).toBe("DEBUGGER_DETACHED");
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(1);
  });

  it("the javascript_tool release does not attach again after the user cancels the infobar", async () => {
    await attach(1);
    cancelDuring(1, "Runtime.evaluate", () =>
      Promise.resolve({
        result: { type: "object", subtype: "node", description: "body", objectId: "o1" },
      }),
    );
    const result = await jsEvaluate(
      { tabId: 1, code: "document.body", timeoutMs: 1000 },
      {
        requestId: 1,
        elapsedMs: () => 0,
        remainingMs: () => undefined,
        useTab: () => undefined,
      },
    );
    expect(result).toMatchObject({ value: "body" });
    expect(commands.map((c) => c.method)).not.toContain("Runtime.releaseObject");
    expect(chromeMock.debugger.attach).toHaveBeenCalledTimes(1);
    expect(await codeOf(attach(1))).toBe("DEBUGGER_DETACHED");
  });
});

describe("event routing", () => {
  it("routes each event by method to its handlers with the tab id", () => {
    const a: unknown[] = [];
    const b: unknown[] = [];
    on("Page.javascriptDialogOpening", (tabId, params) => a.push([tabId, params]));
    const off = on("Log.entryAdded", (tabId, params) => b.push([tabId, params]));
    handleDebuggerEvent({ tabId: 3 }, "Page.javascriptDialogOpening", { type: "alert" });
    handleDebuggerEvent({ tabId: 3 }, "Log.entryAdded", { entry: 1 });
    off();
    handleDebuggerEvent({ tabId: 3 }, "Log.entryAdded", { entry: 2 });
    handleDebuggerEvent({ targetId: "x" }, "Page.javascriptDialogOpening", {});
    expect(a).toEqual([[3, { type: "alert" }]]);
    expect(b).toEqual([[3, { entry: 1 }]]);
  });

  it("a throwing handler does not stop the others", () => {
    const seen: number[] = [];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    on("Page.loadEventFired", () => {
      throw new Error("bad");
    });
    on("Page.loadEventFired", (tabId) => seen.push(tabId));
    handleDebuggerEvent({ tabId: 4 }, "Page.loadEventFired", {});
    expect(seen).toEqual([4]);
  });
});

describe("re-adoption on wake", () => {
  it("probes each stored tab, keeps the live ones and enables their domains, drops the others", async () => {
    session.attachedTabIds = [1, 2];
    chromeAttached.add(1);
    await restoreAttached();
    await tick();
    expect(isAttached(1)).toBe(true);
    expect(isAttached(2)).toBe(false);
    expect(commands.filter((c) => c.tabId === 1).map((c) => c.method)).toEqual([
      "Runtime.evaluate",
      ...ENABLES,
    ]);
    expect(commands.find((c) => c.tabId === 1)?.params).toEqual({ expression: "1" });
    expect(session.attachedTabIds).toEqual([1]);
  });

  it("a probe that gets no answer (open dialog) does not block calls", async () => {
    session.attachedTabIds = [1];
    chromeAttached.add(1);
    hanging.add("1 Runtime.evaluate");
    await attach(1);
    await expect(send(1, "Page.handleJavaScriptDialog", { accept: true })).resolves.toEqual({
      method: "Page.handleJavaScriptDialog",
    });
    expect(chromeMock.debugger.attach).not.toHaveBeenCalled();
  });
});

describe("detach", () => {
  it("detach and detachAll end the sessions and run the detach handlers", async () => {
    await attach(1);
    await attach(2);
    const seen: number[] = [];
    onDetached((tabId) => seen.push(tabId));
    await detach(1);
    expect(isAttached(1)).toBe(false);
    expect(chromeMock.debugger.detach).toHaveBeenCalledWith({ tabId: 1 });
    await detachAll();
    expect(isAttached(2)).toBe(false);
    expect(seen).toEqual([1, 2]);
    expect(session.attachedTabIds).toEqual([]);
    await detach(3);
    expect(chromeMock.debugger.detach).toHaveBeenCalledTimes(2);
  });

  it("EX-21: detachAll runs after 60 s without the bridge, not before", async () => {
    await attach(1);
    vi.useFakeTimers();
    bridgeConnectionChanged(false);
    bridgeConnectionChanged(false);
    await vi.advanceTimersByTimeAsync(BRIDGE_IDLE_DETACH_MS - 1);
    expect(isAttached(1)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(isAttached(1)).toBe(false);
    expect(chromeMock.debugger.detach).toHaveBeenCalledTimes(1);
  });

  it("a reconnect within 60 s stops the timer", async () => {
    await attach(1);
    vi.useFakeTimers();
    bridgeConnectionChanged(false);
    await vi.advanceTimersByTimeAsync(30_000);
    bridgeConnectionChanged(true);
    await vi.advanceTimersByTimeAsync(BRIDGE_IDLE_DETACH_MS);
    expect(isAttached(1)).toBe(true);
  });
});
