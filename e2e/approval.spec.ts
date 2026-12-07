import { answer, approvalState, newTab, promptPage, promptPages, track } from "./approval.js";
import {
  envWithoutServerSettings,
  expect,
  refOf,
  startServer,
  test,
  type McpServer,
} from "./harness.js";

// TSD-04 section 13, AP-1 to AP-11. PL-1 in plan.spec.ts covers AP-12. The tests click the
// buttons of the approval prompt through Playwright, as the user does. BP-21 (TSD-01 section 9.1)
// has one E2E case for the first progress message.

const HOST = "blocked.test";
const DEFAULT_ALLOWLIST = undefined; // The harness stores no allowlist: the defaults apply.

test("AP-1: Allow Once: navigate returns the page, and the allowlist does not change", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  const url = harness.fixtureUrl("index.html", HOST);
  const call = track(harness.callTool("navigate", { tabId, url }));
  const prompt = await promptPage(harness, HOST);
  await expect(prompt.locator("#url")).toHaveText(url);
  expect(call.settled()).toBe(false);
  await answer(harness, HOST, "Allow Once");
  const result = await call.result;
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toContain(`Navigated to ${url} "Fixture Index"`);
  expect(await approvalState(harness)).toMatchObject({
    allowlist: DEFAULT_ALLOWLIST,
    allowOnce: [HOST],
  });
});

test("AP-2: Allow Always: navigate returns the page, and the allowlist contains the host", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  const url = harness.fixtureUrl("index.html", HOST);
  const call = track(harness.callTool("navigate", { tabId, url }));
  await answer(harness, HOST, "Allow Always");
  const result = await call.result;
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toContain(`Navigated to ${url}`);
  expect((await approvalState(harness)).allowlist).toContain(HOST);
});

test("AP-3: Deny: navigate fails with DOMAIN_NOT_ALLOWED, and the tab shows Denied", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  const call = track(
    harness.callTool("navigate", { tabId, url: harness.fixtureUrl("index.html", HOST) }),
  );
  await answer(harness, HOST, "Deny");
  const result = await call.result;
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(
    /^DOMAIN_NOT_ALLOWED: The user denied blocked\.test in the approval prompt\./,
  );
  const prompt = await promptPage(harness, HOST);
  await expect(prompt.locator("#denied")).toBeVisible();
  await expect(prompt.getByRole("button")).toHaveCount(0);
});

test("AP-4: a call waits for longer than its timeout, then Allow Once returns the page", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  const url = harness.fixtureUrl("index.html", HOST);
  // timeoutMs 1000 gives a bridge timeout of 3 s (TSD-01 section 5.2).
  const call = track(harness.callTool("navigate", { tabId, url, timeoutMs: 1000 }));
  const prompt = await promptPage(harness, HOST);
  await prompt.waitForTimeout(5000);
  expect(call.settled()).toBe(false);
  await answer(harness, HOST, "Allow Once");
  const result = await call.result;
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toContain(`Navigated to ${url}`);
});

test("AP-5: a cancel stops the wait; the prompt stays; after Allow Once a new call opens no prompt", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  const url = harness.fixtureUrl("index.html", HOST);
  const controller = new AbortController();
  const call = harness.callTool("navigate", { tabId, url }, { signal: controller.signal });
  const cancelled = call.then(
    () => "resolved",
    () => "rejected",
  );
  await promptPage(harness, HOST);
  controller.abort();
  expect(await cancelled).toBe("rejected");
  // A round trip to the extension: the cancel has arrived. The prompt stays open.
  expect((await harness.callTool("tabs_context_mcp")).isError).toBe(false);
  expect(promptPages(harness, HOST)).toHaveLength(1);

  await answer(harness, HOST, "Allow Once");
  // The prompt had no waiting call: it loads its blocked URL (D-156).
  await expect.poll(() => promptPages(harness, HOST)).toHaveLength(0);
  const again = await harness.callTool("navigate", {
    tabId,
    url: harness.fixtureUrl("page2.html", HOST),
  });
  expect(again.isError, again.text).toBe(false);
  expect(again.text).toContain('"Fixture Page 2"');
  expect(promptPages(harness, HOST)).toHaveLength(0);
});

test("AP-6: the tab closes while a call waits: TAB_NOT_FOUND", async ({ harness }) => {
  const tabId = await newTab(harness.callTool);
  const call = track(
    harness.callTool("navigate", { tabId, url: harness.fixtureUrl("index.html", HOST) }),
  );
  await promptPage(harness, HOST);
  await harness.worker.evaluate((id) => chrome.tabs.remove(id), tabId);
  const result = await call.result;
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/^TAB_NOT_FOUND:/);
});

test("AP-7: after Deny, a second navigate fails at once and opens no prompt", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  const first = track(
    harness.callTool("navigate", { tabId, url: harness.fixtureUrl("index.html", HOST) }),
  );
  await answer(harness, HOST, "Deny");
  expect((await first.result).text).toMatch(/^DOMAIN_NOT_ALLOWED:/);

  const other = await newTab(harness.callTool);
  const second = await harness.callTool("navigate", {
    tabId: other,
    url: harness.fixtureUrl("page2.html", HOST),
  });
  expect(second.isError).toBe(true);
  expect(second.text).toMatch(/^DOMAIN_NOT_ALLOWED: The user denied blocked\.test/);
  expect(promptPages(harness, HOST)).toHaveLength(1);
  expect(await harness.worker.evaluate((id) => chrome.tabs.get(id).then((t) => t.url), other)).toBe(
    "about:blank",
  );
});

