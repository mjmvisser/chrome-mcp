import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APPROVALS_KEY,
  cancelWait,
  checkHost,
  deniedMessage,
  handleAllowlistChange,
  handleApprovalMessage,
  handleSocketClosed,
  handleTabClosed,
  readApprovals,
  resetApprovalsForTests,
  setSessionId,
  startWait,
  type WaitEnd,
} from "../src/approvals.js";
import { DEFAULT_SETTINGS } from "../src/settings.js";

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

beforeEach(() => {
  local = area();
  session = area();
  session.data["groupId"] = GROUP_ID;
  vi.stubGlobal("chrome", {
    storage: { local, session },
    runtime: { id: EXT_ID, getURL: (path: string) => `chrome-extension://${EXT_ID}/${path}` },
    tabs: {
      get: vi.fn((tabId: number) =>
        Promise.resolve({ id: tabId, groupId: tabId === OUTSIDE_TAB ? -1 : GROUP_ID }),
      ),
    },
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  resetApprovalsForTests();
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
    handleTabClosed(MCP_TAB);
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
    handleAllowlistChange(["blocked.test", "localhost:3000"]);
    expect(await wait).toBe("allowlist");
    expect(await port).toBe("allowlist");
    await flush();
    expect(other.end).toBeUndefined();
  });
});
