import { describe, expect, it } from "vitest";
import {
  PlanSchema,
  SERVER_INSTRUCTIONS,
  SERVER_INSTRUCTIONS_MAX_CHARS,
  TOOL_NAMES,
  checkToolArgs,
  needsBridgeFor,
  toolDefinitions,
  tools,
} from "../src/index.js";

function message(name: (typeof TOOL_NAMES)[number], args: unknown): string | undefined {
  const result = checkToolArgs(name, args);
  return result.ok ? undefined : result.message;
}

describe("tool table", () => {
  it("has 17 tools with descriptions and object schemas", () => {
    expect(tools).toHaveLength(17);
    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.inputSchema.def.type).toBe("object");
    }
  });

  it("sets needsBridge per tool", () => {
    expect(toolDefinitions.update_plan.needsBridge).toBe("optional");
    expect(toolDefinitions.browser_batch.needsBridge).toBe("never");
    for (const tool of tools) {
      if (tool.name !== "update_plan" && tool.name !== "browser_batch") {
        expect(tool.needsBridge).toBe("always");
      }
    }
  });

  it("makes only computer wait independent of the bridge", () => {
    expect(needsBridgeFor("computer", { action: "wait", duration: 1 })).toBe("never");
    expect(needsBridgeFor("computer", { action: "screenshot" })).toBe("always");
    expect(needsBridgeFor("update_plan", { steps: [] })).toBe("optional");
    expect(needsBridgeFor("navigate", { action: "wait" })).toBe("always");
  });

  it("states the coordinate and dialog rules in descriptions of tabs tools", () => {
    for (const name of ["read_page", "find", "computer", "upload_image"] as const) {
      expect(toolDefinitions[name].description).toContain("screenshot pixels");
    }
    expect(toolDefinitions.navigate.description).toContain("handle_dialog");
  });
});

describe("server instructions (D-162)", () => {
  it("is at most 2000 characters", () => {
    expect(SERVER_INSTRUCTIONS_MAX_CHARS).toBe(2000);
    expect(SERVER_INSTRUCTIONS.length).toBeLessThanOrEqual(SERVER_INSTRUCTIONS_MAX_CHARS);
  });

  it("names the tools, actions, and error codes of each D-162 rule", () => {
    for (const term of [
      "tabs_context_mcp",
      "TAB_NOT_FOUND",
      "TAB_NOT_IN_GROUP",
      "`Dialog open:`",
      "computer action handle_dialog",
      "DOMAIN_NOT_ALLOWED",
      "update_plan",
      "REF_NOT_FOUND",
      "read_page",
    ]) {
      expect(SERVER_INSTRUCTIONS).toContain(term);
    }
  });
});

describe("schema defaults and ranges", () => {
  it("applies defaults", () => {
    const computer = toolDefinitions.computer.inputSchema.parse({ action: "screenshot", tabId: 1 });
    expect(computer).toMatchObject({
      repeat: 1,
      scroll_amount: 3,
      format: "jpeg",
      quality: 80,
      scale: 1,
    });
    expect(toolDefinitions.read_page.inputSchema.parse({ tabId: 1 })).toMatchObject({
      filter: "interactive",
      depth: 30,
      max_chars: 40000,
    });
  });

  it("rejects out-of-range values", () => {
    expect(toolDefinitions.read_page.inputSchema.safeParse({ tabId: 1, depth: 101 }).success).toBe(
      false,
    );
    expect(
      toolDefinitions.find.inputSchema.safeParse({ tabId: 1, query: "a", limit: 0 }).success,
    ).toBe(false);
    expect(
      toolDefinitions.computer.inputSchema.safeParse({
        action: "left_click",
        tabId: 1,
        coordinate: [1, 2, 3],
      }).success,
    ).toBe(false);
  });

  it("IN-23: computer scale accepts 0.1-1 (D-161)", () => {
    const parse = (scale: number): boolean =>
      toolDefinitions.computer.inputSchema.safeParse({ action: "screenshot", tabId: 1, scale })
        .success;
    expect([0.1, 0.5, 1].map(parse)).toEqual([true, true, true]);
    expect([0.09, 1.01].map(parse)).toEqual([false, false]);
  });
});