test("AP-8: Allow Once, then a server with a different session ID shows a new prompt", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  const first = track(
    harness.callTool("navigate", { tabId, url: harness.fixtureUrl("index.html", HOST) }),
  );
  await answer(harness, HOST, "Allow Once");
  expect((await first.result).isError).toBe(false);

  let serverB: McpServer | undefined;
  try {
    serverB = await startServer(
      {
        ...envWithoutServerSettings(),
        LOCAL_CHROME_MCP_DATA_DIR: harness.dataDir,
        LOCAL_CHROME_MCP_PORT: String(harness.bridgePort),
      },
      harness.dataDir,
    );
    // The first tool call takes the bridge over (D-008). The new hello has a new session ID.
    const other = await newTab(serverB.callTool);
    const url = harness.fixtureUrl("page2.html", HOST);
    const second = track(serverB.callTool("navigate", { tabId: other, url }));
    await promptPage(harness, HOST);
    expect(second.settled()).toBe(false);
    expect((await approvalState(harness)).allowOnce).toEqual([]);
    await answer(harness, HOST, "Allow Once");
    expect((await second.result).text).toContain(`Navigated to ${url}`);
  } finally {
    await serverB?.close();
  }
});

test("AP-9: a link click to a blocked host, then read_page waits; Allow Once returns the page", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  await harness.callTool("navigate", { tabId, url: harness.fixtureUrl("link-blocked.html") });
  const page = await harness.callTool("read_page", { tabId });
  const ref = refOf(page.text, /link "Blocked host"/);
  const clicked = await harness.callTool("computer", { tabId, action: "left_click", ref });
  expect(clicked.isError, clicked.text).toBe(false);
  await promptPage(harness, HOST);
  const read = track(harness.callTool("read_page", { tabId }));
  expect((await harness.callTool("tabs_context_mcp")).isError).toBe(false);
  expect(read.settled()).toBe(false);
  await answer(harness, HOST, "Allow Once");
  const result = await read.result;
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toContain("Fixture Index");
});

test("AP-10: two parallel calls for one host in two tabs: one prompt, one answer completes both", async ({
  harness,
}) => {
  const tabA = await newTab(harness.callTool);
  const tabB = await newTab(harness.callTool);
  const urlA = harness.fixtureUrl("index.html", HOST);
  const urlB = harness.fixtureUrl("page2.html", HOST);
  const a = track(harness.callTool("navigate", { tabId: tabA, url: urlA }));
  const b = track(harness.callTool("navigate", { tabId: tabB, url: urlB }));
  await promptPage(harness, HOST);
  // A round trip to the extension: both calls have started their waits.
  expect((await harness.callTool("tabs_context_mcp")).isError).toBe(false);
  expect(promptPages(harness, HOST)).toHaveLength(1);
  await answer(harness, HOST, "Allow Once");
  expect((await a.result).text).toContain(`Navigated to ${urlA}`);
  expect((await b.result).text).toContain(`Navigated to ${urlB}`);
});

test("AP-11: a computer click on a prompt button does not run and approves no host", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  const first = track(
    harness.callTool("navigate", { tabId, url: harness.fixtureUrl("index.html", HOST) }),
  );
  const prompt = await promptPage(harness, HOST);
  const box = await prompt.getByRole("button", { name: "Allow Once" }).boundingBox();
  expect(box).not.toBeNull();
  // The gate checks the blocked host of the prompt: the click waits, and does not run.
  const click = track(
    harness.callTool("computer", {
      tabId,
      action: "left_click",
      coordinate: [Math.round(box!.x + box!.width / 2), Math.round(box!.y + box!.height / 2)],
    }),
  );
  expect((await harness.callTool("tabs_context_mcp")).isError).toBe(false);
  expect(click.settled()).toBe(false);
  expect(await approvalState(harness)).toEqual({
    allowlist: DEFAULT_ALLOWLIST,
    allowOnce: [],
    denied: [],
  });
  await answer(harness, HOST, "Deny");
  expect((await click.result).text).toMatch(/^DOMAIN_NOT_ALLOWED:/);
  expect((await first.result).text).toMatch(/^DOMAIN_NOT_ALLOWED:/);
  expect(await approvalState(harness)).toEqual({
    allowlist: DEFAULT_ALLOWLIST,
    allowOnce: [],
    denied: [HOST],
  });
});

test("BP-21: a call that waits for an approval gets a progress message with the host", async ({
  harness,
}) => {
  const tabId = await newTab(harness.callTool);
  const url = harness.fixtureUrl("index.html", HOST);
  const progress: { progress: number; message?: string }[] = [];
  const call = track(
    harness.callTool("navigate", { tabId, url }, { onprogress: (p) => progress.push(p) }),
  );
  await expect.poll(() => progress.length, { message: "no progress message" }).toBe(1);
  expect(progress[0]).toMatchObject({
    progress: 1,
    message: `Waiting for the user to answer the approval prompt for ${HOST} in Chrome.`,
  });
  expect(call.settled()).toBe(false);
  await answer(harness, HOST, "Allow Once");
  const result = await call.result;
  expect(result.isError, result.text).toBe(false);
  expect(progress).toHaveLength(1);
});
