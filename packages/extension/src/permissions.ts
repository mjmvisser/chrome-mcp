import { normalizeUrl, type ErrorCode } from "@local-chrome-mcp/shared";
import { isMcpTab, tabsCreate } from "./agentWindow.js";
import {
  checkHost,
  deniedMessage,
  endWait,
  focusPrompt,
  holdTab,
  isAllowEnd,
  startWait,
} from "./approvals.js";
import { updateNetRules } from "./netRules.js";
import { getSettings } from "./settings.js";

/** A gate failure. `connection.ts` reads `code` and sends it as the error code. */
export class GateError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "GateError";
  }
}

const RESTRICTED_PREFIXES = [
  "chrome://",
  "chrome-untrusted://",
  "chrome-error://",
  "devtools://",
  "edge://",
  "view-source:",
  "chrome-extension://",
];

/** TSD-04 section 6.1. `fileAccess` is the result of `chrome.extension.isAllowedFileSchemeAccess()`. */
export function isRestrictedUrl(url: string, fileAccess: boolean): boolean {
  const lower = url.trim().toLowerCase();
  if (RESTRICTED_PREFIXES.some((prefix) => lower.startsWith(prefix))) return true;
  if (lower.startsWith("file:")) return !fileAccess;
  if (lower.startsWith("about:")) return lower !== "about:blank";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  // `chromewebstore.google.com.` is the same host as the name without the dot.
  const host = parsed.hostname.replace(/\.$/, "");
  return (
    host === "chromewebstore.google.com" ||
    (host === "chrome.google.com" && parsed.pathname.startsWith("/webstore"))
  );
}

/** The host of `blocked.html?host=<host>` when `url` is the extension's own block page. */
export function blockedHost(url: string): string | undefined {
  const page = chrome.runtime.getURL("blocked.html");
  if (url !== page && !url.startsWith(`${page}?`) && !url.startsWith(`${page}#`)) return undefined;
  try {
    return new URL(url).searchParams.get("host") ?? "";
  } catch {
    return "";
  }
}

/**
 * The blocked URL of an approval prompt page (`url` parameter), or "" when `page` is not the
 * prompt, or when the value is not an http or https URL with the host of the prompt.
 */
export function blockedTarget(page: string): string {
  const host = blockedHost(page);
  if (!host) return "";
  try {
    const target = new URL(new URL(page).searchParams.get("url") ?? "");
    const web = target.protocol === "http:" || target.protocol === "https:";
    return web && target.hostname === host ? target.href : "";
  } catch {
    return "";
  }
}

/** The approval prompt for `host` and the blocked URL `url` (TSD-04 section 5.2). */
export function blockedPageUrl(host: string, url: string): string {
  return (
    `${chrome.runtime.getURL("blocked.html")}?host=${encodeURIComponent(host)}` +
    `&url=${encodeURIComponent(url)}`
  );
}

/**
 * The scheme, and the host when there is one, for an error text. A page controls its own URL
 * (`about:blank#<text>`), so the path, query, and fragment never go into a message.
 */
function describeUrl(url: string): string {
  if (!url) return "(none)";
  try {
    const parsed = new URL(url);
    return parsed.hostname ? `${parsed.protocol}//${parsed.hostname}` : parsed.protocol;
  } catch {
    return "(unparseable)";
  }
}

/** Step 3 of TSD-04 section 6. */
async function checkRestricted(url: string): Promise<void> {
  const fileAccess = await chrome.extension.isAllowedFileSchemeAccess();
  if (isRestrictedUrl(url, fileAccess)) {
    throw new GateError("RESTRICTED_URL", `The URL ${describeUrl(url)} is a restricted page.`);
  }
}

/** A `DOMAIN_NOT_ALLOWED` failure for a URL that the user cannot approve. */
function notAllowed(url: string): GateError {
  return new GateError("DOMAIN_NOT_ALLOWED", `The URL ${describeUrl(url)} is not allowed.`);
}

/**
 * The result of steps 3 and 4 for a URL: `pass`; `wait` for an approval of `url`; or `load`,
 * when the URL is an approval prompt whose host passes, so the tab must load `url` (D-156).
 */
export type UrlCheck = { kind: "pass" } | { kind: "wait" | "load"; url: string };

/**
 * Step 4 of TSD-04 section 6 for a URL that is not an approval prompt. `all` mode, `about:blank`,
 * and allowed `file:` URLs pass. A denied host fails (D-153). Only http and https URLs can wait.
 */
async function checkAllowlist(url: string): Promise<"pass" | "wait"> {
  const { allowlistMode } = await getSettings();
  if (allowlistMode === "all") return "pass";
  const lower = url.trim().toLowerCase();
  if (lower === "about:blank" || lower.startsWith("file:")) return "pass";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw notAllowed(url);
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
    throw notAllowed(url);
  }
  const check = await checkHost(url);
  if (check === "denied") {
    throw new GateError("DOMAIN_NOT_ALLOWED", deniedMessage(parsed.hostname));
  }
  return check;
}

