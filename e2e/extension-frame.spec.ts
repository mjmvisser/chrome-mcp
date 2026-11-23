import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, openMcpTab, refOf, test, type Harness } from "./harness.js";

/** An extension with a web-accessible page, as a password manager has for its inline menu. */
const frameExtensionDir = fileURLToPath(new URL("fixtures/frame-extension", import.meta.url));

/** The extension id from the manifest `key`: SHA-256 of the key, first 32 hex digits as a-p. */
function frameExtensionId(): string {
  const manifest = JSON.parse(readFileSync(`${frameExtensionDir}/manifest.json`, "utf8")) as {
    key: string;
  };
  const hex = createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex");
  return [...hex.slice(0, 32)].map((h) => String.fromCharCode(97 + parseInt(h, 16))).join("");
}

/** Open the fixture page with the frame in a new MCP tab. Nothing attaches the debugger. */
async function openFramePage(harness: Harness): Promise<number> {
  const id = frameExtensionId();
  const created = await harness.callTool("tabs_create_mcp", {
    url: harness.fixtureUrl(`extension-frame.html?id=${id}`),
  });
  const tabId = Number(/^Created tabId (\d+) /.exec(created.text)?.[1]);
  expect(tabId, created.text).toBeGreaterThan(0);
  const frameUrl = `chrome-extension://${id}/frame.html`;
  await expect
    .poll(() =>
      harness.context
        .pages()
        .some(
          (p) =>
            p.url().includes("extension-frame.html") &&
            p.frames().some((f) => f.url() === frameUrl),
        ),
    )
    .toBe(true);
  return tabId;
}

test.use({ harnessOptions: { otherExtensionDirs: [frameExtensionDir] } });

test("EX-26: a frame of another extension blocks the debugger; the DOM tools, upload_image, and screenshot work, CDP actions give DEBUGGER_BLOCKED (D-094)", async ({
  harness,
}) => {
  const tabId = await openFramePage(harness);

  const tree = await harness.callTool("read_page", { tabId });
  expect(tree.isError, tree.text).toBe(false);
  const ref = refOf(tree.text, /textbox "Name"/);
  const found = await harness.callTool("find", { tabId, query: "name field" });
  expect(found.isError, found.text).toBe(false);
  const text = await harness.callTool("get_page_text", { tabId });
  expect(text.isError, text.text).toBe(false);
  expect(text.text).toContain("Extension Frame");
  const set = await harness.callTool("form_input", { tabId, ref, value: "Ada" });
  expect(set.isError, set.text).toBe(false);
  const shot = await harness.callTool("computer", { tabId, action: "screenshot" });
  expect(shot.isError, shot.text).toBe(false);
  // The DataTransfer upload needs no debugger (D-004).
  const dropped = await harness.callTool("upload_image", {
    tabId,
    base64: "R0lGODlhAQABAAAAACw=",
    ref,
  });
  expect(dropped.isError, dropped.text).toBe(false);
  expect(dropped.text).toMatch(/^Dropped upload\.gif \(image\/gif, 14 bytes\) on textbox "Name"/);

  const click = await harness.callTool("computer", { tabId, action: "left_click", ref });
  expect(click.isError).toBe(true);
  expect(click.text).toMatch(/^DEBUGGER_BLOCKED: .*another extension has a frame in the page/);
  expect(click.text).toMatch(/\nHint: Another extension/);
  const js = await harness.callTool("javascript_tool", { tabId, code: "1" });
  expect(js.isError).toBe(true);
  expect(js.text).toMatch(/^DEBUGGER_BLOCKED: /);
});

test("EX-27: a frame of another extension that appears after the attach ends the session; then CDP actions give DEBUGGER_BLOCKED", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "input.html");
  const attachedTabIds = (): Promise<unknown> =>
    harness.worker.evaluate(
      async () => (await chrome.storage.session.get("attachedTabIds"))["attachedTabIds"],
    );
  expect(await attachedTabIds()).toEqual([tabId]);
  const page = harness.context.pages().find((p) => p.url() === harness.fixtureUrl("input.html"));
  const src = `chrome-extension://${frameExtensionId()}/frame.html`;
  await page?.evaluate(`(() => {
    const frame = document.createElement("iframe");
    frame.src = ${JSON.stringify(src)};
    document.body.append(frame);
  })()`);
  // Chromium ends the session when the frame loads.
  await expect.poll(attachedTabIds).toEqual([]);

  const key = await harness.callTool("computer", { tabId, action: "key", text: "a" });
  expect(key.isError).toBe(true);
  expect(key.text).toMatch(/^DEBUGGER_BLOCKED: /);
  const tree = await harness.callTool("read_page", { tabId });
  expect(tree.isError, tree.text).toBe(false);
});
