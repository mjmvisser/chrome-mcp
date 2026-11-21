import type { Worker } from "@playwright/test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtExtensionDir } from "./launch.js";
import { expect, openMcpTab, refOf, startHarness, test, type Harness } from "./harness.js";

const RELOAD_TIMEOUT_MS = 30_000;

/** The build id that `content.js` passes to the guard. */
const BUILD_ID = /startContent\("([^"]+)"\)/;

/** The build id of the content script instance in the tab, or null. */
async function pageBuildId(worker: Worker, tabId: number): Promise<unknown> {
  return worker.evaluate(async (id) => {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: id, frameIds: [0] },
      func: () =>
        (globalThis as { __lcmContent?: { buildId: string } }).__lcmContent?.buildId ?? null,
    });
    return injection?.result;
  }, tabId);
}

/**
 * Reload the extension the way the reload button in chrome://extensions does, and return the
 * new service worker after the bridge connects again.
 */
async function reloadExtension(harness: Harness): Promise<Worker> {
  const { context, worker: old } = harness;
  const id = new URL(old.url()).host;
  const page = await context.newPage();
  await page.goto("chrome://extensions/");
  // Chromium disables a reloaded command-line extension ("unsupportedDeveloperExtension")
  // unless developer mode is on.
  await page.evaluate(
    `chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })`,
  );
  await page.evaluate(`chrome.developerPrivate.reload(${JSON.stringify(id)})`);
  await page.close();
  await expect
    .poll(() => context.serviceWorkers().filter((w) => w !== old).length, {
      timeout: RELOAD_TIMEOUT_MS,
      message: "no new service worker after the reload",
    })
    .toBe(1);
  const worker = context.serviceWorkers().find((w) => w !== old) as Worker;
  await expect
    .poll(
      () =>
        worker.evaluate(async () => {
          const stored = await chrome.storage.session.get("connection");
          return (stored["connection"] as { state?: string } | undefined)?.state;
        }),
      { timeout: RELOAD_TIMEOUT_MS, message: "the bridge did not connect after the reload" },
    )
    .toBe("connected");
  return worker;
}

for (const newBuild of [true, false]) {
  test(`EX-14: after an extension reload with ${newBuild ? "a new" : "the same"} build id, DOM tools work on an injected tab`, async () => {
    const extensionDir = await mkdtemp(join(tmpdir(), "lcm-e2e-extension-"));
    await cp(builtExtensionDir, extensionDir, { recursive: true });
    const { harness, stop } = await startHarness({ extensionDir });
    try {
      const tabId = await openMcpTab(harness, "login.html");
      const before = await harness.callTool("read_page", { tabId });
      expect(before.isError, before.text).toBe(false);
      const oldBuild = await pageBuildId(harness.worker, tabId);
      expect(typeof oldBuild).toBe("string");

      const contentFile = join(extensionDir, "content.js");
      const source = await readFile(contentFile, "utf8");
      expect(BUILD_ID.exec(source)?.[1]).toBe(oldBuild);
      const newBuildId = newBuild ? `${String(oldBuild)}-next` : String(oldBuild);
      await writeFile(contentFile, source.replace(BUILD_ID, `startContent("${newBuildId}")`));

      const worker = await reloadExtension(harness);
      // The old instance no longer receives messages.
      const orphan = await worker.evaluate(async (id) => {
        try {
          return await chrome.tabs.sendMessage(id, { op: "test.none" }, { frameId: 0 });
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      }, tabId);
      expect(orphan).toContain("Receiving end does not exist");

      // The reload clears `storage.session`. `tabs_context_mcp` adopts the agent window again
      // (TSD-04 section 5.1, step 2).
      const context = await harness.callTool("tabs_context_mcp");
      expect(context.isError, context.text).toBe(false);
      expect(context.text).toContain(String(tabId));

      // The tool call injects the new build and gets a reply.
      const after = await harness.callTool("find", { tabId, query: "email field" });
      expect(after.isError, after.text).toBe(false);
      const email = refOf(after.text, /\] textbox "Email" /);
      const set = await harness.callTool("form_input", { tabId, ref: email, value: "a@b.test" });
      expect(set.isError, set.text).toBe(false);
      expect(set.text).toBe(`Set [${email}] textbox "Email" = "a@b.test"`);
      expect(await pageBuildId(worker, tabId)).toBe(newBuildId);
    } finally {
      await stop();
      await rm(extensionDir, { recursive: true, force: true });
    }
  });
}
