import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  endWait,
  handleApprovalMessage,
  handleApprovalSettingsChange,
  resetApprovalsForTests,
} from "../src/approvals.js";
import { isAttached } from "../src/debugger.js";
import { crashIfStuck } from "../src/js.js";
import { NETWORK_IDLE_MS, tabsNavigate } from "../src/navigation.js";
import { updateNetRules } from "../src/netRules.js";
import {
  handleFrameNavigated,
  handleLoadingFinished,
  handleRequestWillBeSent,
  resetObserveForTests,
} from "../src/observe.js";

// js.test.ts covers the stuck state of a tab (D-089).
vi.mock("../src/js.js", () => ({ crashIfStuck: vi.fn(() => Promise.resolve()) }));

// debugger.test.ts covers the sessions. `detachHandlers` holds the `onDetached` handlers.
const { detachHandlers } = vi.hoisted(() => ({
  detachHandlers: new Set<(tabId: number, reason: string) => void>(),
}));
vi.mock("../src/debugger.js", () => ({
  isAttached: vi.fn(() => false),
  on: vi.fn(() => () => undefined),
  onDetached: vi.fn((handler: (tabId: number, reason: string) => void) => {
    detachHandlers.add(handler);
    return () => detachHandlers.delete(handler);
  }),
  send: vi.fn(),
}));

// `addMcpTab` awaits the network rules. netRules.test.ts covers them.
vi.mock("../src/netRules.js", () => ({
  updateNetRules: vi.fn(() => Promise.resolve()),
  refreshNetRules: vi.fn(),
  redirectIfBlocked: vi.fn(() => Promise.resolve()),
}));

const EXT = "chrome-extension://abcdef/";
const GROUP = 50;

interface FakeTab {
  id: number;
  windowId: number;
  groupId: number;
  active: boolean;
  url?: string;
  title?: string;
  status?: string;
  pendingUrl?: string;
}

type Listener = (details: never) => void;

class FakeEvent {
  listeners = new Set<Listener>();
  addListener = vi.fn((cb: Listener) => this.listeners.add(cb));
  removeListener = vi.fn((cb: Listener) => this.listeners.delete(cb));
  fire(details: unknown): void {
    for (const cb of [...this.listeners]) cb(details as never);
  }
}

const EVENT_NAMES = [
  "onBeforeNavigate",
  "onCommitted",
  "onDOMContentLoaded",
  "onCompleted",
  "onErrorOccurred",
  "onReferenceFragmentUpdated",
  "onHistoryStateUpdated",
  "onTabReplaced",
] as const;

let local: Record<string, unknown>;
let session: Record<string, unknown>;
let tabRemoved: FakeEvent;
let tabs: FakeTab[];
let events: Record<(typeof EVENT_NAMES)[number], FakeEvent>;
let chromeMock: ReturnType<typeof makeChrome>;
/** Runs inside `tabs.update`, `reload`, `goBack`, `goForward`: the test fires events here. */
let onNavigate: (kind: string) => void | Promise<void>;

function makeChrome() {
  const nav = (kind: string) =>
    vi.fn(async () => {
      await onNavigate(kind);
    });
  return {
    storage: {
      local: { get: vi.fn(() => Promise.resolve(local)) },
      session: {
        get: vi.fn((keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          return Promise.resolve(
            Object.fromEntries(list.filter((k) => k in session).map((k) => [k, session[k]])),
          );
        }),
        set: vi.fn((items: Record<string, unknown>) => {
          Object.assign(session, items);
          return Promise.resolve();
        }),
      },
    },
    runtime: { id: "abcdef", getURL: vi.fn((path: string) => `${EXT}${path}`) },
    extension: { isAllowedFileSchemeAccess: vi.fn(() => Promise.resolve(false)) },
    windows: { get: vi.fn(() => Promise.resolve({ id: 9, type: "normal" })) },
    tabs: {
      get: vi.fn((id: number) => {
        const t = tabs.find((x) => x.id === id);
        return t ? Promise.resolve(t) : Promise.reject(new Error("No tab"));
      }),
      group: vi.fn((opts: { tabIds: number[]; groupId: number }) => {
        for (const tab of tabs) if (opts.tabIds.includes(tab.id)) tab.groupId = opts.groupId;
        return Promise.resolve(opts.groupId);
      }),
      onRemoved: tabRemoved,
      query: vi.fn(() => Promise.resolve(tabs)),
      update: nav("update"),
      reload: nav("reload"),
      goBack: nav("back"),
      goForward: nav("forward"),
    },
    scripting: { executeScript: vi.fn(() => Promise.resolve([{ result: true }])) },
    webNavigation: events,
  };
}

/** The URL of the last `chrome.tabs.update` call. */
function lastUpdateUrl(): string {
  const calls = chromeMock.tabs.update.mock.calls as unknown as [number, { url: string }][];
  return calls.at(-1)?.[1].url ?? "";
}

/** A blocked redirect target and its approval prompt. */
const REDIRECT = "https://example.com/r";
const REDIRECT_PROMPT = `${EXT}blocked.html?host=example.com&url=${encodeURIComponent(REDIRECT)}`;

