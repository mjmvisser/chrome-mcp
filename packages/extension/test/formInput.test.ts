// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

type FormInputModule = typeof import("../src/content/formInput.js");
type Refs = typeof import("../src/content/refs.js");

let formInput: FormInputModule["formInput"];
let refs: Refs;

// A fresh module per test is a fresh content script instance.
beforeEach(async () => {
  vi.resetModules();
  refs = await import("../src/content/refs.js");
  ({ formInput } = await import("../src/content/formInput.js"));
  document.body.innerHTML = `
    <label for="email">Email</label><input id="email" type="email">
    <label for="pw">Password</label><input id="pw" type="password">
    <label for="age">Age</label><input id="age" type="number">
    <label for="notes">Notes</label><textarea id="notes"></textarea>
    <label for="color">Color</label>
    <select id="color">
      <option value="">Pick</option>
      <option value="r">Red</option>
      <option value="g">green</option>
      <option value="Red">Crimson</option>
    </select>
    <label for="tags">Tags</label>
    <select id="tags" multiple>
      <option value="a" selected>Alpha</option>
      <option value="b">Beta</option>
      <option value="c">Gamma</option>
    </select>
    <label><input id="agree" type="checkbox"> Agree</label>
    <label><input id="yes" type="radio" name="q"> Yes</label>
    <label><input id="no" type="radio" name="q" checked> No</label>
    <div id="editor" contenteditable="true" aria-label="Editor">old</div>
    <input id="off" disabled aria-label="Off">
    <input id="ro" readonly aria-label="RO">
    <textarea id="rota" readonly aria-label="RO area"></textarea>
    <input id="file" type="file" aria-label="File">
    <button id="btn">Go</button>
  `;
});

function refOf(selector: string): string {
  return refs.refFor(document.querySelector(selector) as Element);
}

function run(selector: string, value: unknown): ReturnType<FormInputModule["formInput"]> {
  return formInput({ ref: refOf(selector), value });
}

/** Record the events that reach `selector`, in order. */
function record(selector: string, types: string[]): string[] {
  const el = document.querySelector(selector) as Element;
  const log: string[] = [];
  for (const type of types) el.addEventListener(type, () => log.push(type));
  return log;
}

const invalid = (message: RegExp): unknown =>
  expect.objectContaining({ code: "INVALID_ARGUMENT", message: expect.stringMatching(message) });

describe("form_input: text-like inputs and textarea", () => {
  it("sets the value, fires input, change, blur in that order, and reads it back", () => {
    const log = record("#email", ["focus", "input", "change", "blur"]);
    let inputEvent: InputEvent | undefined;
    document
      .querySelector("#email")
      ?.addEventListener("input", (e) => (inputEvent = e as InputEvent));
    expect(run("#email", "a@b.test")).toEqual({
      description: 'textbox "Email"',
      finalValue: "a@b.test",
    });
    expect(log).toEqual(["focus", "input", "change", "blur"]);
    expect(inputEvent?.bubbles).toBe(true);
    expect(inputEvent?.inputType).toBe("insertReplacementText");
    expect(inputEvent?.data).toBe("a@b.test");
    expect((document.querySelector("#email") as HTMLInputElement).value).toBe("a@b.test");
  });

  it("calls the prototype setter, so an own value property on the element is skipped", () => {
    const el = document.querySelector("#email") as HTMLInputElement;
    const ownSetter = vi.fn();
    Object.defineProperty(el, "value", {
      configurable: true,
      get: () => "tracked",
      set: ownSetter,
    });
    run("#email", "x@y.test");
    expect(ownSetter).not.toHaveBeenCalled();
  });

  it("takes a number for an input and converts it to a string", () => {
    expect(run("#age", 42).finalValue).toBe("42");
  });

  it("masks a password in finalValue (D-059)", () => {
    expect(run("#pw", "hunter2")).toEqual({ description: 'textbox "Password"', finalValue: "•••" });
    expect((document.querySelector("#pw") as HTMLInputElement).value).toBe("hunter2");
    expect(run("#pw", "").finalValue).toBe("");
  });

  it("sets a textarea with input, change, blur", () => {
    const log = record("#notes", ["input", "change", "blur"]);
    expect(run("#notes", "line 1\nline 2").finalValue).toBe("line 1\nline 2");
    expect(log).toEqual(["input", "change", "blur"]);
  });

  it("rejects a boolean or an array for a text input", () => {
    expect(() => run("#email", true)).toThrow(
      invalid(/type email takes a string or a number, not a boolean/),
    );
    expect(() => run("#email", ["a"])).toThrow(invalid(/not an array/));
  });

  it("rejects a number for a textarea", () => {
    expect(() => run("#notes", 3)).toThrow(invalid(/textarea takes a string, not a number/));
  });

  it("rejects a wrong value type before it touches the element", () => {
    const log = record("#email", ["focus", "input"]);
    expect(() => run("#email", false)).toThrow();
    expect(log).toEqual([]);
  });
});

