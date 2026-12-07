import { beforeEach, describe, expect, it, vi } from "vitest";
import { findAgent, handleTabCreated } from "../src/agentWindow.js";
import { handleCommitted } from "../src/netRules.js";
import { DEFAULT_SETTINGS } from "../src/settings.js";

// These tests use the real `agentWindow.ts` and `netRules.ts` with one mocked `chrome`.

interface Tab {
  id: number;
  windowId: number;
  groupId: number;
  url?: string;
  openerTabId?: number;
}
interface Rule {
  id: number;
  condition: { tabIds: number[] };
}

let session: Record<string, unknown>;
let tabs: Tab[];
let rules: Rule[];
let tabUpdates: { id: number; url: string }[];
let windowTypes: Map<number, string>;

beforeEach(() => {
  session = {};
  tabs = [];
  rules = [];
  tabUpdates = [];
  windowTypes = new Map();
  vi.stubGlobal("chrome", {
    runtime: { getURL: (path: string) => `chrome-extension://abc/${path}` },
    storage: {
      local: {
        get: () =>
          Promise.resolve({ settings: { ...DEFAULT_SETTINGS, allowlist: ["allowed.test"] } }),
      },
      session: {
        get: (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          return Promise.resolve(
            Object.fromEntries(list.filter((k) => k in session).map((k) => [k, session[k]])),
          );
        },
        set: (items: Record<string, unknown>) => {
          Object.assign(session, items);
          return Promise.resolve();
        },
      },
    },
    windows: {
      get: (id: number) => Promise.resolve({ id, type: windowTypes.get(id) ?? "normal" }),
    },
    tabs: {
      query: (q: { windowId?: number; groupId?: number }) =>
        Promise.resolve(
          tabs.filter(
            (t) =>
              (q.windowId === undefined || t.windowId === q.windowId) &&
              (q.groupId === undefined || t.groupId === q.groupId),
          ),
        ),
      get: (id: number) => {
        const t = tabs.find((x) => x.id === id);
        return t ? Promise.resolve(t) : Promise.reject(new Error("No tab"));
      },
      update: (id: number, props: { url: string }) => {
        tabUpdates.push({ id, url: props.url });
        return Promise.resolve();
      },
    },
    tabGroups: {
      query: () => Promise.resolve([{ id: 8, windowId: 7, title: "MCP Agent" }]),
      get: () => Promise.resolve({ id: 8, windowId: 7 }),
    },
    declarativeNetRequest: {
      getSessionRules: () => Promise.resolve(rules),
      updateSessionRules: (call: { removeRuleIds: number[]; addRules: Rule[] }) => {
        rules = rules.filter((r) => !call.removeRuleIds.includes(r.id)).concat(call.addRules);
        return Promise.resolve();
      },
    },
  });
});

describe("MCP tab set with the real network rules", () => {
  it("adoption of an existing MCP Agent group installs the rules for its tabs", async () => {
    tabs.push({ id: 21, windowId: 7, groupId: 8 }, { id: 22, windowId: 7, groupId: 8 });
    expect(session).toEqual({});
    await findAgent();
    expect(rules.length).toBeGreaterThan(0);
    expect(rules[0]?.condition.tabIds.sort()).toEqual([21, 22]);
  });

  it("EX-11: a commit before the popup joins the set still ends on the block page", async () => {
    session.groupId = 8;
    windowTypes.set(2, "popup");
    tabs.push({ id: 30, windowId: 7, groupId: 8 });
    const popup: Tab = {
      id: 31,
      windowId: 2,
      groupId: -1,
      openerTabId: 30,
      url: "http://blocked.test/",
    };
    tabs.push(popup);
    // The commit event runs before `handleTabCreated` stores the id: the tab is not an MCP tab yet.
    await handleCommitted({ tabId: 31, frameId: 0, url: "http://blocked.test/" });
    expect(tabUpdates).toEqual([]);
    await handleTabCreated(popup as unknown as chrome.tabs.Tab);
    expect(tabUpdates).toEqual([
      {
        id: 31,
        url: `chrome-extension://abc/blocked.html?host=blocked.test&url=${encodeURIComponent("http://blocked.test/")}`,
      },
    ]);
  });

  it("a popup on an allowed URL is not redirected", async () => {
    session.groupId = 8;
    windowTypes.set(2, "popup");
    tabs.push({ id: 30, windowId: 7, groupId: 8 });
    const popup: Tab = {
      id: 31,
      windowId: 2,
      groupId: -1,
      openerTabId: 30,
      url: "http://allowed.test/",
    };
    tabs.push(popup);
    await handleTabCreated(popup as unknown as chrome.tabs.Tab);
    expect(tabUpdates).toEqual([]);
  });
});
