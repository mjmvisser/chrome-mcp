import type { Page } from "@playwright/test";
import { expect, test } from "./harness.js";

/**
 * SC-1 (TSD-03 section 10). Refs exist only after read_page or find at run time, and a step
 * cannot use the result of an earlier step, so the steps use no ref: javascript_tool focuses
 * the email field, computer types the email, and Enter submits the form.
 */
test("SC-1: save, list, execute, and delete a 4-step login shortcut", async ({ harness }) => {
  const created = await harness.callTool("tabs_create_mcp", { url: "about:blank" });
  const tabId = Number(/^Created tabId (\d+) /.exec(created.text)?.[1]);
  expect(tabId, created.text).toBeGreaterThan(0);

  const shortcut = {
    id: "login",
    name: "Log in",
    description: "Sign in on the login page",
    params: [
      { name: "url", required: true },
      { name: "email", required: true, description: "Account email" },
    ],
    steps: [
      { tool: "navigate", args: { tabId: "{{tabId}}", url: "{{url}}" } },
      {
        tool: "javascript_tool",
        args: { tabId: "{{tabId}}", code: "document.getElementById('email').focus()" },
      },
      { tool: "computer", args: { tabId: "{{tabId}}", action: "type", text: "{{email}}" } },
      { tool: "computer", args: { tabId: "{{tabId}}", action: "key", text: "Enter" } },
    ],
  };
  const saved = await harness.callTool("shortcuts_save", { shortcut });
  expect(saved.isError, saved.text).toBe(false);
  expect(saved.text).toBe("Saved shortcut login");

  const listed = await harness.callTool("shortcuts_list");
  expect(listed.text).toBe(
    [
      "1 shortcut",
      '- id: login | name: "Log in" | description: Sign in on the login page | params: url (required), email (required; Account email)',
    ].join("\n"),
  );

  const email = "ada@example.test";
  const url = harness.fixtureUrl("login.html");
  const run = await harness.callTool("shortcuts_execute", {
    id: "login",
    params: { url, email },
    tabId,
  });
  expect(run.isError, run.text).toBe(false);
  expect(run.text).toBe("1 navigate ok\n2 javascript_tool ok\n3 computer ok\n4 computer ok");
  const page = harness.context.pages().find((p) => p.url() === url) as Page;
  expect(page, `no page for ${url}`).toBeDefined();
  await expect(page.locator("#email")).toHaveValue(email);
  await expect(page.locator("#signed-in")).toHaveText(`Signed in as ${email}`);

  const deleted = await harness.callTool("shortcuts_save", { deleteId: "login" });
  expect(deleted.text).toBe("Deleted shortcut login");
  const after = await harness.callTool("shortcuts_list");
  expect(after.text).toBe("No shortcuts saved. Call shortcuts_save to create one.");
});
