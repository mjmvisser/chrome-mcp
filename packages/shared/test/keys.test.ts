import { describe, expect, it } from "vitest";
import { type KeyCombo, macCommandsFor, parseKeys } from "../src/index.js";

function parse(text: string): KeyCombo[] {
  const result = parseKeys(text);
  if (!result.ok) throw new Error(result.message);
  return result.combos;
}

function parseOne(text: string): KeyCombo {
  const combos = parse(text);
  expect(combos).toHaveLength(1);
  return combos[0] as KeyCombo;
}

function failure(text: string): string {
  const result = parseKeys(text);
  if (result.ok) throw new Error(`"${text}" parsed`);
  return result.message;
}

describe("IN-1: key parser (TSD-06 section 3.1)", () => {
  it("parses cmd+shift+z with modifiers in order and the Meta | Shift mask", () => {
    const combo = parseOne("cmd+shift+z");
    expect(combo.modifiers).toEqual(["Meta", "Shift"]);
    expect(combo.mask).toBe(4 | 8);
    expect(combo.def).toEqual({
      key: "z",
      code: "KeyZ",
      windowsVirtualKeyCode: 90,
      text: "z",
      shiftText: "Z",
    });
    expect(combo.key).toBe("Z");
    expect(combo.text).toBe("Z");
  });

  it("parses ctrl+plus as the plus key with Control", () => {
    const combo = parseOne("ctrl+plus");
    expect(combo.modifiers).toEqual(["Control"]);
    expect(combo.mask).toBe(2);
    expect(combo.def).toEqual({ key: "+", code: "Equal", windowsVirtualKeyCode: 187, text: "+" });
  });

  it("gives ! for shift+1", () => {
    const combo = parseOne("shift+1");
    expect(combo.mask).toBe(8);
    expect(combo.def.code).toBe("Digit1");
    expect(combo.key).toBe("!");
    expect(combo.text).toBe("!");
    expect(parseOne("shift+/").text).toBe("?");
  });

  it("maps Return to Enter with text \\r", () => {
    const combo = parseOne("Return");
    expect(combo.mask).toBe(0);
    expect(combo.def).toEqual({
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      text: "\r",
    });
    expect(parseOne("NumpadEnter").def.text).toBe("\r");
  });

  it('maps Space to key " " with text " "', () => {
    expect(parseOne("Space").def).toEqual({
      key: " ",
      code: "Space",
      windowsVirtualKeyCode: 32,
      text: " ",
    });
  });

  it("fails on an unknown key with the closest known name", () => {
    expect(failure("Entr")).toContain('Closest known name: "Enter"');
    expect(failure("ctrl+Escpe")).toContain('Closest known name: "Escape"');
    expect(failure("!")).toContain('Closest known name: "shift+1"');
    expect(failure("A")).toContain('Closest known name: "shift+a"');
    expect(failure("ctl+a")).toContain('Closest known name: "ctrl"');
  });

  it("fails on an empty text and on an empty part (D-076)", () => {
    expect(failure("")).toBe("The key text is empty.");
    expect(failure("  ")).toBe("The key text is empty.");
    expect(failure("ctrl+")).toContain('"plus"');
    expect(failure("+")).toContain('"plus"');
  });

  it("splits combos on spaces and keeps their order", () => {
    expect(parse("cmd+a  Backspace").map((c) => c.def.key)).toEqual(["a", "Backspace"]);
  });

  it("gives Meta for every Meta alias (D-075)", () => {
    for (const alias of ["cmd", "command", "meta", "super", "win", "CMD"]) {
      expect(parseOne(`${alias}+a`).mask).toBe(4);
    }
    expect(parseOne("control+option+opt+alt+a").modifiers).toEqual(["Control", "Alt"]);
  });

  it("maps the key aliases", () => {
    const names = parse("Esc Del Up Down Left Right PgUp PgDn").map((c) => c.def.key);
    expect(names).toEqual([
      "Escape",
      "Delete",
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "PageUp",
      "PageDown",
    ]);
  });

  it("matches named keys case-insensitively", () => {
    expect(parseOne("enter").def.key).toBe("Enter");
    expect(parseOne("f12").def).toEqual({ key: "F12", code: "F12", windowsVirtualKeyCode: 123 });
  });

  it("gives no text with Shift for keys without input", () => {
    const combo = parseOne("shift+Tab");
    expect(combo.key).toBe("Tab");
    expect(combo.text).toBeUndefined();
  });

  it("parses a modifier as the main key", () => {
    const combo = parseOne("ctrl+shift");
    expect(combo.modifiers).toEqual(["Control"]);
    expect(combo.def).toEqual({ key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 });
  });
});

describe("IN-2: macOS command table (TSD-06 section 3.3)", () => {
  function commands(text: string): string[] | undefined {
    return macCommandsFor(parseOne(text));
  }

  it("looks up commands without shift", () => {
    expect(commands("cmd+a")).toEqual(["selectAll"]);
    expect(commands("cmd+c")).toEqual(["copy"]);
    expect(commands("cmd+x")).toEqual(["cut"]);
    expect(commands("cmd+v")).toEqual(["paste"]);
    expect(commands("cmd+z")).toEqual(["undo"]);
    expect(commands("cmd+ArrowLeft")).toEqual(["moveToBeginningOfLine"]);
    expect(commands("cmd+Right")).toEqual(["moveToEndOfLine"]);
    expect(commands("cmd+ArrowUp")).toEqual(["moveToBeginningOfDocument"]);
    expect(commands("cmd+ArrowDown")).toEqual(["moveToEndOfDocument"]);
    expect(commands("alt+ArrowLeft")).toEqual(["moveWordLeft"]);
    expect(commands("option+ArrowRight")).toEqual(["moveWordRight"]);
    expect(commands("alt+Backspace")).toEqual(["deleteWordBackward"]);
    expect(commands("cmd+Backspace")).toEqual(["deleteToBeginningOfLine"]);
  });

  it("looks up commands with shift", () => {
    expect(commands("cmd+shift+z")).toEqual(["redo"]);
    expect(commands("shift+cmd+z")).toEqual(["redo"]);
    expect(commands("cmd+shift+ArrowLeft")).toEqual(["moveToBeginningOfLineAndModifySelection"]);
    expect(commands("cmd+shift+ArrowDown")).toEqual(["moveToEndOfDocumentAndModifySelection"]);
    expect(commands("alt+shift+ArrowRight")).toEqual(["moveWordRightAndModifySelection"]);
  });

  it("gives undefined for combos outside the table", () => {
    expect(commands("cmd+shift+a")).toBeUndefined();
    expect(commands("ctrl+a")).toBeUndefined();
    expect(commands("cmd+ctrl+a")).toBeUndefined();
    expect(commands("a")).toBeUndefined();
    expect(commands("alt+shift+Backspace")).toBeUndefined();
  });
});
