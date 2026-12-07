import { matchesAllowlist } from "@local-chrome-mcp/shared";
import { isMcpTab } from "./agentWindow.js";
import { setPromptHost } from "./badge.js";
import { updateNetRules } from "./netRules.js";
import { blockedHost, blockedPageUrl, blockedTarget } from "./permissions.js";
import { addPattern, DUPLICATE_PATTERN_TEXT } from "./popupModel.js";
import { getSettings, updateSettings } from "./settings.js";

/** `chrome.storage.session` key of the approval state (TSD-04 section 4). */
export const APPROVALS_KEY = "approvals";

/** The hosts are lowercase and after IDNA conversion (TSD-04 section 6.2). */
export interface ApprovalState {
  sessionId: string;
  allowOnce: string[];
  denied: string[];
}

export type ApprovalAnswer = "allowOnce" | "allowAlways" | "deny";

/** Result of the host check of TSD-04 section 6.4. */
export type HostCheck = "pass" | "denied" | "wait";

/**
 * Why a wait stopped. `allowlist` is a popup change of the allowlist that matches the host.
 * `allMode` is a popup change of the mode to `all` (D-157). `cancelled` is `request.cancel`.
 * `socketClosed` is a session stop or a takeover.
 */
export type WaitEnd =
  | "allowOnce"
  | "allowAlways"
  | "allowlist"
  | "allMode"
  | "deny"
  | "tabClosed"
  | "cancelled"
  | "socketClosed";

/** The ends that let the call continue: the tab then loads the blocked URL. */
export function isAllowEnd(end: WaitEnd): boolean {
  return end === "allowOnce" || end === "allowAlways" || end === "allowlist" || end === "allMode";
}

/** Sends a bridge notification if the socket is open. `background.ts` sets it. */
export type WaitNotifier = (method: string, params: Record<string, unknown>) => void;

interface Wait {
  tabId: number;
  host: string;
  url: string;
  resolve: (end: WaitEnd) => void;
}

const EMPTY: ApprovalState = { sessionId: "", allowOnce: [], denied: [] };

/** The approval waits, by request id. They are in memory only (TSD-04 section 6.4). */
const waits = new Map<number, Wait>();
/**
 * The time that each tab had an approval wait (D-152). `since` is set while the tab has a wait.
 * The call deadlines subtract this time (TSD-04 section 2).
 */
const stopped = new Map<number, { totalMs: number; since: number | undefined }>();
/** The tabs with a running call that loads the blocked URL itself, with the number of such calls. */
const callTabs = new Map<number, number>();
/** The blocked URL of each tab that an answer did not load because a call ran on the tab. */
const deferred = new Map<number, string>();
let notifier: WaitNotifier | null = null;
/** Writes of the approval state run one after another, so no write loses a host. */
let chain: Promise<unknown> = Promise.resolve();
/** The number of the last badge refresh. Only the last refresh sets the badge. */
let badgeRun = 0;

/** The message of `DOMAIN_NOT_ALLOWED` for a denied host (TSD-04 section 6.4, step 2). */
export function deniedMessage(host: string): string {
  return `The user denied ${host} in the approval prompt.`;
}

export async function readApprovals(): Promise<ApprovalState> {
  const stored = (await chrome.storage.session.get(APPROVALS_KEY))[APPROVALS_KEY] as
    Partial<ApprovalState> | undefined;
  return { ...EMPTY, ...stored };
}

function changeApprovals(change: (state: ApprovalState) => ApprovalState | null): Promise<void> {
  const run = chain.then(async () => {
    const next = change(await readApprovals());
    if (next) await chrome.storage.session.set({ [APPROVALS_KEY]: next });
  });
  chain = run.catch((err: unknown) => console.error("approvals: cannot write the state", err));
  return run;
}

/**
 * Call it on each verified `hello` result (D-149). A different session ID clears the Allow Once
 * hosts and the denied hosts. The same session ID keeps them.
 */
export function setSessionId(sessionId: string): Promise<void> {
  return changeApprovals((state) =>
    state.sessionId === sessionId ? null : { sessionId, allowOnce: [], denied: [] },
  );
}

