import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendToContent, sendToCurrentContent } from "../src/contentBridge.js";
import { send } from "../src/debugger.js";
import { uploadPath } from "../src/upload.js";

vi.mock("../src/debugger.js", () => ({
  on: vi.fn(() => () => undefined),
  send: vi.fn(),
  sendIfAttached: vi.fn(() => Promise.resolve()),
}));
vi.mock("../src/contentBridge.js", () => ({
  sendToContent: vi.fn(),
  sendToCurrentContent: vi.fn(),
}));

const params = { tabId: 3, ref: "ref_4", path: "/tmp/a.png" };
const TARGET = 'button "Upload" [ref_4]';

/** CDP replies: node id `nodeId` for the selector, and `setFiles` for `DOM.setFileInputFiles`. */
function cdp(nodeId: number, setFiles: () => Promise<unknown> = () => Promise.resolve({})): void {
  vi.mocked(send).mockImplementation((_tabId: number, method: string) => {
    if (method === "DOM.getDocument") return Promise.resolve({ root: { nodeId: 1 } });
    if (method === "DOM.querySelector") return Promise.resolve({ nodeId });
    if (method === "DOM.setFileInputFiles") return setFiles();
    return Promise.reject(new Error(`unexpected ${method}`));
  });
}

/** The nonce of the `upload.unmark` call, or undefined if no unmark ran. */
const unmarkNonce = (): unknown =>
  vi
    .mocked(sendToCurrentContent)
    .mock.calls.find(([, op]) => op === "upload.unmark")?.[2] as unknown;

beforeEach(() => {
  vi.mocked(send).mockReset();
  vi.mocked(sendToContent)
    .mockReset()
    .mockImplementation((_tabId, _op, p) =>
      Promise.resolve({
        target: TARGET,
        selector: `[data-lcm-target="${(p as { nonce: string }).nonce}"]`,
      }),
    );
  vi.mocked(sendToCurrentContent).mockReset().mockResolvedValue(null);
});

describe("upload.path (TSD-06 section 8)", () => {
  it("sets the file on the marked node, then removes the mark without an injection", async () => {
    cdp(9);
    await expect(uploadPath(params)).resolves.toEqual({ target: TARGET });
    const mark = vi.mocked(sendToContent).mock.calls[0];
    expect(mark?.[1]).toBe("upload.mark");
    const { nonce } = mark?.[2] as { nonce: string };
    expect(vi.mocked(send)).toHaveBeenCalledWith(3, "DOM.querySelector", {
      nodeId: 1,
      selector: `[data-lcm-target="${nonce}"]`,
    });
    expect(vi.mocked(send)).toHaveBeenCalledWith(3, "DOM.setFileInputFiles", {
      files: ["/tmp/a.png"],
      nodeId: 9,
    });
    expect(unmarkNonce()).toEqual({ nonce });
    expect(vi.mocked(sendToContent)).toHaveBeenCalledTimes(1);
  });

  it("node id 0 gives INVALID_ARGUMENT, and the unmark still runs", async () => {
    cdp(0);
    await expect(uploadPath(params)).rejects.toMatchObject({
      errorCode: "INVALID_ARGUMENT",
      message: expect.stringContaining("Use imageId or base64"),
    });
    expect(vi.mocked(send)).not.toHaveBeenCalledWith(3, "DOM.setFileInputFiles", expect.anything());
    expect(unmarkNonce()).toBeDefined();
  });

  it('"Not allowed" maps to FILE_ACCESS_REQUIRED, and the unmark still runs', async () => {
    cdp(9, () => Promise.reject(new Error("Not allowed")));
    await expect(uploadPath(params)).rejects.toMatchObject({
      errorCode: "FILE_ACCESS_REQUIRED",
    });
    expect(unmarkNonce()).toBeDefined();
  });

  it("another CDP error passes through, and the unmark still runs", async () => {
    cdp(9, () => Promise.reject(new Error("Node is not a file input element")));
    await expect(uploadPath(params)).rejects.toThrow("Node is not a file input element");
    expect(unmarkNonce()).toBeDefined();
  });

  it("a failed unmark does not change the result", async () => {
    cdp(9);
    vi.mocked(sendToCurrentContent).mockRejectedValue(new Error("Receiving end does not exist."));
    await expect(uploadPath(params)).resolves.toEqual({ target: TARGET });
  });
});
