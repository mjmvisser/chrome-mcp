import { expect, test } from "./harness.js";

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
