import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendToContent } from "../src/contentBridge.js";
import { pageUpload } from "../src/upload.js";

vi.mock("../src/debugger.js", () => ({
  on: vi.fn(() => () => undefined),
  send: vi.fn(),
  sendIfAttached: vi.fn(() => Promise.resolve()),
}));
vi.mock("../src/contentBridge.js", () => ({
  sendToContent: vi.fn(),
  sendToCurrentContent: vi.fn(),
}));
// A 1200x900 CSS px viewport at s = 1.5 is 800x600 screenshot px. `toCss` stays real.
vi.mock("../src/input.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/input.js")>()),
  viewportScale: vi.fn(() =>
    Promise.resolve({
      viewport: { innerWidth: 1200, innerHeight: 900, devicePixelRatio: 2, scrollX: 0, scrollY: 0 },
      s: 1.5,
    }),
  ),
}));

const files = [{ name: "a.png", mimeType: "image/png", base64: "AAAA" }];
const RESULT = { target: 'generic "Drop" [ref_2]', fileCount: 1, mode: "drop" };

beforeEach(() => {
  vi.mocked(sendToContent).mockReset().mockResolvedValue(RESULT);
});

describe("page.upload (TSD-05 section 8)", () => {
  it("converts a coordinate to CSS px in op.point", async () => {
    await expect(pageUpload({ tabId: 3, coordinate: [100, 50], files })).resolves.toEqual(RESULT);
    expect(vi.mocked(sendToContent)).toHaveBeenCalledWith(3, "page.upload", {
      ref: undefined,
      files,
      point: { x: 150, y: 75 },
    });
  });

  it("a point outside the viewport gives INVALID_ARGUMENT, and nothing goes to the page", async () => {
    await expect(pageUpload({ tabId: 3, coordinate: [800, 10], files })).rejects.toMatchObject({
      errorCode: "INVALID_ARGUMENT",
      message: expect.stringContaining("outside the viewport (800x600 screenshot px)"),
    });
    expect(vi.mocked(sendToContent)).not.toHaveBeenCalled();
  });
});
