import { expect, test } from "@playwright/test";
import { builtExtensionDir, launchExtension } from "./launch.js";

test("popup validates, generates, saves, and shows the status", async () => {
  const { context, worker, id, close } = await launchExtension(builtExtensionDir, "lbm-popup");
  try {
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
    await close();
  }
});
