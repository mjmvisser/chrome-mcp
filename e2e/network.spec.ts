import { createServer } from "node:net";
import type { Page } from "@playwright/test";
import { API_DATA_BODY, expect, openMcpTab, test, type Harness } from "./harness.js";

/** The request lines of a `read_network_requests` result: the lines that start with a method. */
const requestLines = (text: string): string[] =>
  text.split("\n").filter((line) => /^[A-Z]+ /.test(line));

async function read(
  harness: Harness,
  tabId: number,
  args: Record<string, unknown> = {},
): Promise<string> {
  const result = await harness.callTool("read_network_requests", { tabId, ...args });
  expect(result.isError, result.text).toBe(false);
  return result.text;
}

/** Open the fixture page, and empty the buffer of its page-load requests. */
async function openNetworkTab(harness: Harness): Promise<number> {
  const tabId = await openMcpTab(harness, "network.html");
  await read(harness, tabId, { clear: true });
  return tabId;
}

async function run(harness: Harness, tabId: number, code: string): Promise<string> {
  const result = await harness.callTool("javascript_tool", { tabId, code });
  expect(result.isError, result.text).toBe(false);
  return result.text;
}

/** A localhost port with no listener. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

test("OB-5: a fetch of /api/data gives GET, 200, Fetch, and the JSON body with includeBodies", async ({
  harness,
}) => {
  const tabId = await openNetworkTab(harness);
  await run(harness, tabId, 'await (await fetch("/api/data")).text()');
  const text = await read(harness, tabId, { includeBodies: true });
  expect(text).toMatch(
    /^requests: 1; dropped: 0; captureSince: \d\d:\d\d:\d\d\.\d{3}; times in UTC\n/,
  );
  const url = harness.fixtureUrl("api/data");
  const lines = text.split("\n");
  const index = lines.findIndex((line) => line.endsWith(` ${url}`));
  expect(lines[index], text).toMatch(/^GET 200 Fetch \d+ms \d+B /);
  expect(lines[index + 1]).toBe(`  response body: ${API_DATA_BODY}`);
});

test("OB-6: a request to a closed port is failed with ERR_CONNECTION_REFUSED", async ({
  harness,
}) => {
  const tabId = await openNetworkTab(harness);
  const url = `http://127.0.0.1:${await closedPort()}/missing`;
  await run(harness, tabId, `await fetch(${JSON.stringify(url)}).then(() => "ok", String)`);
  const lines = requestLines(await read(harness, tabId, { includeBodies: true }));
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^GET ERR net::ERR_CONNECTION_REFUSED Fetch \d+ms - /);
  expect(lines[0]?.endsWith(` ${url}`)).toBe(true);
});

test("OB-7: a 302 redirect gives two entries, 302 then 200, and only the last has a body", async ({
  harness,
}) => {
  const tabId = await openNetworkTab(harness);
  await run(harness, tabId, 'await (await fetch("/redirect?to=/api/data")).text()');
  const text = await read(harness, tabId, { includeBodies: true });
  const lines = text.split("\n").slice(-3);
  expect(lines[0], text).toMatch(/^GET 302 Fetch \d+ms \d+B /);
  expect(lines[0]?.endsWith(` ${harness.fixtureUrl("redirect?to=/api/data")}`)).toBe(true);
  expect(lines[1]).toMatch(/^GET 200 Fetch \d+ms \d+B /);
  expect(lines[1]?.endsWith(` ${harness.fixtureUrl("api/data")}`)).toBe(true);
  expect(lines[2]).toBe(`  response body: ${API_DATA_BODY}`);
});

test("a POST shows its request body; maxBodyBytes 0 shows the size markers; urlPattern and clear filter", async ({
  harness,
}) => {
  const tabId = await openNetworkTab(harness);
  await run(
    harness,
    tabId,
    'await (await fetch("/api/data", { method: "POST", body: "q=ä" })).text(); await (await fetch("/redirect?to=/api/data")).text()',
  );
  const full = await read(harness, tabId, { urlPattern: "\\d/API/DATA$", includeBodies: true });
  expect(requestLines(full)).toHaveLength(2);
  expect(full).toContain("\n  request body: q=ä\n");

  const omitted = await read(harness, tabId, {
    urlPattern: "\\d/api/data$",
    includeBodies: true,
    maxBodyBytes: 0,
    limit: 1,
    clear: true,
  });
  expect(requestLines(omitted)).toHaveLength(1);
  expect(omitted).toContain(`\n  response body: <body omitted, ${API_DATA_BODY.length} bytes>`);
  expect(await read(harness, tabId)).toMatch(/^requests: 0; dropped: 0; /);
});

test("a first read attaches and notes the capture start; the requests of a new page show under a page line", async ({
  harness,
}) => {
  // tabs_create_mcp does not attach the debugger, so the page-load requests are not captured.
  const created = await harness.callTool("tabs_create_mcp", {
    url: harness.fixtureUrl("network.html"),
  });
  const tabId = Number(/^Created tabId (\d+) /.exec(created.text)?.[1]);
  const first = await read(harness, tabId);
  expect(first).toMatch(
    /^requests: 0; dropped: 0; captureSince: (\d\d:\d\d:\d\d\.\d{3}); times in UTC\ncapture started at \1; reload the page to capture page-load requests$/,
  );
  await run(harness, tabId, 'await (await fetch("/api/data")).text()');
  const second = await read(harness, tabId);
  expect(second).not.toContain("capture started at");
  expect(second.split("\n").slice(1)).toEqual([
    `page: ${harness.fixtureUrl("network.html")}`,
    expect.stringMatching(/^GET 200 Fetch \d+ms \d+B http:\/\/localhost:\d+\/api\/data$/),
  ]);
});

test("a cross-site iframe: its requests are missed, its document request ends at the response, and networkidle ends (D-108)", async ({
  harness,
}) => {
  const tabId = await openNetworkTab(harness);
  const frameUrl = harness.fixtureUrl("network-frame.html", "frame.test");
  await run(
    harness,
    tabId,
    `await new Promise((resolve) => { const f = document.createElement("iframe"); f.onload = resolve; f.src = ${JSON.stringify(frameUrl)}; document.body.append(f); })`,
  );
  const page = harness.context.pages().find((p) => p.url() === harness.fixtureUrl("network.html"));
  expect(page).toBeDefined();
  const frame = page?.frames().find((f) => f.url() === frameUrl);
  // The fetch of the iframe ended.
  await expect.poll(() => frame?.title()).toBe("Network Frame Done");
  // The iframe is out of process: it is a target of its own.
  const cdp = await harness.context.newCDPSession(page as Page);
  const { targetInfos } = (await cdp.send("Target.getTargets")) as {
    targetInfos: { type: string; url: string }[];
  };
  expect(targetInfos.some((t) => t.type === "iframe" && t.url === frameUrl)).toBe(true);
  // The tab session sees the document request and its response, but not its end, so the
  // duration and the size are unknown. The fetch of the iframe is missing.
  expect(requestLines(await read(harness, tabId, { clear: true }))).toEqual([
    `GET 200 Document … - ${frameUrl}`,
  ]);
  // The response ended the entry, so clear removed it.
  expect(await read(harness, tabId)).toMatch(/^requests: 0; /);
  // The document request of the iframe does not hold the in-flight count.
  const idle = await harness.callTool("navigate", {
    tabId,
    url: harness.fixtureUrl("iframe-blocked.html"),
    waitUntil: "networkidle",
    timeoutMs: 10000,
  });
  expect(idle.text).toMatch(/ "Iframe Blocked" \(networkidle, \d+ ms\)$/);
});

test("without a navigation, the main frame id comes from the debugger target: a cross-site iframe document request ends at its response (D-108)", async ({
  harness,
}) => {
  // tabs_create_mcp does not attach. The first read attaches, and no main-frame
  // Page.frameNavigated follows, so only chrome.debugger.getTargets gives the main frame id.
  const created = await harness.callTool("tabs_create_mcp", {
    url: harness.fixtureUrl("network.html"),
  });
  const tabId = Number(/^Created tabId (\d+) /.exec(created.text)?.[1]);
  expect(await read(harness, tabId)).toMatch(/^requests: 0; /);
  const page = harness.context.pages().find((p) => p.url() === harness.fixtureUrl("network.html"));
  expect(page).toBeDefined();
  // The main frame id is the id of the tab's target.
  const cdp = await harness.context.newCDPSession(page as Page);
  const { frameTree } = (await cdp.send("Page.getFrameTree")) as {
    frameTree: { frame: { id: string } };
  };
  const { targetInfo } = (await cdp.send("Target.getTargetInfo")) as {
    targetInfo: { targetId: string };
  };
  expect(frameTree.frame.id).toBe(targetInfo.targetId);
  const frameUrl = harness.fixtureUrl("network-frame.html", "frame.test");
  await run(
    harness,
    tabId,
    `await new Promise((resolve) => { const f = document.createElement("iframe"); f.onload = resolve; f.src = ${JSON.stringify(frameUrl)}; document.body.append(f); })`,
  );
  expect(requestLines(await read(harness, tabId, { clear: true }))).toEqual([
    `GET 200 Document … - ${frameUrl}`,
  ]);
  // With an unknown main frame id, the entry would not end, and clear would keep it.
  expect(await read(harness, tabId)).toMatch(/^requests: 0; /);
});
