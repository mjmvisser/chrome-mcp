import { answer, promptPage, track } from "./approval.js";
import { expect, test, type Harness } from "./harness.js";

/** Open an MCP tab on about:blank and return its id. */
async function newTab(harness: Harness): Promise<number> {
  const created = await harness.callTool("tabs_create_mcp", { url: "about:blank" });
  const match = /^Created tabId (\d+) /.exec(created.text);
  expect(match, created.text).not.toBeNull();
  return Number(match?.[1]);
}

async function patchSettings(harness: Harness, patch: Record<string, unknown>): Promise<void> {
  await harness.worker.evaluate(async (p) => {
    const stored = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({ settings: { ...(stored.settings as object), ...p } });
  }, patch);
}

const tabUrl = (harness: Harness, tabId: number): Promise<string> =>
  harness.worker.evaluate(async (id) => (await chrome.tabs.get(id)).url ?? "", tabId);

test("NV-1: navigate with domcontentloaded and load gives the final URL and title", async ({
  harness,
}) => {
  const tabId = await newTab(harness);
  const first = harness.fixtureUrl("index.html");
  const loaded = await harness.callTool("navigate", { tabId, url: first, waitUntil: "load" });
  expect(loaded.isError, loaded.text).toBe(false);
  expect(loaded.text).toMatch(
    new RegExp(`^Navigated to ${first} "Fixture Index" \\(load, \\d+ ms\\)$`),
  );

  const second = harness.fixtureUrl("page2.html");
  const dcl = await harness.callTool("navigate", {
    tabId,
    url: second,
    waitUntil: "domcontentloaded",
  });
  expect(dcl.isError, dcl.text).toBe(false);
  expect(dcl.text).toMatch(
    new RegExp(`^Navigated to ${second} "Fixture Page 2" \\(domcontentloaded, \\d+ ms\\)$`),
  );
});

test("NV-2: back, forward, reload; back with no history gives INVALID_ARGUMENT", async ({
  harness,
}) => {
  const tabId = await newTab(harness);
  const noHistory = await harness.callTool("navigate", { tabId, url: "back" });
  expect(noHistory.isError).toBe(true);
  expect(noHistory.text).toMatch(/^INVALID_ARGUMENT:/);

  const a = harness.fixtureUrl("index.html");
  const b = harness.fixtureUrl("page2.html");
  // No click on the page: Chrome skips entries without a user gesture, so goBack can reject.
  // The history fallback (D-048) covers that case.
  await harness.callTool("navigate", { tabId, url: a });
  await harness.callTool("navigate", { tabId, url: b });

  const back = await harness.callTool("navigate", { tabId, url: "back" });
  expect(back.isError, back.text).toBe(false);
  expect(back.text).toContain(`Navigated to ${a} "Fixture Index"`);
  const forward = await harness.callTool("navigate", { tabId, url: "forward" });
  expect(forward.isError, forward.text).toBe(false);
  expect(forward.text).toContain(`Navigated to ${b} "Fixture Page 2"`);
  const reload = await harness.callTool("navigate", { tabId, url: "reload" });
  expect(reload.isError, reload.text).toBe(false);
  expect(reload.text).toMatch(/\(load, \d+ ms\)$/);

  const noForward = await harness.callTool("navigate", { tabId, url: "forward" });
  expect(noForward.isError).toBe(true);
  expect(noForward.text).toMatch(/^INVALID_ARGUMENT:/);
});

test("NV-3: a hash change completes without a full load", async ({ harness }) => {
  const tabId = await newTab(harness);
  const page = harness.fixtureUrl("hash.html");
  await harness.callTool("navigate", { tabId, url: page });
  const mark = (): Promise<unknown> =>
    harness.worker.evaluate(async (id) => {
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: id },
        func: () => (globalThis as unknown as { __mark?: string }).__mark,
      });
      return r?.result;
    }, tabId);
  await harness.worker.evaluate(async (id) => {
    await chrome.scripting.executeScript({
      target: { tabId: id },
      func: () => {
        (globalThis as unknown as { __mark: string }).__mark = "same-document";
      },
    });
  }, tabId);

  const result = await harness.callTool("navigate", { tabId, url: `${page}#section` });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toContain(`Navigated to ${page}#section "Hash Navigation"`);
  expect(await mark()).toBe("same-document");
});

