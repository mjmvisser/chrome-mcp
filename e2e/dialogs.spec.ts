import type { Page } from "@playwright/test";
import { expect, openMcpTab, test, type Harness } from "./harness.js";

/** The Playwright page of a fixture that an MCP tab shows. */
function pageOf(harness: Harness, path: string): Page {
  const page = harness.context.pages().find((p) => p.url() === harness.fixtureUrl(path));
  expect(page, `no page for ${path}`).toBeDefined();
  return page as Page;
}

/**
 * Playwright dismisses a dialog when no listener exists. A listener that does nothing keeps
 * the dialog open for the extension to answer.
 */
function keepDialogsOpen(harness: Harness): void {
  harness.context.on("dialog", () => undefined);
}

test("a prompt during navigate returns Dialog open; the gate fails other calls; handle_dialog answers it", async ({
  harness,
}) => {
  keepDialogsOpen(harness);
  const tabId = await openMcpTab(harness, "page2.html");

  const navigated = await harness.callTool("navigate", {
    tabId,
    url: harness.fixtureUrl("prompt-on-load.html"),
  });
  expect(navigated.isError, navigated.text).toBe(false);
  expect(navigated.text).toBe('Dialog open: prompt "Name?"\nHint: Use `computer` `handle_dialog`.');

  const blocked = await harness.callTool("get_page_text", { tabId });
  expect(blocked.isError).toBe(true);
  expect(blocked.text).toMatch(/^DIALOG_OPEN: A prompt dialog is open on tab \d+: "Name\?"/);

  const answered = await harness.callTool("computer", {
    tabId,
    action: "handle_dialog",
    accept: true,
    text: "abc",
  });
  expect(answered.isError, answered.text).toBe(false);
  expect(answered.text).toBe('Dialog prompt "Name?" accepted');
  await expect(pageOf(harness, "prompt-on-load.html").locator("#answer")).toHaveText("answer: abc");

  const text = await harness.callTool("get_page_text", { tabId });
  expect(text.isError, text.text).toBe(false);

  const none = await harness.callTool("computer", { tabId, action: "handle_dialog", accept: true });
  expect(none.isError).toBe(true);
  expect(none.text).toMatch(/^INVALID_ARGUMENT: No dialog is open on tab \d+\./);
});

test("DL-3: navigate away from a beforeunload page returns the dialog; accepting it completes the navigation", async ({
  harness,
}) => {
  keepDialogsOpen(harness);
  const tabId = await openMcpTab(harness, "beforeunload.html");
  // Chrome shows a beforeunload dialog only after a user gesture. The click tools come in
  // B-052, so Playwright gives the gesture here.
  await pageOf(harness, "beforeunload.html").locator("#note").click();

  const target = harness.fixtureUrl("page2.html");
  const navigated = await harness.callTool("navigate", { tabId, url: target });
  expect(navigated.isError, navigated.text).toBe(false);
  expect(navigated.text).toMatch(/^Dialog open: beforeunload "[^"]*"\nHint: /);

  const blocked = await harness.callTool("form_input", { tabId, ref: "ref_1", value: "x" });
  expect(blocked.isError).toBe(true);
  expect(blocked.text).toMatch(/^DIALOG_OPEN: /);

  const answered = await harness.callTool("computer", {
    tabId,
    action: "handle_dialog",
    accept: true,
  });
  expect(answered.isError, answered.text).toBe(false);
  expect(answered.text).toMatch(/^Dialog beforeunload "[^"]*" accepted$/);

  await expect
    .poll(async () => (await harness.callTool("tabs_context_mcp")).text, { timeout: 10_000 })
    .toContain(target);
});
