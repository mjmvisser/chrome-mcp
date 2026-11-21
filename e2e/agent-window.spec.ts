import type { Harness } from "./harness.js";
import { expect, test } from "./harness.js";

const CONTEXT_PATTERN = /^MCP group (\d+) in agent window (\d+) /;

function windowIds(harness: Harness): Promise<number[]> {
  return harness.worker.evaluate(async () =>
    (await chrome.windows.getAll()).map((w) => w.id as number),
  );
}

async function openAgentWindow(harness: Harness): Promise<{ groupId: number; windowId: number }> {
  const result = await harness.callTool("tabs_context_mcp", { createIfEmpty: true });
  expect(result.isError, result.text).toBe(false);
  const match = CONTEXT_PATTERN.exec(result.text);
  expect(match, result.text).not.toBeNull();
  return { groupId: Number(match?.[1]), windowId: Number(match?.[2]) };
}

test("EX-3: the badge is ON after hello and OFF after the server stops", async ({ harness }) => {
  const badge = (): Promise<string> =>
    harness.worker.evaluate(() => chrome.action.getBadgeText({}));
  // The harness returns after the connection state is "connected".
  await expect.poll(badge, { timeout: 10_000 }).toBe("ON");
  await harness.stopServer();
  await expect.poll(badge, { timeout: 30_000 }).toBe("OFF");
});

test("EX-7: after the user closes the agent window, createIfEmpty opens a new one", async ({
  harness,
}) => {
  const first = await openAgentWindow(harness);
  await harness.worker.evaluate((id) => chrome.windows.remove(id), first.windowId);
  await expect.poll(() => windowIds(harness)).not.toContain(first.windowId);

  const second = await openAgentWindow(harness);
  expect(second.windowId).not.toBe(first.windowId);
  expect(second.groupId).not.toBe(first.groupId);
  const group = await harness.worker.evaluate((id) => chrome.tabGroups.get(id), second.groupId);
  expect(group).toMatchObject({ title: "MCP Agent", windowId: second.windowId });
  expect(await windowIds(harness)).toContain(second.windowId);
});

test('EX-18: a user window with a group titled "MCP Agent" and other tabs is not adopted', async ({
  harness,
}) => {
  const { worker } = harness;
  const [userWindowId] = await windowIds(harness);
  // The start tab stays outside the group. A second tab goes into the group.
  const user = await worker.evaluate(async (windowId) => {
    const tab = await chrome.tabs.create({ windowId, url: "about:blank", active: false });
    const groupId = await chrome.tabs.group({ tabIds: [tab.id as number] });
    await chrome.tabGroups.update(groupId, { title: "MCP Agent" });
    const tabs = await chrome.tabs.query({ windowId });
    return { groupId, tabCount: tabs.length };
  }, userWindowId as number);
  expect(user.tabCount).toBeGreaterThan(1);

  const agent = await openAgentWindow(harness);
  expect(agent.windowId).not.toBe(userWindowId);
  expect(agent.groupId).not.toBe(user.groupId);
  expect(await windowIds(harness)).toHaveLength(2);
  const userTabs = await worker.evaluate(
    (windowId) => chrome.tabs.query({ windowId }).then((tabs) => tabs.length),
    userWindowId as number,
  );
  expect(userTabs).toBe(user.tabCount);
});
