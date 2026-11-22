import { expect, openMcpTab, test } from "./harness.js";

test("IN-10: javascript_tool on a page with CSP script-src 'self' returns document.title", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "csp.html");
  const result = await harness.callTool("javascript_tool", { tabId, code: "document.title" });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toBe('type: string\n"Strict CSP"');
});

test("IN-11: javascript_tool awaits a promise and returns its value", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "page2.html");
  const result = await harness.callTool("javascript_tool", {
    tabId,
    code: "await new Promise(r => setTimeout(() => r(5), 100))",
  });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toBe("type: number\n5");
});

test("IN-12: document.body gives HTMLBodyElement; a cyclic object gives [Circular]", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "page2.html");
  const body = await harness.callTool("javascript_tool", { tabId, code: "document.body" });
  expect(body.isError, body.text).toBe(false);
  expect(body.text).toBe("type: HTMLBodyElement\nbody");

  const cyclic = await harness.callTool("javascript_tool", {
    tabId,
    code: "const a = { n: 1, big: 2n, list: [1, 2] }; a.self = a; a",
  });
  expect(cyclic.isError, cyclic.text).toBe(false);
  expect(cyclic.text).toBe('type: Object\n{"n":1,"big":"2n","list":[1,2],"self":"[Circular]"}');
});

test("IN-14: an exception returns isError with the message and a stack", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "page2.html");
  const result = await harness.callTool("javascript_tool", {
    tabId,
    code: 'function thrower() { throw new Error("x"); }\nthrower()',
  });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/^Error: x\n\s+at thrower /);
});

test("IN-18: a synchronous busy loop with timeoutMs 500 returns TIMEOUT within 3 s, and the tab still works", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "page2.html");
  const started = Date.now();
  const result = await harness.callTool("javascript_tool", {
    tabId,
    code: "while (true) {}",
    timeoutMs: 500,
  });
  expect(Date.now() - started).toBeLessThan(3000);
  expect(result.isError, result.text).toBe(true);
  expect(result.text).toMatch(/^TIMEOUT: .*\nHint: .*`navigate` `reload`/);

  const next = await harness.callTool("javascript_tool", { tabId, code: "1 + 1" });
  expect(next.isError, next.text).toBe(false);
  expect(next.text).toBe("type: number\n2");
});

test("a busy loop after an await returns TIMEOUT within timeoutMs + 2 s (D-089)", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "page2.html");
  const started = Date.now();
  const result = await harness.callTool("javascript_tool", {
    tabId,
    code: "await new Promise(r => setTimeout(r, 50)); while (true) {}",
    timeoutMs: 500,
  });
  expect(Date.now() - started).toBeLessThan(2500);
  expect(result.isError, result.text).toBe(true);
  expect(result.text).toMatch(/^TIMEOUT: /);
});

test("D-089: after a busy loop after an await, navigate reload loads the page and javascript_tool works", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "page2.html");
  const stuck = await harness.callTool("javascript_tool", {
    tabId,
    code: "await new Promise(r => setTimeout(r, 50)); while (true) {}",
    timeoutMs: 500,
  });
  expect(stuck.text).toMatch(/^TIMEOUT: /);

  const reloaded = await harness.callTool("navigate", {
    tabId,
    url: "reload",
    waitUntil: "load",
    timeoutMs: 10000,
  });
  expect(reloaded.isError, reloaded.text).toBe(false);
  expect(reloaded.text).toMatch(/"Fixture Page 2" \(load, \d+ ms\)$/);

  const next = await harness.callTool("javascript_tool", { tabId, code: "1 + 1" });
  expect(next.isError, next.text).toBe(false);
  expect(next.text).toBe("type: number\n2");
});

test("alert(1) in the code returns Dialog open; after handle_dialog the tab works", async ({
  harness,
}) => {
  // Playwright dismisses a dialog when no listener exists.
  harness.context.on("dialog", () => undefined);
  const tabId = await openMcpTab(harness, "page2.html");
  const result = await harness.callTool("javascript_tool", { tabId, code: "alert(1)" });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toBe('Dialog open: alert "1"\nHint: Use `computer` `handle_dialog`.');

  const answered = await harness.callTool("computer", {
    tabId,
    action: "handle_dialog",
    accept: true,
  });
  expect(answered.text).toBe('Dialog alert "1" accepted');
  const next = await harness.callTool("javascript_tool", { tabId, code: "document.title" });
  expect(next.text).toBe('type: string\n"Fixture Page 2"');
});

test("EX-24: on a discarded MCP tab, inactive or active, javascript_tool and navigate reload work", async ({
  harness,
}) => {
  const discard = (tabId: number): Promise<number> =>
    harness.worker.evaluate(async (id) => {
      const tab = await chrome.tabs.discard(id);
      if (tab?.id === undefined || !tab.discarded) throw new Error(`tab ${id} was not discarded`);
      return tab.id;
    }, tabId);
  const title = async (tabId: number, expected: string): Promise<void> => {
    const result = await harness.callTool("javascript_tool", {
      tabId,
      code: "document.title",
      timeoutMs: 5000,
    });
    expect(result.isError, result.text).toBe(false);
    expect(result.text).toBe(`type: string\n"${expected}"`);
  };

  const inactive = await openMcpTab(harness, "page2.html");
  const active = await openMcpTab(harness, "index.html");

  // The gate reloads a discarded tab before the debugger attach.
  const first = await discard(inactive);
  expect(first).not.toBe(inactive);
  await title(first, "Fixture Page 2");

  // `navigate` loads a discarded tab without the debugger.
  const second = await discard(first);
  const reloaded = await harness.callTool("navigate", {
    tabId: second,
    url: "reload",
    waitUntil: "load",
    timeoutMs: 10000,
  });
  expect(reloaded.isError, reloaded.text).toBe(false);
  expect(reloaded.text).toMatch(/"Fixture Page 2" \(load, \d+ ms\)$/);
  await title(second, "Fixture Page 2");

  const third = await discard(active);
  await title(third, "Fixture Index");
});
