import { compilePatternRegex, matchesAllowlist } from "@local-browser-mcp/shared";
import { getSettings, type SettingsChange } from "./settings.js";

/** Chrome allows 1000 regex rules. One rule is the block rule. */
export const MAX_PATTERNS = 900;

const BLOCK_RULE_ID = 1;
const BLOCK_PAGE = "blocked.html";

/** The tabs in the MCP group plus the ids in `popupTabIds` (TSD-04 section 5.2). */
async function mcpTabIds(): Promise<number[]> {
  const stored = await chrome.storage.session.get(["groupId", "popupTabIds"]);
  const ids = new Set<number>((stored.popupTabIds as number[] | undefined) ?? []);
  const groupId = stored.groupId as number | undefined;
  if (groupId !== undefined) {
    for (const tab of await chrome.tabs.query({ groupId })) {
      if (tab.id !== undefined) ids.add(tab.id);
    }
  }
  return [...ids];
}

/** TSD-04 section 6.3: the rules for the current state. Empty in `all` mode or without MCP tabs. */
async function computeRules(): Promise<chrome.declarativeNetRequest.Rule[]> {
  const { allowlistMode, allowlist } = await getSettings();
  if (allowlistMode === "all") return [];
  const tabIds = await mcpTabIds();
  if (tabIds.length === 0) return [];
  const resourceTypes = ["main_frame" as chrome.declarativeNetRequest.ResourceType];
  const rules: chrome.declarativeNetRequest.Rule[] = [
    {
      id: BLOCK_RULE_ID,
      priority: 1,
      action: { type: "block" as chrome.declarativeNetRequest.RuleActionType },
      condition: { tabIds, resourceTypes },
    },
  ];
  for (const pattern of allowlist) {
    if (rules.length > MAX_PATTERNS) break;
    const regexFilter = compilePatternRegex(pattern);
    if (regexFilter === null) continue;
    rules.push({
      id: BLOCK_RULE_ID + rules.length,
      priority: 2,
      action: { type: "allow" as chrome.declarativeNetRequest.RuleActionType },
      condition: { tabIds, resourceTypes, regexFilter, isUrlFilterCaseSensitive: false },
    });
  }
  return rules;
}

let chain: Promise<unknown> = Promise.resolve();

/**
 * Replace all session rules in one call. Each run reads the state when it starts, and runs
 * queue one after another, so overlapping updates cannot leave stale rules.
 */
export function updateNetRules(): Promise<void> {
  const run = chain.then(async () => {
    const rules = await computeRules();
    const old = await chrome.declarativeNetRequest.getSessionRules();
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: old.map((rule) => rule.id),
      addRules: rules,
    });
  });
  chain = run.catch(() => undefined);
  return run;
}

/** Update the rules and log a failure to stderr (the console of the service worker). */
export function refreshNetRules(): void {
  updateNetRules().catch((err: unknown) => {
    console.error("network rules update failed", err);
  });
}

/** A change to `allowlistMode` or `allowlist` updates the rules (TSD-04 section 4). */
export function handleRulesSettingsChange({ oldValue, newValue }: SettingsChange): void {
  if (
    oldValue.allowlistMode !== newValue.allowlistMode ||
    JSON.stringify(oldValue.allowlist) !== JSON.stringify(newValue.allowlist)
  ) {
    refreshNetRules();
  }
}

/** `chrome.tabs.onUpdated`: a tab joined or left a group. */
export function handleTabGroupChanged(changeInfo: { groupId?: number }): void {
  if ("groupId" in changeInfo) refreshNetRules();
}

/**
 * Send an MCP tab that shows a blocked http(s) URL to the block page (TSD-04 section 5.2).
 * Does nothing in `all` mode, for an allowed URL, or for a tab outside the MCP set.
 */
export async function redirectIfBlocked(tabId: number, url: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
  if (url.startsWith(chrome.runtime.getURL(BLOCK_PAGE))) return;
  const { allowlistMode, allowlist } = await getSettings();
  if (allowlistMode === "all") return;
  if (matchesAllowlist(allowlist, url)) return;
  if (!(await mcpTabIds()).includes(tabId)) return;
  await sendToBlockPage(tabId, parsed.hostname);
}

async function sendToBlockPage(tabId: number, host: string): Promise<void> {
  const page = chrome.runtime.getURL(BLOCK_PAGE);
  await chrome.tabs.update(tabId, { url: `${page}?host=${encodeURIComponent(host)}` });
}

/**
 * `chrome.webNavigation.onCommitted`: the fallback of TSD-04 section 5.2. A new popup tab can
 * start loading before its id is in the rules, so this sends it to the block page.
 */
export async function handleCommitted(details: {
  tabId: number;
  frameId: number;
  url: string;
}): Promise<void> {
  if (details.frameId !== 0) return;
  await redirectIfBlocked(details.tabId, details.url);
}

/**
 * `chrome.webNavigation.onErrorOccurred` (D-052): a main-frame load that a network rule blocked
 * ends on the block page, so the result is the same as for the `onCommitted` fallback.
 */
export async function handleNavigationError(details: {
  tabId: number;
  frameId: number;
  url: string;
  error: string;
}): Promise<void> {
  if (details.frameId !== 0 || details.error !== "net::ERR_BLOCKED_BY_CLIENT") return;
  let parsed: URL;
  try {
    parsed = new URL(details.url);
  } catch {
    return;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
  const { allowlistMode } = await getSettings();
  if (allowlistMode === "all") return;
  if (!(await mcpTabIds()).includes(details.tabId)) return;
  await sendToBlockPage(details.tabId, parsed.hostname);
}
