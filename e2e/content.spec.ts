import { expect, test, type Harness } from "./harness.js";

/** Open a fixture page in a plain tab and return its tab id. */
async function openFixtureTab(harness: Harness): Promise<number> {
  const url = harness.fixtureUrl("index.html");
  const page = await harness.context.newPage();
  await page.goto(url);
  return harness.worker.evaluate(async (u) => {
    const [tab] = await chrome.tabs.query({ url: u });
    return tab?.id ?? -1;
  }, url);
}

test("D-058: a content script cannot read settings, the worker can", async ({ harness }) => {
  const tabId = await openFixtureTab(harness);
  const inPage = await harness.worker.evaluate(async (id) => {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: id, frameIds: [0] },
      func: async () => {
        try {
          const stored = await chrome.storage.local.get("settings");
          return `read: ${JSON.stringify(stored)}`;
        } catch (err) {
          return `failed: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    });
    return injection?.result as string;
  }, tabId);
  expect(inPage).toBe("failed: Access to storage is not allowed from this context.");

  const token = await harness.worker.evaluate(async () => {
    const stored = await chrome.storage.local.get("settings");
    return (stored["settings"] as { token?: string } | undefined)?.token ?? "";
  });
  expect(token).not.toBe("");
});

test("content script: a repeat injection keeps one instance that replies", async ({ harness }) => {
  const tabId = await openFixtureTab(harness);
  const result = await harness.worker.evaluate(async (id) => {
    const target = { tabId: id, frameIds: [0] };
    const buildId = async (): Promise<unknown> => {
      const [injection] = await chrome.scripting.executeScript({
        target,
        func: () => (globalThis as { __lcmContent?: { buildId: string } }).__lcmContent?.buildId,
      });
      return injection?.result;
    };
    await chrome.scripting.executeScript({ target, files: ["content.js"] });
    const first = await buildId();
    await chrome.scripting.executeScript({ target, files: ["content.js"] });
    const second = await buildId();
    const reply: unknown = await chrome.tabs.sendMessage(id, { op: "test.none" }, { frameId: 0 });
    return { first, second, reply };
  }, tabId);
  expect(typeof result.first).toBe("string");
  expect(result.second).toBe(result.first);
  expect(result.reply).toEqual({
    ok: false,
    code: "INTERNAL",
    message: "Unknown content op: test.none",
  });
});
