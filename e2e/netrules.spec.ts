import type { Page } from "@playwright/test";
import { expect, test, type Harness } from "./harness.js";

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

/** Wait until the block rule lists `tabId`. The rules update after the tab is created. */
async function waitForRules(harness: Harness, tabId: number): Promise<void> {
  await expect
    .poll(() =>
      harness.worker.evaluate(
        async (id) =>
          (await chrome.declarativeNetRequest.getSessionRules()).some((r) =>
            (r.condition.tabIds ?? []).includes(id),
          ),
        tabId,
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

test("EX-11: a popup that starts on a blocked host ends on the block page", async ({ harness }) => {
  const { page } = await openMcpTab(harness, harness.fixtureUrl("window-open-blocked.html"));
  const blockPage = (): Promise<{ popup: boolean } | undefined> =>
    harness.worker.evaluate(async () => {
      const prefix = chrome.runtime.getURL("blocked.html?host=blocked.test");
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((t) => (t.url ?? "").startsWith(prefix));
      if (!tab) return undefined;
      const stored = await chrome.storage.session.get("popupTabIds");
      const ids = (stored["popupTabIds"] as number[] | undefined) ?? [];
      return { popup: ids.includes(tab.id as number) };
    });
  await page.click("#open");
  await expect.poll(blockPage, { timeout: 1000 }).toMatchObject({ popup: true });
});

test("EX-20: an allowed page still loads a cross-origin iframe from a blocked host", async ({
  harness,
}) => {
  const { tabId, page } = await openMcpTab(harness, harness.fixtureUrl("iframe-blocked.html"));
  // The rules cover the tab now. A reload loads the page and the iframe under the rules.
  await waitForRules(harness, tabId);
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
  await waitForRules(harness, tabId);
  const navigate = (url: string): Promise<unknown> =>
    harness.worker.evaluate((args) => chrome.tabs.update(args.tabId, { url: args.url }), {
      tabId,
      url,
    });

  await navigate(harness.fixtureUrl("page2.html", "blocked.test"));
  await expect.poll(() => page.url()).not.toBe(indexUrl);
  expect(await page.title()).not.toBe("Fixture Page 2");
  expect(await page.locator("h1").allTextContents()).not.toContain("Fixture Page 2");

  // Approve the host: the settings change replaces the rules, then the load works.
  await harness.worker.evaluate(async () => {
    const stored = await chrome.storage.local.get("settings");
    const settings = stored["settings"] as { allowlist?: string[] };
    await chrome.storage.local.set({
      settings: {
        ...settings,
        allowlist: [...(settings.allowlist ?? ["localhost", "127.0.0.1"]), "allowed.test"],
      },
    });
  });
  await expect
    .poll(() =>
      harness.worker.evaluate(async () =>
        (await chrome.declarativeNetRequest.getSessionRules()).some((r) =>
          (r.condition.regexFilter ?? "").includes("allowed\\.test"),
        ),
      ),
    )
    .toBe(true);
  const allowedUrl = harness.fixtureUrl("page2.html", "allowed.test");
  await navigate(allowedUrl);
  await expect.poll(() => page.url()).toBe(allowedUrl);
});
