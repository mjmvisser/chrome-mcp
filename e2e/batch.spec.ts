import { expect, openMcpTab, test } from "./harness.js";

type Content = { type: string; text?: string; data?: string; mimeType?: string }[];

test("BT-1: click, type, key, and screenshot run in one browser_batch call", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "input.html");
  const page = harness.context.pages().find((p) => p.url() === harness.fixtureUrl("input.html"));
  expect(page).toBeDefined();

  // Coordinates in the items refer to the last screenshot before the batch (D-160).
  const before = await harness.callTool("computer", { tabId, action: "screenshot" });
  const meta = (before.content as Content)[1]?.text ?? "";
  const scale = Number(/ scale=([\d.]+)$/.exec(meta)?.[1]);
  expect(scale, meta).toBeGreaterThanOrEqual(1);
  const center = (await page?.evaluate(`(() => {
    const r = document.getElementById("first").getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`)) as number[];
  const coordinate = center.map((v) => Math.round(v / scale));

  const result = await harness.callTool("browser_batch", {
    actions: [
      { name: "computer", input: { tabId, action: "left_click", coordinate } },
      { name: "computer", input: { tabId, action: "type", text: "Ada" } },
      { name: "computer", input: { tabId, action: "key", text: "Enter" } },
      { name: "computer", input: { tabId, action: "screenshot" } },
    ],
  });
  const content = result.content as Content;
  expect(result.isError, JSON.stringify(content.map((item) => item.text))).toBe(false);

  await expect(page!.locator("#first")).toHaveValue("Ada");
  await expect(page!.locator("#submitted")).toHaveText("submitted Ada");

  const kinds = content.map((item) => (item.type === "image" ? "<image>" : item.text));
  expect(kinds).toEqual([
    "[1] computer",
    expect.stringMatching(/^left_click at \(\d+,\d+\) hit textbox "First" \[ref_\d+\]$/),
    "[2] computer",
    "type: inserted 3 characters",
    "[3] computer",
    "key Enter x1",
    "[4] computer",
    "<image>",
    expect.stringMatching(/^imageId=img_\d+ size=\d+x\d+ scale=[\d.]+$/),
  ]);
  expect(content[7]?.mimeType).toBe("image/jpeg");
  expect(content[7]?.data?.length).toBeGreaterThan(100);
});
