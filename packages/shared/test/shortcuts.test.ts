import { describe, expect, it, vi } from "vitest";
import {
  findPlaceholders,
  resolveShortcutParams,
  substitutePlaceholders,
  toolDefinitions,
  validateShortcut,
  type Shortcut,
} from "../src/index.js";

function shortcut(overrides: Partial<Shortcut> = {}): Shortcut {
  return {
    id: "demo",
    name: "Demo",
    steps: [{ tool: "navigate", args: { tabId: 1, url: "https://example.com" } }],
    ...overrides,
  };
}

function errors(input: unknown): string[] {
  const result = validateShortcut(input);
  return result.ok ? [] : result.errors;
}

describe("findPlaceholders", () => {
  it("finds placeholders in nested objects and arrays, without duplicates", () => {
    const args = {
      a: "{{one}}",
      b: { c: ["x {{two}} y", "{{one}}"], d: 5 },
      e: [{ f: "{{three}}{{two}}" }],
    };
    expect(findPlaceholders(args)).toEqual(["one", "two", "three"]);
  });

  it("returns an empty list when there is no placeholder", () => {
    expect(findPlaceholders({ a: "text", b: [1, true, null] })).toEqual([]);
  });

  it("keeps the exact name, so a name with spaces is not a declared name", () => {
    expect(findPlaceholders({ a: "{{ x }}" })).toEqual([" x "]);
  });
});

describe("substitutePlaceholders", () => {
  const values = { n: 42, flag: false, s: "text", tabId: 7 };

  it("keeps the type of a value that is only a placeholder", () => {
    expect(
      substitutePlaceholders({ a: "{{n}}", b: "{{flag}}", c: "{{s}}", d: "{{tabId}}" }, values),
    ).toEqual({ a: 42, b: false, c: "text", d: 7 });
  });

  it("uses the string form for a placeholder inside a longer string", () => {
    expect(substitutePlaceholders({ a: "n={{n}}, flag={{flag}}, {{s}}" }, values)).toEqual({
      a: "n=42, flag=false, text",
    });
  });

  it("substitutes in nested objects and arrays", () => {
    expect(substitutePlaceholders({ a: [{ b: ["{{n}}", "x{{s}}"] }] }, values)).toEqual({
      a: [{ b: [42, "xtext"] }],
    });
  });

  it("does not change the input", () => {
    const input = { a: "{{n}}", b: ["{{s}}"] };
    const copy = structuredClone(input);
    substitutePlaceholders(input, values);
    expect(input).toEqual(copy);
  });

  it("leaves a placeholder that has no value", () => {
    expect(substitutePlaceholders({ a: "{{x}}", b: "a{{x}}" }, values)).toEqual({
      a: "{{x}}",
      b: "a{{x}}",
    });
  });
});

