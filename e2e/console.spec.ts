import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, openMcpTab, test, type Harness } from "./harness.js";

/** An extension that logs from its content script and from a script that it adds to the page. */
const consoleExtensionDir = fileURLToPath(new URL("fixtures/console-extension", import.meta.url));

/** The entry lines of a `read_console_messages` result: the lines that start with a time. */
const entryLines = (text: string): string[] =>
  text.split("\n").filter((line) => /^\[\d\d:\d\d:\d\d\.\d{3}\] /.test(line));

async function read(
  harness: Harness,
  tabId: number,
  args: Record<string, unknown> = {},
): Promise<string> {
  const result = await harness.callTool("read_console_messages", { tabId, ...args });
  expect(result.isError, result.text).toBe(false);
  return result.text;
}

test("OB-1: log, warn, error, and an uncaught exception appear with the correct levels", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "console.html");
  const text = await read(harness, tabId);
  expect(text).toMatch(
    /^entries: 5; dropped: 0; captureSince: \d\d:\d\d:\d\d\.\d{3}; times in UTC\n/,
  );
  const lines = entryLines(text);
  expect(lines).toHaveLength(5);
  expect(lines[0]).toMatch(/\] log {3}plain log 42 \(console\.html:12:\d+\)$/);
  expect(lines[1]).toMatch(/\] warn {2}API warning \(console\.html:13:\d+\)$/);
  expect(lines[2]).toMatch(/\] error api failure \{code: 500\} \(console\.html:14:\d+\)$/);
  expect(lines[3]).toMatch(/\] info {2}Not an api line \(console\.html:15:\d+\)$/);
  expect(lines[4]).toMatch(/\] error Uncaught Error: fixture boom$/);
  expect(text).toMatch(/\(console\.html:19:\d+\)$/);
});

test("OB-2: onlyErrors returns the console.error entry and the exception only", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "console.html");
  const text = await read(harness, tabId, { onlyErrors: true });
  const lines = entryLines(text);
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain("error api failure");
  expect(lines[1]).toContain("error Uncaught Error: fixture boom");
});

test("OB-3: pattern ^api filters by text without case", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "console.html");
  const lines = entryLines(await read(harness, tabId, { pattern: "^api" }));
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain("API warning");
  expect(lines[1]).toContain("api failure");
});

test("OB-4: clear empties the buffer after the read", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "console.html");
  expect(entryLines(await read(harness, tabId, { clear: true }))).toHaveLength(5);
  const after = await read(harness, tabId);
  expect(after).toMatch(/^entries: 0; dropped: 0; /);
  expect(entryLines(after)).toHaveLength(0);
});

test("an invalid pattern gives INVALID_ARGUMENT", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "console.html");
  const result = await harness.callTool("read_console_messages", { tabId, pattern: "(" });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/^INVALID_ARGUMENT: pattern is not a valid regular expression/);
});

test("a first read attaches, returns the messages that Chrome replays, and notes the capture start", async ({
  harness,
}) => {
  // tabs_create_mcp does not attach the debugger, so the page logs before capture starts.
  const created = await harness.callTool("tabs_create_mcp", {
    url: harness.fixtureUrl("console.html"),
  });
  const tabId = Number(/^Created tabId (\d+) /.exec(created.text)?.[1]);
  const title = async (): Promise<string> => (await harness.callTool("tabs_context_mcp")).text;
  await expect.poll(title).toContain(`tabId ${tabId} [active] "Console Fixture Logged"`);

  const first = await read(harness, tabId);
  expect(first).toMatch(/\nCapture started at \d\d:\d\d:\d\d\.\d{3} when the debugger attached\./);
  const lines = entryLines(first);
  expect(lines.map((l) => l.slice(15, 20))).toEqual(["log  ", "warn ", "error", "info ", "error"]);

  // A second read gives the same entries without the note.
  const second = await read(harness, tabId);
  expect(second).not.toContain("Capture started at");
  expect(entryLines(second)).toEqual(lines);
});