test("NV-3: a page that calls replaceState while it loads still waits for load", async ({
  harness,
}) => {
  const tabId = await newTab(harness);
  const page = harness.fixtureUrl("replace-state.html");
  const result = await harness.callTool("navigate", { tabId, url: page, waitUntil: "load" });
  expect(result.isError, result.text).toBe(false);
  // The `load` handler sets this title. An early return would show the first title.
  expect(result.text).toContain(`"Loaded"`);
  expect(result.text).toContain("(load,");
});

test("NV-7: navigate to the URL the tab already shows loads the page", async ({ harness }) => {
  const url = harness.fixtureUrl("index.html");
  const created = await harness.callTool("tabs_create_mcp", { url });
  const match = /^Created tabId (\d+) /.exec(created.text);
  expect(match, created.text).not.toBeNull();
  const tabId = Number(match?.[1]);
  const again = await harness.callTool("navigate", { tabId, url });
  expect(again.isError, again.text).toBe(false);
  expect(again.text).toContain(`Navigated to ${url} "Fixture Index"`);
  const twice = await harness.callTool("navigate", { tabId, url });
  expect(twice.isError, twice.text).toBe(false);
});

test("NV-4: javascript: and data: URLs give INVALID_ARGUMENT", async ({ harness }) => {
  const tabId = await newTab(harness);
  for (const url of ["javascript:alert(1)", "data:text/html,<h1>x</h1>"]) {
    const result = await harness.callTool("navigate", { tabId, url });
    expect(result.isError, url).toBe(true);
    expect(result.text, url).toMatch(/^INVALID_ARGUMENT:/);
  }
  expect(await tabUrl(harness, tabId)).toBe("about:blank");
});

test("EX-5: a tool on a tab outside the MCP tabs gives TAB_NOT_IN_GROUP", async ({ harness }) => {
  await harness.callTool("tabs_context_mcp", { createIfEmpty: true });
  const userTabId = await harness.worker.evaluate(async () => {
    const group = (await chrome.storage.session.get("groupId")).groupId as number;
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.groupId !== group)?.id as number;
  });
  const result = await harness.callTool("navigate", {
    tabId: userTabId,
    url: harness.fixtureUrl("index.html"),
  });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/^TAB_NOT_IN_GROUP:/);
});

test("EX-6: allowlist mode: navigate to blocked.test sends the tab to the approval prompt and waits", async ({
  harness,
}) => {
  const tabId = await newTab(harness);
  const target = harness.fixtureUrl("index.html", "blocked.test");
  const call = track(harness.callTool("navigate", { tabId, url: target }));
  await promptPage(harness, "blocked.test");
  expect(await tabUrl(harness, tabId)).toContain(
    `blocked.html?host=blocked.test&url=${encodeURIComponent(target)}`,
  );
  expect(call.settled()).toBe(false);
  await answer(harness, "blocked.test", "Deny");
  const result = await call.result;
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/^DOMAIN_NOT_ALLOWED:.*blocked\.test/);
});

test("D-047: a tab on a page that is no longer allowed can navigate to an allowed URL", async ({
  harness,
}) => {
  const tabId = await newTab(harness);
  const first = harness.fixtureUrl("index.html");
  expect((await harness.callTool("navigate", { tabId, url: first })).isError).toBe(false);

  // The tab stays on localhost. Only 127.0.0.1 is allowed now.
  await patchSettings(harness, { allowlist: ["127.0.0.1"] });
  const second = harness.fixtureUrl("page2.html", "127.0.0.1");
  const result = await harness.callTool("navigate", { tabId, url: second });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toContain(`Navigated to ${second} "Fixture Page 2"`);

  // A target on localhost now needs an approval. After Deny, the call fails.
  const blocked = track(
    harness.callTool("navigate", { tabId, url: harness.fixtureUrl("index.html") }),
  );
  await answer(harness, "localhost", "Deny");
  const denied = await blocked.result;
  expect(denied.isError).toBe(true);
  expect(denied.text).toMatch(/^DOMAIN_NOT_ALLOWED:/);
});

test("EX-6, D-155: a redirect to a host that is not allowed waits; after Allow Once navigate returns that page", async ({
  harness,
}) => {
  const tabId = await newTab(harness);
  const blocked = harness.fixtureUrl("index.html", "blocked.test");
  // localhost is allowed. The network rule stops the redirect target (ERR_BLOCKED_BY_CLIENT).
  const target = harness.fixtureUrl(`redirect?to=${encodeURIComponent(blocked)}`);
  const call = track(harness.callTool("navigate", { tabId, url: target }));
  await answer(harness, "blocked.test", "Allow Once");
  const result = await call.result;
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toContain(`Navigated to ${blocked} "Fixture Index"`);
});

