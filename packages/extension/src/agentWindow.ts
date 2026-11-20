import type { McpTab } from "@local-browser-mcp/shared";

export const GROUP_TITLE = "MCP Agent";

export interface AgentIds {
  windowId: number;
  groupId: number;
}

async function exists(check: () => Promise<unknown>): Promise<boolean> {
  try {
    return (await check()) !== undefined;
  } catch {
    return false;
  }
}

async function remember(ids: AgentIds): Promise<AgentIds> {
  await chrome.storage.session.set({ agentWindowId: ids.windowId, groupId: ids.groupId });
  return ids;
}

/** Steps 1 and 2 of TSD-04 section 5.1. Never creates anything. */
export async function findAgent(): Promise<AgentIds | null> {
  const stored = await chrome.storage.session.get(["agentWindowId", "groupId"]);
  const windowId = stored.agentWindowId as number | undefined;
  const groupId = stored.groupId as number | undefined;
  if (
    windowId !== undefined &&
    groupId !== undefined &&
    (await exists(() => chrome.windows.get(windowId))) &&
    (await exists(() => chrome.tabGroups.get(groupId)))
  ) {
    return { windowId, groupId };
  }
  for (const group of await chrome.tabGroups.query({ title: GROUP_TITLE })) {
    const tabs = await chrome.tabs.query({ windowId: group.windowId });
    // A window with other tabs belongs to the user: never adopt it (EX-18).
    if (tabs.length > 0 && tabs.every((tab) => tab.groupId === group.id)) {
      return remember({ windowId: group.windowId, groupId: group.id });
    }
  }
  return null;
}

let pending: Promise<AgentIds> | undefined;

async function createAgent(): Promise<AgentIds> {
  const created = await chrome.windows.create({
    url: "about:blank",
    type: "normal",
    focused: false,
    width: 1280,
    height: 800,
  });
  const windowId = created?.id as number;
  const tabId = created?.tabs?.[0]?.id as number;
  const groupId = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId } });
  await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: "orange" });
  return remember({ windowId, groupId });
}

/** TSD-04 section 5.1. Concurrent calls share one run, so two calls never open two windows. */
export function ensureAgent(): Promise<AgentIds> {
  pending ??= (async () => (await findAgent()) ?? (await createAgent()))().finally(() => {
    pending = undefined;
  });
  return pending;
}

export function toMcpTab(tab: chrome.tabs.Tab): McpTab {
  return {
    tabId: tab.id as number,
    title: tab.title ?? "",
    url: tab.url ?? tab.pendingUrl ?? "",
    active: tab.active,
  };
}

async function popupTabIds(): Promise<number[]> {
  const stored = await chrome.storage.session.get("popupTabIds");
  return (stored.popupTabIds as number[] | undefined) ?? [];
}

/** TSD-04 section 5.2: a tab in the MCP group, or a popup tab stored from the opener rule. */
export async function isMcpTab(tabId: number): Promise<boolean> {
  if ((await popupTabIds()).includes(tabId)) return true;
  const { groupId } = await chrome.storage.session.get("groupId");
  if (groupId === undefined) return false;
  try {
    return (await chrome.tabs.get(tabId)).groupId === groupId;
  } catch {
    return false;
  }
}

/** The tabs in the MCP group. */
export async function listGroupTabs(ids: AgentIds): Promise<McpTab[]> {
  const tabs = await chrome.tabs.query({ groupId: ids.groupId });
  return tabs.filter((tab) => tab.id !== undefined).map(toMcpTab);
}

/** B-039 (M3) updates the network rules here, after every change to the MCP tab set. */
function onMcpSetChanged(): void {
  // Empty until B-039.
}

/** `chrome.tabs.onCreated`: the opener rule of TSD-04 section 5.2. */
export async function handleTabCreated(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined || tab.openerTabId === undefined) return;
  if (!(await isMcpTab(tab.openerTabId))) return;
  const { groupId } = await chrome.storage.session.get("groupId");
  const window = await chrome.windows.get(tab.windowId);
  if (window.type === "normal") {
    if (groupId === undefined || tab.groupId === groupId) return;
    await chrome.tabs.group({ tabIds: [tab.id], groupId: groupId as number });
  } else {
    const ids = await popupTabIds();
    if (ids.includes(tab.id)) return;
    await chrome.storage.session.set({ popupTabIds: [...ids, tab.id] });
  }
  onMcpSetChanged();
}

/** `chrome.tabs.onRemoved`: drop the id from `popupTabIds`. */
export async function handleTabRemoved(tabId: number): Promise<void> {
  const ids = await popupTabIds();
  if (!ids.includes(tabId)) return;
  await chrome.storage.session.set({ popupTabIds: ids.filter((id) => id !== tabId) });
  onMcpSetChanged();
}

export async function tabsContext(createIfEmpty: boolean): Promise<{
  groupId: number | null;
  windowId: number | null;
  tabs: McpTab[];
}> {
  const ids = createIfEmpty ? await ensureAgent() : await findAgent();
  if (!ids) return { groupId: null, windowId: null, tabs: [] };
  return { ...ids, tabs: await listGroupTabs(ids) };
}

export async function tabsCreate(params: {
  url?: string | undefined;
  active?: boolean | undefined;
}): Promise<{
  groupId: number;
  windowId: number;
  tab: McpTab;
}> {
  // B-032 (M3) adds the allowlist check on `url` before this point.
  const ids = await ensureAgent();
  const tab = await chrome.tabs.create({
    windowId: ids.windowId,
    url: params.url ?? "about:blank",
    active: params.active ?? true,
  });
  await chrome.tabs.group({ tabIds: [tab.id as number], groupId: ids.groupId });
  onMcpSetChanged();
  return { ...ids, tab: toMcpTab(tab) };
}
