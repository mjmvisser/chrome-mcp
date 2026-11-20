import { chromium, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Assumes `npm run build` ran before this test.
const extensionDir = fileURLToPath(new URL("../packages/extension/dist", import.meta.url));

test("popup validates, generates, saves, and shows the status", async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), "lbm-popup-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const id = new URL(worker.url()).host;

    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(`chrome-extension://${id}/popup.html`);

    await expect(page.locator("#state-text")).toHaveText("Not connected: paste the token");

    // Invalid token.
    await page.fill("#token", "not-a-token");
    await page.click("#save");
    await expect(page.locator("#token-error")).toBeVisible();
    await expect(page.locator("#token-error")).toContainText("43 characters");

    // Generate.
    await page.click("#generate");
    const token = await page.inputValue("#token");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await expect(page.locator("#command")).toContainText(token);
    await expect(page.locator("#command")).toContainText(".local-browser-mcp/token");
    await expect(page.locator("#token-error")).toBeHidden();

    // Show toggle.
    await expect(page.locator("#token")).toHaveAttribute("type", "text");
    await page.click("#show");
    await expect(page.locator("#token")).toHaveAttribute("type", "password");

    // Bad port.
    await page.fill("#port", "70000");
    await page.click("#save");
    await expect(page.locator("#port-error")).toBeVisible();

    // Save.
    await page.fill("#port", "18999");
    await page.click("#save");
    await expect(page.locator("#save-note")).toBeVisible();
    const stored = await worker.evaluate(async () => {
      const api = (
        globalThis as unknown as {
          chrome: { storage: { local: { get(k: string): Promise<Record<string, unknown>> } } };
        }
      ).chrome;
      const all = await api.storage.local.get("settings");
      return all["settings"] as { port: number; token: string };
    });
    expect(stored.token).toBe(token);
    expect(stored.port).toBe(18999);

    // No server runs: the state is not connected, with no console errors.
    await expect(page.locator("#status-port")).toHaveText("18999");
    await expect(page.locator("#state-text")).not.toHaveText("Connected");
    await expect(page.locator("#state-text")).not.toHaveText("Not connected: paste the token");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await rm(userDataDir, { recursive: true, force: true });
  }
});
