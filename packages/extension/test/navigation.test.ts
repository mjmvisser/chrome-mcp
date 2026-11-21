import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tabsNavigate } from "../src/navigation.js";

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
}

type Listener = (details: never) => void;

class FakeEvent {
  listeners = new Set<Listener>();
  addListener = vi.fn((cb: Listener) => this.listeners.add(cb));
  removeListener = vi.fn((cb: Listener) => this.listeners.delete(cb));
  fire(details: object): void {
    for (const cb of [...this.listeners]) cb(details as never);
  }
}

const EVENT_NAMES = [
  "onCommitted",
  "onDOMContentLoaded",
  "onCompleted",
  "onErrorOccurred",
  "onReferenceFragmentUpdated",
  "onHistoryStateUpdated",
  "onTabReplaced",
] as const;

let session: Record<string, unknown>;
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
      local: { get: vi.fn(() => Promise.resolve({})) },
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
    runtime: { getURL: vi.fn((path: string) => `${EXT}${path}`) },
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
      update: nav("update"),
      reload: nav("reload"),
      goBack: nav("back"),
      goForward: nav("forward"),
    },
    scripting: { executeScript: vi.fn(() => Promise.resolve([{ result: true }])) },
    webNavigation: events,
  };
}

const params = (over: Partial<Parameters<typeof tabsNavigate>[0]> = {}) => ({
  tabId: 1,
  url: "http://localhost:3000/a",
  waitUntil: "load" as const,
  timeoutMs: 30000,
  ...over,
});

/** Fire the events of a normal load of `url` in tab 1. */
function load(tabId = 1, url = "http://localhost:3000/a"): void {
  const d = { tabId, frameId: 0, url };
  events.onCommitted.fire(d);
  events.onDOMContentLoaded.fire(d);
  events.onCompleted.fire(d);
}

function listenerCount(): number {
  return EVENT_NAMES.reduce((n, name) => n + events[name].listeners.size, 0);
}

beforeEach(() => {
  session = { groupId: GROUP };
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
    expect(during).toBe(EVENT_NAMES.length);
    expect(result).toMatchObject({ url: "http://localhost:3000/a", waited: "load", tabId: 1 });
    expect(chromeMock.tabs.update).toHaveBeenCalledWith(1, { url: "http://localhost:3000/a" });
    expect(listenerCount()).toBe(0);
  });

  it("domcontentloaded resolves on onDOMContentLoaded, before onCompleted", async () => {
    onNavigate = () => {
      const d = { tabId: 1, frameId: 0, url: "http://localhost:3000/a" };
      events.onCommitted.fire(d);
      events.onDOMContentLoaded.fire(d);
    };
    const result = await tabsNavigate(params({ waitUntil: "domcontentloaded" }));
    expect(result.waited).toBe("domcontentloaded");
  });

  it("load ignores onDOMContentLoaded and sub-frame events", async () => {
    onNavigate = () => {
      const d = { tabId: 1, frameId: 0, url: "http://localhost:3000/a" };
      events.onCommitted.fire(d);
      events.onDOMContentLoaded.fire(d);
      events.onCompleted.fire({ ...d, frameId: 3 });
      events.onCompleted.fire({ ...d, tabId: 2 });
      queueMicrotask(() => events.onCompleted.fire(d));
    };
    const result = await tabsNavigate(params());
    expect(result.waited).toBe("load");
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

  it("ERR_BLOCKED_BY_CLIENT fails with DOMAIN_NOT_ALLOWED and the host", async () => {
    onNavigate = () => {
      events.onErrorOccurred.fire({
        tabId: 1,
        frameId: 0,
        url: "http://localhost:3000/a",
        error: "net::ERR_BLOCKED_BY_CLIENT",
      });
    };
    await expect(tabsNavigate(params())).rejects.toMatchObject({
      code: "DOMAIN_NOT_ALLOWED",
      message: expect.stringContaining("localhost") as string,
    });
    expect(listenerCount()).toBe(0);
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

  it("back with no history fails with INVALID_ARGUMENT and removes the listeners", async () => {
    chromeMock.tabs.goBack.mockRejectedValueOnce(new Error("Cannot find a previous page"));
    chromeMock.scripting.executeScript.mockResolvedValueOnce([{ result: false }]);
    await expect(tabsNavigate(params({ url: "back" }))).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
    expect(listenerCount()).toBe(0);
  });

  it("NV-3: onHistoryStateUpdated after onCommitted does not end a load wait", async () => {
    onNavigate = () => {
      const d = { tabId: 1, frameId: 0, url: "http://localhost:3000/a" };
      events.onCommitted.fire(d);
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

  it("checks only the target URL: a disallowed target fails before any Chrome call", async () => {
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

  it("networkidle is not implemented until B-062, and registers no listener", async () => {
    await expect(tabsNavigate(params({ waitUntil: "networkidle" }))).rejects.toMatchObject({
      code: "INTERNAL",
      message: "not implemented",
    });
    expect(listenerCount()).toBe(0);
    expect(chromeMock.tabs.update).not.toHaveBeenCalled();
  });

  it("a failing Chrome call removes the listeners", async () => {
    chromeMock.tabs.update.mockRejectedValueOnce(new Error("No tab with id: 1"));
    await expect(tabsNavigate(params())).rejects.toThrow("No tab with id");
    expect(listenerCount()).toBe(0);
  });
});