const params = (over: Partial<Parameters<typeof tabsNavigate>[0]> = {}) => ({
  tabId: 1,
  url: "http://localhost:3000/a",
  waitUntil: "load" as const,
  timeoutMs: 30000,
  ...over,
});

/** Fire the start and the commit of a main-frame load. */
function commit(d: { tabId: number; frameId: number; url: string }): void {
  events.onBeforeNavigate.fire(d);
  events.onCommitted.fire(d);
}

/** Fire the events of a normal load of `url` in tab 1. */
function load(tabId = 1, url = "http://localhost:3000/a"): void {
  const d = { tabId, frameId: 0, url };
  commit(d);
  events.onDOMContentLoaded.fire(d);
  events.onCompleted.fire(d);
}

function listenerCount(): number {
  return (
    EVENT_NAMES.reduce((n, name) => n + events[name].listeners.size, 0) + tabRemoved.listeners.size
  );
}

beforeEach(() => {
  local = {};
  session = { groupId: GROUP };
  tabRemoved = new FakeEvent();
  tabs = [
    {
      id: 1,
      windowId: 9,
      groupId: GROUP,
      active: true,
      url: "http://localhost:3000/a",
      title: "A",
      status: "complete",
    },
  ];
  events = Object.fromEntries(EVENT_NAMES.map((n) => [n, new FakeEvent()])) as typeof events;
  onNavigate = () => {
    load();
  };
  chromeMock = makeChrome();
  vi.stubGlobal("chrome", chromeMock);
  resetObserveForTests();
  resetApprovalsForTests();
  vi.mocked(isAttached).mockReturnValue(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("tabs.navigate", () => {
  it("registers every listener before the Chrome call, and removes all of them after", async () => {
    let during = 0;
    onNavigate = () => {
      during = listenerCount();
      load();
    };
    const result = await tabsNavigate(params());
    expect(during).toBe(EVENT_NAMES.length + 1);
    expect(result).toMatchObject({ url: "http://localhost:3000/a", waited: "load", tabId: 1 });
    expect(chromeMock.tabs.update).toHaveBeenCalledWith(1, { url: "http://localhost:3000/a" });
    expect(listenerCount()).toBe(0);
  });

  it("D-089: waits for the crash of a stuck renderer after the listeners exist, then reloads", async () => {
    let during = 0;
    let crash: () => void = () => undefined;
    vi.mocked(crashIfStuck).mockImplementationOnce(() => {
      during = listenerCount();
      return new Promise((resolve) => {
        crash = resolve;
      });
    });
    const call = tabsNavigate(params({ url: "reload" }));
    await vi.waitFor(() => expect(crashIfStuck).toHaveBeenCalledWith(1));
    expect(during).toBe(EVENT_NAMES.length + 1);
    expect(chromeMock.tabs.reload).not.toHaveBeenCalled();
    crash();
    expect((await call).waited).toBe("load");
    expect(chromeMock.tabs.reload).toHaveBeenCalledWith(1);
  });

  it("D-089: the timeout ends a wait for a crash that does not come", async () => {
    vi.useFakeTimers();
    vi.mocked(crashIfStuck).mockImplementationOnce(() => new Promise(() => undefined));
    onNavigate = () => undefined;
    const call = tabsNavigate(params({ url: "reload", timeoutMs: 1000 }));
    await vi.advanceTimersByTimeAsync(1000);
    expect((await call).waited).toBe("timeout");
  });

  it("domcontentloaded resolves on onDOMContentLoaded, before onCompleted", async () => {
    onNavigate = () => {
      const d = { tabId: 1, frameId: 0, url: "http://localhost:3000/a" };
      commit(d);
      events.onDOMContentLoaded.fire(d);
    };
    const result = await tabsNavigate(params({ waitUntil: "domcontentloaded" }));
    expect(result.waited).toBe("domcontentloaded");
  });

  it("load ignores onDOMContentLoaded and sub-frame events", async () => {
    onNavigate = () => {
      const d = { tabId: 1, frameId: 0, url: "http://localhost:3000/a" };
      commit(d);
      events.onDOMContentLoaded.fire(d);
      events.onCompleted.fire({ ...d, frameId: 3 });
      events.onCompleted.fire({ ...d, tabId: 2 });
      queueMicrotask(() => events.onCompleted.fire(d));
    };
    const result = await tabsNavigate(params());
    expect(result.waited).toBe("load");
  });

  it("B-027: a load that started before the call and commits after it does not count", async () => {
    vi.useFakeTimers();
    onNavigate = () => {
      // The load from `tabs.create` commits and completes. This call's own load has not started.
      const old = { tabId: 1, frameId: 0, url: "http://localhost:3000/a" };
      events.onCommitted.fire(old);
      events.onCompleted.fire(old);
    };
    const pending = tabsNavigate(params({ timeoutMs: 1000 }));
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pending).waited).toBe("timeout");
  });

  it("B-027: a tab that already loads the target URL is not navigated again", async () => {
    tabs[0]!.status = "loading";
    tabs[0]!.pendingUrl = "http://localhost:3000/b";
    const pending = tabsNavigate(params({ url: "http://localhost:3000/b" }));
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    load(1, "http://localhost:3000/b");
    expect((await pending).waited).toBe("load");
    expect(chromeMock.tabs.update).not.toHaveBeenCalled();
  });

  it("B-027: a rejected tabs.update to the pending URL waits for the load in flight", async () => {
    let calls = 0;
    chromeMock.tabs.get.mockImplementation((id: number) => {
      calls += 1;
      const tab = tabs.find((t) => t.id === id) as FakeTab;
      // The pending URL shows only after `tabs.update` rejected.
      return Promise.resolve(calls > 2 ? { ...tab, pendingUrl: "http://localhost:3000/b" } : tab);
    });
    chromeMock.tabs.update.mockImplementation(() => {
      queueMicrotask(() => setTimeout(() => load(1, "http://localhost:3000/b"), 0));
      return Promise.reject(new Error("Navigation rejected."));
    });
    const result = await tabsNavigate(params({ url: "http://localhost:3000/b" }));
    expect(result.waited).toBe("load");
  });

  it("B-027: a rejected tabs.update without a pending URL fails", async () => {
    chromeMock.tabs.update.mockImplementation(() =>
      Promise.reject(new Error("Navigation rejected.")),
    );
    await expect(tabsNavigate(params({ url: "http://localhost:3000/b" }))).rejects.toThrow(
      "Navigation rejected.",
    );
  });

  it("stale rule: an onCompleted before this call's onCommitted does not count", async () => {
    vi.useFakeTimers();
    onNavigate = () => {
      // An earlier load finishes now. This call's own commit has not happened yet.
      events.onCompleted.fire({ tabId: 1, frameId: 0, url: "http://localhost:3000/old" });
    };
    const pending = tabsNavigate(params({ timeoutMs: 1000 }));
    await vi.advanceTimersByTimeAsync(999);
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).waited).toBe("timeout");
  });

  it("timeout gives success with waited timeout and the current URL and title", async () => {
    vi.useFakeTimers();
    onNavigate = () => undefined;
    const pending = tabsNavigate(params({ timeoutMs: 1000 }));
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toEqual({
      url: "http://localhost:3000/a",
      title: "A",
      waited: "timeout",
      tabId: 1,
    });
    expect(listenerCount()).toBe(0);
  });

  it("a main-frame error gives waited error with the error text", async () => {
    onNavigate = () => {
      events.onErrorOccurred.fire({
        tabId: 1,
        frameId: 0,
        url: "http://localhost:3000/a",
        error: "net::ERR_CONNECTION_REFUSED",
      });
    };
    const result = await tabsNavigate(params());
    expect(result).toMatchObject({ waited: "error", error: "net::ERR_CONNECTION_REFUSED" });
    expect(listenerCount()).toBe(0);
  });

  it("ERR_ABORTED of the replaced load is not our error", async () => {
    onNavigate = () => {
      events.onErrorOccurred.fire({
        tabId: 1,
        frameId: 0,
        url: "http://localhost:3000/old",
        error: "net::ERR_ABORTED",
      });
      load();
    };
    expect((await tabsNavigate(params())).waited).toBe("load");
  });

  it("ERR_BLOCKED_BY_CLIENT on an allowed host (another extension) returns the error", async () => {
    onNavigate = () => {
      events.onErrorOccurred.fire({
        tabId: 1,
        frameId: 0,
        url: "http://localhost:3000/a",
        error: "net::ERR_BLOCKED_BY_CLIENT",
      });
    };
    expect(await tabsNavigate(params())).toMatchObject({
      waited: "error",
      error: "net::ERR_BLOCKED_BY_CLIENT",
    });
    expect(listenerCount()).toBe(0);
  });

  it("D-155: a redirect to a host that needs an approval waits; after Allow Once the tab loads that URL", async () => {
    onNavigate = (kind) => {
      if (kind !== "update") return;
      const url = lastUpdateUrl();
      if (url.startsWith(EXT)) return;
      if (url === "http://localhost:3000/a") {
        events.onBeforeNavigate.fire({ tabId: 1, frameId: 0, url });
        events.onErrorOccurred.fire({
          tabId: 1,
          frameId: 0,
          url: REDIRECT,
          error: "net::ERR_BLOCKED_BY_CLIENT",
        });
        return;
      }
      tabs[0]!.url = url;
      load(1, url);
    };
    const pending = tabsNavigate(params());
    await vi.waitFor(() =>
      expect(chromeMock.tabs.update).toHaveBeenLastCalledWith(1, { url: REDIRECT_PROMPT }),
    );
    session.approvals = { sessionId: "S", allowOnce: ["example.com"], denied: [] };
    endWait(0, "allowOnce");
    expect(await pending).toMatchObject({ url: REDIRECT, waited: "load" });
    expect(listenerCount()).toBe(0);
  });

  it("D-155: a redirect to a host that needs an approval, then Deny: DOMAIN_NOT_ALLOWED", async () => {
    onNavigate = () => {
      events.onBeforeNavigate.fire({ tabId: 1, frameId: 0, url: "http://localhost:3000/a" });
      events.onErrorOccurred.fire({
        tabId: 1,
        frameId: 0,
        url: REDIRECT,
        error: "net::ERR_BLOCKED_BY_CLIENT",
      });
    };
    const pending = tabsNavigate(params()).catch((err: unknown) => err);
    await vi.waitFor(() =>
      expect(chromeMock.tabs.update).toHaveBeenLastCalledWith(1, { url: REDIRECT_PROMPT }),
    );
    endWait(0, "deny");
    expect(await pending).toMatchObject({
      code: "DOMAIN_NOT_ALLOWED",
      message: "The user denied example.com in the approval prompt.",
    });
  });

  it("a target that needs an approval sends the tab to the prompt, waits, then navigates", async () => {
    const target = "https://example.com/x";
    onNavigate = () => {
      const url = lastUpdateUrl();
      if (url === target) load(1, target);
    };
    const pending = tabsNavigate(params({ url: target }));
    const prompt = `${EXT}blocked.html?host=example.com&url=${encodeURIComponent(target)}`;
    await vi.waitFor(() => expect(chromeMock.tabs.update).toHaveBeenCalledWith(1, { url: prompt }));
    session.approvals = { sessionId: "S", allowOnce: ["example.com"], denied: [] };
    endWait(0, "allowOnce");
    expect(await pending).toMatchObject({ waited: "load" });
    expect(chromeMock.tabs.update).toHaveBeenLastCalledWith(1, { url: target });
  });

  it("a hash change completes on onReferenceFragmentUpdated, without an onCommitted", async () => {
    onNavigate = () => {
      const d = { tabId: 1, frameId: 0, url: "http://localhost:3000/a#x" };
      events.onReferenceFragmentUpdated.fire(d);
    };
    const result = await tabsNavigate(params({ url: "http://localhost:3000/a#x" }));
    expect(result.waited).toBe("load");
  });

  it("a pushState change completes on onHistoryStateUpdated, without an onCommitted", async () => {
    onNavigate = () => {
      const d = { tabId: 1, frameId: 0, url: "http://localhost:3000/a" };
      events.onHistoryStateUpdated.fire(d);
    };
    expect((await tabsNavigate(params({ url: "back" }))).waited).toBe("load");
  });

  it("NV-6: onTabReplaced continues with the new tab, adds it to the MCP tab set, returns its id", async () => {
    tabs.push({
      id: 2,
      windowId: 9,
      groupId: -1,
      active: true,
      url: "http://localhost:3000/b",
      title: "B",
      status: "complete",
    });
    onNavigate = () => {
      events.onTabReplaced.fire({ replacedTabId: 1, tabId: 2, timeStamp: 0 });
    };
    const result = await tabsNavigate(params({ url: "http://localhost:3000/b" }));
    expect(result).toMatchObject({ tabId: 2, url: "http://localhost:3000/b", title: "B" });
    expect(chromeMock.tabs.group).toHaveBeenCalledWith({ tabIds: [2], groupId: GROUP });
    expect(tabs.find((t) => t.id === 2)?.groupId).toBe(GROUP);
    expect(listenerCount()).toBe(0);
  });

  it("onTabReplaced for another tab is ignored", async () => {
    onNavigate = () => {
      events.onTabReplaced.fire({ replacedTabId: 7, tabId: 8, timeStamp: 0 });
      load();
    };
    expect((await tabsNavigate(params())).tabId).toBe(1);
    expect(chromeMock.tabs.group).not.toHaveBeenCalled();
  });

  it("back and forward call goBack and goForward; reload calls reload", async () => {
    await tabsNavigate(params({ url: "back" }));
    await tabsNavigate(params({ url: "forward" }));
    await tabsNavigate(params({ url: "reload" }));
    expect(chromeMock.tabs.goBack).toHaveBeenCalledWith(1);
    expect(chromeMock.tabs.goForward).toHaveBeenCalledWith(1);
    expect(chromeMock.tabs.reload).toHaveBeenCalledWith(1);
    expect(chromeMock.tabs.update).not.toHaveBeenCalled();
  });

  it("keywords ignore case and surrounding spaces", async () => {
    await tabsNavigate(params({ url: "Back" }));
    await tabsNavigate(params({ url: " FORWARD " }));
    await tabsNavigate(params({ url: "Reload" }));
    expect(chromeMock.tabs.goBack).toHaveBeenCalledWith(1);
    expect(chromeMock.tabs.goForward).toHaveBeenCalledWith(1);
    expect(chromeMock.tabs.reload).toHaveBeenCalledWith(1);
    expect(chromeMock.tabs.update).not.toHaveBeenCalled();
  });

  it("back with no history fails with INVALID_ARGUMENT and removes the listeners", async () => {
    chromeMock.tabs.goBack.mockRejectedValueOnce(new Error("Cannot find a previous page"));
    chromeMock.scripting.executeScript.mockResolvedValueOnce([{ result: false }]);
    await expect(tabsNavigate(params({ url: "back" }))).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
    expect(listenerCount()).toBe(0);
  });

  it("onHistoryStateUpdated after onCommitted does not end a load wait", async () => {
    onNavigate = () => {
      const d = { tabId: 1, frameId: 0, url: "http://localhost:3000/a" };
      commit(d);
      events.onHistoryStateUpdated.fire(d);
      events.onReferenceFragmentUpdated.fire(d);
      setTimeout(() => {
        marks.push("completed");
        events.onCompleted.fire(d);
      }, 0);
    };
    const marks: string[] = [];
    const result = await tabsNavigate(params());
    expect(result.waited).toBe("load");
    expect(marks).toEqual(["completed"]);
  });

  it("NV-2: goBack rejects and canGoBack is true: history.back runs, the call ends on events", async () => {
    chromeMock.tabs.goBack.mockRejectedValueOnce(new Error("Cannot find a previous page"));
    chromeMock.scripting.executeScript.mockImplementationOnce(() => {
      queueMicrotask(() => load());
      return Promise.resolve([{ result: true }]);
    });
    const result = await tabsNavigate(params({ url: "back" }));
    expect(result.waited).toBe("load");
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 1 }, args: ["back"] }),
    );
    expect(listenerCount()).toBe(0);
  });

  it("NV-2: goForward rejects and canGoForward is false: INVALID_ARGUMENT", async () => {
    chromeMock.tabs.goForward.mockRejectedValueOnce(new Error("Cannot find a next page"));
    chromeMock.scripting.executeScript.mockResolvedValueOnce([{ result: false }]);
    await expect(tabsNavigate(params({ url: "forward" }))).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
      message: expect.stringContaining("no history entry") as string,
    });
    expect(listenerCount()).toBe(0);
  });

  it("NV-2: goBack rejects and the script cannot run: INVALID_ARGUMENT", async () => {
    chromeMock.tabs.goBack.mockRejectedValueOnce(new Error("Cannot find a previous page"));
    chromeMock.scripting.executeScript.mockRejectedValueOnce(new Error("Cannot access chrome://"));
    await expect(tabsNavigate(params({ url: "back" }))).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
      message: expect.stringContaining("no history entry") as string,
    });
    expect(listenerCount()).toBe(0);
  });

  it("checks only the target URL: a denied target fails before any Chrome call", async () => {
    session.approvals = { sessionId: "S", allowOnce: [], denied: ["example.com"] };
    await expect(tabsNavigate(params({ url: "https://example.com/" }))).rejects.toMatchObject({
      code: "DOMAIN_NOT_ALLOWED",
    });
    await expect(tabsNavigate(params({ url: "javascript:alert(1)" }))).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
    await expect(tabsNavigate(params({ url: "data:text/html,x" }))).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
    expect(chromeMock.tabs.update).not.toHaveBeenCalled();
    expect(listenerCount()).toBe(0);
  });

  it("a failing Chrome call removes the listeners", async () => {
    chromeMock.tabs.update.mockRejectedValueOnce(new Error("No tab with id: 1"));
    await expect(tabsNavigate(params())).rejects.toThrow("No tab with id");
    expect(listenerCount()).toBe(0);
  });

  it("a tab closed during the wait fails with TAB_NOT_FOUND", async () => {
    onNavigate = () => {
      tabs.length = 0;
      tabRemoved.fire(1);
    };
    await expect(tabsNavigate(params())).rejects.toMatchObject({ code: "TAB_NOT_FOUND" });
    expect(listenerCount()).toBe(0);
  });

  it("a tab that is gone when the result is read fails with TAB_NOT_FOUND", async () => {
    onNavigate = () => {
      load();
      tabs.length = 0;
    };
    await expect(tabsNavigate(params())).rejects.toMatchObject({ code: "TAB_NOT_FOUND" });
    expect(listenerCount()).toBe(0);
  });

  it("D-051: the wait gets timeoutMs minus the time in the queue", async () => {
    vi.useFakeTimers();
    onNavigate = () => undefined;
    const arrivedAt = Date.now() - 600;
    const pending = tabsNavigate(params({ timeoutMs: 1000 }), {
      requestId: 1,
      elapsedMs: () => Date.now() - arrivedAt,
      remainingMs: () => undefined,
      useTab: () => undefined,
    });
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(399);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).waited).toBe("timeout");
  });
});

