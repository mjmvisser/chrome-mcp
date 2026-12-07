import type { TabsNavigateParams, TabsNavigateResult } from "@local-chrome-mcp/shared";
import { addMcpTab, isMcpTab } from "./agentWindow.js";
import { holdTab } from "./approvals.js";
import { isAttached, onDetached } from "./debugger.js";
import { crashIfStuck } from "./js.js";
import { whenNetworkIdle } from "./observe.js";
import {
  awaitApproval,
  blockedHost,
  blockedPageUrl,
  checkTargetUrl,
  checkUrl,
  GateError,
} from "./permissions.js";
import { callClock, type CallContext } from "./router.js";

const KEYWORDS = new Set(["back", "forward", "reload"]);
const BLOCKED_BY_CLIENT = "net::ERR_BLOCKED_BY_CLIENT";
// Chrome reports ERR_ABORTED for the load that a new navigation replaces. It is not our error.
const ABORTED = "net::ERR_ABORTED";
/** `networkidle`: the time with zero requests in flight after `onCompleted` (TSD-04 section 10). */
export const NETWORK_IDLE_MS = 500;

/** `approve`: the load needs an approval for this URL first (TSD-04 section 10, D-155). */
type Outcome =
  | { waited: TabsNavigateResult["waited"]; error?: string }
  | { fail: GateError }
  | { approve: string };

/** Call `history.back()` or `history.forward()` in the main frame when the entry exists (D-048). */
async function historyStep(tabId: number, direction: "back" | "forward"): Promise<boolean> {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (dir: "back" | "forward"): boolean => {
        const nav = (
          globalThis as unknown as { navigation: { canGoBack: boolean; canGoForward: boolean } }
        ).navigation;
        if (dir === "back" ? nav.canGoBack : nav.canGoForward) {
          if (dir === "back") history.back();
          else history.forward();
          return true;
        }
        return false;
      },
      args: [direction],
    });
    return injection?.result === true;
  } catch {
    return false; // A restricted page does not run the script.
  }
}

/** Run the Chrome call for `url`: a URL, or `back`, `forward`, `reload` (TSD-04 section 10). */
async function startNavigation(tabId: number, url: string): Promise<void> {
  if (url === "reload") {
    await chrome.tabs.reload(tabId);
  } else if (url === "back" || url === "forward") {
    try {
      await (url === "back" ? chrome.tabs.goBack(tabId) : chrome.tabs.goForward(tabId));
    } catch {
      // Chrome rejects the call for entries without a user gesture (D-048). Ask the page itself.
      if (!(await historyStep(tabId, url))) {
        throw new GateError("INVALID_ARGUMENT", `Cannot go ${url}: no history entry to go to.`);
      }
    }
  } else {
    await chrome.tabs.update(tabId, { url });
  }
}

/** The URL a tab shows now, or `TAB_NOT_FOUND` when the tab is gone. */
async function currentTab(tabId: number): Promise<chrome.tabs.Tab> {
  try {
    return await chrome.tabs.get(tabId);
  } catch {
    throw new GateError("TAB_NOT_FOUND", `Tab ${tabId} does not exist.`);
  }
}

function sameUrl(a: string | undefined, b: string): boolean {
  if (!a) return false;
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return a === b;
  }
}

function asGateError(err: unknown): GateError {
  if (err instanceof GateError) return err;
  return new GateError("INTERNAL", err instanceof Error ? err.message : String(err));
}

/**
 * Check a URL that a history step committed (D-050). Returns undefined when the URL passes, and
 * an `approve` outcome when its host needs an approval. A denied host sends the tab to the
 * approval prompt, which shows "Denied", so the page stops at the first point where its URL is
 * known (D-153).
 */
async function checkCommitted(tabId: number, url: string): Promise<Outcome | undefined> {
  try {
    const check = await checkUrl(url);
    return check.kind === "pass" ? undefined : { approve: check.url };
  } catch (err) {
    const failure = asGateError(err);
    if (failure.code === "DOMAIN_NOT_ALLOWED" && blockedHost(url) === undefined) {
      let host = "";
      try {
        host = new URL(url).hostname;
      } catch {
        // No host to name.
      }
      try {
        await chrome.tabs.update(tabId, { url: blockedPageUrl(host, url) });
      } catch {
        // The tab is gone. The call still fails.
      }
    }
    return { fail: failure };
  }
}

