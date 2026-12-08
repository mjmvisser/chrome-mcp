import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addMcpTab,
  ensureAgent,
  handleTabCreated,
  handleTabRemoved,
  handleTabReplaced,
  isMcpTab,
  tabsClose,
  tabsContext,
  tabsCreate,
} from "../src/agentWindow.js";
import { redirectIfBlocked, updateNetRules } from "../src/netRules.js";

vi.mock("../src/netRules.js", () => ({
  updateNetRules: vi.fn(() => Promise.resolve()),
  refreshNetRules: vi.fn(),
  redirectIfBlocked: vi.fn(() => Promise.resolve()),
}));

interface FakeTab {
  id: number;
  windowId: number;
  groupId: number;
  active: boolean;
  title?: string;
  url?: string;
  openerTabId?: number;
}
interface FakeGroup {
  id: number;
  windowId: number;
  title?: string;
  color?: string;
}

let session: Record<string, unknown>;
let tabs: FakeTab[];
let groups: FakeGroup[];
let windows: Map<number, { id: number; type: string }>;
let nextId: number;
let chromeMock: ReturnType<typeof makeChrome>;

function makeChrome() {
  return {
    storage: {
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
    windows: {
      create: vi.fn((props: { type: string }) => {
        const id = nextId++;
        windows.set(id, { id, type: props.type });
        const tab: FakeTab = { id: nextId++, windowId: id, groupId: -1, active: true };
        tabs.push(tab);
        return Promise.resolve({ id, tabs: [tab] });
      }),
      get: vi.fn((id: number) => {
        const w = windows.get(id);
        return w ? Promise.resolve(w) : Promise.reject(new Error("No window"));
      }),
    },
    tabs: {
      group: vi.fn(
        (opts: { tabIds: number[]; groupId?: number; createProperties?: { windowId: number } }) => {
          let groupId = opts.groupId;
          if (groupId === undefined) {
            groupId = nextId++;
            groups.push({ id: groupId, windowId: opts.createProperties?.windowId ?? 0 });
          }
          for (const tab of tabs) if (opts.tabIds.includes(tab.id)) tab.groupId = groupId;
          return Promise.resolve(groupId);
        },
      ),
      create: vi.fn((props: { windowId: number; url: string; active: boolean }) => {
        const tab: FakeTab = {
          id: nextId++,
          windowId: props.windowId,
          groupId: -1,
          active: props.active,
          url: props.url,
        };
        tabs.push(tab);
        return Promise.resolve(tab);
      }),
      update: vi.fn((id: number, props: { url?: string }) => {
        const t = tabs.find((x) => x.id === id);
        if (t && props.url !== undefined) t.url = props.url;
        return Promise.resolve(t);
      }),
      get: vi.fn((id: number) => {
        const t = tabs.find((x) => x.id === id);
        return t ? Promise.resolve(t) : Promise.reject(new Error("No tab"));
      }),
      remove: vi.fn((id: number) => {
        tabs = tabs.filter((t) => t.id !== id);
        return Promise.resolve();
      }),
      query: vi.fn((q: { windowId?: number; groupId?: number }) =>
        Promise.resolve(
          tabs.filter(
            (t) =>
              (q.windowId === undefined || t.windowId === q.windowId) &&
              (q.groupId === undefined || t.groupId === q.groupId),
          ),
        ),
      ),
    },
    tabGroups: {
      update: vi.fn((id: number, props: { title: string; color: string }) => {
        Object.assign(groups.find((g) => g.id === id) ?? {}, props);
        return Promise.resolve();
      }),
      get: vi.fn((id: number) => {
        const g = groups.find((x) => x.id === id);
        return g ? Promise.resolve(g) : Promise.reject(new Error("No group"));
      }),
      query: vi.fn((q: { title: string }) =>
        Promise.resolve(groups.filter((g) => g.title === q.title)),
      ),
    },
  };
}

beforeEach(() => {
  session = {};
  tabs = [];
  groups = [];
  windows = new Map();
  nextId = 100;
  chromeMock = makeChrome();
  vi.stubGlobal("chrome", chromeMock);
  vi.mocked(updateNetRules).mockReset().mockResolvedValue(undefined);
  vi.mocked(redirectIfBlocked).mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ensureAgent", () => {
  it("creates an unfocused 1280x800 window with an orange MCP Agent group", async () => {
    const ids = await ensureAgent();
    expect(chromeMock.windows.create).toHaveBeenCalledWith({
      url: "about:blank",
      type: "normal",
      focused: false,
      width: 1280,
      height: 800,
    });
    expect(groups).toEqual([
      { id: ids.groupId, windowId: ids.windowId, title: "MCP Agent", color: "orange" },
    ]);
    expect(session).toMatchObject({ agentWindowId: ids.windowId, groupId: ids.groupId });
  });

  it("reuses the stored ids while the window and group exist", async () => {
    const first = await ensureAgent();
    expect(await ensureAgent()).toEqual(first);
    expect(chromeMock.windows.create).toHaveBeenCalledTimes(1);
  });

  it("opens a new window after the agent window is gone", async () => {
    const first = await ensureAgent();
    windows.delete(first.windowId);
    groups.length = 0;
    tabs.length = 0;
    const second = await ensureAgent();
    expect(second.windowId).not.toBe(first.windowId);
    expect(chromeMock.windows.create).toHaveBeenCalledTimes(2);
  });

  it("does not reuse stored ids after the user drags the group into their own window", async () => {
    const first = await ensureAgent();
    windows.set(1, { id: 1, type: "normal" });
    groups.find((g) => g.id === first.groupId)!.windowId = 1;
    const second = await ensureAgent();
    expect(second.windowId).not.toBe(1);
    expect(second.windowId).not.toBe(first.windowId);
    expect(chromeMock.windows.create).toHaveBeenCalledTimes(2);
  });

  it("shares one run between concurrent calls", async () => {
    await Promise.all([ensureAgent(), ensureAgent()]);
    expect(chromeMock.windows.create).toHaveBeenCalledTimes(1);
  });

  it("adoption rule (unit part of EX-18): adopts a window whose tabs are all in the MCP Agent group", async () => {
    windows.set(7, { id: 7, type: "normal" });
    groups.push({ id: 8, windowId: 7, title: "MCP Agent" });
    tabs.push({ id: 9, windowId: 7, groupId: 8, active: true });
    expect(await ensureAgent()).toEqual({ windowId: 7, groupId: 8 });
    expect(chromeMock.windows.create).not.toHaveBeenCalled();
  });

  it("adoption installs the network rules", async () => {
    windows.set(7, { id: 7, type: "normal" });
    groups.push({ id: 8, windowId: 7, title: "MCP Agent" });
    tabs.push({ id: 9, windowId: 7, groupId: 8, active: true });
    await ensureAgent();
    expect(updateNetRules).toHaveBeenCalledTimes(1);
  });

  it("adoption rule (unit part of EX-18): does not adopt a user window with the group plus other tabs", async () => {
    windows.set(7, { id: 7, type: "normal" });
    groups.push({ id: 8, windowId: 7, title: "MCP Agent" });
    tabs.push({ id: 9, windowId: 7, groupId: 8, active: true });
    tabs.push({ id: 10, windowId: 7, groupId: -1, active: false });
    const ids = await ensureAgent();
    expect(ids.windowId).not.toBe(7);
    expect(chromeMock.windows.create).toHaveBeenCalledTimes(1);
  });
});

describe("tabs methods", () => {
  it("tabsContext with createIfEmpty false creates nothing", async () => {
    expect(await tabsContext(false)).toEqual({ groupId: null, windowId: null, tabs: [] });
    expect(chromeMock.windows.create).not.toHaveBeenCalled();
  });

  it("tabsContext with createIfEmpty true lists the new about:blank tab", async () => {
    const result = await tabsContext(true);
    expect(result.tabs).toHaveLength(1);
    expect(result.tabs[0]?.active).toBe(true);
  });

  it("tabsCreate opens an about:blank tab in the agent window, groups it, then loads the URL", async () => {
    const result = await tabsCreate({ url: "http://localhost/", active: false });
    expect(chromeMock.tabs.create).toHaveBeenCalledWith({
      windowId: result.windowId,
      url: "about:blank",
      active: false,
    });
    expect(tabs.find((t) => t.id === result.tab.tabId)?.groupId).toBe(result.groupId);
    expect(chromeMock.tabs.update).toHaveBeenCalledWith(result.tab.tabId, {
      url: "http://localhost/",
    });
    expect(result.tab.url).toBe("http://localhost/");
  });

  it("tabsCreate loads the URL only after the network rules cover the tab", async () => {
    await ensureAgent();
    let finishRules: () => void = () => undefined;
    vi.mocked(updateNetRules).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishRules = resolve;
      }),
    );
    const created = tabsCreate({ url: "http://localhost/" });
    await vi.waitFor(() => expect(updateNetRules).toHaveBeenCalledTimes(2));
    expect(chromeMock.tabs.update).not.toHaveBeenCalled();
    finishRules();
    await created;
    expect(chromeMock.tabs.update).toHaveBeenCalledTimes(1);
  });

  it("tabsCreate returns only after the network rules cover the new tab", async () => {
    await ensureAgent();
    let finishRules: () => void = () => undefined;
    vi.mocked(updateNetRules).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishRules = resolve;
      }),
    );
    let done = false;
    const created = tabsCreate({}).then(() => {
      done = true;
    });
    await vi.waitFor(() => expect(updateNetRules).toHaveBeenCalledTimes(2));
    expect(done).toBe(false);
    finishRules();
    await created;
    expect(done).toBe(true);
  });

  it("tabsCreate fails when the network rules update fails", async () => {
    await ensureAgent();
    vi.mocked(updateNetRules).mockRejectedValueOnce(new Error("rules failed"));
    await expect(tabsCreate({})).rejects.toThrow("rules failed");
  });

  it("tabsClose removes the tab and returns the URL it showed (D-159)", async () => {
    const { tab, groupId } = await tabsCreate({ url: "http://localhost/" });
    expect(await tabsClose(tab.tabId)).toEqual({ url: "http://localhost/" });
    expect(chromeMock.tabs.remove).toHaveBeenCalledWith(tab.tabId);
    expect(tabs.some((t) => t.id === tab.tabId)).toBe(false);
    expect(tabs.filter((t) => t.groupId === groupId)).toHaveLength(1);
  });

  it("a new agent window is returned only after the network rules cover its tab", async () => {
    let finishRules: () => void = () => undefined;
    vi.mocked(updateNetRules).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishRules = resolve;
      }),
    );
    let done = false;
    const ensured = ensureAgent().then(() => {
      done = true;
    });
    await vi.waitFor(() => expect(updateNetRules).toHaveBeenCalledTimes(1));
    expect(done).toBe(false);
    finishRules();
    await ensured;
    expect(done).toBe(true);
  });

  it("a new agent window fails when the network rules update fails", async () => {
    vi.mocked(updateNetRules).mockRejectedValueOnce(new Error("rules failed"));
    await expect(ensureAgent()).rejects.toThrow("rules failed");
  });
});