describe("tabs.navigate: replaced tab", () => {
  function addTab2(status: string): void {
    tabs.push({
      id: 2,
      windowId: 9,
      groupId: -1,
      active: true,
      url: "http://localhost:3000/b",
      title: "B",
      status,
    });
  }
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  it("NV-6: a new tab that still loads waits for its onCompleted, and ignores the old id", async () => {
    addTab2("loading");
    onNavigate = () => {
      events.onTabReplaced.fire({ replacedTabId: 1, tabId: 2, timeStamp: 0 });
    };
    let settled = false;
    const pending = tabsNavigate(params({ url: "http://localhost:3000/b" }));
    void pending.then(() => (settled = true));
    await flush();
    expect(settled).toBe(false);
    events.onCompleted.fire({ tabId: 1, frameId: 0, url: "http://localhost:3000/a" });
    await flush();
    expect(settled).toBe(false);
    events.onCompleted.fire({ tabId: 2, frameId: 0, url: "http://localhost:3000/b" });
    const result = await pending;
    expect(result).toMatchObject({ tabId: 2, waited: "load" });
    expect(tabs.find((t) => t.id === 2)?.groupId).toBe(GROUP);
  });

  it("does not settle before addMcpTab has resolved", async () => {
    addTab2("loading");
    let release!: () => void;
    chromeMock.tabs.group.mockImplementationOnce(
      (opts: { tabIds: number[]; groupId: number }) =>
        new Promise<number>((resolve) => {
          release = () => resolve(opts.groupId);
        }),
    );
    onNavigate = () => {
      events.onTabReplaced.fire({ replacedTabId: 1, tabId: 2, timeStamp: 0 });
    };
    let settled = false;
    const pending = tabsNavigate(params({ url: "http://localhost:3000/b" }));
    void pending.then(() => (settled = true));
    await flush();
    events.onCompleted.fire({ tabId: 2, frameId: 0, url: "http://localhost:3000/b" });
    await flush();
    expect(settled).toBe(false);
    release();
    expect(await pending).toMatchObject({ tabId: 2, waited: "load" });
  });

  it("a replaced tab that was not an MCP tab is not added to the MCP set", async () => {
    addTab2("complete");
    tabs[0]!.groupId = -1;
    onNavigate = () => {
      events.onTabReplaced.fire({ replacedTabId: 1, tabId: 2, timeStamp: 0 });
    };
    const result = await tabsNavigate(params({ url: "http://localhost:3000/b" }));
    expect(result.tabId).toBe(2);
    expect(chromeMock.tabs.group).not.toHaveBeenCalled();
    expect(tabs.find((t) => t.id === 2)?.groupId).toBe(-1);
  });
});

