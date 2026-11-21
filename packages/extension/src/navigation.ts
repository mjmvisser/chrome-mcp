import type { TabsNavigateParams, TabsNavigateResult } from "@local-browser-mcp/shared";
import { addMcpTab } from "./agentWindow.js";
import { checkTargetUrl, GateError } from "./permissions.js";

const KEYWORDS = new Set(["back", "forward", "reload"]);
const BLOCKED_BY_CLIENT = "net::ERR_BLOCKED_BY_CLIENT";
// Chrome reports ERR_ABORTED for the load that a new navigation replaces. It is not our error.
const ABORTED = "net::ERR_ABORTED";

type Outcome = { waited: TabsNavigateResult["waited"]; error?: string } | { fail: GateError };

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/** Run the Chrome call for `url`: a URL, or `back`, `forward`, `reload` (TSD-04 section 10). */
async function startNavigation(tabId: number, url: string): Promise<void> {
  if (url === "reload") {
    await chrome.tabs.reload(tabId);
  } else if (url === "back" || url === "forward") {
    try {
      await (url === "back" ? chrome.tabs.goBack(tabId) : chrome.tabs.goForward(tabId));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new GateError("INVALID_ARGUMENT", `Cannot go ${url}: ${reason}`);
    }
  } else {
    await chrome.tabs.update(tabId, { url });
  }
}

/**
 * `tabs.navigate` (TSD-04 section 10). The gate has checked the tab. This checks the target URL,
 * then navigates and waits. Every exit path removes the listeners.
 */
export async function tabsNavigate(params: TabsNavigateParams): Promise<TabsNavigateResult> {
  if (params.waitUntil === "networkidle") {
    // B-062 (M6) implements it.
    throw new GateError("INTERNAL", "not implemented");
  }
  const target = KEYWORDS.has(params.url) ? params.url : await checkTargetUrl(params.url);
  let tabId = params.tabId;
  // Events count only after the main-frame `onCommitted` of this call.
  let committed = false;

  const cleanups: (() => void)[] = [];
  let settle!: (outcome: Outcome) => void;
  const outcome = new Promise<Outcome>((resolve) => {
    settle = resolve;
  });
  const own = (details: { tabId: number; frameId: number }): boolean =>
    details.tabId === tabId && details.frameId === 0;
  const listen = <A extends unknown[]>(
    event: {
      addListener(callback: (...args: A) => void): void;
      removeListener(callback: (...args: A) => void): void;
    },
    callback: (...args: A) => void,
  ): void => {
    event.addListener(callback);
    cleanups.push(() => event.removeListener(callback));
  };

  try {
    // Register before the navigation call, so no event falls between the two.
    listen(chrome.webNavigation.onCommitted, (d) => {
      if (own(d)) committed = true;
    });
    listen(chrome.webNavigation.onDOMContentLoaded, (d) => {
      if (own(d) && committed && params.waitUntil === "domcontentloaded") {
        settle({ waited: "domcontentloaded" });
      }
    });
    listen(chrome.webNavigation.onCompleted, (d) => {
      if (own(d) && committed) settle({ waited: "load" });
    });
    // Chrome fires no `onCommitted` for a fragment change, so these events count without it.
    const sameDocument = (d: { tabId: number; frameId: number }): void => {
      if (own(d)) settle({ waited: "load" });
    };
    listen(chrome.webNavigation.onReferenceFragmentUpdated, sameDocument);
    listen(chrome.webNavigation.onHistoryStateUpdated, sameDocument);
    listen(chrome.webNavigation.onErrorOccurred, (d) => {
      if (!own(d) || d.error === ABORTED) return;
      if (d.error === BLOCKED_BY_CLIENT) {
        const host = hostOf(d.url);
        settle({
          fail: new GateError("DOMAIN_NOT_ALLOWED", `The host ${host || d.url} is not allowed.`),
        });
        return;
      }
      settle({ waited: "error", error: d.error });
    });
    listen(chrome.webNavigation.onTabReplaced, (d) => {
      if (d.replacedTabId !== tabId) return;
      tabId = d.tabId;
      committed = true;
      void (async () => {
        try {
          await addMcpTab(tabId);
          // A prerendered page is usually loaded already: no later event arrives.
          if ((await chrome.tabs.get(tabId)).status === "complete") settle({ waited: "load" });
        } catch (err) {
          settle({
            fail: new GateError("INTERNAL", err instanceof Error ? err.message : String(err)),
          });
        }
      })();
    });

    const timer = setTimeout(() => settle({ waited: "timeout" }), params.timeoutMs);
    cleanups.push(() => clearTimeout(timer));

    await startNavigation(tabId, target);
    const result = await outcome;
    if ("fail" in result) throw result.fail;

    const tab = await chrome.tabs.get(tabId);
    return {
      url: tab.url || tab.pendingUrl || "",
      title: tab.title ?? "",
      waited: result.waited,
      tabId,
      ...(result.error === undefined ? {} : { error: result.error }),
    };
  } finally {
    for (const cleanup of cleanups) cleanup();
  }
}
