import { expect, test } from "./harness.js";

test("harness: the bridge connects and a tool opens a fixture page", async ({ harness }) => {
  const url = harness.fixtureUrl("index.html");
  const created = await harness.callTool("tabs_create_mcp", { url });
  expect(created.isError, created.text).toBe(false);
  const tabId = Number(/^Created tabId (\d+)/.exec(created.text)?.[1]);
  expect(tabId).toBeGreaterThan(0);
  await expect
    .poll(() =>
      harness.worker.evaluate(async (id) => {
        const tab = await chrome.tabs.get(id);
        return { url: tab.url, title: tab.title };
      }, tabId),
    )
    .toEqual({ url, title: "Fixture Index" });
});

test("harness: a *.test host reaches the fixture server", async ({ harness }) => {
  const page = await harness.context.newPage();
  await page.goto(harness.fixtureUrl("page2.html", "blocked.test"));
  expect(page.url()).toBe(`http://blocked.test:${harness.fixturePort}/page2.html`);
  expect(await page.title()).toBe("Fixture Page 2");
});

test("harness: /redirect answers 302", async ({ harness }) => {
  const page = await harness.context.newPage();
  const target = harness.fixtureUrl("page2.html");
  await page.goto(harness.fixtureUrl(`redirect?to=${encodeURIComponent(target)}`));
  expect(page.url()).toBe(target);
});
