import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleCommitted,
  handleNavigationError,
  handleRulesSettingsChange,
  handleTabGroupChanged,
  updateNetRules,
} from "../src/netRules.js";
import { MAX_ALLOWLIST_PATTERNS } from "@local-chrome-mcp/shared";
import { DEFAULT_SETTINGS, type Settings } from "../src/settings.js";

type Rule = {
  id: number;
  priority: number;
  action: { type: string };
  condition: { tabIds: number[]; resourceTypes: string[]; regexFilter: string };
};

let settings: Settings;
let session: Record<string, unknown>;
let groupTabs: { id: number }[];
let installed: Rule[];
let updateCalls: { removeRuleIds: number[]; addRules: Rule[] }[];
let tabUpdate: ReturnType<typeof vi.fn>;
let windowUpdate: ReturnType<typeof vi.fn>;
const BLOCK_PAGE = "chrome-extension://abc/blocked.html";
/** The approval prompt for the blocked URL of these tests. */
const PROMPT = `${BLOCK_PAGE}?host=blocked.test&url=${encodeURIComponent("http://blocked.test:8080/x")}`;

beforeEach(() => {
  settings = { ...DEFAULT_SETTINGS, allowlist: ["allowed.test", "*.sub.test"] };
  session = {};
  groupTabs = [];
  installed = [];
  updateCalls = [];
  tabUpdate = vi.fn(() => Promise.resolve());
  windowUpdate = vi.fn(() => Promise.resolve());
  vi.stubGlobal("chrome", {
    runtime: { getURL: (path: string) => `chrome-extension://abc/${path}` },
    storage: {
      local: { get: () => Promise.resolve({ settings }) },
      session: {
        get: (keys: string | string[]) =>
          Promise.resolve(
            Object.fromEntries(
              [keys]
                .flat()
                .filter((k) => k in session)
                .map((k) => [k, session[k]]),
            ),
          ),
      },
    },
    tabs: {
      get: (tabId: number) => Promise.resolve({ id: tabId, windowId: 4 }),
      query: () => Promise.resolve(groupTabs),
      update: tabUpdate,
    },
    windows: { update: windowUpdate },
    declarativeNetRequest: {
      getSessionRules: () => Promise.resolve(installed),
      updateSessionRules: (call: { removeRuleIds: number[]; addRules: Rule[] }) => {
        updateCalls.push(call);
        installed = installed
          .filter((r) => !call.removeRuleIds.includes(r.id))
          .concat(call.addRules);
        return Promise.resolve();
      },
    },
  });
});

