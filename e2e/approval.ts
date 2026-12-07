import type { Page } from "@playwright/test";
import { expect, type Harness, type ToolResult } from "./harness.js";

/** A button of the approval prompt (TSD-04 section 6.4). */
export type Answer = "Allow Once" | "Allow Always" | "Deny";

/** The URL of the approval prompt for `host`, up to the `host` value. */
function promptPrefix(harness: Harness, host: string): string {
  return `chrome-extension://${new URL(harness.worker.url()).host}/blocked.html?host=${host}`;
}

/** The pages that show the approval prompt for `host`. */
export function promptPages(harness: Harness, host: string): Page[] {
  const prefix = promptPrefix(harness, host);
  return harness.context.pages().filter((p) => {
    const url = p.url();
    return url === prefix || url.startsWith(`${prefix}&`);
  });
}

/** Wait until a page shows the approval prompt for `host`, and return it. */
export async function promptPage(harness: Harness, host: string): Promise<Page> {
  await expect
    .poll(() => promptPages(harness, host).length, { message: `no approval prompt for ${host}` })
    .toBeGreaterThan(0);
  return promptPages(harness, host)[0] as Page;
}

/** Click a button of the approval prompt for `host`, as the user does. */
export async function answer(harness: Harness, host: string, label: Answer): Promise<void> {
  const page = await promptPage(harness, host);
  await page.getByRole("button", { name: label }).click();
}

/** A tool call that runs in the background, with a flag that shows when it settled. */
export function track(call: Promise<ToolResult>): {
  settled: () => boolean;
  result: Promise<ToolResult>;
} {
  let done = false;
  const result = call.finally(() => (done = true));
  result.catch(() => undefined);
  return { settled: () => done, result };
}

/** The allowlist and the approval state of the extension. */
export function approvalState(harness: Harness): Promise<{
  allowlist: string[] | undefined;
  allowOnce: string[];
  denied: string[];
}> {
  return harness.worker.evaluate(async () => {
    const settings = (await chrome.storage.local.get("settings"))["settings"] as
      { allowlist?: string[] } | undefined;
    const approvals = (await chrome.storage.session.get("approvals"))["approvals"] as
      { allowOnce?: string[]; denied?: string[] } | undefined;
    return {
      allowlist: settings?.allowlist,
      allowOnce: approvals?.allowOnce ?? [],
      denied: approvals?.denied ?? [],
    };
  });
}

/** The id of a new MCP tab on about:blank. */
export async function newTab(
  callTool: (name: string, args?: Record<string, unknown>) => Promise<ToolResult>,
): Promise<number> {
  const created = await callTool("tabs_create_mcp", { url: "about:blank" });
  const match = /^Created tabId (\d+) /.exec(created.text);
  expect(match, created.text).not.toBeNull();
  return Number(match?.[1]);
}