describe("D-050: history keywords check the URL", () => {
  const EXAMPLE = "https://example.com/private/page";

  /** Only the history call fires events. The block-page `tabs.update` does not load anything. */
  function onHistory(kind: string, fire: () => void): void {
    onNavigate = (k) => {
      if (k === kind) fire();
    };
  }

  const PROMPT = `${EXT}blocked.html?host=example.com&url=${encodeURIComponent(EXAMPLE)}`;
  const deny = (): void => {
    session.approvals = { sessionId: "S", allowOnce: [], denied: ["example.com"] };
  };

  it("back to a committed URL whose host is denied: DOMAIN_NOT_ALLOWED, no title, prompt", async () => {
    deny();
    tabs[0]!.title = "Secret title";
    onHistory("back", () => {
      const d = { tabId: 1, frameId: 0, url: EXAMPLE };
      commit(d);
      events.onDOMContentLoaded.fire(d);
      events.onCompleted.fire(d);
    });
    const err = (await tabsNavigate(params({ url: "back" })).catch((e: unknown) => e)) as Error;
    expect(err).toMatchObject({ code: "DOMAIN_NOT_ALLOWED" });
    expect(err.message).toContain("example.com");
    expect(err.message).not.toContain("private");
    expect(err.message).not.toContain("Secret");
    expect(chromeMock.tabs.update).toHaveBeenCalledWith(1, { url: PROMPT });
    expect(listenerCount()).toBe(0);
  });

  it("back to a committed URL that needs an approval waits; after Allow Once the tab loads it", async () => {
    onNavigate = (kind) => {
      if (kind === "back") {
        commit({ tabId: 1, frameId: 0, url: EXAMPLE });
        return;
      }
      const url = lastUpdateUrl();
      if (url === EXAMPLE) {
        tabs[0]!.url = EXAMPLE;
        load(1, EXAMPLE);
      }
    };
    const pending = tabsNavigate(params({ url: "back" }));
    await vi.waitFor(() => expect(chromeMock.tabs.update).toHaveBeenCalledWith(1, { url: PROMPT }));
    session.approvals = { sessionId: "S", allowOnce: ["example.com"], denied: [] };
    endWait(0, "allowOnce");
    expect(await pending).toMatchObject({ url: EXAMPLE, waited: "load" });
    expect(listenerCount()).toBe(0);
  });

  it("forward to a restricted committed URL: RESTRICTED_URL, no block page", async () => {
    onHistory("forward", () => {
      commit({ tabId: 1, frameId: 0, url: "chrome://settings/" });
    });
    await expect(tabsNavigate(params({ url: "forward" }))).rejects.toMatchObject({
      code: "RESTRICTED_URL",
    });
    expect(chromeMock.tabs.update).not.toHaveBeenCalled();
  });

  it("back to a same-document entry whose host is denied fails the same way", async () => {
    deny();
    onHistory("back", () => {
      events.onHistoryStateUpdated.fire({ tabId: 1, frameId: 0, url: EXAMPLE });
    });
    await expect(tabsNavigate(params({ url: "back" }))).rejects.toMatchObject({
      code: "DOMAIN_NOT_ALLOWED",
    });
    expect(chromeMock.tabs.update).toHaveBeenCalledWith(1, { url: PROMPT });
  });

  it("back to an allowed committed URL passes", async () => {
    onHistory("back", () => {
      load(1, "http://localhost:3000/a");
    });
    expect(await tabsNavigate(params({ url: "back" }))).toMatchObject({ waited: "load" });
    expect(chromeMock.tabs.update).not.toHaveBeenCalled();
  });

  it("all mode lets back reach any committed URL", async () => {
    local.settings = { allowlistMode: "all" };
    onHistory("back", () => {
      load(1, EXAMPLE);
    });
    expect(await tabsNavigate(params({ url: "back" }))).toMatchObject({ waited: "load" });
  });

  it("reload on a page whose host is denied: DOMAIN_NOT_ALLOWED before any reload", async () => {
    deny();
    tabs[0]!.url = EXAMPLE;
    await expect(tabsNavigate(params({ url: "reload" }))).rejects.toMatchObject({
      code: "DOMAIN_NOT_ALLOWED",
    });
    expect(chromeMock.tabs.reload).not.toHaveBeenCalled();
    expect(listenerCount()).toBe(0);
  });

  it("reload on a page that needs an approval waits, then loads the URL with the wait condition", async () => {
    tabs[0]!.url = EXAMPLE;
    onNavigate = (kind) => {
      const url = lastUpdateUrl();
      if (kind === "update" && url === EXAMPLE) load(1, EXAMPLE);
    };
    const pending = tabsNavigate(params({ url: "reload" }));
    await vi.waitFor(() => expect(chromeMock.tabs.update).toHaveBeenCalledWith(1, { url: PROMPT }));
    tabs[0]!.url = PROMPT;
    session.approvals = { sessionId: "S", allowOnce: ["example.com"], denied: [] };
    endWait(0, "allowOnce");
    expect(await pending).toMatchObject({ waited: "load" });
    expect(chromeMock.tabs.update).toHaveBeenLastCalledWith(1, { url: EXAMPLE });
    expect(chromeMock.tabs.reload).not.toHaveBeenCalled();
  });

  it("reload on the approval prompt of a host that passes loads the blocked URL (D-156)", async () => {
    tabs[0]!.url = PROMPT;
    local.settings = { allowlistMode: "all" };
    onNavigate = (kind) => {
      if (kind === "update") load(1, EXAMPLE);
    };
    expect(await tabsNavigate(params({ url: "reload" }))).toMatchObject({ waited: "load" });
    expect(chromeMock.tabs.update).toHaveBeenCalledWith(1, { url: EXAMPLE });
    expect(chromeMock.tabs.reload).not.toHaveBeenCalled();
  });

  it("reload on a restricted page: RESTRICTED_URL", async () => {
    tabs[0]!.url = "chrome://settings/";
    await expect(tabsNavigate(params({ url: "reload" }))).rejects.toMatchObject({
      code: "RESTRICTED_URL",
    });
    expect(chromeMock.tabs.reload).not.toHaveBeenCalled();
  });

  it("reload on an allowed page reloads", async () => {
    await tabsNavigate(params({ url: "reload" }));
    expect(chromeMock.tabs.reload).toHaveBeenCalledWith(1);
  });
});