describe("network rules", () => {
  it("EX-17: an empty MCP tab set installs no rules", async () => {
    session.groupId = 5;
    await updateNetRules();
    expect(installed).toEqual([]);
  });

  it("EX-17: emptying the set removes all rules in one call", async () => {
    session.groupId = 5;
    groupTabs = [{ id: 11 }];
    await updateNetRules();
    expect(installed).not.toHaveLength(0);
    const oldIds = installed.map((r) => r.id);
    groupTabs = [];
    updateCalls = [];
    await updateNetRules();
    expect(updateCalls).toEqual([{ removeRuleIds: oldIds, addRules: [] }]);
    expect(installed).toEqual([]);
  });

  it("EX-17: the first MCP tab installs a block rule and one allow rule per pattern", async () => {
    session.groupId = 5;
    groupTabs = [{ id: 11 }];
    session.popupTabIds = [12];
    await updateNetRules();
    expect(installed).toHaveLength(3);
    const [block, ...allows] = installed as [Rule, ...Rule[]];
    expect(block).toMatchObject({ priority: 1, action: { type: "block" } });
    expect(block.condition).toMatchObject({ tabIds: [12, 11], resourceTypes: ["main_frame"] });
    expect(allows.map((r) => r.priority)).toEqual([2, 2]);
    expect(allows.every((r) => r.action.type === "allow")).toBe(true);
    expect(allows.every((r) => r.condition.tabIds.length === 2)).toBe(true);
    expect(allows.every((r) => r.condition.resourceTypes[0] === "main_frame")).toBe(true);
    expect(
      new RegExp((allows[0] as Rule).condition.regexFilter, "i").test("http://allowed.test/x"),
    ).toBe(true);
    expect(new Set(installed.map((r) => r.id)).size).toBe(3);
  });

  it("D-149: each Allow Once host gets an allow rule for that host only", async () => {
    session.groupId = 5;
    groupTabs = [{ id: 11 }];
    session.approvals = { sessionId: "S", allowOnce: ["once.test"], denied: [] };
    await updateNetRules();
    expect(installed).toHaveLength(4);
    const once = new RegExp((installed[3] as Rule).condition.regexFilter, "i");
    expect(once.test("https://once.test:8443/a")).toBe(true);
    expect(once.test("http://ONCE.test/")).toBe(true);
    expect(once.test("https://sub.once.test/")).toBe(false);
    expect(once.test("https://once.test.evil/")).toBe(false);
    expect(installed[3]).toMatchObject({ priority: 2, action: { type: "allow" } });
  });

  it("EX-17: all mode installs no rules and removes old ones", async () => {
    session.groupId = 5;
    groupTabs = [{ id: 11 }];
    await updateNetRules();
    expect(installed).not.toHaveLength(0);
    settings = { ...settings, allowlistMode: "all" };
    await updateNetRules();
    expect(installed).toEqual([]);
  });

  it("EX-17: an allowlist change replaces the rules in one call", async () => {
    session.groupId = 5;
    groupTabs = [{ id: 11 }];
    await updateNetRules();
    const oldIds = installed.map((r) => r.id);
    settings = { ...settings, allowlist: ["other.test"] };
    updateCalls = [];
    await updateNetRules();
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0]?.removeRuleIds).toEqual(oldIds);
    expect(installed).toHaveLength(2);
  });

  it("EX-17: overlapping updates leave the rules of the last state", async () => {
    session.groupId = 5;
    groupTabs = [{ id: 11 }];
    const first = updateNetRules();
    settings = { ...settings, allowlist: ["last.test"] };
    const second = updateNetRules();
    await Promise.all([first, second]);
    expect(installed).toHaveLength(2);
    expect(
      new RegExp((installed[1] as Rule).condition.regexFilter, "i").test("http://last.test/"),
    ).toBe(true);
  });

  it("skips invalid patterns and caps the allow rules at 900", async () => {
    session.groupId = 5;
    groupTabs = [{ id: 11 }];
    settings = {
      ...settings,
      allowlist: ["http://bad", ...Array.from({ length: 1000 }, (_, i) => `h${i}.test`)],
    };
    await updateNetRules();
    expect(installed).toHaveLength(MAX_ALLOWLIST_PATTERNS + 1);
  });

  it("updates the rules on a change to the mode or the allowlist only", async () => {
    session.groupId = 5;
    groupTabs = [{ id: 11 }];
    handleRulesSettingsChange({ oldValue: settings, newValue: { ...settings, port: 1 } });
    await updateNetRules();
    expect(updateCalls).toHaveLength(1);
    updateCalls = [];
    handleRulesSettingsChange({
      oldValue: settings,
      newValue: { ...settings, allowlist: ["x.test"] },
    });
    await updateNetRules();
    expect(updateCalls).toHaveLength(2);
  });

  it("updates the rules when a tab group id changes", async () => {
    session.groupId = 5;
    groupTabs = [{ id: 11 }];
    handleTabGroupChanged({});
    await updateNetRules();
    expect(updateCalls).toHaveLength(1);
    updateCalls = [];
    handleTabGroupChanged({ groupId: 5 });
    await updateNetRules();
    expect(updateCalls).toHaveLength(2);
  });
});

