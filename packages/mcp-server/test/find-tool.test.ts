import { methodTimeoutMs } from "@local-chrome-mcp/shared";
import { describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import { find } from "../src/tools/find.js";

function ctxWith(request: ReturnType<typeof vi.fn>): DispatchContext {
  return {
    depth: 0,
    signal: new AbortController().signal,
    env: { bridge: { request, waitReady: vi.fn() } },
  } as unknown as DispatchContext;
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

describe("find", () => {
  it("maps the arguments to page.find and prints one line per match, best first", async () => {
    const request = vi.fn(() =>
      Promise.resolve({
        matches: [
          {
            ref: "ref_6",
            role: "button",
            name: "Continue",
            box: [560, 412, 160, 40],
            score: 0.9412,
            offscreen: false,
          },
          {
            ref: "ref_9",
            role: "link",
            name: "Continue as guest",
            box: [560, 470, 140, 20],
            score: 0.7066,
            offscreen: true,
          },
          { ref: "ref_2", role: "img", name: "", box: [0, 0, 20, 20], score: 1, offscreen: false },
        ],
      }),
    );
    const result = await find({ tabId: 5, query: "continue", limit: 3 }, ctxWith(request));
    expect(request).toHaveBeenCalledWith(
      "page.find",
      { tabId: 5, query: "continue", limit: 3 },
      { timeoutMs: methodTimeoutMs("page.find") },
    );
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe(
      [
        '[ref_6] button "Continue" box=(560,412,160,40) score=0.94',
        '[ref_9] link "Continue as guest" box=(560,470,140,20) score=0.71 offscreen',
        "[ref_2] img box=(0,0,20,20) score=1.00",
      ].join("\n"),
    );
  });

  it("returns a normal text result when nothing matches", async () => {
    const request = vi.fn(() => Promise.resolve({ matches: [] }));
    const result = await find({ tabId: 5, query: "nothing here", limit: 10 }, ctxWith(request));
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe('No elements match "nothing here".');
  });
});