function hostOf(url: string, base?: string): string {
  try {
    return new URL(url, base).hostname;
  } catch {
    return "";
  }
}

/**
 * The host check of TSD-04 section 6.4 for a URL with a host. The order is: allowlist match,
 * denied hosts, Allow Once hosts. The caller applies the mode and the `about:blank` rule.
 */
export async function checkHost(url: string): Promise<HostCheck> {
  const { allowlist } = await getSettings();
  if (matchesAllowlist(allowlist, url)) return "pass";
  const host = hostOf(url);
  const state = await readApprovals();
  if (state.denied.includes(host)) return "denied";
  if (state.allowOnce.includes(host)) return "pass";
  return "wait";
}

/** Register the sender of `approval.waitStarted` and `approval.waitStopped`. Pass null to remove it. */
export function setWaitNotifier(fn: WaitNotifier | null): void {
  notifier = fn;
}

/**
 * The time in ms that the tab `tabId` had an approval wait, up to now (D-152). The value does not
 * change while the tab has no wait, so a clock that subtracts it stops during a wait.
 */
export function stoppedMs(tabId: number): number {
  const entry = stopped.get(tabId);
  if (!entry) return 0;
  return entry.totalMs + (entry.since === undefined ? 0 : Date.now() - entry.since);
}

function hasWait(tabId: number): boolean {
  for (const wait of waits.values()) if (wait.tabId === tabId) return true;
  return false;
}

/** The MCP tabs that show `blocked.html`, with the host and the blocked URL of the prompt. */
async function promptTabs(): Promise<{ tabId: number; host: string; url: string }[]> {
  const found: { tabId: number; host: string; url: string }[] = [];
  for (const tab of await chrome.tabs.query({})) {
    const shown = tab.pendingUrl || tab.url || "";
    const host = blockedHost(shown);
    if (host === undefined || tab.id === undefined || !(await isMcpTab(tab.id))) continue;
    found.push({ tabId: tab.id, host, url: blockedTarget(shown) });
  }
  return found;
}

/**
 * Set the badge from the open approval prompts: MCP tabs that show `blocked.html` for a host that
 * is not denied (TSD-04 section 6.4, "Notice"). Call it when a tab URL, a tab group, or the
 * approval state changes.
 */
export async function refreshPromptBadge(): Promise<void> {
  const run = ++badgeRun;
  try {
    const { denied } = await readApprovals();
    const open = (await promptTabs()).find(
      (prompt) => prompt.host !== "" && !denied.includes(prompt.host),
    );
    // A later refresh read a newer state.
    if (run !== badgeRun) return;
    await setPromptHost(open?.host);
  } catch (err) {
    console.error("approvals: cannot update the badge", err);
  }
}

/**
 * The extension sent the tab `tabId` to the approval prompt. With `focusOnApproval` on, its
 * window comes to the front, and the tab becomes the active tab of the window (D-154, D-155).
 * The extension does not use `drawAttention` (D-147).
 */
export async function focusPrompt(tabId: number): Promise<void> {
  try {
    if (!(await getSettings()).focusOnApproval) return;
    const tab = await chrome.tabs.get(tabId);
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tabId, { active: true });
  } catch (err) {
    console.error("approvals: cannot bring the approval prompt to the front", err);
  }
}

/**
 * Send the tab to the approval prompt for `url`, if no MCP tab shows the prompt for its host
 * (TSD-04 section 6.4, step 1).
 */
async function showPrompt(tabId: number, url: string): Promise<void> {
  const host = hostOf(url);
  if ((await promptTabs()).some((prompt) => prompt.host === host)) return;
  await chrome.tabs.update(tabId, { url: blockedPageUrl(host, url) });
  await focusPrompt(tabId);
}

function logPromptError(err: unknown): void {
  console.error("approvals: cannot show the approval prompt", err);
}

/**
 * Start an approval wait for the request `requestId` on the tab `tabId`. `url` is the blocked
 * URL. The first wait for a host sends its tab to the approval prompt. Later waits for the host
 * use that prompt. The promise resolves when the wait stops, and never rejects.
 */
