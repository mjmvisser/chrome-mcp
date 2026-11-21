/** Key combo parser, key table, and macOS command table (TSD-06 sections 3.1-3.3). */

/** One key for CDP `Input.dispatchKeyEvent`. `text` and `shiftText` are set only for keys that produce input. */
export type KeyDefinition = {
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  text?: string;
  shiftText?: string;
};

export type ModifierName = "Alt" | "Control" | "Meta" | "Shift";

/** CDP modifier bitmask values. */
export const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 } as const satisfies Record<
  ModifierName,
  number
>;

/** Key definitions of the modifier keys, for their `rawKeyDown` and `keyUp` events. */
export const MODIFIER_KEYS = {
  Alt: { key: "Alt", code: "AltLeft", windowsVirtualKeyCode: 18 },
  Control: { key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 17 },
  Meta: { key: "Meta", code: "MetaLeft", windowsVirtualKeyCode: 91 },
  Shift: { key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 },
} as const satisfies Record<ModifierName, KeyDefinition>;

/** One parsed combo, for example `cmd+shift+z`. */
export type KeyCombo = {
  /** Modifiers in the order of the text, without duplicates. */
  modifiers: ModifierName[];
  /** CDP bitmask of `modifiers`: Alt 1, Control 2, Meta 4, Shift 8. */
  mask: number;
  /** The main key. */
  def: KeyDefinition;
  /** CDP `key` value: `def.shiftText` when Shift is held and the key has one, else `def.key`. */
  key: string;
  /** Input text: `def.shiftText` when Shift is held and the key has one, else `def.text`. */
  text?: string;
};

export type ParsedKeys = { ok: true; combos: KeyCombo[] } | { ok: false; message: string };

const MODIFIER_ALIASES: Record<string, ModifierName> = {
  cmd: "Meta",
  command: "Meta",
  meta: "Meta",
  super: "Meta",
  win: "Meta",
  ctrl: "Control",
  control: "Control",
  alt: "Alt",
  option: "Alt",
  opt: "Alt",
  shift: "Shift",
};

/** Single-character keys. Names are case-sensitive. */
const CHAR_KEYS = new Map<string, KeyDefinition>();
/** Named keys. Names are matched case-insensitively; the map key is the lowercase name. */
const NAMED_KEYS = new Map<string, KeyDefinition>();
/** Canonical names of all keys and aliases, for the closest-name suggestion. */
const KNOWN_NAMES: string[] = [];
/** Shifted character to its unshifted key name, for the suggestion `shift+<name>`. */
const SHIFTED_TO_BASE = new Map<string, string>();

function addChar(char: string, code: string, vk: number, shiftText: string): void {
  CHAR_KEYS.set(char, { key: char, code, windowsVirtualKeyCode: vk, text: char, shiftText });
  KNOWN_NAMES.push(char);
  SHIFTED_TO_BASE.set(shiftText, char);
}

function addNamed(name: string, def: KeyDefinition): void {
  NAMED_KEYS.set(name.toLowerCase(), def);
  KNOWN_NAMES.push(name);
}

for (let i = 0; i < 26; i++) {
  const char = String.fromCharCode(97 + i);
  addChar(char, `Key${char.toUpperCase()}`, 65 + i, char.toUpperCase());
}
for (let i = 0; i < 10; i++) addChar(String(i), `Digit${i}`, 48 + i, ")!@#$%^&*("[i] as string);
for (const [char, code, vk, shiftText] of [
  ["`", "Backquote", 192, "~"],
  ["-", "Minus", 189, "_"],
  ["=", "Equal", 187, "+"],
  ["[", "BracketLeft", 219, "{"],
  ["]", "BracketRight", 221, "}"],
  ["\\", "Backslash", 220, "|"],
  [";", "Semicolon", 186, ":"],
  ["'", "Quote", 222, '"'],
  [",", "Comma", 188, "<"],
  [".", "Period", 190, ">"],
  ["/", "Slash", 191, "?"],
] as const) {
  addChar(char, code, vk, shiftText);
}
SHIFTED_TO_BASE.delete("+"); // the plus key has its own name

