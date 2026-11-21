// @vitest-environment happy-dom
// @vitest-environment-options {"url": "https://app.test/login"}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FindMatch, FindParams } from "../src/content/find.js";
import { stubLayout } from "./layoutStub.js";

type FindModule = typeof import("../src/content/find.js");

let mod: FindModule;

const find = (query: string, params: Partial<FindParams> = {}): FindMatch[] =>
  mod.find({ query, limit: 10, tier: "standard", ...params }).matches;

/** `<role> "<name>"` of each match, best first. */
const names = (matches: FindMatch[]): string[] => matches.map((m) => `${m.role} "${m.name}"`);

// A fresh module per test is a fresh content script instance: refs start at ref_1.
beforeEach(async () => {
  vi.resetModules();
  mod = await import("../src/content/find.js");
  stubLayout();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("find query parsing", () => {
  it("lowercases terms and removes stop words", () => {
    const q = mod.parseQuery("Go to THE Settings of an Account for a user on top");
    expect(q.terms).toEqual(["go", "settings", "account", "user", "top"]);
    expect(q.roles.size).toBe(0);
  });

  it("keeps the query order of quoted and unquoted words", () => {
    expect(mod.parseQuery('email "work address"').terms).toEqual(["email", "work", "address"]);
  });

  it("keeps a quoted phrase as a phrase and as content terms", () => {
    const q = mod.parseQuery('"Sign In" button');
    expect(q.phrases).toEqual([["sign", "in"]]);
    expect(q.terms).toEqual(["sign", "in"]);
    expect([...q.roles]).toEqual(["button"]);
  });

  it("does not read role words inside quotes", () => {
    const q = mod.parseQuery('"next tab"');
    expect(q.terms).toEqual(["next", "tab"]);
    expect(q.roles.size).toBe(0);
  });

  it.each([
    ["submit btn", ["button"]],
    ["home link", ["link"]],
    ["email input", ["textbox", "searchbox"]],
    ["email field", ["textbox", "searchbox"]],
    ["email textbox", ["textbox", "searchbox"]],
    ["email text box", ["textbox", "searchbox"]],
    ["email box", ["textbox", "searchbox"]],
    ["search", ["searchbox"]],
    ["agree checkbox", ["checkbox"]],
    ["agree check box", ["checkbox"]],
    ["red radio", ["radio"]],
    ["color dropdown", ["combobox", "listbox"]],
    ["color select", ["combobox", "listbox"]],
    ["color combo", ["combobox", "listbox"]],
    ["profile tab", ["tab"]],
    ["file menu", ["menu", "menuitem"]],
    ["save menu item", ["menu", "menuitem"]],
    ["user image", ["img"]],
    ["user icon", ["img"]],
    ["acme logo", ["img"]],
    ["intro heading", ["heading"]],
    ["intro title", ["heading"]],
  ])("maps %j to roles %j", (query, roles) => {
    const q = mod.parseQuery(query);
    expect([...q.roles].sort()).toEqual([...roles].sort());
    expect(q.terms).not.toContain("text");
    expect(q.terms).not.toContain("check");
    expect(q.terms).not.toContain("item");
  });

  it("marks the search role word", () => {
    expect(mod.parseQuery("site search").search).toBe(true);
    expect(mod.parseQuery("site search").terms).toEqual(["site"]);
  });
});

describe("find scoring", () => {
  it("CS-5: ranks <button>Submit</button> above <a>Submit a ticket</a>", () => {
    document.body.innerHTML = `
      <p><a href="/ticket">Submit a ticket</a></p>
      <button>Submit</button>`;
    const matches = find("submit button");
    expect(names(matches)).toEqual(['button "Submit"', 'link "Submit a ticket"']);
    expect(matches[0]?.score).toBe(1);
    // 0.8 (contains the phrase) x 0.5 (role mismatch) + 0.05 + 0.05.
    expect(matches[1]?.score).toBeCloseTo(0.5);
  });

  it("gives the exact-match field score to a name with a quoted phrase in query order", () => {
    document.body.innerHTML = `<div tabindex="0" data-box="0,2000,100,20" aria-label="Email work address"></div>`;
    // 1.0 (exact name) + 0.05 (interactive), clamped to 1. Offscreen: no viewport bonus.
    expect(find('email "work address"')[0]?.score).toBe(1);
  });

  it("gives an exact accessible name 1.0, a contained phrase 0.8, and partial terms 0.6 x share", () => {
    document.body.innerHTML = `
      <div tabindex="0" data-box="0,2000,100,20" aria-label="Order now"></div>
      <div tabindex="0" data-box="0,2000,100,20" aria-label="Place order now please"></div>
      <div tabindex="0" data-box="0,2000,100,20" aria-label="Order later"></div>`;
    // Offscreen, interactive: + 0.05 only.
    expect(find("order now").map((m) => [m.name, m.score])).toEqual([
      ["Order now", 1],
      ["Place order now please", 0.85],
      ["Order later", 0.35],
    ]);
  });

  it("weights visible text 0.8", () => {
    document.body.innerHTML = `<span data-box="0,2000,100,20">Shipping</span>`;
    expect(find("shipping")[0]?.score).toBeCloseTo(0.8);
  });

  it.each(["placeholder", "title", "aria-description"])("weights %s 0.7", (attr) => {
    document.body.innerHTML = `<input data-box="0,2000,100,20" ${attr}="Zip code" aria-label="x" />`;
    // The aria-label gives the input a name that does not match, so the attribute field wins.
    expect(find("zip code")[0]?.score).toBeCloseTo(0.75);
  });

  it("weights alt 0.7 when the name comes from elsewhere", () => {
    document.body.innerHTML = `<img data-box="0,2000,100,20" alt="Red car" aria-label="x" />`;
    expect(find("red car")[0]?.score).toBeCloseTo(0.7);
  });

  it.each([
    ["id", "billingAddress"],
    ["name", "billing_address"],
    ["data-testid", "billing-address"],
  ])("weights %s tokens 0.5, split on -_ and camelCase", (attr, value) => {
    document.body.innerHTML = `<input data-box="0,2000,100,20" ${attr}="${value}" aria-label="x" />`;
    expect(find("billing address")[0]?.score).toBeCloseTo(0.55);
  });

  it("weights aria-label tokens 0.5 under the accessible name", () => {
    document.body.innerHTML = `<button data-box="0,2000,100,20" aria-labelledby="l" aria-label="closeDialog"></button><span id="l" style="display:none">x</span>`;
    expect(find("close dialog")[0]?.score).toBeCloseTo(0.55);
  });

  it("adds 0.2 for a role match and halves the score for a mismatch", () => {
    document.body.innerHTML = `
      <button data-box="0,2000,100,20">Save draft</button>
      <a href="/d" data-box="0,2000,100,20">Save draft</a>`;
    // Both 0.8 (phrase); button 0.8 + 0.2 + 0.05 = 1 (clamped), link 0.4 + 0.05.
    expect(find("save button").map((m) => [m.role, m.score])).toEqual([
      ["button", 1],
      ["link", 0.45],
    ]);
  });

  it("counts a name with 'search' as a role match for the search role word", () => {
    document.body.innerHTML = `<input data-box="0,2000,100,20" aria-label="Search site" />`;
    // The role is textbox, but the name contains "search": 0.8 (phrase "site") + 0.2 + 0.05.
    expect(find("site search")[0]?.score).toBe(1);
  });

  it("adds 0.05 for an element inside the viewport", () => {
    document.body.innerHTML = `
      <span data-box="0,0,100,20">Shipping</span>
      <span data-box="0,2000,100,20">Shipping</span>`;
    expect(find("shipping").map((m) => m.score)).toEqual([0.85, 0.8]);
  });

  it("drops scores below 0.3", () => {
    document.body.innerHTML = `
      <span data-box="0,2000,100,20">Alpha beta gamma delta</span>
      <span data-box="0,2000,100,20">Alpha beta</span>`;
    // 0.8 x 0.6 x 2/4 = 0.24 for both: dropped.
    expect(find("alpha beta zeta omega")).toEqual([]);
    // 0.8 x 0.6 x 2/3 = 0.32 is kept.
    expect(find("alpha beta zeta").map((m) => m.name)).toEqual([
      "Alpha beta gamma delta",
      "Alpha beta",
    ]);
  });

  it("requires a quoted phrase to appear in a field", () => {
    document.body.innerHTML = `
      <button>Sign in</button>
      <button>Sign up in a minute</button>`;
    expect(names(find('"sign in"'))).toEqual(['button "Sign in"']);
  });

  it("skips hidden elements and long direct text", () => {
    document.body.innerHTML = `
      <button style="display:none">Hidden save</button>
      <p>Save ${"x ".repeat(120)}</p>
      <button>Save</button>`;
    expect(names(find("save"))).toEqual(['button "Save"']);
  });
});

describe("find role-only rule (D-067)", () => {
  const LOGIN = `
    <p><label for="email">Email</label><input id="email" type="email" /></p>
    <p><label for="pw">Password</label><input id="pw" name="password" type="password" /></p>`;

  it("drops elements that match no content term, even with the role", () => {
    document.body.innerHTML = LOGIN;
    expect(names(find("email field"))).toEqual(['textbox "Email"', 'label "Email"']);
  });

  it("returns every element with the role for a role-only query, offscreen ones last", () => {
    document.body.innerHTML = `
      <button data-box="0,2000,100,20">Down</button>
      <a href="/x">Link</a>
      <button>Up</button>
      <div role="button" aria-label="Plain" data-box="0,3000,100,20"></div>`;
    expect(find("button").map((m) => [m.name, m.score, m.offscreen])).toEqual([
      ["Up", 0.3, false],
      ["Down", 0.25, true],
      ["Plain", 0.25, true],
    ]);
  });

  it("reads two-word role words as a role-only query and applies limit", () => {
    document.body.innerHTML = LOGIN;
    expect(names(find("the text box", { limit: 1 }))).toEqual(['textbox "Email"']);
  });

  it("gives no match for a query of stop words only", () => {
    document.body.innerHTML = LOGIN;
    expect(find("the a of")).toEqual([]);
    expect(find("")).toEqual([]);
  });
});

describe("find dedupe, sort, and limit", () => {
  it("keeps the interactive element when it and its descendant match the same text", () => {
    document.body.innerHTML = `<button><span>Continue</span></button>`;
    expect(names(find("continue"))).toEqual(['button "Continue"']);
  });

  it("keeps the descendant when neither is interactive", () => {
    document.body.innerHTML = `<div aria-label="Note"><span>Note</span></div>`;
    const matches = find("note");
    expect(matches).toHaveLength(1);
    expect(matches[0]?.role).toBe("span");
  });

  it("keeps the interactive descendant inside a label", () => {
    document.body.innerHTML = `<label><input type="checkbox" /> Remember me</label>`;
    expect(names(find("remember me"))).toEqual(['checkbox "Remember me"']);
  });

  it("keeps both when the matched text differs", () => {
    document.body.innerHTML = `<div role="group" aria-label="Billing address"><button>Billing</button></div>`;
    expect(find("billing")).toHaveLength(2);
  });

  it("sorts by score, then document order, and returns limit results", () => {
    document.body.innerHTML = `
      <span>Item two</span>
      <button>Item</button>
      <span>Item one</span>
      <span>Item three</span>`;
    const matches = find("item", { limit: 3 });
    expect(matches.map((m) => m.name)).toEqual(["Item", "Item two", "Item one"]);
  });

  it("assigns refs in document order among the returned matches", () => {
    document.body.innerHTML = `
      <span>Item two</span>
      <button>Item</button>
      <span>Item one</span>`;
    expect(find("item").map((m) => `${m.ref} ${m.name}`)).toEqual([
      "ref_2 Item",
      "ref_1 Item two",
      "ref_3 Item one",
    ]);
  });
});

describe("find boxes", () => {
  it("returns the box in screenshot px: CSS box divided by the scale, rounded", () => {
    // 1512 x 900 CSS px: s = 1.071 on the standard tier (TSD-06 section 1.1).
    vi.stubGlobal("innerWidth", 1512);
    vi.stubGlobal("innerHeight", 900);
    document.body.innerHTML = `<button data-box="600,441,171,43">Go</button>`;
    expect(find("go")[0]?.box).toEqual([
      Math.round(600 / 1.071),
      Math.round(441 / 1.071),
      Math.round(171 / 1.071),
      Math.round(43 / 1.071),
    ]);
  });

  it("flags a box fully outside the viewport as offscreen", () => {
    document.body.innerHTML = `
      <button data-box="10,10,100,20">Go up</button>
      <button data-box="10,700,100,100">Go partly</button>
      <button data-box="10,2000,100,20">Go down</button>`;
    expect(find("go").map((m) => [m.name, m.offscreen])).toEqual([
      ["Go up", false],
      ["Go partly", false],
      ["Go down", true],
    ]);
  });
});

describe("find without document.body", () => {
  it("walks document.documentElement", () => {
    const saved = document.body;
    saved.innerHTML = "<button>Go</button>";
    const button = saved.firstElementChild as Element;
    saved.remove();
    document.documentElement.append(button);
    try {
      expect(document.body).toBeNull();
      expect(names(find("go"))).toEqual(['button "Go"']);
    } finally {
      button.remove();
      document.documentElement.append(saved);
    }
  });
});
