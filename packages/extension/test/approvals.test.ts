import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APPROVALS_KEY,
  cancelWait,
  checkHost,
  deniedMessage,
  endWait,
  handleApprovalMessage,
  handleApprovalSettingsChange,
  handleSocketClosed,
  handleTabClosed,
  focusPrompt,
  holdTab,
  readApprovals,
  refreshPromptBadge,
  resetApprovalsForTests,
  setSessionId,
  setWaitNotifier,
  startWait,
  stoppedMs,
  type WaitEnd,
} from "../src/approvals.js";
import { resetBadgeForTests, updateBadge } from "../src/badge.js";
import { updateNetRules } from "../src/netRules.js";
import { DEFAULT_SETTINGS } from "../src/settings.js";

// The network rules have their own tests (netRules.test.ts).
vi.mock("../src/netRules.js", () => ({ updateNetRules: vi.fn(() => Promise.resolve()) }));

const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
const PAGE = `chrome-extension://${EXT_ID}/blocked.html`;
const GROUP_ID = 7;
const MCP_TAB = 11;
const OTHER_TAB = 12;
const OUTSIDE_TAB = 99;

function area(): { data: Record<string, unknown> } & Record<string, unknown> {
  const data: Record<string, unknown> = {};
  return {
    data,
    get: vi.fn((key: string) => Promise.resolve(key in data ? { [key]: data[key] } : {})),
    set: vi.fn((items: Record<string, unknown>) => {
      Object.assign(data, items);
      return Promise.resolve();
    }),
  };
}

let local: ReturnType<typeof area>;
let session: ReturnType<typeof area>;
/** The tabs that `chrome.tabs.query` returns. */
let openTabs: { id: number; url?: string; pendingUrl?: string }[];
let tabUpdate: ReturnType<typeof vi.fn>;
let windowUpdate: ReturnType<typeof vi.fn>;
const WINDOW_ID = 3;