test("D-050: reload on a page whose host is no longer allowed waits; after Deny, DOMAIN_NOT_ALLOWED", async ({
  harness,
}) => {
  const tabId = await newTab(harness);
  const page = harness.fixtureUrl("index.html");
  expect((await harness.callTool("navigate", { tabId, url: page })).isError).toBe(false);

  // The tab stays on localhost. Only 127.0.0.1 is allowed now.
  await patchSettings(harness, { allowlist: ["127.0.0.1"] });
  const call = track(harness.callTool("navigate", { tabId, url: "reload" }));
  await answer(harness, "localhost", "Deny");
  const result = await call.result;
  expect(result.isError, result.text).toBe(true);
  expect(result.text).toMatch(/^DOMAIN_NOT_ALLOWED:.*localhost/);
});

test("D-050: back to a page whose host is no longer allowed waits; after Deny, DOMAIN_NOT_ALLOWED", async ({
  harness,
}) => {
  const tabId = await newTab(harness);
  const first = harness.fixtureUrl("index.html");
  const second = harness.fixtureUrl("page2.html");
  await harness.callTool("navigate", { tabId, url: first });
  expect((await harness.callTool("navigate", { tabId, url: second })).isError).toBe(false);

  // Both pages are on localhost, so the history fallback (D-048) can step back. The first page
  // may come from the back-forward cache: no request, so no network rule.
  await patchSettings(harness, { allowlist: ["127.0.0.1"] });
  const call = track(harness.callTool("navigate", { tabId, url: "back" }));
  await answer(harness, "localhost", "Deny");
  const result = await call.result;
  expect(result.isError, result.text).toBe(true);
  expect(result.text).toMatch(/^DOMAIN_NOT_ALLOWED:.*localhost/);
  expect(result.text).not.toContain("Fixture Index");
});

test("OB-10: networkidle waits for a fetch that gets its reply after 1 s", async ({ harness }) => {
  const tabId = await newTab(harness);
  const url = harness.fixtureUrl("networkidle.html");
  // `load` does not wait for the fetch, so the title is still the first title.
  const loaded = await harness.callTool("navigate", { tabId, url, waitUntil: "load" });
  expect(loaded.isError, loaded.text).toBe(false);
  expect(loaded.text).toMatch(/ "Fetch Pending" \(load, \d+ ms\)$/);

  const idle = await harness.callTool("navigate", { tabId, url, waitUntil: "networkidle" });
  expect(idle.isError, idle.text).toBe(false);
  const match = new RegExp(`^Navigated to ${url} "Fetch Done" \\(networkidle, (\\d+) ms\\)$`).exec(
    idle.text,
  );
  expect(match, idle.text).not.toBeNull();
  // 1000 ms for the reply, then the 500 ms idle window.
  expect(Number(match?.[1])).toBeGreaterThanOrEqual(1500);
});

test("RW-1: resize_window 800 x 600 sets the window size and reports the viewport", async ({
  harness,
}) => {
  const tabId = await newTab(harness);
  await harness.callTool("navigate", { tabId, url: harness.fixtureUrl("index.html") });
  const result = await harness.callTool("resize_window", { tabId, width: 800, height: 600 });
  expect(result.isError, result.text).toBe(false);
  const match = /^Window (\d+) resized to 800x600 \(viewport (\d+)x(\d+)\)$/.exec(result.text);
  expect(match, result.text).not.toBeNull();
  const size = await harness.worker.evaluate(async (id) => {
    const w = await chrome.windows.get(id);
    return { width: w.width, height: w.height };
  }, Number(match?.[1]));
  expect(size).toEqual({ width: 800, height: 600 });
  // The context has no viewport emulation, so the page sees the real window.
  const viewportWidth = Number(match?.[2]);
  const viewportHeight = Number(match?.[3]);
  expect(viewportWidth).toBeGreaterThan(0);
  expect(viewportWidth).toBeLessThanOrEqual(800);
  expect(viewportHeight).toBeGreaterThan(0);
  expect(viewportHeight).toBeLessThanOrEqual(600);
});