describe("validateShortcut: D-117 rules", () => {
  it("accepts a valid shortcut", () => {
    const result = validateShortcut(
      shortcut({
        params: [{ name: "url", required: true }],
        steps: [{ tool: "navigate", args: { tabId: "{{tabId}}", url: "{{url}}" } }],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("rejects a parameter that is required and has a default", () => {
    const list = errors(shortcut({ params: [{ name: "a", required: true, default: "x" }] }));
    expect(list).toEqual(["parameter a is required and has a default"]);
  });

  it("accepts a default when required is false or missing", () => {
    expect(
      errors(
        shortcut({
          params: [
            { name: "a", default: "x" },
            { name: "b", required: false, default: 1 },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it("rejects a placeholder that is not declared", () => {
    const list = errors(
      shortcut({ steps: [{ tool: "navigate", args: { tabId: 1, url: "https://{{host}}" } }] }),
    );
    expect(list).toEqual([
      "step 1 navigate: placeholder {{host}} is not a declared parameter or tabId",
    ]);
  });

  it("rejects a parameter named tabId", () => {
    expect(errors(shortcut({ params: [{ name: "tabId" }] }))).toEqual([
      "parameter name tabId is reserved",
    ]);
  });

  it("rejects a parameter name that is declared twice, once per name", () => {
    const list = errors(
      shortcut({ params: [{ name: "a" }, { name: "b" }, { name: "a" }, { name: "a" }] }),
    );
    expect(list).toEqual(["parameter a is declared twice"]);
  });

  it("accepts {{tabId}} without a declaration", () => {
    const result = validateShortcut(
      shortcut({ steps: [{ tool: "navigate", args: { tabId: "{{tabId}}", url: "about:blank" } }] }),
    );
    expect(result.ok).toBe(true);
  });

  it("rejects a shape error", () => {
    expect(errors({ id: "Bad Id", name: "x", steps: [] }).length).toBeGreaterThan(0);
    expect(errors(null).length).toBeGreaterThan(0);
  });
});

describe("validateShortcut: length limits (D-133, D-138)", () => {
  const param = (over: object) => ({ name: "p", ...over });
  const cases: [string, Partial<Shortcut>, Partial<Shortcut>, string][] = [
    ["name", { name: "n".repeat(100) }, { name: "n".repeat(101) }, "name"],
    ["name minimum", { name: "n" }, { name: "" }, "name"],
    [
      "description",
      { description: "d".repeat(1000) },
      { description: "d".repeat(1001) },
      "description",
    ],
    [
      "params count",
      { params: Array.from({ length: 20 }, (_, i) => param({ name: `p${i}` })) },
      { params: Array.from({ length: 21 }, (_, i) => param({ name: `p${i}` })) },
      "params",
    ],
    [
      "param name",
      { params: [param({ name: "n".repeat(64) })] },
      { params: [param({ name: "n".repeat(65) })] },
      "params.0.name",
    ],
    [
      "param name minimum",
      { params: [param({ name: "n" })] },
      { params: [param({ name: "" })] },
      "params.0.name",
    ],
    [
      "param description",
      { params: [param({ description: "d".repeat(500) })] },
      { params: [param({ description: "d".repeat(501) })] },
      "params.0.description",
    ],
    [
      "param default",
      { params: [param({ default: "d".repeat(500) })] },
      { params: [param({ default: "d".repeat(501) })] },
      "params.0.default",
    ],
  ];

  it.each(cases)(
    "%s: a value at the limit passes, one over fails",
    (_label, atLimit, over, path) => {
      expect(validateShortcut(shortcut(atLimit)).ok).toBe(true);
      const list = errors(shortcut(over));
      expect(list).toHaveLength(1);
      expect(list[0]).toMatch(new RegExp(`^${path.replaceAll(".", "\\.")}`));
    },
  );
});

describe("validateShortcut: steps", () => {
  it("labels a shape error under a step with the 1-based step number", () => {
    const list = errors(
      shortcut({
        steps: [
          { tool: "navigate", args: { tabId: 1, url: "https://example.com" } },
          { tool: "no_such_tool" as "navigate", args: {} },
        ],
      }),
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatch(/^step 2: tool: /);
  });

  it("rejects forbidden tools and names the step", () => {
    const list = errors(
      shortcut({
        steps: [
          { tool: "navigate", args: { tabId: 1, url: "about:blank" } },
          { tool: "shortcuts_execute", args: { id: "x" } },
        ],
      }),
    );
    expect(list).toEqual(["step 2 cannot call shortcuts_execute"]);
  });

  it("rejects a step that fails the cross-field rules", () => {
    const list = errors(
      shortcut({ steps: [{ tool: "computer", args: { action: "left_click", tabId: 1 } }] }),
    );
    expect(list).toEqual(["step 1 computer: computer action left_click needs coordinate or ref"]);
  });

  it("rejects a step that fails the tool schema", () => {
    const list = errors(
      shortcut({
        steps: [
          { tool: "navigate", args: { tabId: 1, url: "about:blank" } },
          { tool: "find", args: { tabId: "one", query: "x" } },
        ],
      }),
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatch(/^step 2 find: args\.tabId: /);
  });

  it("accepts placeholders of every scalar type by choosing samples from the schema", () => {
    const result = validateShortcut(
      shortcut({
        params: [
          { name: "q" },
          { name: "n" },
          { name: "dir" },
          { name: "r" },
          { name: "x" },
          { name: "y" },
          { name: "chars" },
          { name: "yes" },
        ],
        steps: [
          { tool: "find", args: { tabId: "{{tabId}}", query: "{{q}}", limit: "{{n}}" } },
          {
            tool: "read_page",
            args: { tabId: 1, ref_id: "{{r}}", max_chars: "{{chars}}", filter: "{{q}}" },
          },
          {
            tool: "computer",
            args: { action: "left_click", tabId: 1, coordinate: ["{{x}}", "{{y}}"] },
          },
          { tool: "computer", args: { action: "left_click", tabId: 1, ref: "{{r}}" } },
          {
            tool: "computer",
            args: { action: "scroll", tabId: 1, coordinate: [1, 2], scroll_direction: "{{dir}}" },
          },
          { tool: "computer", args: { action: "handle_dialog", tabId: 1, accept: "{{yes}}" } },
        ],
      }),
    );
    expect(result).toEqual(expect.objectContaining({ ok: true }));
  });

  it("accepts an embedded placeholder in a string", () => {
    const result = validateShortcut(
      shortcut({
        params: [{ name: "host" }],
        steps: [{ tool: "navigate", args: { tabId: 1, url: "https://{{host}}/path" } }],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("rejects a placeholder in a field that no scalar fits", () => {
    const list = errors(
      shortcut({
        params: [{ name: "p" }],
        steps: [
          { tool: "computer", args: { action: "left_click", tabId: 1, coordinate: "{{p}}" } },
        ],
      }),
    );
    expect(list.length).toBeGreaterThan(0);
    expect(list[0]).toMatch(/^step 1 computer: args\.coordinate: /);
  });

  it("rejects {{tabId}} in a field that needs a string, because it is a number", () => {
    const list = errors(
      shortcut({ steps: [{ tool: "find", args: { tabId: 1, query: "{{tabId}}" } }] }),
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatch(/^step 1 find: args\.query: /);
  });

  it("collects the errors of several steps", () => {
    const list = errors(
      shortcut({
        steps: [
          { tool: "computer", args: { action: "type", tabId: 1 } },
          { tool: "update_plan", args: {} },
        ],
      }),
    );
    expect(list).toHaveLength(2);
    expect(list[0]).toMatch(/^step 1 computer: /);
    expect(list[1]).toBe("step 2 cannot call update_plan");
  });
});

describe("validateShortcut: sample search (D-124)", () => {
  it("accepts an enum placeholder when one value passes the cross-field rules", () => {
    for (const args of [
      { tabId: "{{tabId}}", action: "{{a}}", duration: 1 },
      // Only wait needs no tabId.
      { action: "{{a}}", duration: 1 },
    ]) {
      const result = validateShortcut(
        shortcut({ params: [{ name: "a" }], steps: [{ tool: "computer", args }] }),
      );
      expect(result).toEqual(expect.objectContaining({ ok: true }));
    }
    // start_recording needs tabId, stop_recording does not.
    const gif = validateShortcut(
      shortcut({
        params: [{ name: "a" }],
        steps: [{ tool: "gif_creator", args: { action: "{{a}}" } }],
      }),
    );
    expect(gif).toEqual(expect.objectContaining({ ok: true }));
  });

  it("reports the errors of the first sample when no enum value passes", () => {
    // Every action except wait needs tabId, and wait needs duration.
    const list = errors(
      shortcut({
        params: [{ name: "a" }],
        steps: [{ tool: "computer", args: { action: "{{a}}" } }],
      }),
    );
    expect(list).toEqual(["step 1 computer: computer action screenshot needs tabId"]);
  });

  // The bound: 1 first parse, at most 32 rounds of the per-path search, at most 64 sample sets.
  const MAX_PARSES_PER_STEP = 1 + 32 + 64;

  function countParses(tool: "find" | "computer", args: Record<string, unknown>): number {
    const spy = vi.spyOn(toolDefinitions[tool].inputSchema, "safeParse");
    try {
      const result = validateShortcut(
        shortcut({ params: [{ name: "a" }], steps: [{ tool, args }] }),
      );
      expect(result).toEqual(expect.objectContaining({ ok: true }));
      return spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
  }

  function manyKeys(count: number): Record<string, unknown> {
    const args: Record<string, unknown> = { tabId: 1, query: "x" };
    for (let i = 0; i < count; i++) args[`k${i}`] = "{{a}}";
    return args;
  }

  it("parses a step a fixed number of times, whatever the number of placeholders", () => {
    const few = countParses("find", manyKeys(30));
    const many = countParses("find", manyKeys(3000));
    expect(many).toBe(few);
    expect(many).toBeLessThanOrEqual(MAX_PARSES_PER_STEP);
  });

  it("keeps the bound when each placeholder is in an enum field", () => {
    const modifiers = Array.from({ length: 3000 }, () => "{{a}}");
    const count = countParses("computer", { action: "wait", duration: 1, modifiers });
    expect(count).toBeLessThanOrEqual(MAX_PARSES_PER_STEP);
  });
});

describe("resolveShortcutParams", () => {
  const base = shortcut({
    params: [{ name: "url", required: true }, { name: "wait", default: 5 }, { name: "note" }],
    steps: [
      { tool: "navigate", args: { tabId: "{{tabId}}", url: "{{url}}" } },
      { tool: "computer", args: { action: "wait", duration: "{{wait}}" } },
    ],
  });

  it("applies defaults and returns the values", () => {
    expect(resolveShortcutParams(base, { url: "a" }, 3)).toEqual({
      ok: true,
      values: { url: "a", wait: 5, tabId: 3 },
    });
  });

  it("prefers a passed value over the default", () => {
    expect(resolveShortcutParams(base, { url: "a", wait: 9 }, 3)).toEqual({
      ok: true,
      values: { url: "a", wait: 9, tabId: 3 },
    });
  });

  it("fails for a missing required parameter", () => {
    expect(resolveShortcutParams(base, {}, 3)).toEqual({
      ok: false,
      message: "missing required parameter url",
    });
    expect(resolveShortcutParams(base, undefined, 3)).toMatchObject({ ok: false });
  });

  it("fails for an unknown parameter, and for tabId in params", () => {
    expect(resolveShortcutParams(base, { url: "a", other: 1 }, 3)).toEqual({
      ok: false,
      message: "unknown parameter other",
    });
    expect(resolveShortcutParams(base, { url: "a", tabId: 1 }, 3)).toEqual({
      ok: false,
      message: "unknown parameter tabId",
    });
  });

  it("fails when {{tabId}} has no tabId", () => {
    expect(resolveShortcutParams(base, { url: "a" }, undefined)).toEqual({
      ok: false,
      message: "step 1 uses {{tabId}}, but the call has no tabId",
    });
  });

  it("fails when an optional parameter with no default is used and not passed", () => {
    const withNote = shortcut({
      params: [{ name: "note" }],
      steps: [{ tool: "find", args: { tabId: 1, query: "{{note}}" } }],
    });
    expect(resolveShortcutParams(withNote, {}, undefined)).toEqual({
      ok: false,
      message: "step 1 uses {{note}}, but parameter note has no value",
    });
    expect(resolveShortcutParams(withNote, { note: "x" }, undefined)).toMatchObject({ ok: true });
  });

  it("accepts a parameter named __proto__ without changing the prototype", () => {
    const proto = shortcut({
      params: [{ name: "__proto__" }],
      steps: [{ tool: "find", args: { tabId: 1, query: "{{__proto__}}" } }],
    });
    const given = JSON.parse('{"__proto__": "x"}') as Record<string, string>;
    const result = resolveShortcutParams(proto, given, undefined);
    expect(result.ok).toBe(true);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it("does not fail for an optional parameter that no step uses", () => {
    expect(resolveShortcutParams(base, { url: "a" }, 1)).toMatchObject({ ok: true });
  });
});