/**
 * Steps 3 and 4 of TSD-04 section 6 for a URL that a tab shows or has committed. On an approval
 * prompt, the steps check the blocked URL of the prompt, in both modes (D-050, D-156).
 */
export async function checkUrl(url: string): Promise<UrlCheck> {
  const host = blockedHost(url);
  if (host !== undefined) {
    const target = blockedTarget(url);
    // A prompt without a usable blocked URL has nothing to load: the agent never acts on it.
    if (!target) {
      throw new GateError("DOMAIN_NOT_ALLOWED", `The host ${host || "(unknown)"} is not allowed.`);
    }
    return { kind: (await checkAllowlist(target)) === "pass" ? "load" : "wait", url: target };
  }
  await checkRestricted(url);
  return (await checkAllowlist(url)) === "pass" ? { kind: "pass" } : { kind: "wait", url };
}

/** What the gate needs to know about a call (TSD-04 section 6). */
export interface GateCall {
  /**
   * The call id from `connection.ts`, not the request id of the server. It is unique also across
   * sockets. Approval waits and `request.cancel` use it.
   */
  requestId: number;
  /** The time in ms that is left until the deadline of the call (D-051), or undefined. */
  remainingMs(): number | undefined;
}

/** A call that `request.cancel` stopped. `connection.ts` sends no response for it. */
export class CancelledError extends Error {
  constructor(requestId: number) {
    super(`Request ${requestId} was cancelled.`);
    this.name = "CancelledError";
  }
}

/**
 * Wait for an approval of `url` for the call on the tab `tabId` (TSD-04 section 6.4). Resolves
 * after Allow Once, Allow Always, an allowlist change that matches, or a change to `all` mode.
 * Else it throws the error of the event that stopped the wait.
 */
export async function awaitApproval(tabId: number, url: string, call: GateCall): Promise<void> {
  const host = new URL(url).hostname;
  const waiting = startWait(call.requestId, tabId, url);
  // An answer can arrive between the host check and the start of the wait.
  const again = await checkHost(url);
  if (again !== "wait") endWait(call.requestId, again === "pass" ? "allowlist" : "deny");
  const end = await waiting;
  if (isAllowEnd(end)) {
    // The network rules must allow an Allow Once host before the tab loads it (section 6.3).
    await updateNetRules();
    return;
  }
  switch (end) {
    case "deny":
      throw new GateError("DOMAIN_NOT_ALLOWED", deniedMessage(host));
    case "tabClosed":
      throw new GateError("TAB_NOT_FOUND", `Tab ${tabId} was closed.`);
    case "cancelled":
      throw new CancelledError(call.requestId);
    default:
      throw new GateError("NOT_CONNECTED", "The socket closed during the approval wait.");
  }
}

const ABORTED = "net::ERR_ABORTED";

/**
 * Run `start` and wait for the main-frame load or load error of the tab, for `remainingMs`
 * (undefined: no limit). Chrome reports ERR_ABORTED for a load that a newer navigation replaces,
 * so it does not end the wait. A tab close ends the wait. At the limit, the call fails with
 * `TIMEOUT` and `timeoutMessage` (TSD-04 sections 6 and 6.4).
 */
export async function loadAndWait(
  tabId: number,
  start: () => Promise<unknown>,
  remainingMs: number | undefined,
  timeoutMessage: string,
): Promise<void> {
  const done: (() => void)[] = [];
  const loaded = new Promise<void>((resolve) => {
    const onLoad = (d: { tabId: number; frameId: number }): void => {
      if (d.tabId === tabId && d.frameId === 0) resolve();
    };
    const onError = (d: { tabId: number; frameId: number; error: string }): void => {
      if (d.error !== ABORTED) onLoad(d);
    };
    const onRemoved = (removedId: number): void => {
      if (removedId === tabId) resolve();
    };
    chrome.webNavigation.onCompleted.addListener(onLoad);
    chrome.webNavigation.onErrorOccurred.addListener(onError);
    chrome.tabs.onRemoved.addListener(onRemoved);
    done.push(() => {
      chrome.webNavigation.onCompleted.removeListener(onLoad);
      chrome.webNavigation.onErrorOccurred.removeListener(onError);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    });
  });
  const expired = new Promise<never>((_, reject) => {
    if (remainingMs === undefined) return;
    const timer = setTimeout(
      () => reject(new GateError("TIMEOUT", timeoutMessage)),
      Math.max(0, remainingMs),
    );
    done.push(() => clearTimeout(timer));
  });
  try {
    await start();
    await Promise.race([loaded, expired]);
  } finally {
    for (const fn of done) fn();
  }
}

