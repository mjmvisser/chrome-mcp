import type { Page } from "@playwright/test";
import { answer, track } from "./approval.js";
import { expect, refOf, test, type Harness } from "./harness.js";

/** Open `url` in the agent window with `tabs_create_mcp`. Returns the tab id and the page. */
async function openMcpTab(harness: Harness, url: string): Promise<{ tabId: number; page: Page }> {
  const result = await harness.callTool("tabs_create_mcp", { url });
  expect(result.isError, result.text).toBe(false);
  const tabId = Number(/Created tabId (\d+)/.exec(result.text)?.[1]);
  let found: Page | undefined;
  await expect
    .poll(() => {
      found = harness.context.pages().find((p) => p.url() === url);
      return found !== undefined;
    })
    .toBe(true);
  return { tabId, page: found as Page };
}

/** Read the session rules once: the block rule must list `tabId` when `tabs_create_mcp` returns. */
async function expectRulesCover(harness: Harness, tabId: number): Promise<void> {
  const covered = await harness.worker.evaluate(
    async (id) =>
      (await chrome.declarativeNetRequest.getSessionRules()).some(
        (r) => r.action.type === "block" && (r.condition.tabIds ?? []).includes(id),
      ),
    tabId,
  );
  expect(covered).toBe(true);
}

/** Record main-frame errors and commits in the worker, before the page under test loads. */
async function recordNavigation(harness: Harness): Promise<void> {
  await harness.worker.evaluate(() => {
    const record = globalThis as unknown as {
      navErrors: { tabId: number; url: string; error: string }[];
      navCommits: { tabId: number; url: string }[];
    };
    record.navErrors = [];
    record.navCommits = [];
    chrome.webNavigation.onErrorOccurred.addListener((d) => {
      if (d.frameId === 0) record.navErrors.push({ tabId: d.tabId, url: d.url, error: d.error });
    });
    chrome.webNavigation.onCommitted.addListener((d) => {
      if (d.frameId === 0) record.navCommits.push({ tabId: d.tabId, url: d.url });
    });
  });
}

function navigationRecord(harness: Harness): Promise<{
  errors: { tabId: number; url: string; error: string }[];
  commits: { tabId: number; url: string }[];
}> {
  return harness.worker.evaluate(() => {
    const record = globalThis as unknown as {
      navErrors: { tabId: number; url: string; error: string }[];
      navCommits: { tabId: number; url: string }[];
    };
    return { errors: record.navErrors, commits: record.navCommits };
  });
}

/** Add `host` to the allowlist, as the popup does. */
async function approveHost(harness: Harness, host: string): Promise<void> {
  await harness.worker.evaluate(async (approved) => {
    const stored = await chrome.storage.local.get("settings");
    const settings = stored["settings"] as { allowlist?: string[] };
    await chrome.storage.local.set({
      settings: {
        ...settings,
        allowlist: [...(settings.allowlist ?? ["localhost", "127.0.0.1"]), approved],
      },
    });
  }, host);
  const pattern = host.replaceAll(".", "\\.");
  await expect
    .poll(() =>
      harness.worker.evaluate(
        async (p) =>
          (await chrome.declarativeNetRequest.getSessionRules()).some((r) =>
            (r.condition.regexFilter ?? "").includes(p),
          ),
        pattern,
      ),
    )
    .toBe(true);
}

test("EX-11: a popup opened by an MCP tab is an MCP tab", async ({ harness }) => {
  const { page } = await openMcpTab(harness, harness.fixtureUrl("window-open.html"));
  const popupPromise = harness.context.waitForEvent("page");
  await page.click("#open");
  const popup = await popupPromise;
  await popup.waitForLoadState();
  const popupUrl = harness.fixtureUrl("page2.html");
  await expect
    .poll(() =>
      harness.worker.evaluate(async (url) => {
        const tabs = await chrome.tabs.query({ url });
        const stored = await chrome.storage.session.get("popupTabIds");
        const ids = (stored["popupTabIds"] as number[] | undefined) ?? [];
        return tabs.length > 0 && tabs.every((tab) => ids.includes(tab.id as number));
      }, popupUrl),
    )
    .toBe(true);
});

test("EX-11: a popup that starts on a blocked host ends on the approval prompt; a gated call waits", async ({
  harness,
}) => {
  const { page } = await openMcpTab(harness, harness.fixtureUrl("window-open-blocked.html"));
  const blockPage = (): Promise<{ popup: boolean; tabId: number } | undefined> =>
    harness.worker.evaluate(async () => {
      const prefix = chrome.runtime.getURL("blocked.html?host=blocked.test");
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((t) => (t.url ?? "").startsWith(prefix));
      if (!tab) return undefined;
      const stored = await chrome.storage.session.get("popupTabIds");
      const ids = (stored["popupTabIds"] as number[] | undefined) ?? [];
      return { popup: ids.includes(tab.id as number), tabId: tab.id as number };
    });
  await page.click("#open");
  await expect.poll(blockPage, { timeout: 1000 }).toMatchObject({ popup: true });
  const popupTabId = (await blockPage())?.tabId as number;

  // A gated call on the approval prompt waits for the blocked host (D-050, D-148). A popup
  // change of the allowlist that matches the host stops the wait like Allow Always (D-156).
  const call = track(harness.callTool("get_page_text", { tabId: popupTabId }));
  expect((await harness.callTool("tabs_context_mcp")).isError).toBe(false);
  expect(call.settled()).toBe(false);
  await approveHost(harness, "blocked.test");
  const result = await call.result;
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toContain("Fixture Index");
});