/** A CDP `Network.requestWillBeSent` of a fetch in tab 1. */
function requestStart(requestId: string, loaderId = "L1"): void {
  handleRequestWillBeSent(1, {
    requestId,
    loaderId,
    request: { url: `http://localhost:3000/${requestId}`, method: "GET" },
    timestamp: 1,
    wallTime: 1,
    type: "Fetch",
  });
}

function requestEnd(requestId: string): void {
  handleLoadingFinished(1, { requestId, timestamp: 2, encodedDataLength: 10 });
}

/** Fire a load in tab 1 whose document has `loaderId`, and start the fetches in `requests`. */
function loadWith(requests: string[], loaderId = "L1"): void {
  const d = { tabId: 1, frameId: 0, url: "http://localhost:3000/a" };
  commit(d);
  handleFrameNavigated(1, { frame: { url: d.url, loaderId } });
  for (const id of requests) requestStart(id, loaderId);
  events.onDOMContentLoaded.fire(d);
  events.onCompleted.fire(d);
}

/** The outcome of a call so far: `undefined` while it waits. */
function track<T>(call: Promise<T>): { value?: T } {
  const state: { value?: T } = {};
  void call.then((value) => {
    state.value = value;
  });
  return state;
}

describe("tabs.navigate networkidle (TSD-04 section 10, TSD-07 section 3.4)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(isAttached).mockReturnValue(true);
  });

  it("OB-10: waits for a fetch in flight at onCompleted, then 500 ms without requests", async () => {
    onNavigate = () => loadWith(["slow"]);
    const state = track(tabsNavigate(params({ waitUntil: "networkidle" })));
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.value).toBeUndefined();
    requestEnd("slow");
    await vi.advanceTimersByTimeAsync(NETWORK_IDLE_MS - 1);
    expect(state.value).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(state.value).toMatchObject({ waited: "networkidle", tabId: 1 });
    expect(NETWORK_IDLE_MS).toBe(500);
    expect(listenerCount()).toBe(0);
    expect(detachHandlers.size).toBe(0);
  });

  it("a request in the 500 ms window starts the window again", async () => {
    onNavigate = () => loadWith([]);
    const state = track(tabsNavigate(params({ waitUntil: "networkidle" })));
    await vi.advanceTimersByTimeAsync(300);
    requestStart("late");
    await vi.advanceTimersByTimeAsync(300);
    requestEnd("late");
    await vi.advanceTimersByTimeAsync(NETWORK_IDLE_MS - 1);
    expect(state.value).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(state.value?.waited).toBe("networkidle");
  });

  it("does not wait for a request of the old document", async () => {
    requestStart("poll", "L0");
    onNavigate = () => loadWith([], "L1");
    const state = track(tabsNavigate(params({ waitUntil: "networkidle" })));
    await vi.advanceTimersByTimeAsync(NETWORK_IDLE_MS);
    expect(state.value?.waited).toBe("networkidle");
  });

  it("a request that never ends gives waited: timeout at timeoutMs", async () => {
    onNavigate = () => loadWith(["hang"]);
    const state = track(tabsNavigate(params({ waitUntil: "networkidle", timeoutMs: 5000 })));
    await vi.advanceTimersByTimeAsync(4999);
    expect(state.value).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(state.value?.waited).toBe("timeout");
  });

  it("D-099: without a debugger session it waits for load only and returns waited: load", async () => {
    vi.mocked(isAttached).mockReturnValue(false);
    onNavigate = () => loadWith(["slow"]);
    const result = await tabsNavigate(params({ waitUntil: "networkidle" }));
    expect(result.waited).toBe("load");
    expect(listenerCount()).toBe(0);
  });

  it("D-099: a session that ends during the idle wait gives waited: load", async () => {
    onNavigate = () => loadWith(["slow"]);
    const state = track(tabsNavigate(params({ waitUntil: "networkidle" })));
    await vi.advanceTimersByTimeAsync(100);
    for (const handler of [...detachHandlers]) handler(2, "target_closed");
    await vi.advanceTimersByTimeAsync(0);
    expect(state.value).toBeUndefined();
    for (const handler of [...detachHandlers]) handler(1, "canceled_by_user");
    await vi.advanceTimersByTimeAsync(0);
    expect(state.value?.waited).toBe("load");
  });

  it("D-099: a session that ends before onCompleted gives waited: load", async () => {
    onNavigate = () => {
      for (const handler of [...detachHandlers]) handler(1, "canceled_by_user");
      vi.mocked(isAttached).mockReturnValue(false);
      loadWith([]);
    };
    const result = await tabsNavigate(params({ waitUntil: "networkidle" }));
    expect(result.waited).toBe("load");
  });
});

