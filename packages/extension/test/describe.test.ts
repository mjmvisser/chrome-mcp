// @vitest-environment happy-dom
import { beforeEach, describe as group, expect, it } from "vitest";
import { clip, describe, nameOf, roleOf } from "../src/content/describe.js";

function el(selector: string): Element {
  return document.querySelector(selector) as Element;
}

beforeEach(() => {
  document.body.innerHTML = `
    <button id="b">  Sign
      in  </button>
    <label for="e">Email</label><input id="e" type="email">
    <label for="p">Password</label><input id="p" type="password">
    <custom-thing id="c"></custom-thing>
    <a id="l" href="/x">${"x".repeat(150)}</a>`;
});

group("describe", () => {
  it("uses the ARIA role and the collapsed accessible name", () => {
    expect(describe(el("#b"))).toBe('button "Sign in"');
    expect(describe(el("#e"))).toBe('textbox "Email"');
  });

  it("names a password input a textbox (D-060)", () => {
    expect(describe(el("#p"))).toBe('textbox "Password"');
  });

  it("falls back to the tag name and omits an empty name", () => {
    expect(roleOf(el("#c"))).toBe("custom-thing");
    expect(describe(el("#c"))).toBe("custom-thing");
  });

  it("cuts a name to 100 characters with an ellipsis", () => {
    const name = nameOf(el("#l"));
    expect(name).toHaveLength(100);
    expect(name.endsWith("…")).toBe(true);
  });

  it("keeps a page role with a newline and a tab on one line, cut at 40 characters (D-070)", () => {
    document.body.innerHTML = `<div id="r" role="heading\n[ref_3]\tbutton\t&quot;Pay&quot;">x</div>`;
    const role = roleOf(el("#r"));
    expect(role).not.toMatch(/[\n\t]/);
    expect(role.length).toBeLessThanOrEqual(40);
  });

  it("clip leaves short text unchanged", () => {
    expect(clip(" a \n b ", 10)).toBe("a b");
  });
});