describe("checkToolArgs", () => {
  it("requires tabId for every computer action except wait", () => {
    expect(message("computer", { action: "screenshot" })).toMatch(/needs tabId/);
    expect(message("computer", { action: "screenshot", tabId: 1 })).toBeUndefined();
    expect(message("computer", { action: "wait", duration: 2 })).toBeUndefined();
  });

  it("requires the fields of each computer action", () => {
    const base = { tabId: 1 };
    const cases: [string, Record<string, unknown>, boolean][] = [
      ["zoom", {}, false],
      ["zoom", { region: [0, 0, 1, 1] }, true],
      ["left_click", {}, false],
      ["left_click", { ref: "ref_1" }, true],
      ["hover", { coordinate: [1, 1] }, true],
      ["left_click_drag", { coordinate: [1, 1] }, false],
      ["left_click_drag", { coordinate: [1, 1], start_coordinate: [0, 0] }, true],
      ["type", {}, false],
      ["type", { text: "" }, false],
      ["type", { text: "a" }, true],
      ["key", { text: "" }, false],
      ["key", { text: "Enter" }, true],
      ["left_click", { ref: "ref_1", coordinate: [1, 1] }, false],
      ["hover", { ref: "ref_1", coordinate: [1, 1] }, false],
      ["key", {}, false],
      ["scroll", {}, false],
      ["scroll", { scroll_direction: "down" }, true],
      ["scroll_to", { coordinate: [1, 1] }, false],
      ["scroll_to", { ref: "ref_2" }, true],
      ["handle_dialog", {}, false],
      ["handle_dialog", { accept: false }, true],
    ];
    for (const [action, extra, valid] of cases) {
      const result = checkToolArgs("computer", { action, ...base, ...extra });
      expect(result.ok, `${action} ${JSON.stringify(extra)}`).toBe(valid);
    }
    expect(message("computer", { action: "wait" })).toMatch(/duration/);
    expect(
      message("computer", { action: "left_click", ...base, ref: "ref_1", coordinate: [1, 1] }),
    ).toMatch(/not both/);
    expect(message("computer", { action: "type", ...base, text: "" })).toMatch(/not empty/);
  });

  it("requires exactly one upload_image source and one target", () => {
    expect(message("upload_image", { tabId: 1, ref: "ref_1" })).toMatch(/exactly one source/);
    expect(message("upload_image", { tabId: 1, imageId: "i", base64: "x", ref: "r" })).toMatch(
      /exactly one source/,
    );
    expect(message("upload_image", { tabId: 1, imageId: "i" })).toMatch(/exactly one target/);
    expect(
      message("upload_image", { tabId: 1, imageId: "i", ref: "r", coordinate: [1, 1] }),
    ).toMatch(/exactly one target/);
    expect(message("upload_image", { tabId: 1, path: "/a.png", coordinate: [1, 1] })).toMatch(
      /path needs ref/,
    );
    expect(message("upload_image", { tabId: 1, path: "/a.png", ref: "r" })).toBeUndefined();
    expect(message("upload_image", { tabId: 1, imageId: "i", coordinate: [1, 1] })).toBeUndefined();
  });

  it("requires tabId for gif_creator start_recording", () => {
    expect(message("gif_creator", { action: "start_recording" })).toMatch(/needs tabId/);
    expect(message("gif_creator", { action: "start_recording", tabId: 1 })).toBeUndefined();
    expect(message("gif_creator", { action: "export" })).toBeUndefined();
  });

  it("passes tools without cross-field rules and rejects non-objects", () => {
    expect(message("find", { tabId: 1, query: "x" })).toBeUndefined();
    expect(message("find", null)).toMatch(/object/);
  });
});

describe("plan limits (D-118)", () => {
  const step = { description: "d", status: "pending" as const };
  const valid = { steps: [step], domains: [] };
  const cases: [string, unknown][] = [
    ["empty title", { ...valid, title: "" }],
    ["title of 201 characters", { ...valid, title: "t".repeat(201) }],
    ["no steps", { ...valid, steps: [] }],
    ["51 steps", { ...valid, steps: Array.from({ length: 51 }, () => step) }],
    ["empty description", { ...valid, steps: [{ ...step, description: "" }] }],
    [
      "description of 501 characters",
      { ...valid, steps: [{ ...step, description: "d".repeat(501) }] },
    ],
    ["21 domains", { ...valid, domains: Array.from({ length: 21 }, () => "a.example") }],
    ["empty domain", { ...valid, domains: [""] }],
    ["domain of 254 characters", { ...valid, domains: ["a".repeat(254)] }],
  ];
  it("update_plan and plan.set accept the limits", () => {
    const edge = {
      title: "t".repeat(200),
      steps: Array.from({ length: 50 }, () => ({ ...step, description: "d".repeat(500) })),
      domains: Array.from({ length: 20 }, () => "a".repeat(253)),
    };
    expect(toolDefinitions.update_plan.inputSchema.safeParse(edge).success).toBe(true);
    expect(PlanSchema.safeParse(edge).success).toBe(true);
  });
  for (const [label, value] of cases) {
    it(`update_plan and plan.set reject ${label}`, () => {
      expect(toolDefinitions.update_plan.inputSchema.safeParse(value).success).toBe(false);
      expect(PlanSchema.safeParse(value).success).toBe(false);
    });
  }
});