describe("B-144: an answer does not load the tab of a waiting navigate (TSD-04 section 6.4)", () => {
  afterEach(() => {
    vi.mocked(updateNetRules).mockImplementation(() => Promise.resolve());
  });

  it("Allow Always: the allowlist change and the answer leave the load to the navigation of the call", async () => {
    const target = "https://example.com/x";
    const prompt = `${EXT}blocked.html?host=example.com&url=${encodeURIComponent(target)}`;
    onNavigate = (kind) => {
      const url = lastUpdateUrl();
      if (kind !== "update" || !url) return;
      tabs[0]!.url = url;
      if (url === target) load(1, target);
    };
    const pending = tabsNavigate(params({ url: target }));
    await vi.waitFor(() => expect(tabs[0]?.url).toBe(prompt));
    // Hold every `updateNetRules` call, so the call and the answers continue together.
    let openRules!: () => void;
    const opened = new Promise<void>((resolve) => (openRules = resolve));
    vi.mocked(updateNetRules).mockImplementation(() => opened);
    // Allow Always changes the allowlist. The change and the answer each stop the matching waits
    // and load the prompt tabs.
    local.settings = { allowlist: ["example.com"] };
    const changed = handleApprovalSettingsChange({
      allowlistMode: "allowlist",
      allowlist: ["example.com"],
    });
    const answered = handleApprovalMessage(
      { type: "approval.answer", answer: "allowAlways" },
      { id: "abcdef", url: prompt, tab: { id: 1 } as chrome.tabs.Tab },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    openRules();
    expect(await pending).toMatchObject({ url: target, waited: "load" });
    await Promise.all([changed, answered]);
    const calls = chromeMock.tabs.update.mock.calls as unknown as [number, { url?: string }][];
    expect(calls.filter(([id, props]) => id === 1 && props.url === target)).toHaveLength(1);
  });
});
