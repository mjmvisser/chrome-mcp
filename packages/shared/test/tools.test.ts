import { describe, expect, it } from "vitest";
import {
  PlanSchema,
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
  it("has 18 tools with descriptions and object schemas", () => {
    expect(tools).toHaveLength(18);
    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.inputSchema.def.type).toBe("object");
    }
  });

  it("sets needsBridge per tool", () => {
    expect(toolDefinitions.update_plan.needsBridge).toBe("optional");
    for (const tool of tools) {
      if (tool.name !== "update_plan") expect(tool.needsBridge).toBe("always");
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

describe("schema defaults and ranges", () => {
  it("applies defaults", () => {
    const computer = toolDefinitions.computer.inputSchema.parse({ action: "screenshot", tabId: 1 });
    expect(computer).toMatchObject({ repeat: 1, scroll_amount: 3, format: "jpeg", quality: 80 });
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

  it("requires exactly one of shortcut and deleteId, and rejects forbidden steps", () => {
    const shortcut = { id: "a", name: "A", steps: [{ tool: "navigate", args: {} }] };
    expect(message("shortcuts_save", {})).toMatch(/exactly one/);
    expect(message("shortcuts_save", { shortcut, deleteId: "a" })).toMatch(/exactly one/);
    expect(message("shortcuts_save", { shortcut })).toBeUndefined();
    expect(message("shortcuts_save", { deleteId: "a" })).toBeUndefined();
    expect(message("shortcuts_save", { deleteId: "" })).toBe("deleteId is empty");
    expect(message("shortcuts_execute", { id: "" })).toBe("id is empty");
    expect(message("shortcuts_execute", { id: "a" })).toBeUndefined();
    const nested = {
      ...shortcut,
      steps: [
        { tool: "navigate", args: {} },
        { tool: "update_plan", args: {} },
      ],
    };
    expect(message("shortcuts_save", { shortcut: nested })).toMatch(
      /step 2 cannot call update_plan/,
    );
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