test("EX-10: tabs_create_mcp on a redirect to a blocked host never loads the blocked page; the next call waits for an approval", async ({
  harness,
}) => {
  await recordNavigation(harness);
  const blockedUrl = harness.fixtureUrl("page2.html", "blocked.test");
  const url = harness.fixtureUrl(`redirect?to=${encodeURIComponent(blockedUrl)}`);
  const result = await harness.callTool("tabs_create_mcp", { url });
  expect(result.isError, result.text).toBe(false);
  const tabId = Number(/Created tabId (\d+)/.exec(result.text)?.[1]);
  await expectRulesCover(harness, tabId);
  await expect
    .poll(async () => (await navigationRecord(harness)).errors.map((e) => e.tabId))
    .toContain(tabId);
  const record = await navigationRecord(harness);
  expect(record.errors.find((e) => e.tabId === tabId)).toMatchObject({
    url: blockedUrl,
    error: "net::ERR_BLOCKED_BY_CLIENT",
  });
  expect(record.commits.filter((c) => c.url.startsWith("http://blocked.test"))).toEqual([]);
  // D-052: the tab ends on the block page.
  await expect
    .poll(() => harness.worker.evaluate((id) => chrome.tabs.get(id).then((t) => t.url), tabId))
    .toContain("blocked.html?host=blocked.test");
  const next = track(harness.callTool("get_page_text", { tabId }));
  await answer(harness, "blocked.test", "Allow Once");
  const loaded = await next.result;
  expect(loaded.isError, loaded.text).toBe(false);
  expect(loaded.text).toContain("Fixture Page 2");
});

test("EX-20: an allowed page still loads a cross-origin iframe from a blocked host", async ({
  harness,
}) => {
  const { tabId, page } = await openMcpTab(harness, harness.fixtureUrl("iframe-blocked.html"));
  // The rules cover the tab now. A reload loads the page and the iframe under the rules.
  await expectRulesCover(harness, tabId);
  await page.reload();
  const frameUrl = harness.fixtureUrl("index.html", "blocked.test");
  await expect.poll(() => page.frames().some((f) => f.url() === frameUrl)).toBe(true);
  const frame = page.frames().find((f) => f.url() === frameUrl);
  expect(await frame?.title()).toBe("Fixture Index");
});

test("a main-frame load of a blocked host in an MCP tab is blocked, an allowed host loads", async ({
  harness,
}) => {
  const indexUrl = harness.fixtureUrl("index.html");
  const { tabId, page } = await openMcpTab(harness, indexUrl);
  await expectRulesCover(harness, tabId);
  await recordNavigation(harness);
  const navigate = (url: string): Promise<unknown> =>
    harness.worker.evaluate((args) => chrome.tabs.update(args.tabId, { url: args.url }), {
      tabId,
      url,
    });

  const blockedUrl = harness.fixtureUrl("page2.html", "blocked.test");
  await navigate(blockedUrl);
  // The network rule blocked the load: the worker saw the error for this tab.
  await expect
    .poll(async () => (await navigationRecord(harness)).errors)
    .toContainEqual({ tabId, url: blockedUrl, error: "net::ERR_BLOCKED_BY_CLIENT" });
  // D-052: the tab ends on the block page, which settles before the page is read.
  await expect
    .poll(() => harness.worker.evaluate((id) => chrome.tabs.get(id).then((t) => t.url), tabId))
    .toContain("blocked.html?host=blocked.test");
  await expect.poll(() => page.url()).toContain("blocked.html?host=blocked.test");
  expect(await page.title()).not.toBe("Fixture Page 2");
  expect(await page.locator("h1").allTextContents()).not.toContain("Fixture Page 2");

  // Approve the host: the settings change replaces the rules, then the load works.
  await approveHost(harness, "allowed.test");
  const allowedUrl = harness.fixtureUrl("page2.html", "allowed.test");
  await navigate(allowedUrl);
  await expect.poll(() => page.title()).toBe("Fixture Page 2");
});

test("EX-10: a click on a link to a blocked host leaves the tab on the approval prompt; the next call waits for an approval", async ({
  harness,
}) => {
  const { tabId } = await openMcpTab(harness, harness.fixtureUrl("link-blocked.html"));
  await expectRulesCover(harness, tabId);
  const page = await harness.callTool("read_page", { tabId });
  const ref = refOf(page.text, /link "Blocked host"/);
  const clicked = await harness.callTool("computer", { tabId, action: "left_click", ref });
  expect(clicked.isError, clicked.text).toBe(false);
  await expect
    .poll(() => harness.worker.evaluate((id) => chrome.tabs.get(id).then((t) => t.url), tabId))
    .toContain("blocked.html?host=blocked.test");
  const next = track(harness.callTool("get_page_text", { tabId }));
  await answer(harness, "blocked.test", "Allow Once");
  const result = await next.result;
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toContain("Fixture Index");
});

test("EX-10: javascript_tool setting location to a blocked host leaves the tab on the approval prompt; after Deny the next call gives DOMAIN_NOT_ALLOWED", async ({
  harness,
}) => {
  const { tabId } = await openMcpTab(harness, harness.fixtureUrl("page2.html"));
  await expectRulesCover(harness, tabId);
  const target = harness.fixtureUrl("index.html", "blocked.test");
  const evaluated = await harness.callTool("javascript_tool", {
    tabId,
    code: `location.href = ${JSON.stringify(target)}`,
  });
  expect(evaluated.isError, evaluated.text).toBe(false);
  await expect
    .poll(() => harness.worker.evaluate((id) => chrome.tabs.get(id).then((t) => t.url), tabId))
    .toContain("blocked.html?host=blocked.test");
  const next = track(harness.callTool("javascript_tool", { tabId, code: "document.title" }));
  await answer(harness, "blocked.test", "Deny");
  const result = await next.result;
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/^DOMAIN_NOT_ALLOWED:.*blocked\.test/);
});
