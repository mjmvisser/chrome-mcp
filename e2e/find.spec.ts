import { expect, test, type Harness } from "./harness.js";

/** Open a fixture page in an MCP tab and return its id. */
async function openMcpTab(harness: Harness, path: string): Promise<number> {
  const created = await harness.callTool("tabs_create_mcp", { url: "about:blank" });
  const match = /^Created tabId (\d+) /.exec(created.text);
  expect(match, created.text).not.toBeNull();
  const tabId = Number(match?.[1]);
  const loaded = await harness.callTool("navigate", {
    tabId,
    url: harness.fixtureUrl(path),
    waitUntil: "load",
  });
  expect(loaded.isError, loaded.text).toBe(false);
  return tabId;
}

test('find "email field" on login.html returns the email textbox first, box in screenshot px', async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "login.html");
  const result = await harness.callTool("find", { tabId, query: "email field" });
  expect(result.isError, result.text).toBe(false);
  const first = result.text.split("\n")[0] ?? "";
  const line =
    /^\[ref_\d+\] textbox "Email" box=\((\d+),(\d+),(\d+),(\d+)\) score=(\d\.\d\d)$/.exec(first);
  expect(line, result.text).not.toBeNull();

  const page = await harness.callTool("read_page", { tabId });
  const scale = Number(/ scale: ([\d.]+)$/.exec(page.text.split("\n")[0] ?? "")?.[1]);
  expect(scale).toBeGreaterThanOrEqual(1);

  const rect = await harness.worker.evaluate(async (id) => {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: id, frameIds: [0] },
      func: () => {
        type Rect = { x: number; y: number; width: number; height: number };
        const page = globalThis as unknown as {
          document: { getElementById(id: string): { getBoundingClientRect(): Rect } | null };
        };
        const r = page.document.getElementById("email")?.getBoundingClientRect();
        return r ? [r.x, r.y, r.width, r.height] : [];
      },
    });
    return injection?.result as number[];
  }, tabId);
  expect(rect).toHaveLength(4);
  expect(line?.slice(1, 5).map(Number)).toEqual(rect.map((v) => Math.round(v / scale)));
});
