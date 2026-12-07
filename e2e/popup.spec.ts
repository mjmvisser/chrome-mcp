import { expect, test } from "@playwright/test";
import { answer, track } from "./approval.js";
import { test as harnessTest } from "./harness.js";
import { builtExtensionDir, launchExtension } from "./launch.js";

test("popup validates, generates, saves, and shows the status", async () => {
  const { context, worker, id, close } = await launchExtension(builtExtensionDir, "lcm-popup");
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
    await expect(page.locator("#command")).toContainText(".local-chrome-mcp/token");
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

test("EX-12: popup permissions section shows defaults and saves changes", async () => {
  const { context, worker, id, close } = await launchExtension(builtExtensionDir, "lcm-popup-perm");
  try {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${id}/popup.html`);
    type Stored = { allowlistMode: string; allowlist: string[] };
    const stored = (): Promise<Stored> =>
      worker.evaluate(async () => {
        const api = (
          globalThis as unknown as {
            chrome: { storage: { local: { get(k: string): Promise<Record<string, unknown>> } } };
          }
        ).chrome;
        const all = await api.storage.local.get("settings");
        return (all["settings"] ?? {}) as Stored;
      });

    // Fresh install: allowlist mode with localhost and 127.0.0.1.
    await expect(page.locator("#mode-allowlist")).toBeChecked();
    const items = page.locator("#domain-list li");
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText("localhost");
    await expect(items.nth(0)).toContainText("localhost and all subdomains");
    await expect(items.nth(1)).toContainText("127.0.0.1");
    await expect(items.nth(1)).toContainText("127.0.0.1 only");
    // D-143: the popup has no "Allow any tab" checkbox.
    await expect(page.locator("#allow-any-tab")).toHaveCount(0);

    // Add a valid domain.
    await page.fill("#domain-input", "example.com");
    await page.click("#domain-add");
    await expect(items).toHaveCount(3);
    await expect(items.nth(2)).toContainText("example.com and all subdomains");
    await expect.poll(async () => (await stored()).allowlist).toContain("example.com");

    // A public suffix is rejected and not saved.
    await page.fill("#domain-input", "github.io");
    await page.click("#domain-add");
    await expect(page.locator("#domain-error")).toContainText("public suffix");
    await expect(items).toHaveCount(3);
    expect((await stored()).allowlist).toEqual(["localhost", "127.0.0.1", "example.com"]);

    // Remove a domain.
    await items.nth(0).getByRole("button", { name: "Remove localhost" }).click();
    await expect(items).toHaveCount(2);
    await expect.poll(async () => (await stored()).allowlist).toEqual(["127.0.0.1", "example.com"]);

    // Mode.
    await page.check("#mode-all");
    await expect.poll(async () => (await stored()).allowlistMode).toBe("all");
    await page.check("#mode-allowlist");
    await expect.poll(async () => (await stored()).allowlistMode).toBe("allowlist");
  } finally {
    await close();
  }
});

harnessTest(
  "EX-12: on a fresh install the gate uses allowlist mode with localhost and 127.0.0.1",
  async ({ harness }) => {
    const created = await harness.callTool("tabs_create_mcp", { url: "about:blank" });
    const match = /^Created tabId (\d+) /.exec(created.text);
    expect(match, created.text).not.toBeNull();
    const tabId = Number(match?.[1]);

    // The harness stores only the port and the token: the allowlist comes from the defaults.
    const stored = await harness.worker.evaluate(async () => {
      const all = await chrome.storage.local.get("settings");
      return Object.keys((all["settings"] ?? {}) as object);
    });
    expect(stored).not.toContain("allowlist");
    expect(stored).not.toContain("allowlistMode");

    for (const host of ["localhost", "127.0.0.1"]) {
      const url = harness.fixtureUrl("index.html", host);
      const result = await harness.callTool("navigate", { tabId, url });
      expect(result.isError, `${host}: ${result.text}`).toBe(false);
    }
    // A host outside the defaults waits for an approval (D-148).
    const call = track(
      harness.callTool("navigate", {
        tabId,
        url: harness.fixtureUrl("index.html", "blocked.test"),
      }),
    );
    await answer(harness, "blocked.test", "Deny");
    const blocked = await call.result;
    expect(blocked.isError).toBe(true);
    expect(blocked.text).toMatch(/^DOMAIN_NOT_ALLOWED:.*blocked\.test/);
  },
);
