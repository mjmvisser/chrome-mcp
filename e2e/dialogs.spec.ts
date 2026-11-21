import type { Page } from "@playwright/test";
import { expect, openMcpTab, refOf, test, type Harness } from "./harness.js";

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
  // Chrome shows a beforeunload dialog only after a user gesture. A trusted click gives it.
  const page = await harness.callTool("read_page", { tabId });
  const clicked = await harness.callTool("computer", {
    tabId,
    action: "left_click",
    ref: refOf(page.text, /textbox "Note"/),
  });
  expect(clicked.isError, clicked.text).toBe(false);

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

test("DL-1: a click that opens confirm returns Dialog open; screenshot works; the gate fails form_input; accept gives true", async ({
  harness,
}) => {
  keepDialogsOpen(harness);
  const tabId = await openMcpTab(harness, "dialogs.html");
  const page = await harness.callTool("read_page", { tabId });
  const clicked = await harness.callTool("computer", {
    tabId,
    action: "left_click",
    ref: refOf(page.text, /button "Confirm"/),
  });
  expect(clicked.isError, clicked.text).toBe(false);
  expect(clicked.text).toBe(
    'Dialog open: confirm "Confirm message"\nHint: Use `computer` `handle_dialog`.',
  );
  const shot = await harness.callTool("computer", { tabId, action: "screenshot" });
  expect(shot.isError, shot.text).toBe(false);
  expect(shot.content[0]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
  expect((shot.content[1] as { text: string }).text).toMatch(/^imageId=img_\d+ size=\d+x\d+ /);

  const blocked = await harness.callTool("form_input", { tabId, ref: "ref_1", value: "x" });
  expect(blocked.isError).toBe(true);
  expect(blocked.text).toMatch(/^DIALOG_OPEN: /);

  const answered = await harness.callTool("computer", {
    tabId,
    action: "handle_dialog",
    accept: true,
  });
  expect(answered.text).toBe('Dialog confirm "Confirm message" accepted');
  await expect(pageOf(harness, "dialogs.html").locator("#result")).toHaveText("confirm: true");
});

test("DL-2: a click that opens prompt, answered with abc: the page receives abc", async ({
  harness,
}) => {
  keepDialogsOpen(harness);
  const tabId = await openMcpTab(harness, "dialogs.html");
  const page = await harness.callTool("read_page", { tabId });
  const clicked = await harness.callTool("computer", {
    tabId,
    action: "left_click",
    ref: refOf(page.text, /button "Prompt"/),
  });
  expect(clicked.text).toMatch(/^Dialog open: prompt "Prompt message"\n/);
  const answered = await harness.callTool("computer", {
    tabId,
    action: "handle_dialog",
    accept: true,
    text: "abc",
  });
  expect(answered.isError, answered.text).toBe(false);
  await expect(pageOf(harness, "dialogs.html").locator("#result")).toHaveText("prompt: abc");
});
