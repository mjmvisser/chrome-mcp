import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { launchExtension } from "./launch.js";

// M0 check: Playwright's full Chromium loads an unpacked extension in the container.
const extensionDir = fileURLToPath(new URL("fixtures/smoke-extension", import.meta.url));

test("loads an unpacked extension and reads its service worker URL", async () => {
  const { worker, close } = await launchExtension(extensionDir, "lcm-smoke");
  try {
    expect(worker.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/sw\.js$/);
  } finally {
    await close();
  }
});
