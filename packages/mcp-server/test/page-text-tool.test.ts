import { describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import { getPageText } from "../src/tools/getPageText.js";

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

describe("get_page_text", () => {
  it("sends page.text with maxChars and a 15 s timeout", async () => {
    const { ctx, request } = ctxWith({
      title: "T",
      url: "http://localhost/a",
      text: "",
      source: "fallback",
      truncated: false,
    });
    await getPageText({ tabId: 3, max_chars: 2000 }, ctx);
    expect(request).toHaveBeenCalledWith(
      "page.text",
      { tabId: 3, maxChars: 2000 },
      { timeoutMs: 15_000 },
    );
  });

  it("formats title, url, source, a blank line, then the text", async () => {
    const { ctx } = ctxWith({
      title: "Tides",
      url: "http://localhost/article.html",
      text: "# Tides\n\n- M2\n[truncated: 5 more characters; use read_page or find for a part of the page]",
      source: "readability",
      truncated: true,
    });
    const result = await getPageText({ tabId: 3, max_chars: 40000 }, ctx);
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe(
      "title: Tides\nurl: http://localhost/article.html\nsource: readability\n\n# Tides\n\n- M2\n" +
        "[truncated: 5 more characters; use read_page or find for a part of the page]",
    );
  });
});
