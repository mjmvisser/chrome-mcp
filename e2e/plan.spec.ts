import type { Page } from "@playwright/test";
import {
  envWithoutServerSettings,
  expect,
  startServer,
  test,
  type Harness,
  type McpServer,
} from "./harness.js";

/** Open the popup page inline in a normal tab (as in popup.spec.ts). */
async function openPopup(harness: Harness): Promise<Page> {
  const id = new URL(harness.worker.url()).host;
  const page = await harness.context.newPage();
  await page.goto(`chrome-extension://${id}/popup.html`);
  return page;
}

async function newTab(harness: Harness): Promise<number> {
  const created = await harness.callTool("tabs_create_mcp", { url: "about:blank" });
  const match = /^Created tabId (\d+) /.exec(created.text);
  expect(match, created.text).not.toBeNull();
  return Number(match?.[1]);
}

test("PL-1: a blocked plan domain is listed, and after Approve navigate to it succeeds", async ({
  harness,
}) => {
  const tabId = await newTab(harness);
  const target = harness.fixtureUrl("index.html", "blocked.test");
  const before = await harness.callTool("navigate", { tabId, url: target });
  expect(before.text).toMatch(/^DOMAIN_NOT_ALLOWED:/);

  const plan = await harness.callTool("update_plan", {
    title: "Visit the blocked site",
    steps: [{ description: "Open blocked.test" }],
    domains: ["localhost", "blocked.test"],
  });
  expect(plan.isError, plan.text).toBe(false);
  expect(plan.text).toContain(
    "Domains: allowed: localhost. blocked: blocked.test. Ask the user to approve blocked domains in the extension popup.",
  );

  const popup = await openPopup(harness);
  await expect(popup.locator("#plan")).toBeVisible();
  await expect(popup.locator("#plan-title")).toHaveText("Visit the blocked site");
  await expect(popup.locator("#plan-steps .step-text")).toHaveText(["Open blocked.test"]);
  await expect(popup.locator("#plan-steps .step-status")).toHaveText(["To do"]);
  const blocked = popup.locator("#plan-blocked li");
  await expect(blocked).toHaveCount(1);
  await expect(blocked).toContainText("blocked.test and all subdomains");
  await popup.getByRole("button", { name: "Approve blocked.test" }).click();
  await expect(blocked).toHaveCount(0);
  await expect(popup.locator("#plan-blocked-section")).toBeHidden();
  await expect(popup.locator("#domain-list li").last()).toContainText("blocked.test");

  const after = await harness.callTool("navigate", { tabId, url: target });
  expect(after.isError, after.text).toBe(false);
  expect(after.text).toContain(`Navigated to ${target}`);
});

test.describe("EX-13", () => {
  test.use({ harnessOptions: { serverEnv: { LOCAL_CHROME_MCP_SESSION_LABEL: "session A" } } });

  test("EX-13: a hello from a new session label clears the plan in the popup", async ({
    harness,
  }) => {
    const plan = await harness.callTool("update_plan", {
      title: "Plan of session A",
      steps: [{ description: "Step one" }],
      domains: ["blocked.test", "com"],
    });
    expect(plan.isError, plan.text).toBe(false);

    const popup = await openPopup(harness);
    await expect(popup.locator("#status-session")).toHaveText("session A");
    await expect(popup.locator("#plan")).toBeVisible();
    await expect(popup.locator("#plan-title")).toHaveText("Plan of session A");
    await expect(popup.getByRole("button", { name: "Approve blocked.test" })).toBeVisible();
    const rejected = popup.locator("#plan-rejected li");
    await expect(rejected).toHaveCount(1);
    await expect(rejected).toContainText('Rejected: "com" has one label.');
    await expect(rejected.getByRole("button")).toHaveCount(0);

    let serverB: McpServer | undefined;
    try {
      serverB = await startServer(
        {
          ...envWithoutServerSettings(),
          LOCAL_CHROME_MCP_DATA_DIR: harness.dataDir,
          LOCAL_CHROME_MCP_PORT: String(harness.bridgePort),
          LOCAL_CHROME_MCP_SESSION_LABEL: "session B",
        },
        harness.dataDir,
      );
      // A tool call takes the bridge over (D-008). The extension then gets a hello from session B.
      const taken = await serverB.callTool("tabs_context_mcp");
      expect(taken.isError, taken.text).toBe(false);
      await expect(popup.locator("#status-session")).toHaveText("session B");
      await expect(popup.locator("#plan")).toBeHidden();
      await expect(popup.locator("#plan-steps li")).toHaveCount(0);
    } finally {
      await serverB?.close();
    }
  });
});
