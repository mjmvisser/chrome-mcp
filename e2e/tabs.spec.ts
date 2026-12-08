import { newTab, promptPage, track } from "./approval.js";
import { expect, test, type Harness } from "./harness.js";

/** True if a tab with this id exists. */
function tabExists(harness: Harness, tabId: number): Promise<boolean> {
  return harness.worker.evaluate(
    (id) =>
      chrome.tabs.get(id).then(
        () => true,
        () => false,
      ),
    tabId,
  );
}

test("TB-1: tabs_context_mcp and tabs_create_mcp use a separate agent window and group", async ({
  harness,
}) => {
  const { worker, callTool } = harness;
  const windowIds = (): Promise<number[]> =>
    worker.evaluate(async () => (await chrome.windows.getAll()).map((w) => w.id as number));

  const before = await windowIds();
  expect(before).toHaveLength(1);

  const context1 = await callTool("tabs_context_mcp", { createIfEmpty: true });
  expect(context1.isError).toBe(false);
  const match =
    /^MCP group (\d+) in agent window (\d+) \(1 tab\)\n- tabId (\d+) \[active\] "(.*)" (\S+)$/.exec(
      context1.text,
    );
  expect(match, context1.text).not.toBeNull();
  const groupId = Number(match?.[1]);
  const agentWindowId = Number(match?.[2]);
  expect(before).not.toContain(agentWindowId);

  const group = await worker.evaluate((id) => chrome.tabGroups.get(id), groupId);
  expect(group).toMatchObject({ title: "MCP Agent", color: "orange", windowId: agentWindowId });
  expect(await windowIds()).toHaveLength(2);

  const created = await callTool("tabs_create_mcp", { url: "about:blank" });
  expect(created.isError).toBe(false);
  const createdMatch = /^Created tabId (\d+) in MCP group (\d+): about:blank$/.exec(created.text);
  expect(createdMatch, created.text).not.toBeNull();
  expect(Number(createdMatch?.[2])).toBe(groupId);
  const newTab = await worker.evaluate((id) => chrome.tabs.get(id), Number(createdMatch?.[1]));
  expect(newTab).toMatchObject({ groupId, windowId: agentWindowId });
  expect(await windowIds()).toHaveLength(2);
  const firstWindowTabs = await worker.evaluate(
    (id) => chrome.tabs.query({ windowId: id }).then((tabs) => tabs.length),
    before[0] as number,
  );
  expect(firstWindowTabs).toBe(1);
});

// TB-2 to TB-6: `tabs_close_mcp` (TSD-02 section 3.19, D-159).

test("TB-2: tabs_close_mcp closes an MCP tab, and tabs_context_mcp no longer lists it", async ({
  harness,
}) => {
  const keep = await newTab(harness.callTool);
  const tabId = await newTab(harness.callTool);
  const closed = await harness.callTool("tabs_close_mcp", { tabId });
  expect(closed.isError, closed.text).toBe(false);
  expect(closed.text).toBe(`Closed tabId ${tabId}: about:blank`);
  expect(await tabExists(harness, tabId)).toBe(false);
  const context = await harness.callTool("tabs_context_mcp");
  expect(context.text).not.toContain(`tabId ${tabId} `);
  expect(context.text).toContain(`tabId ${keep} `);
});

test("TB-3: tabs_close_mcp gives TAB_NOT_IN_GROUP for a user tab and TAB_NOT_FOUND for an unknown id", async ({
  harness,
}) => {
  await harness.callTool("tabs_context_mcp", { createIfEmpty: true });
  const userTabId = await harness.worker.evaluate(async () => {
    const group = (await chrome.storage.session.get("groupId")).groupId as number;
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.groupId !== group)?.id as number;
  });
  const outside = await harness.callTool("tabs_close_mcp", { tabId: userTabId });
  expect(outside.isError).toBe(true);
  expect(outside.text).toMatch(/^TAB_NOT_IN_GROUP:/);
  expect(await tabExists(harness, userTabId)).toBe(true);

  const unknown = await harness.callTool("tabs_close_mcp", { tabId: 987654321 });
  expect(unknown.isError).toBe(true);
  expect(unknown.text).toMatch(/^TAB_NOT_FOUND:/);
});

test("TB-4: after the last tab of the MCP group closes, createIfEmpty makes a new group", async ({
  harness,
}) => {
  const first = await harness.callTool("tabs_context_mcp", { createIfEmpty: true });
  const match = /^MCP group (\d+) in agent window \d+ \(1 tab\)\n- tabId (\d+) /.exec(first.text);
  expect(match, first.text).not.toBeNull();
  const groupId = Number(match?.[1]);
  const tabId = Number(match?.[2]);

  const closed = await harness.callTool("tabs_close_mcp", { tabId });
  expect(closed.isError, closed.text).toBe(false);
  expect(await tabExists(harness, tabId)).toBe(false);
  const none = await harness.callTool("tabs_context_mcp");
  expect(none.text).toMatch(/^No MCP group exists \(0 tabs\)\./);

  const second = await harness.callTool("tabs_context_mcp", { createIfEmpty: true });
  const secondMatch = /^MCP group (\d+) in agent window \d+ \(1 tab\)/.exec(second.text);
  expect(secondMatch, second.text).not.toBeNull();
  expect(Number(secondMatch?.[1])).not.toBe(groupId);
});

test("TB-5: tabs_close_mcp on a tab with a call that waits for an approval: the call gets TAB_NOT_FOUND", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  const call = track(
    harness.callTool("navigate", { tabId, url: harness.fixtureUrl("index.html", "blocked.test") }),
  );
  await promptPage(harness, "blocked.test");
  expect(call.settled()).toBe(false);
  const closed = await harness.callTool("tabs_close_mcp", { tabId });
  expect(closed.isError, closed.text).toBe(false);
  expect(closed.text).toMatch(
    new RegExp(
      `^Closed tabId ${tabId}: chrome-extension://[^/]+/blocked\\.html\\?host=blocked\\.test&`,
    ),
  );
  const result = await call.result;
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/^TAB_NOT_FOUND:/);
  expect(await tabExists(harness, tabId)).toBe(false);
});

test("TB-6: tabs_close_mcp closes a tab with an open dialog", async ({ harness }) => {
  // Playwright dismisses a dialog when no listener exists. This listener keeps it open.
  harness.context.on("dialog", () => undefined);
  const tabId = await newTab(harness.callTool);
  const navigated = await harness.callTool("navigate", {
    tabId,
    url: harness.fixtureUrl("prompt-on-load.html"),
  });
  expect(navigated.text).toMatch(/^Dialog open: prompt /);
  const closed = await harness.callTool("tabs_close_mcp", { tabId });
  expect(closed.isError, closed.text).toBe(false);
  expect(closed.text).toBe(`Closed tabId ${tabId}: ${harness.fixtureUrl("prompt-on-load.html")}`);
  expect(await tabExists(harness, tabId)).toBe(false);
});