test("entries stay after a navigation", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "console.html");
  const loaded = await harness.callTool("navigate", {
    tabId,
    url: harness.fixtureUrl("page2.html"),
  });
  expect(loaded.isError, loaded.text).toBe(false);
  const logged = await harness.callTool("javascript_tool", {
    tabId,
    code: 'console.log("on page2"); 1',
  });
  expect(logged.isError, logged.text).toBe(false);
  const text = await read(harness, tabId);
  const lines = entryLines(text);
  expect(lines.slice(0, 5).map((l) => l.slice(15, 20))).toEqual([
    "log  ",
    "warn ",
    "error",
    "info ",
    "error",
  ]);
  // page2.html asks for a favicon, so a browser entry for the 404 can come before or after
  // "on page2". A page line comes before the entries of each page (D-102).
  expect(
    lines.some((l) => / log {3}on page2$/.test(l)),
    text,
  ).toBe(true);
  expect(text.split("\n").filter((line) => line.startsWith("page: "))).toEqual([
    `page: ${harness.fixtureUrl("console.html")}`,
    `page: ${harness.fixtureUrl("page2.html")}`,
  ]);
});

test("1500 logs from one loop: 1000 kept, dropped 500, none lost to the dedupe", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "console.html");
  await read(harness, tabId, { clear: true });
  const run = await harness.callTool("javascript_tool", {
    tabId,
    code: 'for (let i = 0; i < 1500; i++) console.log("n" + i); 1',
  });
  expect(run.isError, run.text).toBe(false);
  const text = await read(harness, tabId, { limit: 1000 });
  expect(text).toMatch(/^entries: 1000; dropped: 500; /);
  const lines = entryLines(text);
  expect(lines[0]).toMatch(/ log {3}n500$/);
  expect(lines[999]).toMatch(/ log {3}n1499$/);
});

test.describe("with another extension that logs in the page", () => {
  test.use({ harnessOptions: { otherExtensionDirs: [consoleExtensionDir] } });

  test("OB-14: the messages and exceptions of the other extension do not appear (D-131)", async ({
    harness,
  }) => {
    const tabId = await openMcpTab(harness, "console.html");
    const page = harness.context
      .pages()
      .find((p) => p.url() === harness.fixtureUrl("console.html"));
    expect(page).toBeDefined();
    const html = page!.locator("html");
    await expect(html).toHaveAttribute("data-ext-injected", "1");
    // The content script listeners log and throw during the dispatch. The message listeners of
    // the injected script run later, from a task.
    const trigger = await harness.callTool("javascript_tool", {
      tabId,
      code: 'document.dispatchEvent(new Event("ext-log")); window.postMessage("ext-log", "*"); 1',
    });
    expect(trigger.isError, trigger.text).toBe(false);
    await expect(html).toHaveAttribute("data-ext-logged", "1");
    const run = await harness.callTool("javascript_tool", {
      tabId,
      code: 'console.log("page after the event"); 1',
    });
    expect(run.isError, run.text).toBe(false);
    const text = await read(harness, tabId);
    expect(text).not.toContain("ext: ");
    expect(entryLines(text).map((l) => l.slice(15))).toEqual([
      expect.stringMatching(/^log {3}plain log 42 /),
      expect.stringMatching(/^warn {2}API warning /),
      expect.stringMatching(/^error api failure /),
      expect.stringMatching(/^info {2}Not an api line /),
      expect.stringMatching(/^error Uncaught Error: fixture boom$/),
      "log   page after the event",
    ]);
  });

  test("OB-14: a first read drops the extension entries that Runtime.enable replays", async ({
    harness,
  }) => {
    // tabs_create_mcp does not attach the debugger, so all entries come from the replay.
    const created = await harness.callTool("tabs_create_mcp", {
      url: harness.fixtureUrl("console.html"),
    });
    const tabId = Number(/^Created tabId (\d+) /.exec(created.text)?.[1]);
    const pageOf = (): Page | undefined =>
      harness.context.pages().find((p) => p.url() === harness.fixtureUrl("console.html"));
    await expect.poll(pageOf).toBeDefined();
    const page = pageOf();
    const html = page!.locator("html");
    await expect(html).toHaveAttribute("data-ext-injected", "1");
    // The content script listeners log with a page frame on the stack. Only the context rule
    // drops them.
    await page!.evaluate(
      `document.dispatchEvent(new Event("ext-log")); window.postMessage("ext-log", "*")`,
    );
    await expect(html).toHaveAttribute("data-ext-logged", "1");
    const text = await read(harness, tabId);
    expect(text).toContain("Capture started at");
    expect(text).not.toContain("ext: ");
    expect(entryLines(text)).toHaveLength(5);
  });
});
