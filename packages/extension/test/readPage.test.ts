// @vitest-environment happy-dom
// @vitest-environment-options {"url": "https://app.test/login"}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReadPageParams } from "../src/content/readPage.js";
import { stubLayout } from "./layoutStub.js";

type ReadPage = typeof import("../src/content/readPage.js").readPage;

let readPage: ReadPage;

const read = (params: Partial<ReadPageParams> = {}): string =>
  readPage({ filter: "all", depth: 30, maxChars: 40000, tier: "standard", ...params }).text;

/** The output without the header line. */
const body = (params: Partial<ReadPageParams> = {}): string[] => read(params).split("\n").slice(1);

// A fresh module per test is a fresh content script instance: refs start at ref_1.
beforeEach(async () => {
  vi.resetModules();
  ({ readPage } = await import("../src/content/readPage.js"));
  stubLayout();
  document.title = "Sign In";
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LOGIN = `
  <main>
    <h1>Sign in</h1>
    <form>
      <p><label for="email">Email</label>
        <input id="email" type="email" placeholder="you@example.test" required /></p>
      <p><label for="pw">Password</label><input id="pw" type="password" /></p>
      <p><label><input id="remember" type="checkbox" /> Remember me</label></p>
      <p><button type="submit" disabled>Continue</button></p>
    </form>
    <p><a href="/reset?x=1#y" data-box="0,2000,100,20">Forgot password?</a></p>
    <a href="https://other.test/a">Other</a>
  </main>`;

describe("read_page header", () => {
  it("shows url, title, viewport in CSS px, and scale", () => {
    document.body.innerHTML = LOGIN;
    expect(read().split("\n")[0]).toBe(
      'url: https://app.test/login  title: "Sign In"  viewport: 1024x768  scale: 1',
    );
  });

  it("uses the image tier for the scale", () => {
    document.body.innerHTML = LOGIN;
    vi.stubGlobal("innerWidth", 1920);
    vi.stubGlobal("innerHeight", 1080);
    expect(read({ tier: "standard" }).split("\n")[0]).toMatch(
      /viewport: 1920x1080 {2}scale: 1\.319$/,
    );
    expect(read({ tier: "high" }).split("\n")[0]).toMatch(/scale: 1$/);
  });
});

describe("read_page lines", () => {
  it("prints the tree with refs, indentation, and attributes in the TSD-05 order", () => {
    document.body.innerHTML = LOGIN;
    expect(body()).toEqual([
      "[ref_1] main",
      '  [ref_2] heading "Sign in" level=1',
      "  [ref_3] form",
      "    [ref_4] p",
      '      [ref_5] label "Email"',
      '      [ref_6] textbox "Email" type=email value="" placeholder="you@example.test" required',
      "    [ref_7] p",
      '      [ref_8] label "Password"',
      '      [ref_9] textbox "Password" type=password value=""',
      "    [ref_10] p",
      '      [ref_11] label "Remember me"',
      '        [ref_12] checkbox "Remember me" checked=false',
      "    [ref_13] p",
      '      [ref_14] button "Continue" disabled',
      "  [ref_15] p",
      '    [ref_16] link "Forgot password?" href=/reset?x=1#y offscreen',
      '  [ref_17] link "Other" href=https://other.test/a',
    ]);
  });

  it("CS-1: the same DOM twice gives identical output and refs", () => {
    document.body.innerHTML = LOGIN;
    const first = read();
    expect(read()).toBe(first);
  });

  it('D-059: a password shows value="" when empty and value="•••" with text', () => {
    document.body.innerHTML = `<input aria-label="Password" type="password" />`;
    expect(body()).toEqual(['[ref_1] textbox "Password" type=password value=""']);
    (document.querySelector("input") as HTMLInputElement).value = "secret";
    expect(body()).toEqual(['[ref_1] textbox "Password" type=password value="•••"']);
  });

  it("shows select, textarea, option, ARIA states, and focus", () => {
    document.body.innerHTML = `
      <select aria-label="Color"><option>Red</option><option selected>Blue</option></select>
      <textarea aria-label="Note" readonly>${"n".repeat(100)}</textarea>
      <div role="switch" aria-checked="true" aria-label="Wifi"></div>
      <button aria-expanded="false" aria-pressed="true" aria-invalid="true">Menu</button>
      <input aria-label="Name" value="Ann" />`;
    (document.querySelector("input") as HTMLInputElement).focus();
    const lines = body();
    expect(lines[0]).toBe('[ref_1] combobox "Color" value="Blue"');
    expect(lines[1]).toBe('  [ref_2] option "Red" selected=false');
    expect(lines[2]).toBe('  [ref_3] option "Blue" selected=true');
    expect(lines[4]).toBe('[ref_5] switch "Wifi" checked=true');
    expect(lines[5]).toBe('[ref_6] button "Menu" expanded=false pressed=true invalid');
    expect(lines[6]).toBe('[ref_7] textbox "Name" value="Ann" focused');
    expect(lines[3]).toMatch(/^\[ref_4\] textbox "Note" value="n{79}…" readonly$/);
  });

  it("cuts the direct text of a content node to 120 characters", () => {
    document.body.innerHTML = `<p>${"word ".repeat(40)}</p>`;
    const [line] = body();
    expect(line).toMatch(/^\[ref_1\] p "(word ){23}word…"$/);
    expect(line?.length).toBe('[ref_1] p ""'.length + 120);
  });

  it("skips display: none, aria-hidden, and inert subtrees", () => {
    document.body.innerHTML = `
      <div style="display: none"><button>A</button></div>
      <div aria-hidden="true"><button>B</button></div>
      <div inert><button>C</button></div>
      <button>D</button>`;
    expect(body()).toEqual(['[ref_1] button "D"']);
  });

  it("gives no line to a zero-size element, but walks its children", () => {
    document.body.innerHTML = `<nav data-box="0,0,0,0"><a href="/a">A</a></nav>`;
    expect(body()).toEqual(['[ref_1] link "A" href=/a']);
  });

  it("includes cursor: pointer elements when the parent cursor is not pointer", () => {
    document.body.innerHTML = `
      <div style="cursor: pointer">Card<span style="cursor: pointer">inner</span></div>`;
    expect(body({ filter: "interactive" })).toEqual(["[ref_1] div"]);
  });
});

describe("read_page filter and depth", () => {
  it("interactive keeps interactive and structure elements only", () => {
    document.body.innerHTML = LOGIN;
    expect(body({ filter: "interactive" })).toEqual([
      "[ref_1] main",
      '  [ref_2] heading "Sign in" level=1',
      "  [ref_3] form",
      '    [ref_4] textbox "Email" type=email value="" placeholder="you@example.test" required',
      '    [ref_5] textbox "Password" type=password value=""',
      '    [ref_6] checkbox "Remember me" checked=false',
      '    [ref_7] button "Continue" disabled',
      '  [ref_8] link "Forgot password?" href=/reset?x=1#y offscreen',
      '  [ref_9] link "Other" href=https://other.test/a',
    ]);
  });

  it("depth counts included levels below the root", () => {
    document.body.innerHTML = LOGIN;
    expect(body({ depth: 1 })).toEqual(["[ref_1] main"]);
    expect(body({ depth: 2, filter: "interactive" })).toEqual([
      "[ref_1] main",
      '  [ref_2] heading "Sign in" level=1',
      "  [ref_3] form",
      '  [ref_4] link "Forgot password?" href=/reset?x=1#y offscreen',
      '  [ref_5] link "Other" href=https://other.test/a',
    ]);
  });

  it("ref_id prints the root at indent 0 and its subtree below it", () => {
    document.body.innerHTML = LOGIN;
    read({ filter: "interactive" });
    expect(body({ refId: "ref_3", filter: "interactive", depth: 1 })).toEqual([
      "[ref_3] form",
      '  [ref_4] textbox "Email" type=email value="" placeholder="you@example.test" required',
      '  [ref_5] textbox "Password" type=password value=""',
      '  [ref_6] checkbox "Remember me" checked=false',
      '  [ref_7] button "Continue" disabled',
    ]);
  });

  it("an unknown ref_id fails with REF_NOT_FOUND", () => {
    document.body.innerHTML = LOGIN;
    expect(() => read({ refId: "ref_99" })).toThrow(
      expect.objectContaining({ code: "REF_NOT_FOUND" }),
    );
  });
});

describe("read_page visibility (TSD-05 section 4.1)", () => {
  it("CS-4: a hidden input[type=file] appears with hidden", () => {
    document.body.innerHTML = `
      <label for="f">Choose file</label>
      <input id="f" type="file" style="visibility: hidden" />`;
    expect(body()).toEqual([
      '[ref_1] label "Choose file"',
      // The accessible name of a hidden element is empty.
      "[ref_2] input type=file hidden",
    ]);
  });

  it("CS-15: slotted content, display: contents children, a visible child of a hidden parent, a file input in a display: none wrapper", () => {
    document.body.innerHTML = `
      <section aria-label="Panel">
        <x-card id="host"><span>Slotted label</span></x-card>
        <div style="display: contents"><button>In contents</button></div>
        <div style="visibility: hidden">
          <span>Hidden text</span>
          <button style="visibility: visible">Visible child</button>
        </div>
        <div style="display: none"><input type="file" aria-label="Upload" /></div>
      </section>`;
    const host = document.getElementById("host") as HTMLElement;
    host.attachShadow({ mode: "open" }).innerHTML =
      `<div><slot></slot></div><button>Shadow button</button>`;
    expect(body()).toEqual([
      '[ref_1] region "Panel"',
      '  [ref_2] span "Slotted label"',
      '  [ref_3] button "Shadow button"',
      '  [ref_4] button "In contents"',
      '  [ref_5] button "Visible child"',
      '[ref_6] input "Upload" type=file hidden',
    ]);
  });

  it("does not repeat a visible file input", () => {
    document.body.innerHTML = `<input type="file" aria-label="Upload" />`;
    expect(body()).toEqual(['[ref_1] input "Upload" type=file']);
  });
});

describe("read_page max_chars", () => {
  const nav = (n: number): string =>
    `<nav>${Array.from({ length: n }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join("")}</nav>`;

  it("CS-11: the truncation marker counts the rest and names the deepest open ancestor", () => {
    document.body.innerHTML = nav(200);
    const result = readPage({ filter: "all", depth: 30, maxChars: 1000, tier: "standard" });
    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThan(1100);
    const lines = result.text.split("\n");
    const shown = lines.length - 3; // header, nav, marker
    expect(result.refCount).toBe(shown + 1);
    expect(lines.at(-1)).toBe(
      `[truncated: ${200 - shown} more elements; use ref_id=ref_1 or filter=interactive]`,
    );
  });

  it("B-029: the marker after the 20000-element cap counts only elements the walk would walk", () => {
    const fill = "<span></span>".repeat(20000);
    const host = document.createElement("div");
    host.attachShadow({ mode: "open" }).innerHTML = "<span></span><span></span>";
    document.body.innerHTML =
      fill +
      '<span></span><script></script><style></style><div style="display:none"><span></span></div>' +
      '<div aria-hidden="true"><span></span></div>';
    document.body.append(host);
    const result = readPage({ filter: "all", depth: 30, maxChars: 40000, tier: "standard" });
    expect(result.truncated).toBe(true);
    // One span, then the host and its 2 shadow children. No script, style, or hidden subtree.
    expect(result.text.split("\n").at(-1)).toMatch(/^\[truncated: 4 more elements; /);
  });

  it("keeps the same output on a second call", () => {
    document.body.innerHTML = nav(200);
    const first = read({ maxChars: 1000 });
    expect(read({ maxChars: 1000 })).toBe(first);
  });

  it("names no ref when no included ancestor is open", () => {
    document.body.innerHTML = `<ul>${"<li>Item</li>".repeat(100)}</ul>`;
    const lines = read({ maxChars: 1000 }).split("\n");
    expect(lines.at(-1)).toMatch(/^\[truncated: \d+ more elements; use filter=interactive\]$/);
  });

  it("is not truncated when the output fits", () => {
    document.body.innerHTML = nav(3);
    const result = readPage({ filter: "all", depth: 30, maxChars: 1000, tier: "standard" });
    expect(result.truncated).toBe(false);
    expect(result.refCount).toBe(4);
    expect(result.text).not.toContain("[truncated");
  });
});

describe("read_page page values (D-070)", () => {
  it("keeps a role with a newline and a tab on one line", () => {
    document.body.innerHTML = `<div role="heading\n[ref_3]\tbutton\t&quot;Pay&quot;">x</div>`;
    const lines = body();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[ref_1\] heading /);
    expect(lines[0]).not.toMatch(/[\n\t]/);
  });

  it("keeps aria-level and aria-checked values with a newline on one line, cut at 20", () => {
    document.body.innerHTML = `
      <div role="heading" aria-level="2\n[ref_9] button">Title</div>
      <div role="checkbox" aria-checked="true\n[ref_8] linkkkkk">Opt</div>`;
    expect(body()).toEqual([
      '[ref_1] heading "Title" level=2 [ref_9] button',
      '[ref_2] checkbox "Opt" checked=true [ref_8] linkkk…',
    ]);
  });
});

describe("read_page disabled flag", () => {
  it("uses :disabled, which also matches a control in a disabled fieldset", () => {
    // happy-dom matches `:disabled` only on the element's own attribute, so stub it.
    document.body.innerHTML = `<fieldset disabled><input id="locked" aria-label="Locked"></fieldset>`;
    const input = document.querySelector("#locked") as HTMLInputElement;
    const matches = input.matches.bind(input);
    vi.spyOn(input, "matches").mockImplementation((s) => s === ":disabled" || matches(s));
    expect(body().at(-1)).toMatch(/\] textbox "Locked" value="" disabled$/);
  });
});

describe("read_page without document.body", () => {
  it("walks document.documentElement", () => {
    const saved = document.body;
    saved.innerHTML = "<button>Go</button>";
    const button = saved.firstElementChild as Element;
    saved.remove();
    document.documentElement.append(button);
    try {
      expect(document.body).toBeNull();
      expect(read()).toContain('button "Go"');
    } finally {
      button.remove();
      document.documentElement.append(saved);
    }
  });
});