export function startWait(requestId: number, tabId: number, url: string): Promise<WaitEnd> {
  const host = hostOf(url);
  const first = ![...waits.values()].some((wait) => wait.host === host);
  const promise = new Promise<WaitEnd>((resolve) => {
    if (!hasWait(tabId)) {
      const entry = stopped.get(tabId) ?? { totalMs: 0, since: undefined };
      entry.since = Date.now();
      stopped.set(tabId, entry);
    }
    waits.set(requestId, { tabId, host, url, resolve });
  });
  notifier?.("approval.waitStarted", { requestId, tabId, host });
  if (first) showPrompt(tabId, url).catch(logPromptError);
  return promise;
}

/** Stop one wait. An unknown request id does nothing. */
export function endWait(requestId: number, end: WaitEnd): void {
  const wait = waits.get(requestId);
  if (!wait) return;
  waits.delete(requestId);
  if (!hasWait(wait.tabId)) {
    const entry = stopped.get(wait.tabId);
    if (entry?.since !== undefined) {
      entry.totalMs += Date.now() - entry.since;
      entry.since = undefined;
    }
  }
  notifier?.("approval.waitStopped", { requestId, tabId: wait.tabId });
  wait.resolve(end);
}

/** Stop the matching waits. */
function stopWaits(match: (wait: Wait) => boolean, end: WaitEnd): void {
  for (const [requestId, wait] of [...waits]) if (match(wait)) endWait(requestId, end);
}

/**
 * Mark the tab `tabId` while a call runs that loads the blocked URL of the tab itself: the gate,
 * `tabs.navigate`, or `tabs.create`. An answer then does not load the tab (TSD-04 section 6.4).
 * Set the mark before the call reads the tab. Returns the function that removes the mark.
 * When the last call on the tab ends, the tab loads the blocked URL of a skipped answer, if it
 * still shows that prompt (D-156).
 */
export function holdTab(tabId: number): () => void {
  callTabs.set(tabId, (callTabs.get(tabId) ?? 0) + 1);
  return () => {
    const count = (callTabs.get(tabId) ?? 1) - 1;
    if (count > 0) {
      callTabs.set(tabId, count);
      return;
    }
    callTabs.delete(tabId);
    const url = deferred.get(tabId);
    deferred.delete(tabId);
    if (url !== undefined) void loadPrompt(tabId, url);
  };
}

/**
 * Load the blocked URL `url` in the tab `tabId` if the tab still shows its prompt. The network
 * rules must allow the host already. A tab with a call loads when the last call ends.
 */
async function loadPrompt(tabId: number, url: string): Promise<void> {
  try {
    // A call can start or load the tab during an await. Read the tab again, and do the checks
    // and the update with no await between them.
    const tab = await chrome.tabs.get(tabId);
    if (blockedTarget(tab.pendingUrl || tab.url || "") !== url) return;
    if (callTabs.has(tabId)) {
      deferred.set(tabId, url);
      return;
    }
    await chrome.tabs.update(tabId, { url });
  } catch (err) {
    console.error("approvals: cannot load the blocked URL", err);
  }
}

/**
 * Each MCP tab with the approval prompt for an approved host loads its blocked URL (D-156). A
 * tab with a call loads when the call ends, if the call does not load it.
 */
async function loadPrompts(
  approved: (prompt: { host: string; url: string }) => boolean,
): Promise<void> {
  const prompts = (await promptTabs()).filter((prompt) => prompt.url !== "" && approved(prompt));
  if (prompts.length === 0) return;
  // The network rules must allow the host before the load (TSD-04 section 6.3).
  await updateNetRules();
  for (const prompt of prompts) await loadPrompt(prompt.tabId, prompt.url);
}

/** `request.cancel` (TSD-01 section 9.2). An unknown request id does nothing. */
export function cancelWait(requestId: number): void {
  endWait(requestId, "cancelled");
}

/**
 * `chrome.tabs.onRemoved`: the waits on the tab stop with `tabClosed`. If other calls wait for a
 * host and no tab shows its approval prompt now, the tab of the next waiting call gets it.
 */
