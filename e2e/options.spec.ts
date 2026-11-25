import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, test, type Harness } from "./harness.js";

/**
 * TSD-04 section 12 and the M8 check of PLAN.md: the options page imports the JSON that it
 * exported, with no change (D-126). Playwright keeps the download in its own temporary folder.
 */

const storedShortcuts = (harness: Harness): Promise<unknown> =>
  harness.worker.evaluate(async () => {
    const stored = await chrome.storage.local.get("shortcuts");
    return stored["shortcuts"];
  });

const rowIds = (page: Page): Promise<string[]> =>
  page.locator("#rows tr").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-id") ?? ""));

const navigateStep = { tool: "navigate", args: { tabId: "{{tabId}}", url: "{{url}}" } };

test("options page: edit, live list, export, delete with confirm, import all or nothing", async ({
  harness,
}) => {
  const alpha = {
    id: "alpha",
    name: "Alpha",
    description: "From the agent",
    params: [{ name: "url", required: true, description: "Page" }],
    steps: [navigateStep],
  };
  const saved = await harness.callTool("shortcuts_save", { shortcut: alpha });
  expect(saved.text).toBe("Saved shortcut alpha");

  const page = await harness.context.newPage();
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));
  const id = new URL(harness.worker.url()).host;
  await page.goto(`chrome-extension://${id}/options.html`);
  await expect(page.locator("#rows tr")).toHaveCount(1);
  await expect(page.locator("#rows tr").first()).toContainText("Alpha");
  await expect(page.locator("#rows tr").first()).toContainText("1 step");

  // Editor: an invalid shortcut shows each error and saves nothing.
  const beta = {
    id: "beta",
    name: "Beta",
    params: [{ name: "url", required: true }],
    steps: [navigateStep, { tool: "computer", args: { tabId: "{{tabId}}", action: "screenshot" } }],
  };
  await page.click("#new");
  await page.fill(
    "#editor",
    JSON.stringify({ ...beta, steps: [{ tool: "update_plan", args: {} }] }),
  );
  await page.click("#save");
  await expect(page.locator("#editor-errors li")).toHaveText(["step 1 cannot call update_plan"]);
  await page.fill("#editor", JSON.stringify(beta));
  await page.click("#save");
  await expect(page.locator("#editor-note")).toHaveText("Saved shortcut beta");
  await expect(page.locator("#editor-errors")).toBeHidden();

  // A save by the agent while the page is open updates the list.
  const gamma = { id: "gamma", name: "Gamma", steps: [{ tool: "tabs_context_mcp", args: {} }] };
  expect((await harness.callTool("shortcuts_save", { shortcut: gamma })).text).toBe(
    "Saved shortcut gamma",
  );
  await expect.poll(() => rowIds(page)).toEqual(["alpha", "beta", "gamma"]);
  await expect(page.locator('#rows tr[data-id="beta"]')).toContainText("2 steps");

  // Edit loads the stored shortcut into the editor.
  await page.click('button[aria-label="Edit alpha"]');
  expect(JSON.parse(await page.inputValue("#editor"))).toEqual(alpha);

  const original = await storedShortcuts(harness);
  expect(original).toEqual([alpha, beta, gamma]);

  // Export.
  const downloadEvent = page.waitForEvent("download");
  await page.click("#export");
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe("shortcuts.json");
  const exportedPath = await download.path();
  const exported = await readFile(exportedPath, "utf8");
  // Storage and the page can give the keys of an object in another order, so compare the values.
  expect(JSON.parse(exported)).toEqual(original);
  // A 2-space indent (D-126).
  expect(exported.startsWith('[\n  {\n    "id": "alpha",\n')).toBe(true);

  // Delete: dismiss keeps the shortcut; accept deletes it. The question names the shortcut.
  const questions: string[] = [];
  let accept = false;
  page.on("dialog", (dialog) => {
    questions.push(dialog.message());
    void (accept ? dialog.accept() : dialog.dismiss());
  });
  await page.click('button[aria-label="Delete alpha"]');
  await expect.poll(() => questions.length).toBe(1);
  expect(questions[0]).toBe('Delete the shortcut "Alpha" (alpha)? You cannot undo this.');
  expect(await rowIds(page)).toEqual(["alpha", "beta", "gamma"]);
  accept = true;
  for (const shortcutId of ["alpha", "beta", "gamma"]) {
    await page.click(`button[aria-label="Delete ${shortcutId}"]`);
    await expect(page.locator(`#rows tr[data-id="${shortcutId}"]`)).toHaveCount(0);
  }
  expect(questions).toHaveLength(4);
  await expect(page.locator("#empty")).toBeVisible();
  expect(await storedShortcuts(harness)).toEqual([]);

  // An invalid file imports nothing and shows each error with its index and id.
  const invalid = [gamma, { ...beta, steps: [{ tool: "shortcuts_execute", args: {} }] }];
  await page.setInputFiles("#import", {
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(invalid)),
  });
  await expect(page.locator("#import-errors li")).toHaveText([
    'shortcut 2 (id "beta"): step 1 cannot call shortcuts_execute',
  ]);
  expect(await storedShortcuts(harness)).toEqual([]);
  await expect(page.locator("#empty")).toBeVisible();

  // Import the exported file: the stored list is the same, in the same order.
  await page.setInputFiles("#import", exportedPath);
  await expect(page.locator("#import-note")).toHaveText("Imported 3 shortcuts: 3 new, 0 replaced");
  await expect(page.locator("#import-errors")).toBeHidden();
  expect(await storedShortcuts(harness)).toEqual(original);
  await expect.poll(() => rowIds(page)).toEqual(["alpha", "beta", "gamma"]);

  // The agent sees the imported shortcuts.
  const listed = await harness.callTool("shortcuts_list");
  expect(listed.text.split("\n")[0]).toBe("3 shortcuts");
  expect(errors).toEqual([]);
});