beforeEach(() => {
  openTabs = [];
  tabUpdate = vi.fn(() => Promise.resolve());
  windowUpdate = vi.fn(() => Promise.resolve());
  local = area();
  session = area();
  session.data["groupId"] = GROUP_ID;
  vi.stubGlobal("chrome", {
    storage: { local, session },
    runtime: { id: EXT_ID, getURL: (path: string) => `chrome-extension://${EXT_ID}/${path}` },
    tabs: {
      get: vi.fn((tabId: number) =>
        Promise.resolve({
          id: tabId,
          windowId: WINDOW_ID,
          groupId: tabId === OUTSIDE_TAB ? -1 : GROUP_ID,
          ...openTabs.find((tab) => tab.id === tabId),
        }),
      ),
      query: vi.fn(() => Promise.resolve(openTabs)),
      update: tabUpdate,
    },
    windows: { update: windowUpdate },
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  resetApprovalsForTests();
  resetBadgeForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setAllowlist(allowlist: string[]): void {
  local.data["settings"] = { ...DEFAULT_SETTINGS, allowlist };
}

function sender(
  host: string,
  tabId = MCP_TAB,
  url = `${PAGE}?host=${host}`,
): chrome.runtime.MessageSender {
  return { id: EXT_ID, url, tab: { id: tabId } as chrome.tabs.Tab };
}

function answer(value: string, from = sender("blocked.test")): Promise<void> {
  return handleApprovalMessage({ type: "approval.answer", answer: value }, from);
}

/** Track a wait, so a test can see that it has not stopped yet. */
function track(promise: Promise<WaitEnd>): { end: WaitEnd | undefined; done: Promise<WaitEnd> } {
  const state: { end: WaitEnd | undefined; done: Promise<WaitEnd> } = {
    end: undefined,
    done: promise,
  };
  void promise.then((end) => (state.end = end));
  return state;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("AP-13: session ID", () => {
  it("a new session ID clears the lists; the same session ID keeps them", async () => {
    await setSessionId("A".repeat(22));
    await answer("allowOnce", sender("once.test"));
    await answer("deny", sender("denied.test"));
    expect(await readApprovals()).toEqual({
      sessionId: "A".repeat(22),
      allowOnce: ["once.test"],
      denied: ["denied.test"],
    });

    await setSessionId("A".repeat(22));
    expect((await readApprovals()).allowOnce).toEqual(["once.test"]);

    await setSessionId("B".repeat(22));
    expect(session.data[APPROVALS_KEY]).toEqual({
      sessionId: "B".repeat(22),
      allowOnce: [],
      denied: [],
    });
  });
});

describe("AP-13: host check", () => {
  it("passes an allowlist match, fails a denied host, passes an Allow Once host, else waits", async () => {
    setAllowlist(["localhost"]);
    session.data[APPROVALS_KEY] = { sessionId: "S", allowOnce: ["once.test"], denied: ["no.test"] };
    expect(await checkHost("http://localhost:3000/")).toBe("pass");
    expect(await checkHost("https://no.test/")).toBe("denied");
    expect(await checkHost("https://once.test/a")).toBe("pass");
    expect(await checkHost("https://other.test/")).toBe("wait");
  });

  it("checks the allowlist before the denied hosts", async () => {
    setAllowlist(["no.test"]);
    session.data[APPROVALS_KEY] = { sessionId: "S", allowOnce: [], denied: ["no.test"] };
    expect(await checkHost("https://no.test/")).toBe("pass");
  });

  it("checks the denied hosts before the Allow Once hosts", async () => {
    session.data[APPROVALS_KEY] = { sessionId: "S", allowOnce: ["x.test"], denied: ["x.test"] };
    expect(await checkHost("https://x.test/")).toBe("denied");
  });

  it("compares hosts after lowercasing and IDNA conversion", async () => {
    await answer("allowOnce", sender("xn--bcher-kva.test"));
    expect(await checkHost("https://BÜCHER.test/")).toBe("pass");
  });

  it("gives the TSD-04 denied message", () => {
    expect(deniedMessage("no.test")).toBe("The user denied no.test in the approval prompt.");
  });
});

describe("AP-13: answers", () => {
  it("Allow Once adds the host to allowOnce and stops the wait; the allowlist does not change", async () => {
    setAllowlist(["localhost"]);
    const wait = startWait(1, MCP_TAB, "https://blocked.test/page");
    await answer("allowOnce");
    expect(await wait).toBe("allowOnce");
    expect((await readApprovals()).allowOnce).toEqual(["blocked.test"]);
    expect((local.data["settings"] as { allowlist: string[] }).allowlist).toEqual(["localhost"]);
  });

  it("Allow Always adds the host to the allowlist and stops the wait", async () => {
    setAllowlist(["localhost"]);
    const wait = startWait(1, MCP_TAB, "https://blocked.test/page");
    await answer("allowAlways");
    expect(await wait).toBe("allowAlways");
    expect((local.data["settings"] as { allowlist: string[] }).allowlist).toEqual([
      "localhost",
      "blocked.test",
    ]);
    expect(await readApprovals()).toEqual({ sessionId: "", allowOnce: [], denied: [] });
  });

  it("Allow Always with a host that fails the validation changes nothing and keeps the wait", async () => {
    setAllowlist(["localhost"]);
    const wait = track(startWait(1, MCP_TAB, "https://github.io/"));
    await answer("allowAlways", sender("github.io"));
    await flush();
    expect(wait.end).toBeUndefined();
    expect((local.data["settings"] as { allowlist: string[] }).allowlist).toEqual(["localhost"]);
  });

  it("Deny adds the host to denied and stops the wait", async () => {
    const wait = startWait(1, MCP_TAB, "https://blocked.test/");
    await answer("deny");
    expect(await wait).toBe("deny");
    expect((await readApprovals()).denied).toEqual(["blocked.test"]);
    expect(await checkHost("https://blocked.test/")).toBe("denied");
  });

  it("an answer with no wait applies to the next call", async () => {
    await answer("allowOnce");
    expect(await checkHost("https://blocked.test/")).toBe("pass");
  });

  it("two calls for one host in two tabs get one answer; a call for another host waits", async () => {
    const first = startWait(1, MCP_TAB, "https://blocked.test/a");
    const second = startWait(2, OTHER_TAB, "https://blocked.test/b");
    const other = track(startWait(3, OTHER_TAB, "https://other.test/"));
    await answer("allowOnce");
    expect(await first).toBe("allowOnce");
    expect(await second).toBe("allowOnce");
    await flush();
    expect(other.end).toBeUndefined();
    expect((await readApprovals()).allowOnce).toEqual(["blocked.test"]);
  });

  it("the same answer twice stores the host once", async () => {
    await answer("deny");
    await answer("deny");
    expect((await readApprovals()).denied).toEqual(["blocked.test"]);
  });
});

describe("AP-13: an answer from a wrong sender is ignored", () => {
  const cases: [string, Parameters<typeof handleApprovalMessage>[1]][] = [
    ["another extension", { ...sender("blocked.test"), id: "x".repeat(32) }],
    [
      "a page that is not blocked.html",
      sender("x", MCP_TAB, `chrome-extension://${EXT_ID}/popup.html?host=blocked.test`),
    ],
    ["a web page", sender("x", MCP_TAB, "https://blocked.test/blocked.html?host=blocked.test")],
    [
      "blocked.html of another extension",
      sender("x", MCP_TAB, `chrome-extension://${"y".repeat(32)}/blocked.html?host=blocked.test`),
    ],
    ["a tab that is not an MCP tab", sender("blocked.test", OUTSIDE_TAB)],
    ["no tab (the popup)", { id: EXT_ID, url: `${PAGE}?host=blocked.test` }],
    ["no host", sender("x", MCP_TAB, PAGE)],
    ["a host that is not normalized", sender("Blocked.test")],
    ["a host with a port", sender("blocked.test:8080")],
  ];
  it.each(cases)("%s", async (_name, from) => {
    const wait = track(startWait(1, MCP_TAB, "https://blocked.test/"));
    await answer("allowOnce", from);
    await answer("deny", from);
    await flush();
    expect(wait.end).toBeUndefined();
    expect(session.data[APPROVALS_KEY]).toBeUndefined();
  });

  it("takes the host from sender.url, not from the message", async () => {
    const wait = track(startWait(1, MCP_TAB, "https://blocked.test/"));
    await handleApprovalMessage(
      { type: "approval.answer", answer: "allowOnce", host: "blocked.test" },
      sender("other.test"),
    );
    await flush();
    expect(wait.end).toBeUndefined();
    expect((await readApprovals()).allowOnce).toEqual(["other.test"]);
  });

  it("ignores an unknown answer and other message types", async () => {
    await answer("allowForever");
    await handleApprovalMessage({ type: "popup-open" }, sender("blocked.test"));
    expect(session.data[APPROVALS_KEY]).toBeUndefined();
  });
});

describe("AP-13: events that stop a wait", () => {
  it("the tab closes: the waits on that tab stop with tabClosed", async () => {
    const wait = startWait(1, MCP_TAB, "https://blocked.test/");
    const other = track(startWait(2, OTHER_TAB, "https://blocked.test/"));
    await handleTabClosed(MCP_TAB);
    expect(await wait).toBe("tabClosed");
    await flush();
    expect(other.end).toBeUndefined();
  });

  it("request.cancel stops only that wait; an unknown id does nothing", async () => {
    const wait = startWait(1, MCP_TAB, "https://blocked.test/");
    const other = track(startWait(2, MCP_TAB, "https://blocked.test/"));
    cancelWait(99);
    cancelWait(1);
    expect(await wait).toBe("cancelled");
    await flush();
    expect(other.end).toBeUndefined();
    // The approval prompt stays open: a later answer still stops the other wait.
    await answer("allowOnce");
    expect(await other.done).toBe("allowOnce");
  });

  it("the socket closes: all waits stop with socketClosed", async () => {
    const first = startWait(1, MCP_TAB, "https://blocked.test/");
    const second = startWait(2, OTHER_TAB, "https://other.test/");
    handleSocketClosed();
    expect(await first).toBe("socketClosed");
    expect(await second).toBe("socketClosed");
  });

  it("an allowlist change that matches the host stops the wait; other waits stay", async () => {
    const wait = startWait(1, MCP_TAB, "https://www.blocked.test/");
    const port = startWait(2, MCP_TAB, "http://localhost:3000/");
    const other = track(startWait(3, OTHER_TAB, "https://other.test/"));
    await handleApprovalSettingsChange({
      allowlistMode: "allowlist",
      allowlist: ["blocked.test", "localhost:3000"],
    });
    expect(await wait).toBe("allowlist");
    expect(await port).toBe("allowlist");
    await flush();
    expect(other.end).toBeUndefined();
  });
});

/** The approval prompt page for `host` and the blocked URL `url`. */
function promptUrl(host: string, url: string): string {
  return `${PAGE}?host=${host}&url=${encodeURIComponent(url)}`;
}

describe("approval prompt tabs (TSD-04 section 6.4, D-156)", () => {
  // The focus calls have their own tests (AP-15).
  beforeEach(() => {
    local.data["settings"] = { ...DEFAULT_SETTINGS, focusOnApproval: false };
  });

  it("the first wait for a host sends its tab to the prompt; a second wait for the host does not", async () => {
    void startWait(1, MCP_TAB, "https://blocked.test/a");
    void startWait(2, OTHER_TAB, "https://blocked.test/b");
    await flush();
    expect(tabUpdate).toHaveBeenCalledTimes(1);
    expect(tabUpdate).toHaveBeenCalledWith(MCP_TAB, {
      url: promptUrl("blocked.test", "https://blocked.test/a"),
    });
  });

  it("a tab that shows the prompt for the host already keeps it", async () => {
    openTabs = [{ id: OTHER_TAB, url: promptUrl("blocked.test", "https://blocked.test/x") }];
    void startWait(1, MCP_TAB, "https://blocked.test/a");
    await flush();
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("after Allow Once, each prompt tab for the host without a wait loads its blocked URL", async () => {
    openTabs = [
      { id: MCP_TAB, url: promptUrl("blocked.test", "https://blocked.test/a") },
      { id: OTHER_TAB, url: promptUrl("blocked.test", "https://blocked.test/b") },
      { id: 13, url: promptUrl("other.test", "https://other.test/") },
      { id: OUTSIDE_TAB, url: promptUrl("blocked.test", "https://blocked.test/c") },
    ];
    // The call of the wait marks its tab, and loads the URL itself.
    const release = holdTab(MCP_TAB);
    const wait = startWait(1, MCP_TAB, "https://blocked.test/a");
    await flush();
    await answer("allowOnce");
    expect(await wait).toBe("allowOnce");
    release();
    // The rules allow the host before the load.
    expect(tabUpdate.mock.calls).toEqual([[OTHER_TAB, { url: "https://blocked.test/b" }]]);
    expect(updateNetRules).toHaveBeenCalled();
  });

  it("an answer during a call on the tab loads the prompt one time after the call, if the call does not", async () => {
    openTabs = [{ id: MCP_TAB, url: promptUrl("blocked.test", "https://blocked.test/a") }];
    const release = holdTab(MCP_TAB);
    const second = holdTab(MCP_TAB);
    await answer("allowOnce");
    expect(tabUpdate).not.toHaveBeenCalled();
    // The calls end with no load, for example after a cancel.
    second();
    await flush();
    expect(tabUpdate).not.toHaveBeenCalled();
    release();
    await flush();
    expect(tabUpdate.mock.calls).toEqual([[MCP_TAB, { url: "https://blocked.test/a" }]]);
  });

  it("an answer during a call that loads the tab causes no second load after the call", async () => {
    openTabs = [{ id: MCP_TAB, url: promptUrl("blocked.test", "https://blocked.test/a") }];
    const release = holdTab(MCP_TAB);
    await answer("allowOnce");
    // The call loads the blocked URL.
    openTabs = [{ id: MCP_TAB, url: "https://blocked.test/a" }];
    release();
    await flush();
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("after Deny, no prompt tab loads", async () => {
    openTabs = [{ id: OTHER_TAB, url: promptUrl("blocked.test", "https://blocked.test/b") }];
    await answer("deny");
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("a prompt with a blocked URL of another host does not load", async () => {
    openTabs = [{ id: OTHER_TAB, url: promptUrl("blocked.test", "https://evil.test/") }];
    await answer("allowOnce");
    expect(tabUpdate).not.toHaveBeenCalled();
  });

  it("the prompt tab closes: the tab of the next waiting call gets the prompt", async () => {
    openTabs = [{ id: MCP_TAB, url: promptUrl("blocked.test", "https://blocked.test/a") }];
    const first = startWait(1, MCP_TAB, "https://blocked.test/a");
    const second = track(startWait(2, OTHER_TAB, "https://blocked.test/b"));
    openTabs = [];
    await handleTabClosed(MCP_TAB);
    expect(await first).toBe("tabClosed");
    expect(second.end).toBeUndefined();
    expect(tabUpdate).toHaveBeenCalledWith(OTHER_TAB, {
      url: promptUrl("blocked.test", "https://blocked.test/b"),
    });
  });

  it("an allowlist change loads the prompt tabs of the matching hosts", async () => {
    openTabs = [
      { id: OTHER_TAB, url: promptUrl("blocked.test", "https://blocked.test/b") },
      { id: 13, url: promptUrl("other.test", "https://other.test/") },
    ];
    await handleApprovalSettingsChange({ allowlistMode: "allowlist", allowlist: ["blocked.test"] });
    expect(tabUpdate.mock.calls).toEqual([[OTHER_TAB, { url: "https://blocked.test/b" }]]);
  });
});

describe("D-157: a change to all mode", () => {
  it("stops each wait like Allow Once; the lists do not change", async () => {
    session.data[APPROVALS_KEY] = { sessionId: "S", allowOnce: ["a.test"], denied: ["no.test"] };
    const first = startWait(1, MCP_TAB, "https://blocked.test/");
    const second = startWait(2, OTHER_TAB, "https://other.test/");
    await handleApprovalSettingsChange({ allowlistMode: "all", allowlist: [] });
    expect(await first).toBe("allMode");
    expect(await second).toBe("allMode");
    expect(await readApprovals()).toEqual({
      sessionId: "S",
      allowOnce: ["a.test"],
      denied: ["no.test"],
    });
  });
});

describe("D-152: wait notifications and the stopped time of a tab", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends approval.waitStarted and approval.waitStopped for each wait", async () => {
    const notes: [string, Record<string, unknown>][] = [];
    setWaitNotifier((method, params) => notes.push([method, params]));
    const wait = startWait(5, MCP_TAB, "https://blocked.test/");
    cancelWait(5);
    await wait;
    expect(notes).toEqual([
      ["approval.waitStarted", { requestId: 5, tabId: MCP_TAB, host: "blocked.test" }],
      ["approval.waitStopped", { requestId: 5, tabId: MCP_TAB }],
    ]);
  });

  it("counts the time while the tab has at least one wait", () => {
    expect(stoppedMs(MCP_TAB)).toBe(0);
    void startWait(1, MCP_TAB, "https://blocked.test/");
    vi.advanceTimersByTime(1000);
    void startWait(2, MCP_TAB, "https://other.test/");
    vi.advanceTimersByTime(500);
    endWait(1, "allowOnce");
    vi.advanceTimersByTime(500);
    expect(stoppedMs(MCP_TAB)).toBe(2000);
    expect(stoppedMs(OTHER_TAB)).toBe(0);
    endWait(2, "allowOnce");
    vi.advanceTimersByTime(3000);
    expect(stoppedMs(MCP_TAB)).toBe(2000);
  });
});

describe("AP-15: approval notice", () => {
  const promptTab = (id: number, host: string): { id: number; url: string } => ({
    id,
    url: promptUrl(host, `https://${host}/`),
  });

  function setFocus(focusOnApproval: boolean): void {
    local.data["settings"] = { ...DEFAULT_SETTINGS, focusOnApproval };
  }

  it("the default setting brings the window of the prompt tab to the front and activates the tab", async () => {
    void startWait(1, MCP_TAB, "https://blocked.test/a");
    await flush();
    expect(windowUpdate.mock.calls).toEqual([[WINDOW_ID, { focused: true }]]);
    expect(tabUpdate.mock.calls).toEqual([
      [MCP_TAB, { url: promptUrl("blocked.test", "https://blocked.test/a") }],
      [MCP_TAB, { active: true }],
    ]);
  });

  it("with the setting off, the prompt opens with no focus change", async () => {
    setFocus(false);
    void startWait(1, MCP_TAB, "https://blocked.test/a");
    await flush();
    expect(windowUpdate).not.toHaveBeenCalled();
    expect(tabUpdate.mock.calls).toEqual([
      [MCP_TAB, { url: promptUrl("blocked.test", "https://blocked.test/a") }],
    ]);
  });

  it("a second wait for the host does not focus again", async () => {
    openTabs = [promptTab(OTHER_TAB, "blocked.test")];
    void startWait(1, MCP_TAB, "https://blocked.test/a");
    await flush();
    expect(windowUpdate).not.toHaveBeenCalled();
  });

  it("the tab of the next waiting call gets the prompt and the focus", async () => {
    openTabs = [promptTab(MCP_TAB, "blocked.test")];
    void startWait(1, MCP_TAB, "https://blocked.test/a");
    void startWait(2, OTHER_TAB, "https://blocked.test/b");
    openTabs = [];
    await handleTabClosed(MCP_TAB);
    expect(windowUpdate.mock.calls).toEqual([[WINDOW_ID, { focused: true }]]);
    expect(tabUpdate).toHaveBeenLastCalledWith(OTHER_TAB, { active: true });
  });

  it("focusPrompt follows the setting and never uses drawAttention", async () => {
    setFocus(false);
    await focusPrompt(MCP_TAB);
    expect(windowUpdate).not.toHaveBeenCalled();
    expect(tabUpdate).not.toHaveBeenCalled();
    setFocus(true);
    await focusPrompt(MCP_TAB);
    expect(windowUpdate.mock.calls).toEqual([[WINDOW_ID, { focused: true }]]);
    expect(tabUpdate.mock.calls).toEqual([[MCP_TAB, { active: true }]]);
  });

  it.each([true, false])(
    "the badge shows WAIT while an MCP tab shows a prompt, with focusOnApproval %s",
    async (focusOnApproval) => {
      setFocus(focusOnApproval);
      const setText = vi.fn(() => Promise.resolve());
      const setColor = vi.fn(() => Promise.resolve());
      const setTitle = vi.fn(() => Promise.resolve());
      vi.stubGlobal("chrome", {
        ...chrome,
        action: {
          setBadgeText: setText,
          setBadgeBackgroundColor: setColor,
          setTitle,
        },
      });
      await updateBadge({ state: "connected", sessionLabel: "S", port: 1, hasToken: true });
      expect(setText).toHaveBeenLastCalledWith({ text: "ON" });

      openTabs = [promptTab(OUTSIDE_TAB, "outside.test"), promptTab(MCP_TAB, "blocked.test")];
      await refreshPromptBadge();
      expect(setText).toHaveBeenLastCalledWith({ text: "WAIT" });
      expect(setColor).toHaveBeenLastCalledWith({ color: "#9a6700" });
      expect(setTitle).toHaveBeenLastCalledWith({
        title: "Approval needed in Chrome: blocked.test",
      });

      // A denied host has no open prompt.
      session.data[APPROVALS_KEY] = { sessionId: "S", allowOnce: [], denied: ["blocked.test"] };
      await refreshPromptBadge();
      expect(setText).toHaveBeenLastCalledWith({ text: "ON" });

      session.data[APPROVALS_KEY] = { sessionId: "S", allowOnce: [], denied: [] };
      await refreshPromptBadge();
      expect(setText).toHaveBeenLastCalledWith({ text: "WAIT" });
      openTabs = [];
      await refreshPromptBadge();
      expect(setText).toHaveBeenLastCalledWith({ text: "ON" });
    },
  );
});