/**
 * A main-frame load that ended with ERR_BLOCKED_BY_CLIENT, for example after a redirect to a
 * blocked host (D-155). A host that needs an approval gives an `approve` outcome. A host that
 * passes was blocked by another extension: the call returns the error (D-049).
 */
async function checkBlockedLoad(url: string, error: string): Promise<Outcome> {
  try {
    const check = await checkUrl(url);
    return check.kind === "pass" ? { waited: "error", error } : { approve: check.url };
  } catch (err) {
    return { fail: asGateError(err) };
  }
}

/**
 * `tabs.navigate` (TSD-04 section 10). The gate has checked the tab. This checks the target URL,
 * then navigates and waits. A target, a reload, a history step, or a redirect to a host that
 * needs an approval waits for it, and then the tab loads that URL with the wait condition of the
 * call. The wait for the page gets only the rest of `timeoutMs`: the time since the call arrived
 * counts, except the time of the approval waits on the tab (D-051, D-152).
 * An answer does not load the tab during the call: the navigation of the call loads it.
 */
export async function tabsNavigate(
  params: TabsNavigateParams,
  context: CallContext = callClock(0, params.tabId, undefined),
): Promise<TabsNavigateResult> {
  // Keywords ignore case and surrounding spaces, so `Back` is not read as the host `back`.
  const keyword = params.url.trim().toLowerCase();
  let tabId = params.tabId;
  const releases = [holdTab(tabId)];
  try {
    let target: string;
    if (!KEYWORDS.has(keyword)) {
      const checked = await checkTargetUrl(params.url);
      if (checked.wait) await awaitApproval(tabId, checked.url, context);
      target = checked.url;
    } else if (keyword === "reload") {
      const tab = await currentTab(tabId);
      const check = await checkUrl(tab.url || tab.pendingUrl || "");
      if (check.kind === "wait") await awaitApproval(tabId, check.url, context);
      // After an approval, or on a prompt whose host passes, the tab loads the blocked URL.
      target = check.kind === "pass" ? keyword : check.url;
    } else {
      target = keyword;
    }
    for (;;) {
      const result = await navigateOnce(params, tabId, target, context);
      if (!("approve" in result)) return result;
      // A replaced tab has a new id: mark it too.
      if (result.tabId !== tabId) releases.push(holdTab(result.tabId));
      tabId = result.tabId;
      await awaitApproval(tabId, result.approve, context);
      target = result.approve;
    }
  } finally {
    for (const release of releases) release();
  }
}

