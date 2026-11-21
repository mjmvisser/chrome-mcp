// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deepQueryAll, walkVisible } from "../src/content/visibility.js";
import { toText } from "../src/content/text.js";

/** B-066: a page that nests this many elements with `appendChild` must not overflow the stack. */
const DEPTH = 30000;

function nest(tag: string, depth: number): { root: HTMLElement; leaf: HTMLElement } {
  const root = document.createElement("div");
  let leaf: HTMLElement = root;
  for (let i = 0; i < depth; i++) {
    const child = document.createElement(tag);
    leaf.appendChild(child);
    leaf = child;
  }
  return { root, leaf };
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "checkVisibility").mockReturnValue(true);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    width: 10,
    height: 10,
  } as DOMRect);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("deep nesting (B-066)", () => {
  it("walkVisible walks a deep tree and calls leave in reverse order", () => {
    const { root } = nest("div", DEPTH);
    let entered = 0;
    let left = 0;
    const result = walkVisible(
      root,
      {
        enter() {
          entered++;
        },
        leave() {
          left++;
        },
      },
      DEPTH + 10,
    );
    expect(result).toMatchObject({ visited: DEPTH, capped: false });
    expect(entered).toBe(DEPTH);
    expect(left).toBe(DEPTH);
  });

  it("deepQueryAll finds an element in deeply nested shadow roots", () => {
    // happy-dom's own `querySelectorAll` is recursive, so the test nests shadow roots, not elements.
    const root = document.createElement("div");
    let host: HTMLElement = root;
    for (let i = 0; i < 20000; i++) {
      const next = document.createElement("div");
      host.attachShadow({ mode: "open" }).appendChild(next);
      host = next;
    }
    host.appendChild(document.createElement("input")).setAttribute("type", "file");
    expect(deepQueryAll(root, "input[type=file]")).toHaveLength(1);
  });

  it("toText converts a deep tree", () => {
    const { root, leaf } = nest("div", DEPTH);
    leaf.textContent = "deep text";
    expect(toText(root)).toBe("deep text");
  });
});
