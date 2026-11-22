import { matchesAllowlist, normalizeUrl, type ErrorCode } from "@local-chrome-mcp/shared";
import { isMcpTab, tabsCreate } from "./agentWindow.js";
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

/** The block page for `host` (D-032). */
export function blockedPageUrl(host: string): string {
  return `${chrome.runtime.getURL("blocked.html")}?host=${encodeURIComponent(host)}`;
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

/** Step 4 of TSD-04 section 6. Skipped in `all` mode. `about:blank` and allowed `file:` URLs pass. */
async function checkAllowlist(url: string): Promise<void> {
  const blocked = blockedHost(url);
  // The block page fails in both modes, also after the user approves the host (D-050).
  if (blocked !== undefined) {
    throw new GateError("DOMAIN_NOT_ALLOWED", `The host ${blocked || "(unknown)"} is not allowed.`);
  }
  const { allowlistMode, allowlist } = await getSettings();
  if (allowlistMode === "all") return;
  const lower = url.trim().toLowerCase();
  if (lower === "about:blank" || lower.startsWith("file:")) return;
  if (matchesAllowlist(allowlist, url)) return;
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    // No host to name.
  }
  throw new GateError(
    "DOMAIN_NOT_ALLOWED",
    host ? `The host ${host} is not allowed.` : `The URL ${describeUrl(url)} is not allowed.`,
  );
}

/**
 * Steps 3 and 4 of TSD-04 section 6 for a URL that a tab shows or has committed. The block page
 * skips step 3 and fails step 4 (D-050).
 */
export async function checkUrl(url: string): Promise<void> {
  if (blockedHost(url) === undefined) await checkRestricted(url);
  await checkAllowlist(url);
}

/**
 * Steps 1-4 of TSD-04 section 6 for a gated method with a `tabId`. The router runs steps 6
 * and 7, because step 6 depends on the method.
 * `skipUrlChecks` skips steps 3 and 4 on the current URL. `tabs.navigate` sets it, so the
 * agent can leave a blocked or restricted page (D-047). It checks the target URL instead.
 * Returns the tab, so the router can see a discarded tab (D-091).
 */
export async function gateTab(
  tabId: number,
  options: { skipUrlChecks?: boolean } = {},
): Promise<chrome.tabs.Tab> {
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    throw new GateError("TAB_NOT_FOUND", `Tab ${tabId} does not exist.`);
  }
  const { allowAnyTab } = await getSettings();
  if (!allowAnyTab && !(await isMcpTab(tabId))) {
    throw new GateError("TAB_NOT_IN_GROUP", `Tab ${tabId} is not in the MCP group.`);
  }
  if (options.skipUrlChecks) return tab;
  const url = tab.url || tab.pendingUrl || "";
  await checkUrl(url);
  return tab;
}

/**
 * Step 5 of TSD-04 section 6 for a target URL (`tabs.create` and `tabs.navigate`).
 * Returns the normalized URL.
 */
export async function checkTargetUrl(url: string): Promise<string> {
  const normalized = normalizeUrl(url);
  if (!normalized.ok) throw new GateError("INVALID_ARGUMENT", normalized.message);
  await checkRestricted(normalized.url);
  await checkAllowlist(normalized.url);
  return normalized.url;
}

/** `tabs.create`: check the target URL, then open the tab with the normalized URL. */
export async function tabsCreateChecked(params: {
  url?: string | undefined;
  active?: boolean | undefined;
}): Promise<Awaited<ReturnType<typeof tabsCreate>>> {
  const url = await checkTargetUrl(params.url ?? "about:blank");
  return tabsCreate({ ...params, url });
}
