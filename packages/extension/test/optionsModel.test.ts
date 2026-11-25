import type { Shortcut } from "@local-chrome-mcp/shared";
import { describe, expect, it } from "vitest";
import {
  checkEditorText,
  checkImportText,
  deleteQuestion,
  EDITOR_TEMPLATE,
  exportText,
  NOT_ARRAY_TEXT,
  parseOptionsMessage,
  stepCountText,
  storedShortcuts,
} from "../src/optionsModel.js";

const make = (id: string, name = id): Shortcut => ({
  id,
  name,
  params: [{ name: "url", required: true }],
  steps: [{ tool: "navigate", args: { tabId: "{{tabId}}", url: "{{url}}" } }],
});

describe("options editor", () => {
  it("accepts a valid shortcut and the New template", () => {
    expect(checkEditorText(JSON.stringify(make("a")))).toEqual({ ok: true, shortcut: make("a") });
    expect(checkEditorText(EDITOR_TEMPLATE).ok).toBe(true);
  });

  it("reports text that is not JSON", () => {
    const check = checkEditorText("{ nope");
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.errors).toHaveLength(1);
      expect(check.errors[0]).toMatch(/^The text is not valid JSON: /);
    }
  });

  it("shows each validateShortcut error", () => {
    const bad = {
      id: "a",
      name: "A",
      params: [{ name: "x" }, { name: "x" }],
      steps: [
        { tool: "navigate", args: { tabId: "{{tabId}}", url: "{{nope}}" } },
        { tool: "update_plan", args: {} },
      ],
    };
    expect(checkEditorText(JSON.stringify(bad))).toEqual({
      ok: false,
      errors: [
        "parameter x is declared twice",
        "step 1 navigate: placeholder {{nope}} is not a declared parameter or tabId",
        "step 2 cannot call update_plan",
      ],
    });
  });
});

describe("options import (D-126)", () => {
  it("accepts an array of valid shortcuts, in file order", () => {
    expect(checkImportText(JSON.stringify([make("b"), make("a")]))).toEqual({
      ok: true,
      shortcuts: [make("b"), make("a")],
    });
    expect(checkImportText("[]")).toEqual({ ok: true, shortcuts: [] });
  });

  it("fails the whole file when one shortcut fails, with the index and the id of each error", () => {
    const file = [
      make("good"),
      { ...make("bad"), steps: [{ tool: "shortcuts_save", args: {} }] },
      { name: "no id", steps: make("x").steps },
    ];
    const check = checkImportText(JSON.stringify(file));
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.errors[0]).toBe('shortcut 2 (id "bad"): step 1 cannot call shortcuts_save');
      expect(check.errors.slice(1).every((e) => e.startsWith("shortcut 3 (id missing): "))).toBe(
        true,
      );
      expect(check.errors.length).toBeGreaterThan(1);
    }
  });

  it("fails a file that is not JSON or not an array", () => {
    const notJson = checkImportText("nope");
    expect(notJson.ok).toBe(false);
    expect(checkImportText(JSON.stringify(make("a")))).toEqual({
      ok: false,
      errors: [NOT_ARRAY_TEXT],
    });
  });
});

describe("options export (D-126)", () => {
  it("writes a plain array with a 2-space indent that imports with no change", () => {
    const list = [make("b"), make("a")];
    const text = exportText(list);
    expect(text).toBe(`${JSON.stringify(list, null, 2)}\n`);
    expect(text.split("\n")[1]).toBe("  {");
    expect(checkImportText(text)).toEqual({ ok: true, shortcuts: list });
  });

  it("exports the stored entries that pass the schema, in storage order", () => {
    expect(storedShortcuts([make("b"), { id: "bad" }, make("a")])).toEqual([make("b"), make("a")]);
    expect(storedShortcuts(undefined)).toEqual([]);
    expect(exportText([])).toBe("[]\n");
  });
});

describe("options list texts", () => {
  it("counts steps and names the shortcut in the delete question", () => {
    expect(stepCountText(make("a"))).toBe("1 step");
    expect(stepCountText({ ...make("a"), steps: [...make("a").steps, ...make("a").steps] })).toBe(
      "2 steps",
    );
    expect(deleteQuestion(make("login", "Log in"))).toBe(
      'Delete the shortcut "Log in" (login)? You cannot undo this.',
    );
  });
});

describe("parseOptionsMessage", () => {
  const save = { type: "options-save", shortcut: make("a") };
  const page = { id: "me", url: "chrome-extension://me/options.html", tab: { id: 3 } };
  it("accepts each message from the options page in a tab", () => {
    expect(parseOptionsMessage(save, page, "me")).toEqual(save);
    const del = { type: "options-delete", id: "a" };
    expect(parseOptionsMessage(del, { ...page, url: `${page.url}#x` }, "me")).toEqual(del);
    const imp = { type: "options-import", shortcuts: [make("a")] };
    expect(parseOptionsMessage(imp, page, "me")).toEqual(imp);
  });
  it("rejects a message from a content script, another page, or another extension", () => {
    expect(
      parseOptionsMessage(save, { id: "me", url: "https://example.com/options.html" }, "me"),
    ).toBeNull();
    expect(
      parseOptionsMessage(save, { id: "me", url: "chrome-extension://me/popup.html" }, "me"),
    ).toBeNull();
    expect(parseOptionsMessage(save, { id: "me" }, "me")).toBeNull();
    expect(parseOptionsMessage(save, { ...page, id: "other" }, "me")).toBeNull();
    expect(
      parseOptionsMessage(
        save,
        { id: "other", url: "chrome-extension://other/options.html" },
        "me",
      ),
    ).toBeNull();
  });
  it("rejects a popup message and a shortcut that fails the schema", () => {
    expect(parseOptionsMessage({ type: "popup-open" }, page, "me")).toBeNull();
    const bad = { type: "options-save", shortcut: { id: "A B", name: "x", steps: [] } };
    expect(parseOptionsMessage(bad, page, "me")).toBeNull();
  });
});
