import { expect, test } from "./harness.js";

test("CS-8: get_page_text on the article fixture uses Readability and drops header, nav, and footer", async ({
  harness,
}) => {
  const created = await harness.callTool("tabs_create_mcp", { url: "about:blank" });
  const match = /^Created tabId (\d+) /.exec(created.text);
  expect(match, created.text).not.toBeNull();
  const tabId = Number(match?.[1]);
  const url = harness.fixtureUrl("article.html");
  const nav = await harness.callTool("navigate", { tabId, url });
  expect(nav.isError, nav.text).toBe(false);

  const result = await harness.callTool("get_page_text", { tabId });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toMatch(
    new RegExp(`^title: Article Fixture\\nurl: ${url}\\nsource: readability\\n\\n`),
  );
  expect(result.text).toContain("Harmonic constituents");
  expect(result.text).toContain("- M2: principal lunar semidiurnal, period 12.42 hours");
  expect(result.text).not.toContain("NAV-MARKER");
  expect(result.text).not.toContain("FOOTER-MARKER");
  expect(result.text).not.toContain("HEADER-MARKER");
});
