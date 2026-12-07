import { matchesAllowlist } from "@local-chrome-mcp/shared";
import { isMcpTab } from "./agentWindow.js";
import { blockedHost } from "./permissions.js";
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
 * `cancelled` is `request.cancel`. `socketClosed` is a session stop or a takeover.
 */
export type WaitEnd =
  "allowOnce" | "allowAlways" | "allowlist" | "deny" | "tabClosed" | "cancelled" | "socketClosed";

interface Wait {
  tabId: number;
  host: string;
  url: string;
  resolve: (end: WaitEnd) => void;
}

const EMPTY: ApprovalState = { sessionId: "", allowOnce: [], denied: [] };

/** The approval waits, by request id. They are in memory only (TSD-04 section 6.4). */
const waits = new Map<number, Wait>();
/** Writes of the approval state run one after another, so no write loses a host. */
let chain: Promise<unknown> = Promise.resolve();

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

/**
 * Start an approval wait for the request `requestId` on the tab `tabId`. `url` is the blocked
 * URL. The promise resolves when the wait stops, and never rejects.
 */
export function startWait(requestId: number, tabId: number, url: string): Promise<WaitEnd> {
  return new Promise((resolve) => {
    waits.set(requestId, { tabId, host: hostOf(url), url, resolve });
  });
}

function stopWaits(match: (wait: Wait) => boolean, end: WaitEnd): void {
  for (const [requestId, wait] of waits) {
    if (!match(wait)) continue;
    waits.delete(requestId);
    wait.resolve(end);
  }
}

/** `request.cancel` (TSD-01 section 9.2). An unknown request id does nothing. */
export function cancelWait(requestId: number): void {
  const wait = waits.get(requestId);
  if (!wait) return;
  waits.delete(requestId);
  wait.resolve("cancelled");
}

/** `chrome.tabs.onRemoved`: the waits on the tab stop with `tabClosed`. */
export function handleTabClosed(tabId: number): void {
  stopWaits((wait) => wait.tabId === tabId, "tabClosed");
}

/** The socket closed: all waits stop. The server fails the calls with the bridge error. */
export function handleSocketClosed(): void {
  stopWaits(() => true, "socketClosed");
}

/** A change of the allowlist stops each wait whose URL the new allowlist matches (D-156). */
export function handleAllowlistChange(allowlist: readonly string[]): void {
  stopWaits((wait) => matchesAllowlist(allowlist, wait.url), "allowlist");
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
}

/** Forget the waits and the write chain. Tests call it between cases. */
export function resetApprovalsForTests(): void {
  waits.clear();
  chain = Promise.resolve();
}
