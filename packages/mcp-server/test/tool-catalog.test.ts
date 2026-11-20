import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TOOL_NAMES, toolDefinitions, tools } from "@local-browser-mcp/shared";
import { describe, expect, it } from "vitest";

// MS-13: tool names, parameter names, optionality, and defaults in shared/tools.ts
// match the TypeScript blocks in TSD-02. The markdown parser below is test code.

const tsdFile = fileURLToPath(new URL("../../../docs/tsd/TSD-02-tool-catalog.md", import.meta.url));

interface Param {
  optional: boolean;
  /** JSON text of the default, or undefined. */
  default: string | undefined;
}
type ParamMap = Map<string, Param>;

/** Removes `//` and block comments outside double-quoted strings. */
function stripComments(source: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (inString) {
      out += char;
      if (char === "\\") out += source[++i] ?? "";
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
      out += char;
    } else if (source.startsWith("//", i)) {
      while (i < source.length && source[i] !== "\n") i++;
      out += "\n";
    } else if (source.startsWith("/*", i)) {
      i = source.indexOf("*/", i) + 1;
    } else {
      out += char;
    }
  }
  return out;
}

/** Splits at commas that are not inside strings, braces, brackets, parentheses, or angle brackets. */
function splitTopLevel(source: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inString = false;
  let current = "";
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (inString) {
      current += char;
      if (char === "\\") current += source[++i] ?? "";
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if ("{[(<".includes(char)) depth++;
    else if ("}])>".includes(char)) depth--;
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

/** Returns the text between the first `{` and its matching `}`. */
function braceBody(source: string): string {
  const start = source.indexOf("{");
  let depth = 0;
  let inString = false;
  for (let i = start; i < source.length; i++) {
    const char = source[i]!;
    if (inString) {
      if (char === "\\") i++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return source.slice(start + 1, i);
  }
  throw new Error(`unbalanced braces in: ${source}`);
}

const DEFAULT = /\s=\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false)\s*$/;

function parseObject(body: string, named: Record<string, ParamMap>, prefix = ""): ParamMap {
  const result: ParamMap = new Map();
  for (const property of splitTopLevel(stripComments(body))) {
    const match = /^(\w+)(\?)?\s*:\s*([\s\S]*)$/.exec(property);
    if (!match) throw new Error(`cannot parse property: ${property}`);
    const [, name, question, rest] = match as unknown as [
      string,
      string,
      string | undefined,
      string,
    ];
    const path = prefix + name;
    const found = DEFAULT.exec(rest);
    result.set(path, { optional: question === "?", default: found?.[1] });
    const type = (found ? rest.slice(0, found.index) : rest).trim();
    if (type.startsWith("{")) {
      for (const [key, value] of parseObject(braceBody(type), named, `${path}.`)) {
        result.set(key, value);
      }
    } else if (named[type]) {
      for (const [key, value] of named[type]) result.set(`${path}.${key}`, value);
    }
  }
  return result;
}

function parseCatalog(markdown: string): Map<string, ParamMap> {
  const sections = markdown.split(/^### 3\.\d+ `(\w+)`$/m);
  const blocksOf = (section: string): string[] =>
    [...section.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]!);
  const catalog = new Map<string, ParamMap>();
  // The `Shortcut` schema is the second block of shortcuts_save.
  const shortcutSection = sections[sections.indexOf("shortcuts_save") + 1] ?? "";
  const shortcut = parseObject(braceBody(blocksOf(shortcutSection)[1] ?? ""), {});
  for (let i = 1; i < sections.length; i += 2) {
    const [first] = blocksOf(sections[i + 1]!);
    expect(first, `TSD-02 has no ts block for ${sections[i]}`).toBeDefined();
    catalog.set(sections[i]!, parseObject(braceBody(first!), { Shortcut: shortcut }));
  }
  return catalog;
}

interface ZodNode {
  def: {
    type: string;
    innerType?: ZodNode;
    defaultValue?: unknown;
    element?: ZodNode;
  };
  shape?: Record<string, ZodNode>;
}

function flattenSchema(shape: Record<string, ZodNode>, prefix = ""): ParamMap {
  const result: ParamMap = new Map();
  for (const [name, field] of Object.entries(shape)) {
    let node = field;
    let optional = false;
    let defaultText: string | undefined;
    for (;;) {
      if (node.def.type === "optional" && node.def.innerType) {
        optional = true;
        node = node.def.innerType;
      } else if (node.def.type === "default" && node.def.innerType) {
        optional = true;
        defaultText = JSON.stringify(node.def.defaultValue);
        node = node.def.innerType;
      } else if (node.def.type === "array" && node.def.element) {
        node = node.def.element;
      } else {
        break;
      }
    }
    result.set(prefix + name, { optional, default: defaultText });
    if (node.def.type === "object" && node.shape) {
      for (const [key, value] of flattenSchema(node.shape, `${prefix}${name}.`)) {
        result.set(key, value);
      }
    }
  }
  return result;
}

const catalog = parseCatalog(readFileSync(tsdFile, "utf8"));

describe("MS-13 TSD-02 matches shared/tools.ts", () => {
  it("lists the same 18 tool names", () => {
    expect([...catalog.keys()].sort()).toEqual([...TOOL_NAMES].sort());
    expect(tools.map((tool) => tool.name)).toEqual([...TOOL_NAMES]);
  });

  for (const name of TOOL_NAMES) {
    it(`${name}: parameter names, optionality, and defaults`, () => {
      const shape = toolDefinitions[name].inputSchema.shape as unknown as Record<string, ZodNode>;
      const code = flattenSchema(shape);
      const doc = catalog.get(name)!;
      expect(Object.fromEntries(code)).toEqual(Object.fromEntries(doc));
    });
  }

  it("parses defaults from the document", () => {
    expect(catalog.get("computer")?.get("quality")).toEqual({ optional: true, default: "80" });
    expect(catalog.get("navigate")?.get("waitUntil")).toEqual({
      optional: true,
      default: '"load"',
    });
    expect(catalog.get("update_plan")?.get("steps.status")).toEqual({
      optional: true,
      default: '"pending"',
    });
    expect(catalog.get("shortcuts_save")?.get("shortcut.steps.tool")).toEqual({
      optional: false,
      default: undefined,
    });
  });
});
