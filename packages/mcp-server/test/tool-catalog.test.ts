import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TOOL_NAMES, toolDefinitions, tools } from "@local-browser-mcp/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";

// MS-13: tool names, parameter names, optionality, defaults, and types in shared/tools.ts
// match the TypeScript blocks in TSD-02 (D-046). The markdown parser below is test code.
// A type is one canonical string: string, number, integer, boolean, unknown, object,
// tuple2, tuple4, enum(a|b), array<T>, record<T>, or union(T|T). Integer versus number
// comes from the "Integers" list in TSD-02 section 1.

const tsdFile = fileURLToPath(new URL("../../../docs/tsd/TSD-02-tool-catalog.md", import.meta.url));

interface Param {
  optional: boolean;
  /** JSON text of the default, or undefined. */
  default: string | undefined;
  /** Canonical type. Set for parameters parsed from the document. */
  type?: string;
}
interface ParseContext {
  named: Record<string, ParamMap>;
  /** Parameter names that the document lists as integers. */
  integers: Set<string>;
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

/** Splits at `separator` outside strings, braces, brackets, parentheses, and angle brackets. */
function splitTopLevel(source: string, separator = ","): string[] {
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
    if (char === separator && depth === 0) {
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

/** Turns the TypeScript type text of one property into a canonical type. */
function canonicalType(text: string, ctx: ParseContext, leaf: string): string {
  const type = text.trim().replace(/^\|\s*/, "");
  const union = splitTopLevel(type, "|");
  if (union.length > 1) {
    if (union.every((part) => /^"[^"]*"$/.test(part))) {
      return `enum(${union
        .map((part) => part.slice(1, -1))
        .sort()
        .join("|")})`;
    }
    return `union(${union
      .map((part) => canonicalType(part, ctx, leaf))
      .sort()
      .join("|")})`;
  }
  if (type.endsWith("[]")) {
    let element = type.slice(0, -2).trim();
    if (element.startsWith("(") && element.endsWith(")")) element = element.slice(1, -1);
    return `array<${canonicalType(element, ctx, leaf)}>`;
  }
  if (type.startsWith("{")) return "object";
  const tuple = /^\[(number(?:,\s*number)*)\]$/.exec(type);
  if (tuple) return `tuple${tuple[1]!.split(",").length}`;
  const record = /^Record<([\s\S]*)>$/.exec(type);
  if (record) return `record<${canonicalType(splitTopLevel(record[1]!)[1] ?? "", ctx, leaf)}>`;
  if (/^"[^"]*"$/.test(type)) return `enum(${type.slice(1, -1)})`;
  if (type === "number") return ctx.integers.has(leaf) ? "integer" : "number";
  if (type === "ToolName") return `enum(${[...TOOL_NAMES].sort().join("|")})`;
  if (ctx.named[type]) return "object";
  return type;
}

function parseObject(body: string, ctx: ParseContext, prefix = ""): ParamMap {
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
    const type = (found ? rest.slice(0, found.index) : rest).trim();
    result.set(path, {
      optional: question === "?",
      default: found?.[1],
      type: canonicalType(type, ctx, name),
    });
    const nested = /^(\{[\s\S]*\})(\[\])?$/.exec(type);
    if (nested) {
      for (const [key, value] of parseObject(braceBody(type), ctx, `${path}.`)) {
        result.set(key, value);
      }
    } else if (ctx.named[type]) {
      for (const [key, value] of ctx.named[type]) result.set(`${path}.${key}`, value);
    }
  }
  return result;
}

/** The names in the "Integers" bullet of TSD-02 section 1, up to the "(D-039)" reference. */
function parseIntegers(markdown: string): Set<string> {
  const line = /^- \*\*Integers:\*\*.*$/m.exec(markdown)?.[0] ?? "";
  const list = line.slice(0, line.indexOf("(D-039)"));
  return new Set([...list.matchAll(/`(\w+)`/g)].map((m) => m[1]!));
}

function parseCatalog(markdown: string): Map<string, ParamMap> {
  const integers = parseIntegers(markdown);
  const sections = markdown.split(/^### 3\.\d+ `(\w+)`$/m);
  const blocksOf = (section: string): string[] =>
    [...section.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]!);
  const catalog = new Map<string, ParamMap>();
  // The `Shortcut` schema is the second block of shortcuts_save.
  const shortcutSection = sections[sections.indexOf("shortcuts_save") + 1] ?? "";
  const shortcut = parseObject(braceBody(blocksOf(shortcutSection)[1] ?? ""), {
    named: {},
    integers,
  });
  for (let i = 1; i < sections.length; i += 2) {
    const [first] = blocksOf(sections[i + 1]!);
    expect(first, `TSD-02 has no ts block for ${sections[i]}`).toBeDefined();
    catalog.set(
      sections[i]!,
      parseObject(braceBody(first!), { named: { Shortcut: shortcut }, integers }),
    );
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

interface JsonSchema {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: JsonSchema[];
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  properties?: Record<string, JsonSchema>;
  additionalProperties?: JsonSchema | boolean;
}

/** Turns the JSON Schema of one property into a canonical type (same forms as the document side). */
function schemaType(schema: JsonSchema): string {
  // Zod writes a union of primitives as a `type` array.
  if (Array.isArray(schema.type)) return `union(${[...schema.type].sort().join("|")})`;
  if (schema.anyOf) return `union(${schema.anyOf.map(schemaType).sort().join("|")})`;
  if (schema.enum) return `enum(${schema.enum.map(String).sort().join("|")})`;
  if (schema.const !== undefined) return `enum(${String(schema.const)})`;
  if (schema.type === "array") {
    const items = schema.items ?? {};
    if (
      items.type === "number" &&
      schema.minItems !== undefined &&
      schema.minItems === schema.maxItems
    ) {
      return `tuple${schema.minItems}`;
    }
    return `array<${schemaType(items)}>`;
  }
  if (schema.type === "object") {
    if (schema.properties) return "object";
    const extra = schema.additionalProperties;
    return `record<${schemaType(typeof extra === "object" ? extra : {})}>`;
  }
  return schema.type ?? "unknown";
}

/** Code-side types with the path rules of `parseObject`: arrays are transparent, objects nest. */
function schemaTypes(schema: JsonSchema, prefix = ""): Map<string, string> {
  const result = new Map<string, string>();
  for (const [name, property] of Object.entries(schema.properties ?? {})) {
    result.set(prefix + name, schemaType(property));
    const inner = property.type === "array" && property.items ? property.items : property;
    if (inner.properties) {
      for (const [key, value] of schemaTypes(inner, `${prefix}${name}.`)) result.set(key, value);
    }
  }
  return result;
}

function codeTypes(name: (typeof TOOL_NAMES)[number]): Map<string, string> {
  const schema = z.toJSONSchema(toolDefinitions[name].inputSchema, { io: "input" });
  return schemaTypes(schema as JsonSchema);
}

/** Lists every tool and parameter where the document type differs from the code type. */
function typeDrift(markdown: string): string[] {
  const doc = parseCatalog(markdown);
  const drift: string[] = [];
  for (const name of TOOL_NAMES) {
    const code = codeTypes(name);
    const paths = new Set([...code.keys(), ...(doc.get(name)?.keys() ?? [])]);
    for (const path of paths) {
      const tsd = doc.get(name)?.get(path)?.type;
      if (tsd !== code.get(path)) {
        drift.push(`${name}.${path}: TSD says ${tsd}, code says ${code.get(path)}`);
      }
    }
  }
  return drift;
}

const markdown = readFileSync(tsdFile, "utf8");
const catalog = parseCatalog(markdown);

describe("MS-13 TSD-02 matches shared/tools.ts", () => {
  it("lists the same 18 tool names", () => {
    expect([...catalog.keys()].sort()).toEqual([...TOOL_NAMES].sort());
    expect(tools.map((tool) => tool.name)).toEqual([...TOOL_NAMES]);
  });

  for (const name of TOOL_NAMES) {
    it(`${name}: parameter names, optionality, and defaults`, () => {
      const shape = toolDefinitions[name].inputSchema.shape as unknown as Record<string, ZodNode>;
      const code = flattenSchema(shape);
      const doc = [...catalog.get(name)!].map(([path, { optional, default: value }]) => [
        path,
        { optional, default: value },
      ]);
      expect(Object.fromEntries(code)).toEqual(Object.fromEntries(doc));
    });
  }

  it("parses the integer list from section 1", () => {
    const integers = parseIntegers(markdown);
    expect([...integers].sort()).toEqual(
      [
        "tabId",
        "depth",
        "max_chars",
        "limit",
        "timeoutMs",
        "width",
        "height",
        "repeat",
        "scroll_amount",
        "quality",
        "maxBodyBytes",
      ].sort(),
    );
    expect(integers.has("duration")).toBe(false);
  });

  it("types, enum members, integer versus number, and tuples match", () => {
    expect(typeDrift(markdown)).toEqual([]);
  });

  describe("detects drift in the document", () => {
    const mutations: [string, string, string][] = [
      ["an enum member", '"jpeg" | "png" = "jpeg"', '"jpeg" | "webp" = "jpeg"'],
      ["an integer that the list drops", "`tabId`, `depth`", "`depth`"],
      [
        "an integer that the list adds to a number",
        "`maxBodyBytes` (D-039)",
        "`maxBodyBytes`, `duration` (D-039)",
      ],
      ["a tuple size", "region?: [number, number, number, number]", "region?: [number, number]"],
      ["a scalar type", "onlyErrors?: boolean", "onlyErrors?: string"],
    ];
    for (const [label, from, to] of mutations) {
      it(label, () => {
        expect(markdown).toContain(from);
        expect(typeDrift(markdown.replace(from, to)).length).toBeGreaterThan(0);
      });
    }
  });

  it("parses defaults from the document", () => {
    expect(catalog.get("computer")?.get("quality")).toMatchObject({
      optional: true,
      default: "80",
    });
    expect(catalog.get("navigate")?.get("waitUntil")).toMatchObject({
      optional: true,
      default: '"load"',
    });
    expect(catalog.get("update_plan")?.get("steps.status")).toMatchObject({
      optional: true,
      default: '"pending"',
    });
    expect(catalog.get("shortcuts_save")?.get("shortcut.steps.tool")).toMatchObject({
      optional: false,
      default: undefined,
    });
  });
});
