import type { Page } from "@playwright/test";
import { expect, openMcpTab, refOf, test, type Harness } from "./harness.js";

/** The Playwright page of a fixture that an MCP tab shows. */
function pageOf(harness: Harness, path: string): Page {
  const page = harness.context.pages().find((p) => p.url() === harness.fixtureUrl(path));
  expect(page, `no page for ${path}`).toBeDefined();
  return page as Page;
}

/** The scale `s` from the `read_page` header. */
async function scaleOf(harness: Harness, tabId: number): Promise<number> {
  const page = await harness.callTool("read_page", { tabId });
  const scale = Number(/ scale: ([\d.]+)$/.exec(page.text.split("\n")[0] ?? "")?.[1]);
  expect(scale, page.text).toBeGreaterThanOrEqual(1);
  return scale;
}

/** The center of the element `selector` of the fixture `path` in screenshot px. */
async function pointOf(
  harness: Harness,
  tabId: number,
  path: string,
  selector: string,
): Promise<number[]> {
  const scale = await scaleOf(harness, tabId);
  const center = (await pageOf(harness, path).evaluate(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
    return r ? [r.x + r.width / 2, r.y + r.height / 2] : [];
  })()`)) as number[];
  expect(center).toHaveLength(2);
  return center.map((v) => Math.round(v / scale));
}

async function refFor(harness: Harness, tabId: number, pattern: RegExp): Promise<string> {
  const page = await harness.callTool("read_page", { tabId, filter: "all" });
  return refOf(page.text, pattern);
}

async function call(harness: Harness, args: Record<string, unknown>): Promise<string> {
  const result = await harness.callTool("computer", args);
  expect(result.isError, result.text).toBe(false);
  return result.text;
}

const selection = async (page: Page): Promise<string> =>
  ((await page.evaluate('getSelection()?.toString() ?? ""')) as string).trim();
const activeId = (page: Page): Promise<unknown> => page.evaluate("document.activeElement?.id");

test("IN-3: click by ref on a button counts once with a trusted event", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "input.html");
  const ref = await refFor(harness, tabId, /button "Count"/);
  const text = await call(harness, { tabId, action: "left_click", ref });
  expect(text).toMatch(
    new RegExp(`^left_click at \\(\\d+,\\d+\\) hit button "Count" \\[${ref}\\]$`),
  );
  const page = pageOf(harness, "input.html");
  await expect(page.locator("#count")).toHaveText("1");
  await expect(page.locator("#trusted")).toHaveText("trusted: true");
});

test("IN-4: double, triple, right click, hover, and shift click", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "input.html");
  const page = pageOf(harness, "input.html");

  // The point of the first word: the left part of the paragraph box.
  const scale = await scaleOf(harness, tabId);
  const word = (await page.evaluate(`(() => {
    const range = document.createRange();
    const text = document.getElementById("words").firstChild;
    range.setStart(text, 0);
    range.setEnd(text, 5);
    const r = range.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`)) as number[];
  const coordinate = word.map((v) => Math.round(v / scale));
  await call(harness, { tabId, action: "double_click", coordinate });
  expect(await selection(page)).toBe("alpha");
  await call(harness, { tabId, action: "triple_click", coordinate });
  expect(await selection(page)).toBe("alpha beta gamma");

  await call(harness, {
    tabId,
    action: "right_click",
    ref: await refFor(harness, tabId, /button "Menu target"/),
  });
  await expect(page.locator("#menu-status")).toHaveText("contextmenu");

  await call(harness, {
    tabId,
    action: "hover",
    ref: await refFor(harness, tabId, /button "Hover target"/),
  });
  await expect(page.locator("#hover-status")).toHaveText("mouseenter");

  await call(harness, {
    tabId,
    action: "left_click",
    ref: await refFor(harness, tabId, /button "Shift target"/),
    modifiers: ["shift"],
  });
  await expect(page.locator("#shift-status")).toHaveText("shiftKey: true");
});

test("a click on a covered ref warns and names the covering element", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "input.html");
  const ref = await refFor(harness, tabId, /button "Covered button"/);
  const text = await call(harness, { tabId, action: "left_click", ref });
  expect(text).toMatch(/\nwarning: covered by \S+ \[ref_\d+\]$/);
});

test("B-104: a ref click on a link that navigates gives no covered warning", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "navigate-link.html");
  const ref = await refFor(harness, tabId, /link "Next page"/);
  const text = await call(harness, { tabId, action: "left_click", ref });
  expect(text).not.toContain("covered by");
  await expect
    .poll(() => harness.context.pages().some((p) => p.url() === harness.fixtureUrl("page2.html")))
    .toBe(true);
});

test("a coordinate outside the viewport gives INVALID_ARGUMENT", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "input.html");
  const result = await harness.callTool("computer", {
    tabId,
    action: "left_click",
    coordinate: [100000, 10],
  });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/^INVALID_ARGUMENT: The point \(100000,10\) is outside the viewport/);
});

test("CS-3 and CS-14: click a button in an open shadow root by ref, with no warning", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "shadow.html");
  const ref = await refFor(harness, tabId, /button "Shadow button"/);
  const text = await call(harness, { tabId, action: "left_click", ref });
  expect(text).toBe(
    `left_click at ${/\(\d+,\d+\)/.exec(text)?.[0] ?? "?"} hit button "Shadow button" [${ref}]`,
  );
  expect(text).not.toContain("warning");
  await expect(pageOf(harness, "shadow.html").locator("#status")).toHaveText("Clicked");
});

test("IN-9: type with a newline into a textarea gives two lines", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "input.html");
  await call(harness, {
    tabId,
    action: "left_click",
    ref: await refFor(harness, tabId, /textbox "Notes"/),
  });
  expect(await call(harness, { tabId, action: "type", text: "first\nsecond" })).toBe(
    "type: inserted 12 characters",
  );
  await expect(pageOf(harness, "input.html").locator("#notes")).toHaveValue("first\nsecond");
});

test("IN-22: with the focus in a cross-origin iframe, type inserts into the frame and warns", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "focus-frame.html");
  const page = pageOf(harness, "focus-frame.html");
  const frameUrl = harness.fixtureUrl("input.html", "frame.test");
  await expect.poll(() => page.frames().some((f) => f.url() === frameUrl)).toBe(true);
  const frame = page.frames().find((f) => f.url() === frameUrl);
  if (!frame) throw new Error("no frame");
  const email = await refFor(harness, tabId, /textbox "Email"/);
  await call(harness, { tabId, action: "left_click", ref: email });

  // A trusted click moves the focus into a field of the frame.
  const field = frame.locator("#first");
  await field.scrollIntoViewIfNeeded();
  const box = await field.boundingBox();
  if (!box) throw new Error("no box for #first");
  const scale = await scaleOf(harness, tabId);
  const coordinate = [box.x + box.width / 2, box.y + box.height / 2].map((v) =>
    Math.round(v / scale),
  );
  await call(harness, { tabId, action: "left_click", coordinate });

  // Input.insertText goes to the focused frame. The field of the top document stays empty.
  expect(await call(harness, { tabId, action: "type", text: "a@b.test" })).toMatch(
    /^type: inserted 8 characters\nwarning: focus is on iframe "Other origin" \[ref_\d+\], not on an editable element$/,
  );
  await expect(field).toHaveValue("a@b.test");
  await expect(page.locator("#email")).toHaveValue("");

  // With the focus on the field of the top document, type gives no warning.
  await call(harness, { tabId, action: "left_click", ref: email });
  expect(await call(harness, { tabId, action: "type", text: "x" })).toBe(
    "type: inserted 1 characters",
  );
  await expect(page.locator("#email")).toHaveValue("x");
});

test("IN-15: Enter submits a form, Tab moves focus, Escape closes a modal", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "input.html");
  const page = pageOf(harness, "input.html");
  await call(harness, {
    tabId,
    action: "left_click",
    ref: await refFor(harness, tabId, /textbox "First"/),
  });
  await call(harness, { tabId, action: "type", text: "abc" });
  expect(await call(harness, { tabId, action: "key", text: "Tab" })).toBe("key Tab x1");
  expect(await activeId(page)).toBe("next");
  await call(harness, { tabId, action: "key", text: "shift+Tab" });
  expect(await activeId(page)).toBe("first");
  await call(harness, { tabId, action: "key", text: "Enter" });
  await expect(page.locator("#submitted")).toHaveText("submitted abc");

  await call(harness, {
    tabId,
    action: "left_click",
    ref: await refFor(harness, tabId, /button "Open modal"/),
  });
  await expect(page.locator("#modal")).toBeVisible();
  await call(harness, { tabId, action: "key", text: "Escape" });
  await expect(page.locator("#modal")).toBeHidden();
});

test("IN-16: scroll the page and an inner panel; scroll_to brings a ref into view", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "scroll.html");
  const page = pageOf(harness, "scroll.html");
  const scrollY = async (): Promise<number> => (await page.evaluate("scrollY")) as number;
  const panelTop = async (): Promise<number> =>
    (await page.evaluate('document.getElementById("panel").scrollTop')) as number;

  // The panel first: a page scroll moves the panel out of the viewport.
  const panel = await pointOf(harness, tabId, "scroll.html", "#panel");
  await call(harness, {
    tabId,
    action: "scroll",
    scroll_direction: "down",
    scroll_amount: 1,
    coordinate: panel,
  });
  await expect.poll(panelTop).toBe(100);
  expect(await scrollY()).toBe(0);

  const text = await call(harness, {
    tabId,
    action: "scroll",
    scroll_direction: "down",
    scroll_amount: 3,
  });
  expect(text).toMatch(/^scroll down 3 at \(\d+,\d+\): scrollX=0 scrollY=\d+ \(CSS px\)$/);
  await expect.poll(scrollY).toBe(300);
  expect(await panelTop()).toBe(100);

  const ref = await refFor(harness, tabId, /button "Far button"/);
  const scrolled = await call(harness, { tabId, action: "scroll_to", ref });
  expect(scrolled).toMatch(new RegExp(`^scroll_to ${ref}: box \\(\\d+,\\d+,\\d+,\\d+\\)$`));
  await expect(page.locator("#far")).toBeInViewport();
});

test("IN-8: left_click_drag moves an HTML5 drag item (dnd) and a pointer slider (mouse)", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "drag.html");
  const page = pageOf(harness, "drag.html");

  const dnd = await call(harness, {
    tabId,
    action: "left_click_drag",
    start_coordinate: await pointOf(harness, tabId, "drag.html", "#source"),
    coordinate: await pointOf(harness, tabId, "drag.html", "#target"),
  });
  expect(dnd).toMatch(/ mode: dnd$/);
  await expect(page.locator("#dnd-status")).toHaveText("Dropped item");
  await expect(page.locator("#target #source")).toHaveCount(1);

  const scale = await scaleOf(harness, tabId);
  const thumb = await pointOf(harness, tabId, "drag.html", "#thumb");
  const end = [(thumb[0] ?? 0) + Math.round(150 / scale), thumb[1] ?? 0];
  const slider = await call(harness, {
    tabId,
    action: "left_click_drag",
    start_coordinate: thumb,
    coordinate: end,
  });
  expect(slider).toMatch(/ mode: mouse$/);
  const value = Number(await page.locator("#slider-status").textContent());
  expect(value).toBeGreaterThanOrEqual(140);
  expect(value).toBeLessThanOrEqual(160);
});

test("DL-4: a trusted click on a file input opens no chooser and names upload_image", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "input.html");
  const ref = await refFor(harness, tabId, /button "Upload"|"Upload"/);
  const result = await harness.callTool("computer", { tabId, action: "left_click", ref });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toBe(
    "File chooser intercepted. Use upload_image with the ref of the file input (read_page shows hidden file inputs).",
  );
  // The tab still takes calls: no native chooser blocks it.
  expect((await harness.callTool("get_page_text", { tabId })).isError).toBe(false);
});
