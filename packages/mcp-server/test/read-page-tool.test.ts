import { methodTimeoutMs } from "@local-chrome-mcp/shared";
import { describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/BridgeError.js";
import type { DispatchContext } from "../src/tools/context.js";
import { readPage } from "../src/tools/readPage.js";

function ctxWith(request: ReturnType<typeof vi.fn>): DispatchContext {
  return {
    depth: 0,
    signal: new AbortController().signal,
    env: { bridge: { request, waitReady: vi.fn() } },
  } as unknown as DispatchContext;
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

const TREE = [
  'url: http://localhost/login  title: "Sign In"  viewport: 1280x800  scale: 1',
  "[ref_1] main",
  '  [ref_2] textbox "Email" type=email value=""',
].join("\n");

describe("read_page", () => {
  it("maps ref_id and max_chars to page.read and returns the text", async () => {
    const request = vi.fn(() => Promise.resolve({ text: TREE, refCount: 2, truncated: false }));
    const result = await readPage(
      { tabId: 5, filter: "all", depth: 2, ref_id: "ref_1", max_chars: 1000 },
      ctxWith(request),
    );
    expect(request).toHaveBeenCalledWith(
      "page.read",
      { tabId: 5, filter: "all", depth: 2, refId: "ref_1", maxChars: 1000 },
      { timeoutMs: methodTimeoutMs("page.read") },
    );
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe(TREE);
  });

  it("passes REF_NOT_FOUND from the extension through", async () => {
    const request = vi.fn(() =>
      Promise.reject(new BridgeError("REF_NOT_FOUND", "ref_9 is not on the page.")),
    );
    await expect(
      readPage(
        { tabId: 5, filter: "interactive", depth: 30, ref_id: "ref_9", max_chars: 40000 },
        ctxWith(request),
      ),
    ).rejects.toMatchObject({ code: "REF_NOT_FOUND" });
  });
});