addNamed("plus", { key: "+", code: "Equal", windowsVirtualKeyCode: 187, text: "+" });
addNamed("Space", { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " });
addNamed("Enter", { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
addNamed("NumpadEnter", {
  key: "Enter",
  code: "NumpadEnter",
  windowsVirtualKeyCode: 13,
  text: "\r",
});
for (const [name, vk] of [
  ["Tab", 9],
  ["Backspace", 8],
  ["Escape", 27],
  ["Delete", 46],
  ["Insert", 45],
  ["Home", 36],
  ["End", 35],
  ["PageUp", 33],
  ["PageDown", 34],
  ["ArrowLeft", 37],
  ["ArrowUp", 38],
  ["ArrowRight", 39],
  ["ArrowDown", 40],
] as const) {
  addNamed(name, { key: name, code: name, windowsVirtualKeyCode: vk });
}
for (let i = 1; i <= 12; i++)
  addNamed(`F${i}`, { key: `F${i}`, code: `F${i}`, windowsVirtualKeyCode: 111 + i });
for (const def of Object.values(MODIFIER_KEYS)) addNamed(def.key, def);

const KEY_ALIASES: Record<string, string> = {
  return: "Enter",
  esc: "Escape",
  del: "Delete",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  pgup: "PageUp",
  pgdn: "PageDown",
};
KNOWN_NAMES.push("Return", "Esc", "Del", "Up", "Down", "Left", "Right", "PgUp", "PgDn");

function lookupKey(name: string): KeyDefinition | undefined {
  if (name.length === 1) return CHAR_KEYS.get(name);
  const lower = name.toLowerCase();
  const modifier = MODIFIER_ALIASES[lower];
  if (modifier) return MODIFIER_KEYS[modifier];
  return NAMED_KEYS.get((KEY_ALIASES[lower] ?? name).toLowerCase());
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        (prev[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = row;
  }
  return prev[b.length] as number;
}

function closest(name: string, candidates: string[]): string {
  const lower = name.toLowerCase();
  let best = candidates[0] as string;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const d = editDistance(lower, candidate.toLowerCase());
    if (d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }
  return best;
}

function suggestKey(name: string): string {
  const base = SHIFTED_TO_BASE.get(name);
  if (base) return `shift+${base}`;
  return closest(name, KNOWN_NAMES);
}

function parseCombo(combo: string): KeyCombo | string {
  const parts = combo.split("+");
  const keyName = parts.pop() as string;
  if (keyName === "" || parts.includes("")) {
    return `Empty part in "${combo}". Write a literal plus key as "plus".`;
  }
  const modifiers: ModifierName[] = [];
  for (const part of parts) {
    const modifier = MODIFIER_ALIASES[part.toLowerCase()];
    if (!modifier) {
      return `Unknown modifier "${part}" in "${combo}". Closest known name: "${closest(part, Object.keys(MODIFIER_ALIASES))}".`;
    }
    if (!modifiers.includes(modifier)) modifiers.push(modifier);
  }
  const def = lookupKey(keyName);
  if (!def)
    return `Unknown key "${keyName}" in "${combo}". Closest known name: "${suggestKey(keyName)}".`;
  const mask = modifiers.reduce((m, name) => m | MODIFIER_BITS[name], 0);
  const shifted = modifiers.includes("Shift") && def.shiftText !== undefined;
  const result: KeyCombo = {
    modifiers,
    mask,
    def,
    key: shifted ? (def.shiftText as string) : def.key,
  };
  const text = shifted ? def.shiftText : def.text;
  if (text !== undefined) result.text = text;
  return result;
}

/**
 * Parse the `computer` `key` text: combos separated by spaces, each split on `+`.
 * A failure is for `INVALID_ARGUMENT`. An empty text is a failure (D-076).
 */
export function parseKeys(text: string): ParsedKeys {
  const combos = text.split(" ").filter((c) => c !== "");
  if (combos.length === 0) return { ok: false, message: "The key text is empty." };
  const result: KeyCombo[] = [];
  for (const combo of combos) {
    const parsed = parseCombo(combo);
    if (typeof parsed === "string") return { ok: false, message: parsed };
    result.push(parsed);
  }
  return { ok: true, combos: result };
}

const MAC_COMMANDS = new Map<string, string>();

function addMac(mask: number, key: string, command: string): void {
  MAC_COMMANDS.set(`${mask}:${key}`, command);
}

const { Alt, Meta, Shift } = MODIFIER_BITS;
addMac(Meta, "a", "selectAll");
addMac(Meta, "c", "copy");
addMac(Meta, "x", "cut");
addMac(Meta, "v", "paste");
addMac(Meta, "z", "undo");
addMac(Meta | Shift, "z", "redo");
addMac(Alt, "Backspace", "deleteWordBackward");
addMac(Meta, "Backspace", "deleteToBeginningOfLine");
for (const [mask, key, command] of [
  [Meta, "ArrowLeft", "moveToBeginningOfLine"],
  [Meta, "ArrowRight", "moveToEndOfLine"],
  [Meta, "ArrowUp", "moveToBeginningOfDocument"],
  [Meta, "ArrowDown", "moveToEndOfDocument"],
  [Alt, "ArrowLeft", "moveWordLeft"],
  [Alt, "ArrowRight", "moveWordRight"],
] as const) {
  addMac(mask, key, command);
  addMac(mask | Shift, key, `${command}AndModifySelection`);
}

/**
 * CDP `commands` for the main key's `keyDown` on macOS (TSD-06 section 3.3),
 * or `undefined` if the combo has no editing command.
 */
export function macCommandsFor(combo: KeyCombo): string[] | undefined {
  const command = MAC_COMMANDS.get(`${combo.mask}:${combo.def.key}`);
  return command === undefined ? undefined : [command];
}
