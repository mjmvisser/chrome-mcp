/// <reference types="chrome" />
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { chromium, expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Assumes `npm run build` ran before this test.
const extensionDir = fileURLToPath(new URL("../packages/extension/dist", import.meta.url));
const serverFile = fileURLToPath(new URL("../packages/mcp-server/dist/index.js", import.meta.url));

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function text(result: { content: unknown }): string {
  return (result.content as { text?: string }[])[0]?.text ?? "";
}

test("tabs_context_mcp and tabs_create_mcp use a separate agent window and group", async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), "lbm-tabs-profile-"));
  const dataDir = await mkdtemp(join(tmpdir(), "lbm-tabs-data-"));
  const port = await freePort();
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("LOCAL_BROWSER_MCP_")) env[key] = value;
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverFile],
    env: {
      ...env,
      LOCAL_BROWSER_MCP_DATA_DIR: dataDir,
      LOCAL_BROWSER_MCP_PORT: String(port),
    },
    cwd: dataDir,
    stderr: "ignore",
  });
  const client = new Client({ name: "e2e-tabs", version: "0.0.0" });
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  try {
    await client.connect(transport);
    const token = (await readFile(join(dataDir, "token"), "utf8")).trim();
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await worker.evaluate(
      async ({ port, token }) => {
        const stored = await chrome.storage.local.get("settings");
        await chrome.storage.local.set({
          settings: { ...(stored.settings as object | undefined), port, token },
        });
      },
      { port, token },
    );
    const windowIds = (): Promise<number[]> =>
      worker.evaluate(async () => (await chrome.windows.getAll()).map((w) => w.id as number));

    // Wait until the bridge is connected: a tool call succeeds.
    await expect
      .poll(
        async () => {
          const result = await client.callTool({
            name: "tabs_context_mcp",
            arguments: { createIfEmpty: false },
          });
          return result.isError ? text(result) : "ok";
        },
        { timeout: 30_000 },
      )
      .toBe("ok");
    const before = await windowIds();
    expect(before).toHaveLength(1);

    const context1 = await client.callTool({
      name: "tabs_context_mcp",
      arguments: { createIfEmpty: true },
    });
    expect(context1.isError).toBeFalsy();
    const match =
      /^MCP group (\d+) in agent window (\d+) \(1 tab\)\n- tabId (\d+) \[active\] "(.*)" (\S+)$/.exec(
        text(context1),
      );
    expect(match, text(context1)).not.toBeNull();
    const groupId = Number(match?.[1]);
    const agentWindowId = Number(match?.[2]);
    expect(before).not.toContain(agentWindowId);

    const group = await worker.evaluate((id) => chrome.tabGroups.get(id), groupId);
    expect(group).toMatchObject({ title: "MCP Agent", color: "orange", windowId: agentWindowId });
    expect(await windowIds()).toHaveLength(2);

    const created = await client.callTool({
      name: "tabs_create_mcp",
      arguments: { url: "about:blank" },
    });
    expect(created.isError).toBeFalsy();
    const createdMatch = /^Created tabId (\d+) in MCP group (\d+): about:blank$/.exec(
      text(created),
    );
    expect(createdMatch, text(created)).not.toBeNull();
    expect(Number(createdMatch?.[2])).toBe(groupId);
    const newTab = await worker.evaluate((id) => chrome.tabs.get(id), Number(createdMatch?.[1]));
    expect(newTab).toMatchObject({ groupId, windowId: agentWindowId });
    expect(await windowIds()).toHaveLength(2);
    const firstWindowTabs = await worker.evaluate(
      (id) => chrome.tabs.query({ windowId: id }).then((tabs) => tabs.length),
      before[0] as number,
    );
    expect(firstWindowTabs).toBe(1);
  } finally {
    await client.close().catch(() => undefined);
    await context.close();
    await rm(userDataDir, { recursive: true, force: true });
    await rm(dataDir, { recursive: true, force: true });
  }
});
