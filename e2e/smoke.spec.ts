import { chromium, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// M0 check: Playwright's full Chromium loads an unpacked extension in the container.
const extensionDir = fileURLToPath(new URL("fixtures/smoke-extension", import.meta.url));

test("loads an unpacked extension and reads its service worker URL", async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), "lbm-smoke-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    expect(worker.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/sw\.js$/);
  } finally {
    await context.close();
    await rm(userDataDir, { recursive: true, force: true });
  }
});
