// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

type Refs = typeof import("../src/content/refs.js");

let refs: Refs;

// A fresh module per test is a fresh content script instance: numbers start at 1.
beforeEach(async () => {
  vi.resetModules();
  refs = await import("../src/content/refs.js");
  document.body.innerHTML = "<button>A</button><input><a href='#'>C</a>";
});

function el(selector: string): Element {
  return document.querySelector(selector) as Element;
}

describe("ref registry", () => {
  it("numbers refs in call order", () => {
    expect(refs.refFor(el("a"))).toBe("ref_1");
    expect(refs.refFor(el("button"))).toBe("ref_2");
    expect(refs.refFor(el("input"))).toBe("ref_3");
  });

  it("gives the same element the same ref", () => {
    const first = refs.refFor(el("input"));
    refs.refFor(el("a"));
    expect(refs.refFor(el("input"))).toBe(first);
    expect(refs.resolve(first)).toBe(el("input"));
  });

  it("CS-2: a removed element gives REF_NOT_FOUND", () => {
    const button = el("button");
    const ref = refs.refFor(button);
    button.remove();
    expect(() => refs.resolve(ref)).toThrow(
      expect.objectContaining({ name: "ContentError", code: "REF_NOT_FOUND" }),
    );
  });

  it("an unknown ref gives REF_NOT_FOUND", () => {
    refs.refFor(el("a"));
    expect(() => refs.resolve("ref_99")).toThrow(
      expect.objectContaining({
        code: "REF_NOT_FOUND",
        message: expect.stringContaining("ref_99"),
      }),
    );
  });
});