/** One navigation of `tabs.navigate` to `target`: a URL or a keyword. Every exit path removes the listeners. */
async function navigateOnce(
  params: TabsNavigateParams,
  startTabId: number,
  target: string,
  context: CallContext,
): Promise<TabsNavigateResult | { approve: string; tabId: number }> {
  const isKeyword = KEYWORDS.has(target);
  const isHistory = target === "back" || target === "forward";
  let tabId = startTabId;
  // Only a replaced MCP tab joins the MCP tab set.
  const wasMcpTab = await isMcpTab(tabId);
  // Events count only after the main-frame `onCommitted` of this call. A load that started
  // before this call (for example from `tabs.create` with a `url`) can commit after the listeners
  // exist, so `onCommitted` counts only after the `onBeforeNavigate` of this call (B-027).
  let began = false;
  let committed = false;
  // `networkidle`: the wait for zero requests in flight started after `onCompleted`.
  let idleWait = false;

  const cleanups: (() => void)[] = [];
  let settle!: (outcome: Outcome) => void;
  const outcome = new Promise<Outcome>((resolve) => {
    settle = resolve;
  });
  // Every outcome that ends a wait goes through `pending`: the check of a committed URL and the
  // `addMcpTab` call of a replaced tab finish first.
  let pending: Promise<void> = Promise.resolve();
  const finish = (result: Outcome): void => {
    void pending.then(() => settle(result));
  };
  const own = (details: { tabId: number; frameId: number }): boolean =>
    details.tabId === tabId && details.frameId === 0;
  // The in-flight count needs the CDP `Network` events. Without a debugger session, the call
  // waits for `load` only (D-099).
  const waitForIdle = (): void => {
    if (idleWait) return;
    idleWait = true;
    if (!isAttached(tabId)) {
      finish({ waited: "load" });
      return;
    }
    cleanups.push(whenNetworkIdle(tabId, NETWORK_IDLE_MS, () => finish({ waited: "networkidle" })));
  };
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
    listen(chrome.webNavigation.onBeforeNavigate, (d) => {
      if (own(d)) began = true;
    });
    listen(chrome.webNavigation.onCommitted, (d) => {
      if (!own(d) || !began) return;
      committed = true;
      if (!isHistory) return;
      const tabForCheck = tabId;
      pending = pending.then(async () => {
        const failure = await checkCommitted(tabForCheck, d.url);
        if (failure) settle(failure);
      });
    });
    listen(chrome.webNavigation.onDOMContentLoaded, (d) => {
      if (own(d) && committed && params.waitUntil === "domcontentloaded") {
        finish({ waited: "domcontentloaded" });
      }
    });
    listen(chrome.webNavigation.onCompleted, (d) => {
      if (!own(d) || !committed) return;
      if (params.waitUntil === "networkidle") waitForIdle();
      else finish({ waited: "load" });
    });
    // Chrome fires no `onCommitted` for a fragment change, so these events count without it.
    // After a cross-document commit they are ignored: the new page may call `replaceState`.
    const sameDocument = (d: { tabId: number; frameId: number; url: string }): void => {
      if (!own(d) || committed) return;
      if (isHistory) {
        // A same-document step has no commit: check the final URL.
        pending = pending.then(async () => {
          const failure = await checkCommitted(tabId, d.url);
          if (failure) settle(failure);
        });
      }
      finish({ waited: "load" });
    };
    listen(chrome.webNavigation.onReferenceFragmentUpdated, sameDocument);
    listen(chrome.webNavigation.onHistoryStateUpdated, sameDocument);
    listen(chrome.webNavigation.onErrorOccurred, (d) => {
      if (!own(d) || d.error === ABORTED) return;
      if (d.error === BLOCKED_BY_CLIENT) {
        pending = pending.then(async () => settle(await checkBlockedLoad(d.url, d.error)));
        return;
      }
      finish({ waited: "error", error: d.error });
    });
    listen(chrome.webNavigation.onTabReplaced, (d) => {
      if (d.replacedTabId !== tabId) return;
      tabId = d.tabId;
      committed = true;
      const newId = d.tabId;
      pending = pending.then(async () => {
        try {
          if (wasMcpTab) await addMcpTab(newId);
          // A prerendered page is usually loaded already: no later event arrives.
          if ((await chrome.tabs.get(newId)).status === "complete") settle({ waited: "load" });
        } catch (err) {
          settle({
            fail: new GateError("INTERNAL", err instanceof Error ? err.message : String(err)),
          });
        }
      });
    });
    listen(chrome.tabs.onRemoved, (removedId) => {
      if (removedId === tabId) {
        settle({ fail: new GateError("TAB_NOT_FOUND", `Tab ${removedId} was closed.`) });
      }
    });
    // A session that ends during the idle wait gives no more `Network` events (D-099).
    cleanups.push(
      onDetached((detachedId) => {
        if (detachedId === tabId && idleWait) finish({ waited: "load" });
      }),
    );

    const waitMs = Math.max(0, params.timeoutMs - context.elapsedMs());
    const timer = setTimeout(() => finish({ waited: "timeout" }), waitMs);
    cleanups.push(() => clearTimeout(timer));

    // A timed-out `javascript_tool` call can block the renderer, and then no load finishes.
    await Promise.race([crashIfStuck(tabId), outcome]);
    // The tab may already load `target` (for example from `tabs.create` with a `url`). Chrome
    // rejects a second `tabs.update` to the pending URL with "Navigation rejected." (B-027).
    // Then the load in flight is this call's load: wait for it.
    const pendingFor = async (): Promise<boolean> =>
      !isKeyword && sameUrl((await currentTab(tabId)).pendingUrl, target);
    if (await pendingFor()) {
      began = true;
    } else {
      try {
        await startNavigation(tabId, target);
      } catch (err) {
        if (!(err instanceof Error) || !/Navigation rejected/.test(err.message)) throw err;
        if (!(await pendingFor())) throw err;
        began = true;
      }
    }
    const result = await outcome;
    if ("fail" in result) throw result.fail;
    if ("approve" in result) return { approve: result.approve, tabId };

    const tab = await currentTab(tabId);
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
