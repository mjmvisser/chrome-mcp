import type { McpTab } from "@local-browser-mcp/shared";
import { refreshNetRules, updateNetRules } from "./netRules.js";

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
    (await exists(() => chrome.windows.get(windowId)))
  ) {
    // The user can drag the group into their own window: then it is not the agent group.
    const group = await chrome.tabGroups.get(groupId).catch(() => undefined);
    if (group?.windowId === windowId) return { windowId, groupId };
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
  const ids = await remember({ windowId, groupId });
  // Await the rules, so the first tab is covered before the caller gets it (TSD-04 section 6.3).
  await updateNetRules();
  return ids;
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

let popupChain: Promise<unknown> = Promise.resolve();

/**
 * Change `popupTabIds` with read, change, write in one queue, so overlapping events lose no id.
 * Returns true when the list changed.
 */
function changePopupTabIds(change: (ids: number[]) => number[]): Promise<boolean> {
  const run = popupChain.then(async () => {
    const ids = await popupTabIds();
    const next = change(ids);
    if (next.length === ids.length && next.every((id, i) => id === ids[i])) return false;
    await chrome.storage.session.set({ popupTabIds: next });
    return true;
  });
  popupChain = run.catch(() => undefined);
  return run;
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

/** Update the network rules after every change to the MCP tab set (TSD-04 section 6.3). */
function onMcpSetChanged(): void {
  refreshNetRules();
}

/** Group the tab in a normal window, or store its id for a popup window (TSD-04 section 5.2). */
async function addToMcpSet(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined) return;
  const { groupId } = await chrome.storage.session.get("groupId");
  const window = await chrome.windows.get(tab.windowId);
  if (window.type === "normal") {
    if (groupId === undefined || tab.groupId === groupId) return;
    await chrome.tabs.group({ tabIds: [tab.id], groupId: groupId as number });
  } else {
    const tabId = tab.id;
    const added = await changePopupTabIds((ids) => (ids.includes(tabId) ? ids : [...ids, tabId]));
    if (!added) return;
  }
  onMcpSetChanged();
}

/** `chrome.tabs.onCreated`: the opener rule of TSD-04 section 5.2. */
export async function handleTabCreated(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined || tab.openerTabId === undefined) return;
  if (!(await isMcpTab(tab.openerTabId))) return;
  await addToMcpSet(tab);
}

/** Add a tab that replaced an MCP tab (prerender) to the MCP tab set. */
export async function addMcpTab(tabId: number): Promise<void> {
  await addToMcpSet(await chrome.tabs.get(tabId));
}

/** `chrome.tabs.onRemoved`: drop the id from `popupTabIds`. */
export async function handleTabRemoved(tabId: number): Promise<void> {
  const removed = await changePopupTabIds((ids) => ids.filter((id) => id !== tabId));
  if (removed) onMcpSetChanged();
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

/** The caller checks `url` first (`tabsCreateChecked` in permissions.ts). */
export async function tabsCreate(params: {
  url?: string | undefined;
  active?: boolean | undefined;
}): Promise<{
  groupId: number;
  windowId: number;
  tab: McpTab;
}> {
  const ids = await ensureAgent();
  const tab = await chrome.tabs.create({
    windowId: ids.windowId,
    url: params.url ?? "about:blank",
    active: params.active ?? true,
  });
  await chrome.tabs.group({ tabIds: [tab.id as number], groupId: ids.groupId });
  // Await the rules, so the new tab is covered before the agent can use it.
  await updateNetRules();
  return { ...ids, tab: toMcpTab(tab) };
}
