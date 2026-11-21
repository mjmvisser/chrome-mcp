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

test("read_page on login.html shows the header and the email textbox", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "login.html");
  const result = await harness.callTool("read_page", { tabId });
  expect(result.isError, result.text).toBe(false);
  const [header, ...lines] = result.text.split("\n");
  expect(header).toMatch(
    new RegExp(
      `^url: ${harness.fixtureUrl("login.html")} {2}title: "Sign In" {2}viewport: \\d+x\\d+ {2}scale: [\\d.]+$`,
    ),
  );
  expect(lines).toContainEqual(expect.stringMatching(/^ +\[ref_\d+\] textbox "Email" /));
});

test("read_page on long-list.html with filter all returns in under 1 s, truncated", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "long-list.html");
  const started = performance.now();
  const result = await harness.callTool("read_page", { tabId, filter: "all" });
  const elapsed = Math.round(performance.now() - started);
  console.log(`read_page long-list.html filter=all: ${elapsed} ms`);
  expect(result.isError, result.text).toBe(false);
  expect(result.text.length).toBeLessThanOrEqual(40000 + 200);
  expect(result.text.split("\n").at(-1)).toMatch(
    /^\[truncated: \d+ more elements; use (ref_id=ref_\d+ or )?filter=interactive\]$/,
  );
  expect(elapsed).toBeLessThan(1000);
});
