import { expect, openMcpTab, refOf, test } from "./harness.js";

test("CS-13: read_page with filter all, depth 2, and ref_id on login.html", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "login.html");

  const interactive = await harness.callTool("read_page", { tabId });
  expect(interactive.isError, interactive.text).toBe(false);
  const [header, ...interactiveLines] = interactive.text.split("\n");
  expect(header).toMatch(
    new RegExp(
      `^url: ${harness.fixtureUrl("login.html")} {2}title: "Sign In" {2}viewport: \\d+x\\d+ {2}scale: [\\d.]+$`,
    ),
  );
  expect(interactiveLines).toContainEqual(expect.stringMatching(/^ +\[ref_\d+\] textbox "Email" /));
  expect(interactiveLines).not.toContainEqual(expect.stringMatching(/\] (label|p)\b/));

  // `all` adds the content lines: labels and paragraphs.
  const all = await harness.callTool("read_page", { tabId, filter: "all" });
  expect(all.isError, all.text).toBe(false);
  const allLines = all.text.split("\n").slice(1);
  expect(allLines).toContainEqual(expect.stringMatching(/^ +\[ref_\d+\] label "Email"$/));
  expect(allLines).toContainEqual(expect.stringMatching(/^ +\[ref_\d+\] p$/));
  expect(allLines.length).toBeGreaterThan(interactiveLines.length);

  // `depth: 2` keeps main and its children. The form controls are level 4.
  const shallow = await harness.callTool("read_page", { tabId, filter: "all", depth: 2 });
  expect(shallow.isError, shallow.text).toBe(false);
  const shallowLines = shallow.text.split("\n").slice(1);
  expect(shallowLines[0]).toMatch(/^\[ref_\d+\] main$/);
  expect(shallowLines).toContainEqual(expect.stringMatching(/^ {2}\[ref_\d+\] form$/));
  for (const line of shallowLines) expect(line).toMatch(/^( {2})?\[ref_\d+\] /);
  expect(shallow.text).not.toContain("textbox");

  // `ref_id` roots the output at the form: the form line has indent 0.
  const form = refOf(shallow.text, /\] form$/);
  const rooted = await harness.callTool("read_page", { tabId, filter: "all", ref_id: form });
  expect(rooted.isError, rooted.text).toBe(false);
  const rootedLines = rooted.text.split("\n").slice(1);
  expect(rootedLines[0]).toBe(`[${form}] form`);
  expect(rootedLines).toContainEqual(expect.stringMatching(/^ {4}\[ref_\d+\] textbox "Email" /));
  expect(rooted.text).not.toContain("heading");
  expect(rooted.text).not.toContain("link");

  // `depth` counts from the `ref_id` root.
  const rootedShallow = await harness.callTool("read_page", {
    tabId,
    filter: "all",
    ref_id: form,
    depth: 1,
  });
  expect(rootedShallow.isError, rootedShallow.text).toBe(false);
  expect(rootedShallow.text.split("\n").slice(1)).toEqual([
    `[${form}] form`,
    ...rootedLines.filter((l) => /^ {2}\[/.test(l)),
  ]);

  const unknown = await harness.callTool("read_page", { tabId, ref_id: "ref_9999" });
  expect(unknown.isError).toBe(true);
  expect(unknown.text).toMatch(/^REF_NOT_FOUND: /);

  // D-056: a malformed ref fails schema validation before the handler runs.
  const malformed = await harness.callTool("read_page", { tabId, ref_id: "12" });
  expect(malformed.isError).toBe(true);
  expect(malformed.text).toContain("Input validation error");
});

// The M4 milestone check.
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

test("a control in a disabled fieldset is disabled in read_page and form_input", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "login.html");
  const page = harness.context.pages().find((p) => p.url() === harness.fixtureUrl("login.html"));
  expect(page).toBeDefined();
  await page
    ?.locator("#login")
    .evaluate((form) =>
      form.insertAdjacentHTML(
        "beforeend",
        '<fieldset disabled><input id="locked" aria-label="Locked"></fieldset>',
      ),
    );

  const result = await harness.callTool("read_page", { tabId });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toMatch(/\] textbox "Locked" value="" disabled$/m);

  const locked = refOf(result.text, /\] textbox "Locked" /);
  const input = await harness.callTool("form_input", { tabId, ref: locked, value: "x" });
  expect(input.isError).toBe(true);
  expect(input.text).toMatch(/^INVALID_ARGUMENT: .*is disabled/);
});
