import { expect, test } from "@playwright/test";
import { builtExtensionDir, launchExtension } from "./launch.js";

test("loads the built extension and opens the popup without console errors", async () => {
  const { context, worker, id, close } = await launchExtension(builtExtensionDir, "lbm-build");
  try {
    expect(worker.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/background\.js$/);

    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(`chrome-extension://${id}/popup.html`);
    await page.waitForLoadState("load");
    expect(errors).toEqual([]);
  } finally {
    await close();
  }
});

test("creates the keep-alive alarm", async () => {
  const { worker, close } = await launchExtension(builtExtensionDir, "lbm-alarm");
  try {
    // An unpacked load fires onInstalled, so the alarm exists after load.
    await expect
      .poll(() => worker.evaluate(() => chrome.alarms.get("lbm-keepalive")), { timeout: 15_000 })
      .toMatchObject({ name: "lbm-keepalive", periodInMinutes: 0.5 });
  } finally {
    await close();
  }
});
