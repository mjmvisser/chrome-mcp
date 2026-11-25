import type { Page } from "@playwright/test";
import { expect, openMcpTab, refOf, test, type Harness } from "./harness.js";

/** The Playwright page of a fixture that an MCP tab shows. */
function pageOf(harness: Harness, path: string): Page {
  const page = harness.context.pages().find((p) => p.url() === harness.fixtureUrl(path));
  expect(page, `no page for ${path}`).toBeDefined();
  return page as Page;
}

/** A 1x1 PNG, 70 bytes. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("CS-9: upload to a hidden file input: the change handler shows the file name and size", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "file-input.html");
  const page = pageOf(harness, "file-input.html");
  await expect(page.locator("#single")).toBeHidden();
  const tree = await harness.callTool("read_page", { tabId });
  const single = refOf(tree.text, /input "Choose file" type=file hidden/);

  // base64 without mimeType: the type comes from the first bytes (D-110).
  const result = await harness.callTool("upload_image", {
    tabId,
    base64: PNG_BASE64,
    ref: single,
  });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toMatch(
    new RegExp(`^Uploaded upload\\.png \\(image/png, 70 bytes\\) to file input .*\\[${single}\\]$`),
  );
  await expect(page.locator("#single-status")).toHaveText("upload.png (70 bytes)");

  // An imageId from a screenshot goes to the input with `multiple` and `accept="image/*"`.
  const shot = await harness.callTool("computer", { tabId, action: "screenshot" });
  const shotMeta = (shot.content[1] as { text: string }).text;
  const imageId = /imageId=(img_\d+)/.exec(shotMeta)?.[1] ?? "";
  expect(imageId, shotMeta).not.toBe("");
  const size = Buffer.from((shot.content[0] as { data: string }).data, "base64").length;
  const images = refOf(tree.text, /input "Choose images" type=file/);
  const fromShot = await harness.callTool("upload_image", { tabId, imageId, ref: images });
  expect(fromShot.isError, fromShot.text).toBe(false);
  expect(fromShot.text).not.toContain("warning");
  await expect(page.locator("#images-status")).toHaveText(`${imageId}.jpg (${size} bytes)`);
});

test("CS-10: drop upload onto a drop zone: the drop handler receives one file", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "drop-zone.html");
  const header = (await harness.callTool("read_page", { tabId })).text.split("\n")[0] ?? "";
  const scale = Number(/ scale: ([\d.]+)$/.exec(header)?.[1]);
  expect(scale, header).toBeGreaterThanOrEqual(1);
  const page = pageOf(harness, "drop-zone.html");
  const center = (await page.evaluate(`(() => {
    const r = document.querySelector("#zone").getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`)) as number[];
  const coordinate = center.map((v) => Math.round(v / scale));

  const result = await harness.callTool("upload_image", {
    tabId,
    base64: PNG_BASE64,
    filename: "photo.png",
    coordinate,
  });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toMatch(/^Dropped photo\.png \(image\/png, 70 bytes\) on div \[ref_\d+\]$/);
  await expect(page.locator("#status")).toHaveText("1 file(s): photo.png");
});

test("CS-16: a coordinate drop reaches a drop zone in an open shadow root and names it (D-132)", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "drop-zone.html");
  const header = (await harness.callTool("read_page", { tabId })).text.split("\n")[0] ?? "";
  const scale = Number(/ scale: ([\d.]+)$/.exec(header)?.[1]);
  expect(scale, header).toBeGreaterThanOrEqual(1);
  const page = pageOf(harness, "drop-zone.html");
  const center = (await page.evaluate(`(() => {
    const inner = document.querySelector("#shadow-host").shadowRoot.querySelector("#inner");
    const r = inner.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`)) as number[];
  const coordinate = center.map((v) => Math.round(v / scale));

  const result = await harness.callTool("upload_image", {
    tabId,
    base64: PNG_BASE64,
    filename: "shadow.png",
    coordinate,
  });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toMatch(
    /^Dropped shadow\.png \(image\/png, 70 bytes\) on region "Shadow drop zone" \[ref_\d+\]$/,
  );
  await expect(page.locator("#shadow-status")).toHaveText("1 file(s): shadow.png");
  await expect(page.locator("#status")).toHaveText("No drop");
});

test.describe("without file access", () => {
  test.use({ harnessOptions: { fileAccess: false } });

  test("DL-5: upload_image with a host path and no file access returns FILE_ACCESS_REQUIRED", async ({
    harness,
  }) => {
    expect(await harness.worker.evaluate(() => chrome.extension.isAllowedFileSchemeAccess())).toBe(
      false,
    );
    const tabId = await openMcpTab(harness, "file-input.html");
    const tree = await harness.callTool("read_page", { tabId });
    const single = refOf(tree.text, /input "Choose file" type=file hidden/);

    const result = await harness.callTool("upload_image", {
      tabId,
      path: "/etc/hostname",
      ref: single,
    });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/^FILE_ACCESS_REQUIRED: /);
    expect(result.text).toContain('Hint: Ask the user to turn on "Allow access to file URLs"');
    const page = pageOf(harness, "file-input.html");
    await expect(page.locator("#single-status")).toHaveText("No file");
    // The extension removed its target mark (TSD-06 section 8, step 5).
    expect(await page.locator("[data-lcm-target]").count()).toBe(0);
  });
});

test("upload_image with a host path and file access sets the file", async ({ harness }) => {
  // Chromium runs in the container, so a container file is a host file here.
  const tabId = await openMcpTab(harness, "file-input.html");
  const tree = await harness.callTool("read_page", { tabId });
  const single = refOf(tree.text, /input "Choose file" type=file hidden/);
  const result = await harness.callTool("upload_image", {
    tabId,
    path: "/etc/hostname",
    ref: single,
  });
  expect(result.isError, result.text).toBe(false);
  expect(result.text).toBe(`Uploaded /etc/hostname to file input input "Choose file" [${single}]`);
  const page = pageOf(harness, "file-input.html");
  await expect(page.locator("#single-status")).toHaveText(/^hostname \(\d+ bytes\)$/);
  expect(await page.locator("[data-lcm-target]").count()).toBe(0);
});
