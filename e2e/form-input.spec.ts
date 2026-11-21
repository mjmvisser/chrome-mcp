import type { Page } from "@playwright/test";
import { expect, openMcpTab, refOf, test, type Harness } from "./harness.js";

/** The Playwright page of a fixture that an MCP tab shows. */
function pageOf(harness: Harness, path: string): Page {
  const page = harness.context.pages().find((p) => p.url() === harness.fixtureUrl(path));
  expect(page, `no page for ${path}`).toBeDefined();
  return page as Page;
}

async function formInput(
  harness: Harness,
  tabId: number,
  ref: string,
  value: unknown,
): Promise<string> {
  const result = await harness.callTool("form_input", { tabId, ref, value });
  expect(result.isError, result.text).toBe(false);
  return result.text;
}

test("CS-6: form_input on a React 18 controlled input and checkbox updates React state", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "react-form.html");
  const state = pageOf(harness, "react-form.html").locator("#state");
  await expect(state).toHaveText('{"name":"","agree":false}');

  const found = await harness.callTool("find", { tabId, query: "name field" });
  const name = refOf(found.text, /\] textbox "Name" /);
  expect(await formInput(harness, tabId, name, "Ada")).toBe(`Set [${name}] textbox "Name" = "Ada"`);
  await expect(state).toHaveText('{"name":"Ada","agree":false}');

  const page = await harness.callTool("read_page", { tabId });
  const agree = refOf(page.text, /\] checkbox "Agree" /);
  expect(await formInput(harness, tabId, agree, true)).toBe(
    `Set [${agree}] checkbox "Agree" = true`,
  );
  await expect(state).toHaveText('{"name":"Ada","agree":true}');
  expect(await formInput(harness, tabId, agree, false)).toBe(
    `Set [${agree}] checkbox "Agree" = false`,
  );
  await expect(state).toHaveText('{"name":"Ada","agree":false}');
});

test("CS-7: form_input on a Vue 3 v-model input and on a select, by label and by value", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "vue-form.html");
  const state = pageOf(harness, "vue-form.html").locator("#state");
  await expect(state).toHaveText('{"city":"","color":"red"}');

  const page = await harness.callTool("read_page", { tabId });
  const city = refOf(page.text, /\] textbox "City" /);
  const color = refOf(page.text, /\] combobox "Color" /);

  expect(await formInput(harness, tabId, city, "Oslo")).toBe(
    `Set [${city}] textbox "City" = "Oslo"`,
  );
  await expect(state).toHaveText('{"city":"Oslo","color":"red"}');

  // A select shows the label of the selected option.
  expect(await formInput(harness, tabId, color, "Blue")).toBe(
    `Set [${color}] combobox "Color" = "Blue"`,
  );
  await expect(state).toHaveText('{"city":"Oslo","color":"blue"}');
  expect(await formInput(harness, tabId, color, "green")).toBe(
    `Set [${color}] combobox "Color" = "Green"`,
  );
  await expect(state).toHaveText('{"city":"Oslo","color":"green"}');
});
