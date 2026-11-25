import { methodTimeoutMs } from "@local-chrome-mcp/shared";
import { describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import { dispatch } from "../src/tools/dispatch.js";
import { shortcutsList } from "../src/tools/shortcutsList.js";
import { shortcutsSave } from "../src/tools/shortcutsSave.js";

function ctxWith(result: unknown): { ctx: DispatchContext; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(() => Promise.resolve(result));
  const ctx = {
    depth: 0,
    signal: new AbortController().signal,
    env: { bridge: { request, waitReady: vi.fn() } },
  } as unknown as DispatchContext;
  return { ctx, request };
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

const shortcut = {
  id: "login",
  name: "Log in",
  steps: [{ tool: "navigate" as const, args: { tabId: "{{tabId}}", url: "{{url}}" } }],
  params: [{ name: "url", required: true }],
};

describe("shortcuts_list", () => {
  it("prints one line per shortcut", async () => {
    const { ctx, request } = ctxWith({
      shortcuts: [
        {
          id: "login",
          name: "Log in",
          description: "Sign in\nto the app",
          params: [
            { name: "email", required: true, description: "Account email" },
            { name: "remember", default: true },
            { name: "note", default: "x" },
            { name: "plain" },
          ],
        },
        { id: "noop", name: "Nothing" },
      ],
    });
    const result = await shortcutsList({}, ctx);
    expect(request).toHaveBeenCalledWith(
      "shortcuts.list",
      {},
      { timeoutMs: methodTimeoutMs("shortcuts.list") },
    );
    expect(text(result)).toBe(
      [
        "2 shortcuts",
        '- id: login | name: "Log in" | description: Sign in to the app | params: email (required; Account email), remember (default true), note (default "x"), plain',
        '- id: noop | name: "Nothing" | params: none',
      ].join("\n"),
    );
  });

  it("keeps each shortcut on one line when names have line breaks", async () => {
    const { ctx } = ctxWith({
      shortcuts: [
        {
          id: "a",
          name: 'A\n- id: fake | name: "F"',
          params: [
            { name: "x\n- id: fake2", required: true },
            { name: "y\r\nz", description: "D" },
          ],
        },
      ],
    });
    expect(text(await shortcutsList({}, ctx))).toBe(
      [
        "1 shortcut",
        '- id: a | name: "A\\n- id: fake | name: \\"F\\"" | params: x - id: fake2 (required), y z (D)',
      ].join("\n"),
    );
  });

  it("leaves out a description that is only whitespace", async () => {
    const { ctx } = ctxWith({
      shortcuts: [
        { id: "a", name: "A", description: " \n\t ", params: [{ name: "p", description: "  " }] },
      ],
    });
    expect(text(await shortcutsList({}, ctx))).toBe(
      ["1 shortcut", '- id: a | name: "A" | params: p'].join("\n"),
    );
  });

  it("cuts the list at a whole line below 80000 characters and adds the marker (D-122)", async () => {
    const shortcuts = Array.from({ length: 400 }, (_, i) => ({
      id: `s${i}`,
      name: "N",
      description: "d".repeat(400),
    }));
    const { ctx } = ctxWith({ shortcuts });
    const out = text(await shortcutsList({}, ctx));
    const lines = out.split("\n");
    const marker = lines.pop() ?? "";
    const shown = lines.length - 1;
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(400);
    expect(lines.join("\n").length).toBeLessThanOrEqual(80000);
    expect(lines.at(-1)).toMatch(/^- id: s\d+ \|.*d{400} \| params: none$/);
    expect(marker).toBe(
      `[truncated: ${400 - shown} more entries; delete unused shortcuts with shortcuts_save deleteId]`,
    );
  });

  it("prints a hint for an empty list", async () => {
    const { ctx } = ctxWith({ shortcuts: [] });
    const result = await shortcutsList({}, ctx);
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe("No shortcuts saved. Call shortcuts_save to create one.");
  });
});

describe("shortcuts_save", () => {
  it("validates, then sends the shortcut and says saved", async () => {
    const { ctx, request } = ctxWith({ id: "login", status: "created" });
    const result = await shortcutsSave({ shortcut }, ctx);
    expect(request).toHaveBeenCalledWith(
      "shortcuts.save",
      { shortcut },
      { timeoutMs: methodTimeoutMs("shortcuts.save") },
    );
    expect(text(result)).toBe("Saved shortcut login");
  });

  it("says replaced for an existing id (D-121)", async () => {
    const { ctx } = ctxWith({ id: "login", status: "replaced" });
    expect(text(await shortcutsSave({ shortcut }, ctx))).toBe("Replaced existing shortcut login");
  });

  it("translates deleteId and says deleted", async () => {
    const { ctx, request } = ctxWith({ id: "login", status: "deleted" });
    const result = await shortcutsSave({ deleteId: "login" }, ctx);
    expect(request).toHaveBeenCalledWith(
      "shortcuts.save",
      { id: "login", delete: true },
      { timeoutMs: methodTimeoutMs("shortcuts.save") },
    );
    expect(text(result)).toBe("Deleted shortcut login");
  });

  it("fails for an empty deleteId before the bridge check", async () => {
    const { ctx, request } = ctxWith({});
    const ensure = vi.fn();
    const guarded = {
      ...ctx,
      env: { ...ctx.env, bridge: undefined, ownership: { ensure } },
    } as unknown as DispatchContext;
    const result = await dispatch("shortcuts_save", { deleteId: "" }, guarded);
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(
      "INVALID_ARGUMENT: deleteId is empty\nHint: Fix the arguments as the message says.",
    );
    expect(ensure).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("fails with all validation errors and does not call the bridge", async () => {
    const { ctx, request } = ctxWith({});
    const bad = {
      id: "bad",
      name: "Bad",
      params: [{ name: "tabId" }],
      steps: [{ tool: "navigate" as const, args: { url: "{{missing}}", tabId: 1 } }],
    };
    const result = await shortcutsSave({ shortcut: bad }, ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: .*reserved.*; .*\{\{missing\}\}/);
    expect(request).not.toHaveBeenCalled();
  });
});
