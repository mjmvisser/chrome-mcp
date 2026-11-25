// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { focusDescribe } from "../src/content/focus.js";

function focus(selector: string): void {
  (document.querySelector(selector) as HTMLElement).focus();
}

beforeEach(() => {
  document.designMode = "off";
  document.body.innerHTML = `
    <input id="email" type="email" aria-label="Email">
    <input id="ro" aria-label="Read only" readonly>
    <input id="box" type="checkbox" aria-label="Remember">
    <textarea id="notes" aria-label="Notes"></textarea>
    <div id="ce" contenteditable tabindex="0"><p id="ce-child" tabindex="0">x</p></div>
    <div id="plain" contenteditable="plaintext-only"></div>
    <div id="off" contenteditable="false" tabindex="0"></div>
    <button id="go">Go</button>
    <iframe id="frame" title="Menu"></iframe>
    <div id="host"></div>`;
});

describe("focus.describe (TSD-06 section 3.4, D-130)", () => {
  it("counts text inputs, a textarea, and contenteditable elements as editable", () => {
    for (const selector of ["#email", "#notes", "#ce", "#ce-child", "#plain"]) {
      focus(selector);
      expect(focusDescribe(), selector).toEqual({ editable: true });
    }
  });

  it("names a focused iframe with its ref", () => {
    focus("#frame");
    expect(focusDescribe()).toEqual({
      editable: false,
      description: 'iframe "Menu"',
      ref: "ref_1",
    });
  });

  it("names the body, a button, a checkbox, a read-only input, and contenteditable=false", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    expect(focusDescribe()).toMatchObject({ editable: false });
    for (const selector of ["#go", "#box", "#ro", "#off"]) {
      focus(selector);
      expect(focusDescribe(), selector).toMatchObject({ editable: false });
    }
    focus("#go");
    expect(focusDescribe()).toMatchObject({ description: 'button "Go"' });
  });

  it("follows open shadow roots to the focused input", () => {
    const root = (document.querySelector("#host") as HTMLElement).attachShadow({ mode: "open" });
    root.innerHTML = `<input id="inner" aria-label="Inner">`;
    (root.querySelector("#inner") as HTMLElement).focus();
    expect(focusDescribe()).toEqual({ editable: true });
  });

  it("counts the body as editable in designMode", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    document.designMode = "on";
    expect(focusDescribe()).toEqual({ editable: true });
  });
});
