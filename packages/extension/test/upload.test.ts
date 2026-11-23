// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

type UploadModule = typeof import("../src/content/upload.js");
type Refs = typeof import("../src/content/refs.js");

let upload: UploadModule;
let refs: Refs;

beforeEach(async () => {
  vi.resetModules();
  refs = await import("../src/content/refs.js");
  upload = await import("../src/content/upload.js");
  document.body.innerHTML = `
    <input id="one" type="file" aria-label="One">
    <input id="many" type="file" multiple accept=".png, image/jpeg" aria-label="Many">
    <button id="btn">Drop</button>
  `;
});

const refOf = (selector: string): string =>
  refs.refFor(document.querySelector(selector) as Element);
const file = (
  name: string,
  mimeType: string,
): { name: string; mimeType: string; base64: string } => ({
  name,
  mimeType,
  base64: btoa("x"),
});

describe("acceptMatches", () => {
  it("matches extensions, wildcard types, and full types, in any case", () => {
    const png = { name: "A.PNG", mimeType: "image/png" };
    expect(upload.acceptMatches("", png)).toBe(true);
    expect(upload.acceptMatches(".png", png)).toBe(true);
    expect(upload.acceptMatches("image/*", png)).toBe(true);
    expect(upload.acceptMatches("IMAGE/PNG", png)).toBe(true);
    expect(upload.acceptMatches(".jpg, video/*", png)).toBe(false);
    expect(upload.acceptMatches("image/jpeg", png)).toBe(false);
  });
});

describe("page.upload", () => {
  it("rejects two files for an input without multiple", () => {
    const ref = refOf("#one");
    expect(() =>
      upload.upload({ ref, files: [file("a.png", "image/png"), file("b.png", "image/png")] }),
    ).toThrow(
      expect.objectContaining({
        code: "INVALID_ARGUMENT",
        message: expect.stringMatching(/takes one file/),
      }),
    );
  });

  it("warns, but does not fail, for a file that does not match accept", () => {
    const ref = refOf("#many");
    const result = upload.upload({ ref, files: [file("a.gif", "image/gif")] });
    expect(result.mode).toBe("input");
    expect(result.warning).toBe(
      'the file input accepts ".png, image/jpeg", and a.gif (image/gif) does not match',
    );
  });
});

describe("upload.mark", () => {
  it("marks a file input and rejects other elements", () => {
    const ref = refOf("#one");
    const { selector } = upload.markTarget({ ref, nonce: "n1" });
    expect(document.querySelector(selector)?.id).toBe("one");
    upload.unmarkTarget({ nonce: "n1" });
    expect(document.querySelector(selector)).toBeNull();
    expect(() => upload.markTarget({ ref: refOf("#btn"), nonce: "n2" })).toThrow(
      expect.objectContaining({ code: "INVALID_ARGUMENT" }),
    );
  });
});