describe("form_input: select", () => {
  it("matches option value first", () => {
    const log = record("#color", ["input", "change"]);
    // "Red" is the value of "Crimson" and the label of "r": the value wins.
    expect(run("#color", "Red")).toEqual({
      description: 'combobox "Color"',
      finalValue: "Crimson",
    });
    expect(log).toEqual(["input", "change"]);
  });

  it("matches the exact label when no value matches", () => {
    run("#color", "green");
    expect((document.querySelector("#color") as HTMLSelectElement).value).toBe("g");
  });

  it("matches the label case-insensitively last", () => {
    expect(run("#color", "GREEN").finalValue).toBe("green");
  });

  it("fails with the option list when nothing matches", () => {
    expect(() => run("#color", "Blue")).toThrow(
      invalid(/No option matches "Blue"\. Options: "Pick", "Red", "green", "Crimson"\./),
    );
  });

  it("rejects an array or a number for a single select", () => {
    expect(() => run("#color", ["r"])).toThrow(
      invalid(/single select takes a string, not an array/),
    );
    expect(() => run("#color", 1)).toThrow(invalid(/not a number/));
  });

  it("matches the option label attribute, as read_page shows it (D-064)", () => {
    // happy-dom has no `HTMLOptionElement.label`. Chrome returns the attribute, else the text.
    Object.defineProperty(HTMLOptionElement.prototype, "label", {
      configurable: true,
      get(this: HTMLOptionElement) {
        return this.getAttribute("label") ?? this.text;
      },
    });
    try {
      document.body.innerHTML = `<select id="s" aria-label="S">
        <option value="">Pick</option><option value="x" label="Short">Long text</option></select>`;
      expect(run("#s", "Short").finalValue).toBe("Short");
      expect((document.querySelector("#s") as HTMLSelectElement).value).toBe("x");
    } finally {
      delete (HTMLOptionElement.prototype as { label?: string }).label;
    }
  });

  it("sets exactly the wanted options of a multiple select", () => {
    expect(run("#tags", ["b", "Gamma"]).finalValue).toEqual(["Beta", "Gamma"]);
    const select = document.querySelector("#tags") as HTMLSelectElement;
    expect(Array.from(select.selectedOptions, (o) => o.value)).toEqual(["b", "c"]);
  });

  it("takes one string for a multiple select", () => {
    expect(run("#tags", "beta").finalValue).toEqual(["Beta"]);
  });

  it("changes nothing in a multiple select if one value does not match", () => {
    expect(() => run("#tags", ["b", "zeta"])).toThrow(invalid(/No option matches "zeta"/));
    const select = document.querySelector("#tags") as HTMLSelectElement;
    expect(Array.from(select.selectedOptions, (o) => o.value)).toEqual(["a"]);
  });
});

describe("form_input: checkbox and radio", () => {
  it("clicks a checkbox when the state differs", () => {
    const log = record("#agree", ["click", "input", "change"]);
    expect(run("#agree", true)).toEqual({ description: 'checkbox "Agree"', finalValue: true });
    expect(log).toEqual(["click", "input", "change"]);
    expect(run("#agree", false).finalValue).toBe(false);
  });

  it("does not click a checkbox when the state matches", () => {
    const log = record("#agree", ["click", "change"]);
    expect(run("#agree", false).finalValue).toBe(false);
    expect(log).toEqual([]);
  });

  it("rejects a non-boolean for a checkbox", () => {
    expect(() => run("#agree", 1)).toThrow(invalid(/checkbox takes a boolean, not a number/));
    expect(() => run("#agree", "true")).toThrow(invalid(/not a string/));
  });

  it("clicks an unchecked radio for true", () => {
    expect(run("#yes", true)).toEqual({ description: 'radio "Yes"', finalValue: true });
    expect((document.querySelector("#no") as HTMLInputElement).checked).toBe(false);
  });

  it("does not click a checked radio", () => {
    const log = record("#no", ["click"]);
    expect(run("#no", true).finalValue).toBe(true);
    expect(log).toEqual([]);
  });

  it("rejects false and other values for a radio", () => {
    expect(() => run("#no", false)).toThrow(invalid(/radio button takes true/));
    expect(() => run("#no", "yes")).toThrow(invalid(/radio button takes true/));
  });
});

describe("form_input: contenteditable", () => {
  it("selects all and inserts the text with execCommand", () => {
    const exec = vi.fn((command: string, _ui?: boolean, value?: string) => {
      if (command === "insertText") editor().textContent = value ?? "";
      return true;
    });
    document.execCommand = exec;
    expect(run("#editor", "new")).toEqual({ description: 'div "Editor"', finalValue: "new" });
    expect(exec.mock.calls).toEqual([["selectAll"], ["insertText", false, "new"]]);
  });

  it("falls back to textContent and an input event when insertText returns false", () => {
    document.execCommand = vi.fn(() => false);
    const log = record("#editor", ["input"]);
    expect(run("#editor", "plain").finalValue).toBe("plain");
    expect(log).toEqual(["input"]);
  });

  it("rejects a non-string", () => {
    expect(() => run("#editor", 5)).toThrow(invalid(/contenteditable element takes a string/));
  });

  function editor(): HTMLElement {
    return document.querySelector("#editor") as HTMLElement;
  }
});

describe("form_input: rejections", () => {
  // happy-dom does not match `:disabled` inside a disabled fieldset, so only Chrome covers that case.
  it("rejects a disabled element", () => {
    expect(() => run("#off", "x")).toThrow(invalid(/is disabled/));
  });

  it("rejects a readonly input or textarea", () => {
    expect(() => run("#ro", "x")).toThrow(invalid(/is read-only/));
    expect(() => run("#rota", "x")).toThrow(invalid(/is read-only/));
  });

  it("rejects an element that is not a form control", () => {
    expect(() => run("#btn", "x")).toThrow(invalid(/is not a form control/));
  });

  it("rejects a file input and names upload_image", () => {
    expect(() => run("#file", "x")).toThrow(invalid(/type file\. Use upload_image/));
  });

  it("gives REF_NOT_FOUND for an unknown ref", () => {
    expect(() => formInput({ ref: "ref_99", value: "x" })).toThrow(
      expect.objectContaining({ code: "REF_NOT_FOUND" }),
    );
  });
});