describe("MCP tab set", () => {
  it("adds a tab opened from an MCP tab in a normal window to the group", async () => {
    const { tab, groupId, windowId } = await tabsCreate({});
    const child: FakeTab = {
      id: 500,
      windowId,
      groupId: -1,
      active: false,
      openerTabId: tab.tabId,
    };
    tabs.push(child);
    await handleTabCreated(child as unknown as chrome.tabs.Tab);
    expect(child.groupId).toBe(groupId);
    expect(await isMcpTab(500)).toBe(true);
  });

  it("B-028: finds the group again when storage.session is empty (extension reload)", async () => {
    const { tab, groupId } = await tabsCreate({});
    for (const key of Object.keys(session)) delete session[key];
    expect(await isMcpTab(tab.tabId)).toBe(true);
    expect(session.groupId).toBe(groupId);
  });

  it("B-028: a tab outside the group is not an MCP tab when storage.session is empty", async () => {
    await ensureAgent();
    windows.set(1, { id: 1, type: "normal" });
    tabs.push({ id: 900, windowId: 1, groupId: -1, active: true });
    for (const key of Object.keys(session)) delete session[key];
    expect(await isMcpTab(900)).toBe(false);
  });

  it("ignores a tab whose opener is not an MCP tab", async () => {
    await ensureAgent();
    windows.set(1, { id: 1, type: "normal" });
    const user: FakeTab = { id: 600, windowId: 1, groupId: -1, active: true };
    const child: FakeTab = { id: 601, windowId: 1, groupId: -1, active: false, openerTabId: 600 };
    tabs.push(user, child);
    await handleTabCreated(child as unknown as chrome.tabs.Tab);
    expect(child.groupId).toBe(-1);
    expect(await isMcpTab(601)).toBe(false);
  });

  it("stores a tab opened from an MCP tab in a popup window in popupTabIds", async () => {
    const { tab } = await tabsCreate({});
    windows.set(2, { id: 2, type: "popup" });
    const popup: FakeTab = {
      id: 700,
      windowId: 2,
      groupId: -1,
      active: true,
      openerTabId: tab.tabId,
    };
    tabs.push(popup);
    await handleTabCreated(popup as unknown as chrome.tabs.Tab);
    expect(session.popupTabIds).toEqual([700]);
    expect(popup.groupId).toBe(-1);
    expect(await isMcpTab(700)).toBe(true);
  });

  it("keeps both ids when two popup tabs are created at the same time", async () => {
    const { tab } = await tabsCreate({});
    windows.set(2, { id: 2, type: "popup" });
    const mk = (id: number): FakeTab => ({
      id,
      windowId: 2,
      groupId: -1,
      active: true,
      openerTabId: tab.tabId,
    });
    const a = mk(700);
    const b = mk(701);
    tabs.push(a, b);
    await Promise.all([
      handleTabCreated(a as unknown as chrome.tabs.Tab),
      handleTabCreated(b as unknown as chrome.tabs.Tab),
    ]);
    expect(session.popupTabIds).toEqual([700, 701]);
    session.popupTabIds = [700, 701, 702];
    await Promise.all([handleTabRemoved(700), handleTabRemoved(702)]);
    expect(session.popupTabIds).toEqual([701]);
  });

  it("a tab that is in the group already still updates the rules and checks its URL", async () => {
    const { tab, groupId, windowId } = await tabsCreate({});
    vi.mocked(updateNetRules).mockClear();
    const child: FakeTab = {
      id: 510,
      windowId,
      groupId,
      active: false,
      openerTabId: tab.tabId,
      url: "http://blocked.test/",
    };
    tabs.push(child);
    await handleTabCreated(child as unknown as chrome.tabs.Tab);
    expect(chromeMock.tabs.group).toHaveBeenCalledTimes(2);
    expect(updateNetRules).toHaveBeenCalledTimes(1);
    expect(redirectIfBlocked).toHaveBeenCalledWith(510, "http://blocked.test/");
  });

  it("onReplaced: a popup tab id is replaced by the added id and the rules update", async () => {
    session.popupTabIds = [700, 701];
    windows.set(2, { id: 2, type: "popup" });
    tabs.push({ id: 800, windowId: 2, groupId: -1, active: true });
    await handleTabReplaced(800, 700);
    expect(session.popupTabIds).toEqual([800, 701]);
    expect(updateNetRules).toHaveBeenCalled();
  });

  it("onReplaced: the added tab takes the group of a removed group tab", async () => {
    const { groupId, windowId } = await tabsCreate({});
    vi.mocked(updateNetRules).mockClear();
    tabs.push({ id: 810, windowId, groupId, active: true });
    await handleTabReplaced(810, 9999);
    expect(updateNetRules).toHaveBeenCalledTimes(1);
  });

  it("onReplaced: a removed tab that was not an MCP tab changes nothing", async () => {
    await ensureAgent();
    vi.mocked(updateNetRules).mockClear();
    windows.set(1, { id: 1, type: "normal" });
    tabs.push({ id: 820, windowId: 1, groupId: -1, active: true });
    await handleTabReplaced(820, 9998);
    expect(updateNetRules).not.toHaveBeenCalled();
    expect(session.popupTabIds).toBeUndefined();
    expect(tabs.find((t) => t.id === 820)?.groupId).toBe(-1);
  });

  it("addMcpTab returns only after the rules update finished", async () => {
    const { groupId, windowId } = await tabsCreate({});
    tabs.push({ id: 830, windowId, groupId: -1, active: true });
    vi.mocked(updateNetRules).mockClear();
    let finishRules: () => void = () => undefined;
    vi.mocked(updateNetRules).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishRules = resolve;
      }),
    );
    let done = false;
    const added = addMcpTab(830).then(() => {
      done = true;
    });
    await vi.waitFor(() => expect(updateNetRules).toHaveBeenCalledTimes(1));
    expect(tabs.find((t) => t.id === 830)?.groupId).toBe(groupId);
    expect(done).toBe(false);
    finishRules();
    await added;
    expect(done).toBe(true);
  });

  it("onRemoved removes the id from popupTabIds", async () => {
    session.popupTabIds = [700, 701];
    await handleTabRemoved(700);
    expect(session.popupTabIds).toEqual([701]);
    expect(await isMcpTab(700)).toBe(false);
  });
});