export async function handleTabClosed(tabId: number): Promise<void> {
  stopWaits((wait) => wait.tabId === tabId, "tabClosed");
  const next = new Map<string, Wait>();
  for (const wait of waits.values()) if (!next.has(wait.host)) next.set(wait.host, wait);
  if (next.size === 0) return;
  const shown = new Set((await promptTabs()).map((prompt) => prompt.host));
  for (const [host, wait] of next) {
    // The wait can stop during the tab query.
    if (shown.has(host) || ![...waits.values()].includes(wait)) continue;
    try {
      await chrome.tabs.update(wait.tabId, { url: blockedPageUrl(host, wait.url) });
    } catch (err) {
      logPromptError(err);
      continue;
    }
    await focusPrompt(wait.tabId);
  }
}

/** The socket closed: all waits stop. The server fails the calls with the bridge error. */
export function handleSocketClosed(): void {
  stopWaits(() => true, "socketClosed");
}

/**
 * A change of the settings. A change to `all` mode stops each wait (D-157). In `allowlist` mode,
 * a change of the allowlist stops each wait whose URL the new allowlist matches, and the prompt
 * tabs of the matching hosts load their blocked URLs, as for Allow Always (D-156).
 */
export async function handleApprovalSettingsChange(settings: {
  allowlistMode: string;
  allowlist: readonly string[];
}): Promise<void> {
  if (settings.allowlistMode === "all") {
    stopWaits(() => true, "allMode");
    return;
  }
  const matches = (url: string): boolean => matchesAllowlist(settings.allowlist, url);
  stopWaits((wait) => matches(wait.url), "allowlist");
  await loadPrompts((prompt) => matches(prompt.url));
}

/**
 * The host of an approval prompt page, from the `host` parameter. Returns undefined when `url`
 * is not the extension's own `blocked.html`, or when the parameter is not a normalized host.
 */
function promptHost(url: string): string | undefined {
  const host = blockedHost(url);
  if (!host) return undefined;
  return hostOf(`//${host}/`, "http://localhost/") === host ? host : undefined;
}

function isAnswer(value: unknown): value is ApprovalAnswer {
  return value === "allowOnce" || value === "allowAlways" || value === "deny";
}

async function allowAlways(host: string): Promise<boolean> {
  const result = addPattern((await getSettings()).allowlist, host);
  if (result.ok) {
    await updateSettings({ allowlist: result.allowlist });
    return true;
  }
  if (result.reason === DUPLICATE_PATTERN_TEXT) return true;
  // The page shows no Allow Always button for a host that fails the validation (D-156).
  console.error(`approvals: cannot add ${host} to the allowlist: ${result.reason}`);
  return false;
}

/**
 * `chrome.runtime.onMessage` for `{ type: "approval.answer", answer }` from `blocked.html`.
 * The sender must be the extension's own `blocked.html` in an MCP tab. The host comes from
 * `sender.url`, not from the message (TSD-04 section 6.4). Other messages do nothing.
 */
export async function handleApprovalMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<void> {
  const msg = message as { type?: unknown; answer?: unknown } | null;
  if (msg?.type !== "approval.answer" || !isAnswer(msg.answer)) return;
  const answer = msg.answer;
  if (sender.id !== chrome.runtime.id || sender.tab?.id === undefined) return;
  const host = promptHost(sender.url ?? "");
  if (host === undefined || !(await isMcpTab(sender.tab.id))) return;
  if (answer === "allowAlways") {
    if (!(await allowAlways(host))) return;
  } else {
    const list = answer === "allowOnce" ? "allowOnce" : "denied";
    await changeApprovals((state) =>
      state[list].includes(host) ? null : { ...state, [list]: [...state[list], host] },
    );
  }
  stopWaits((wait) => wait.host === host, answer);
  if (answer !== "deny") await loadPrompts((prompt) => prompt.host === host);
}

/** Forget the waits and the write chain. Tests call it between cases. */
export function resetApprovalsForTests(): void {
  waits.clear();
  stopped.clear();
  callTabs.clear();
  deferred.clear();
  notifier = null;
  chain = Promise.resolve();
  badgeRun = 0;
}