/** Load the blocked URL `url` in the tab after an approval, and wait for the load (TSD-04 section 6.4). */
export async function loadBlockedUrl(tabId: number, url: string, call: GateCall): Promise<void> {
  // An answer can load the same URL in the tab first (D-156). Chrome rejects a second update to
  // the pending URL with "Navigation rejected.", and the load in flight is then the load to wait for.
  const start = async (): Promise<void> => {
    if ((await getTab(tabId)).pendingUrl === url) return;
    try {
      await chrome.tabs.update(tabId, { url });
    } catch (err) {
      if (!(err instanceof Error) || !/Navigation rejected/.test(err.message)) throw err;
    }
  };
  await loadAndWait(
    tabId,
    start,
    call.remainingMs(),
    `Tab ${tabId} did not load ${describeUrl(url)} before the deadline of the call.`,
  );
}

async function getTab(tabId: number): Promise<chrome.tabs.Tab> {
  try {
    return await chrome.tabs.get(tabId);
  } catch {
    throw new GateError("TAB_NOT_FOUND", `Tab ${tabId} does not exist.`);
  }
}

/**
 * Steps 1-4 of TSD-04 section 6 for a gated method with a `tabId`. The router runs steps 6
 * and 7, because step 6 depends on the method.
 * `skipUrlChecks` skips steps 3 and 4 on the current URL. `tabs.navigate` sets it, so the
 * agent can leave a blocked or restricted page (D-047). It checks the target URL instead.
 * After an approval, or on a prompt whose host passes, the tab loads the blocked URL, and the
 * gate starts again at step 1 (TSD-04 section 6.4). An answer does not load the tab during the
 * gate, so the tab loads one time.
 * Returns the tab, so the router can see a discarded tab (D-091).
 */
export async function gateTab(
  tabId: number,
  options: { skipUrlChecks?: boolean },
  call: GateCall,
): Promise<chrome.tabs.Tab> {
  const release = holdTab(tabId);
  try {
    for (;;) {
      const tab = await getTab(tabId);
      if (!(await isMcpTab(tabId))) {
        throw new GateError("TAB_NOT_IN_GROUP", `Tab ${tabId} is not in the MCP group.`);
      }
      if (options.skipUrlChecks) return tab;
      const check = await checkUrl(tab.url || tab.pendingUrl || "");
      if (check.kind === "pass") return tab;
      // The network rules must allow the host before the load (TSD-04 section 6.3).
      // `awaitApproval` updates them after the wait.
      if (check.kind === "wait") await awaitApproval(tabId, check.url, call);
      else await updateNetRules();
      await loadBlockedUrl(tabId, check.url, call);
    }
  } finally {
    release();
  }
}

/**
 * Step 5 of TSD-04 section 6 for a target URL (`tabs.create` and `tabs.navigate`).
 * Returns the normalized URL, and `wait` when the host needs an approval.
 */
export async function checkTargetUrl(url: string): Promise<{ url: string; wait: boolean }> {
  const normalized = normalizeUrl(url);
  if (!normalized.ok) throw new GateError("INVALID_ARGUMENT", normalized.message);
  await checkRestricted(normalized.url);
  return { url: normalized.url, wait: (await checkAllowlist(normalized.url)) === "wait" };
}

/**
 * `tabs.create`: check the target URL, then open the tab. A URL that needs an approval opens the
 * tab on the approval prompt, and the call waits (D-155). After the approval, the tab loads the
 * URL, and the gate checks the tab again.
 */
export async function tabsCreateChecked(
  params: { url?: string | undefined; active?: boolean | undefined },
  call: GateCall & { useTab(tabId: number): void },
): Promise<Awaited<ReturnType<typeof tabsCreate>>> {
  const target = await checkTargetUrl(params.url ?? "about:blank");
  if (!target.wait) return tabsCreate({ ...params, url: target.url });
  const host = new URL(target.url).hostname;
  const created = await tabsCreate({ ...params, url: "about:blank" });
  const tabId = created.tab.tabId;
  // Mark the tab before it shows the prompt, so an answer does not load it (TSD-04 section 6.4).
  const release = holdTab(tabId);
  try {
    await chrome.tabs.update(tabId, { url: blockedPageUrl(host, target.url) });
    await focusPrompt(tabId);
    // The deadline of the call stops while its new tab has an approval wait (D-152).
    call.useTab(tabId);
    await awaitApproval(tabId, target.url, call);
    await loadBlockedUrl(tabId, target.url, call);
    const tab = await gateTab(tabId, {}, call);
    return { ...created, tab: { ...created.tab, url: tab.url || tab.pendingUrl || target.url } };
  } finally {
    release();
  }
}
