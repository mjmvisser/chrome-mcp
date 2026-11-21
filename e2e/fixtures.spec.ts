import { test as base, type Page } from "@playwright/test";
import { expect, startHarness, type Harness } from "./harness.js";

// One harness for the file: these tests only load fixture pages.
const test = base.extend<object, { harness: Harness }>({
  harness: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const { harness, stop } = await startHarness();
      try {
        await use(harness);
      } finally {
        await stop();
      }
    },
    { scope: "worker" },
  ],
});

const pageErrors = new WeakMap<Page, string[]>();

// Chromium asks for /favicon.ico, which the fixture site does not have.
const isFavicon = (url: string): boolean => url.endsWith("/favicon.ico");

/** Open a fixture page. Fail the test on a page error, a console error, or a failed request. */
async function open(harness: Harness, path: string): Promise<Page> {
  const page = await harness.context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isFavicon(msg.location().url)) {
      errors.push(`console: ${msg.text()} (${msg.location().url})`);
    }
  });
  page.on("requestfailed", (req) => errors.push(`requestfailed: ${req.url()}`));
  page.on("response", (res) => {
    if (res.status() >= 400 && !isFavicon(res.url())) errors.push(`${res.status()}: ${res.url()}`);
  });
  pageErrors.set(page, errors);
  await page.goto(harness.fixtureUrl(path));
  return page;
}

/** Check that the page had no errors, then close it. */
async function close(page: Page): Promise<void> {
  expect(pageErrors.get(page)).toEqual([]);
  await page.close();
}

test("login fixture has the form controls and links", async ({ harness }) => {
  const page = await open(harness, "login.html");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Email" })).toHaveAttribute("placeholder", /.+/);
  await expect(page.getByLabel("Password")).toHaveAttribute("type", "password");
  await expect(page.getByRole("checkbox", { name: "Remember me" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Forgot password?" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Submit a ticket" })).toBeVisible();
  await close(page);
});

test("react fixture shows React state", async ({ harness }) => {
  const page = await open(harness, "react-form.html");
  const state = page.locator("#state");
  await expect(state).toHaveText('{"name":"","agree":false}');
  await page.getByLabel("Name").fill("Ada");
  await page.getByLabel("Agree").check();
  await expect(state).toHaveText('{"name":"Ada","agree":true}');
  await close(page);
});

test("vue fixture shows Vue state", async ({ harness }) => {
  const page = await open(harness, "vue-form.html");
  const state = page.locator("#state");
  await expect(state).toHaveText('{"city":"","color":"red"}');
  await page.getByLabel("City").fill("Oslo");
  await page.getByLabel("Color").selectOption("blue");
  await expect(state).toHaveText('{"city":"Oslo","color":"blue"}');
  await close(page);
});

test("shadow fixture has a button in an open shadow root", async ({ harness }) => {
  const page = await open(harness, "shadow.html");
  // The e2e tsconfig has no DOM types, so page code is a string.
  const mode = await page.evaluate('document.getElementById("card").shadowRoot?.mode');
  expect(mode).toBe("open");
  await expect(page.locator("#slotted")).toHaveText("Slotted label");
  await page.getByRole("button", { name: "Shadow button" }).click();
  await expect(page.locator("#status")).toHaveText("Clicked");
  await close(page);
});

test("article fixture has nav, footer, and a long article", async ({ harness }) => {
  const page = await open(harness, "article.html");
  await expect(page.locator("nav")).toContainText("NAV-MARKER");
  await expect(page.locator("header")).toContainText("HEADER-MARKER");
  await expect(page.locator("footer")).toContainText("FOOTER-MARKER");
  const length = await page.locator("article").evaluate((el) => el.textContent?.length ?? 0);
  expect(length).toBeGreaterThan(1000);
  await expect(page.locator("article pre")).toHaveCount(1);
  await close(page);
});

test("long-list fixture has 5000 items", async ({ harness }) => {
  const page = await open(harness, "long-list.html");
  await expect(page.locator("#list > li")).toHaveCount(5000);
  await close(page);
});

test("dialogs fixture opens alert, confirm, and prompt", async ({ harness }) => {
  const page = await open(harness, "dialogs.html");
  const seen: string[] = [];
  page.on("dialog", (dialog) => {
    seen.push(dialog.type());
    void (dialog.type() === "prompt" ? dialog.accept("abc") : dialog.accept());
  });
  const result = page.locator("#result");
  await page.getByRole("button", { name: "Alert" }).click();
  await expect(result).toHaveText("alert closed");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(result).toHaveText("confirm: true");
  await page.getByRole("button", { name: "Prompt" }).click();
  await expect(result).toHaveText("prompt: abc");
  expect(seen).toEqual(["alert", "confirm", "prompt"]);
  await close(page);
});

test("drag fixture shows an HTML5 drop and a slider move", async ({ harness }) => {
  const page = await open(harness, "drag.html");
  await page.dragAndDrop("#source", "#target");
  await expect(page.locator("#dnd-status")).toHaveText("Dropped item");
  const thumb = await page.locator("#thumb").boundingBox();
  if (!thumb) throw new Error("no thumb box");
  await page.mouse.move(thumb.x + 10, thumb.y + 10);
  await page.mouse.down();
  await page.mouse.move(thumb.x + 110, thumb.y + 10, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator("#slider-status")).toHaveText("100");
  await close(page);
});

test("file-input fixture shows the name and size of chosen files", async ({ harness }) => {
  const page = await open(harness, "file-input.html");
  await expect(page.locator("#single")).toBeHidden();
  await page.locator("#single").setInputFiles({
    name: "note.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.locator("#single-status")).toHaveText("note.txt (5 bytes)");
  await expect(page.locator("#images")).toHaveAttribute("accept", "image/*");
  await page.locator("#images").setInputFiles([
    { name: "a.png", mimeType: "image/png", buffer: Buffer.from("12") },
    { name: "b.png", mimeType: "image/png", buffer: Buffer.from("123") },
  ]);
  await expect(page.locator("#images-status")).toHaveText("a.png (2 bytes), b.png (3 bytes)");
  await close(page);
});

test("drop-zone fixture shows the dropped file names", async ({ harness }) => {
  const page = await open(harness, "drop-zone.html");
  const dataTransfer = await page.evaluateHandle(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["x"], "photo.png", { type: "image/png" }));
    return transfer;
  })()`);
  await page.locator("#zone").dispatchEvent("drop", { dataTransfer });
  await expect(page.locator("#status")).toHaveText("1 file(s): photo.png");
  await close(page);
});
