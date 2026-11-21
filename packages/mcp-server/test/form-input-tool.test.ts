import { describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import { formInput } from "../src/tools/formInput.js";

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

describe("form_input", () => {
  it("sends page.formInput with a 10 s timeout and formats the TSD-02 output", async () => {
    const { ctx, request } = ctxWith({ description: 'textbox "Email"', finalValue: "a@b.test" });
    const result = await formInput({ tabId: 4, ref: "ref_3", value: "a@b.test" }, ctx);
    expect(request).toHaveBeenCalledWith(
      "page.formInput",
      { tabId: 4, ref: "ref_3", value: "a@b.test" },
      { timeoutMs: 10_000 },
    );
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe('Set [ref_3] textbox "Email" = "a@b.test"');
  });

  it("shows booleans and arrays as JSON", async () => {
    const box = ctxWith({ description: 'checkbox "Agree"', finalValue: true });
    expect(text(await formInput({ tabId: 4, ref: "ref_1", value: true }, box.ctx))).toBe(
      'Set [ref_1] checkbox "Agree" = true',
    );
    const multi = ctxWith({ description: 'listbox "Tags"', finalValue: ["Beta", "Gamma"] });
    expect(text(await formInput({ tabId: 4, ref: "ref_2", value: ["b", "c"] }, multi.ctx))).toBe(
      'Set [ref_2] listbox "Tags" = ["Beta","Gamma"]',
    );
  });

  it("shows the masked password that the extension returns", async () => {
    const { ctx } = ctxWith({ description: 'textbox "Password"', finalValue: "•••" });
    expect(text(await formInput({ tabId: 4, ref: "ref_5", value: "hunter2" }, ctx))).toBe(
      'Set [ref_5] textbox "Password" = "•••"',
    );
  });

  it("escapes newlines in a textarea value", async () => {
    const { ctx } = ctxWith({ description: 'textbox "Notes"', finalValue: "a\nb" });
    expect(text(await formInput({ tabId: 4, ref: "ref_6", value: "a\nb" }, ctx))).toBe(
      'Set [ref_6] textbox "Notes" = "a\\nb"',
    );
  });
});