describe("onCommitted fallback", () => {
  const blocked = { tabId: 11, frameId: 0, url: "http://blocked.test:8080/x" };

  beforeEach(() => {
    session.popupTabIds = [11];
  });

  it("EX-11: a blocked host in an MCP tab goes to the block page", async () => {
    await handleCommitted(blocked);
    expect(tabUpdate).toHaveBeenCalledWith(11, { url: PROMPT });
  });

  it("an allowed host does not change the tab", async () => {
    await handleCommitted({ ...blocked, url: "http://allowed.test/" });
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("an Allow Once host does not change the tab; a denied host goes to the prompt", async () => {
    session.approvals = { sessionId: "S", allowOnce: ["blocked.test"], denied: [] };
    await handleCommitted(blocked);
    expect(tabUpdate).not.toHaveBeenCalled();
    session.approvals = { sessionId: "S", allowOnce: [], denied: ["blocked.test"] };
    await handleCommitted(blocked);
    expect(tabUpdate).toHaveBeenCalledWith(11, { url: PROMPT });
  });

  it("AP-15: a prompt with no waiting call uses the focus setting (D-156); a denied host does not", async () => {
    await handleCommitted(blocked);
    expect(windowUpdate.mock.calls).toEqual([[4, { focused: true }]]);
    expect(tabUpdate).toHaveBeenLastCalledWith(11, { active: true });

    windowUpdate.mockClear();
    tabUpdate.mockClear();
    session.approvals = { sessionId: "S", allowOnce: [], denied: ["blocked.test"] };
    await handleCommitted(blocked);
    expect(tabUpdate.mock.calls).toEqual([[11, { url: PROMPT }]]);
    expect(windowUpdate).not.toHaveBeenCalled();

    session.approvals = { sessionId: "S", allowOnce: [], denied: [] };
    settings = { ...settings, focusOnApproval: false };
    tabUpdate.mockClear();
    await handleCommitted(blocked);
    expect(tabUpdate.mock.calls).toEqual([[11, { url: PROMPT }]]);
    expect(windowUpdate).not.toHaveBeenCalled();
  });

  it("a tab outside the MCP set does not change", async () => {
    await handleCommitted({ ...blocked, tabId: 99 });
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("a subframe does not change the tab", async () => {
    await handleCommitted({ ...blocked, frameId: 3 });
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("all mode does not change the tab", async () => {
    settings = { ...settings, allowlistMode: "all" };
    await handleCommitted(blocked);
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("about:blank, file:, and the block page do not change the tab", async () => {
    for (const url of ["about:blank", "file:///tmp/x.html", `${BLOCK_PAGE}?host=blocked.test`]) {
      await handleCommitted({ ...blocked, url });
    }
    expect(tabUpdate).not.toHaveBeenCalled();
  });
});

describe("onErrorOccurred (D-052)", () => {
  const error = {
    tabId: 11,
    frameId: 0,
    url: "http://blocked.test:8080/x",
    error: "net::ERR_BLOCKED_BY_CLIENT",
  };

  beforeEach(() => {
    session.popupTabIds = [11];
  });

  it("a blocked main-frame load in an MCP tab goes to the block page", async () => {
    await handleNavigationError(error);
    expect(tabUpdate).toHaveBeenCalledWith(11, { url: PROMPT });
  });

  it("a tab outside the MCP set does not change", async () => {
    await handleNavigationError({ ...error, tabId: 99 });
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("a subframe does not change the tab", async () => {
    await handleNavigationError({ ...error, frameId: 3 });
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("another error does not change the tab", async () => {
    await handleNavigationError({ ...error, error: "net::ERR_CONNECTION_REFUSED" });
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("all mode does not change the tab", async () => {
    settings = { ...settings, allowlistMode: "all" };
    await handleNavigationError(error);
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("an allowed host blocked by another extension does not go to the block page", async () => {
    settings = { ...settings, allowlist: [...settings.allowlist, "blocked.test"] };
    await handleNavigationError(error);
    expect(tabUpdate).not.toHaveBeenCalled();
  });
});
