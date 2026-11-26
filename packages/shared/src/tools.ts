import { z } from "zod";
import { PLAN_LIMITS, PlanStepStatusSchema, REF_PATTERN } from "./methods.js";

/** Tool names in the order of TSD-02 section 2. */
export const TOOL_NAMES = [
  "tabs_context_mcp",
  "tabs_create_mcp",
  "read_page",
  "find",
  "get_page_text",
  "javascript_tool",
  "computer",
  "form_input",
  "upload_image",
  "navigate",
  "resize_window",
  "read_console_messages",
  "read_network_requests",
  "gif_creator",
  "shortcuts_list",
  "shortcuts_execute",
  "shortcuts_save",
  "update_plan",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** TSD-03 section 3.2. */
export type NeedsBridge = "never" | "optional" | "always";

export interface ToolDefinition {
  description: string;
  inputSchema: z.ZodObject;
  /** `computer` is "always" here. `needsBridgeFor` returns "never" for `action: "wait"`. */
  needsBridge: NeedsBridge;
}

const tabId = z.number().int().describe("Tab id from tabs_context_mcp or tabs_create_mcp.");
const point = z.array(z.number()).length(2);
const ref = z
  .string()
  .regex(REF_PATTERN)
  .describe('Element ref from read_page or find, for example "ref_12".');

const COORDINATES =
  "Coordinates [x, y], regions, and boxes are in screenshot pixels: the pixels of a screenshot of the current viewport.";
const DIALOG =
  'If a JavaScript dialog opens during the call, the result is `Dialog open: <type> "<message>"` instead of the normal output. Answer it with computer action handle_dialog.';
const TAB_ERRORS = "TAB_NOT_FOUND, TAB_NOT_IN_GROUP (the tab is not in the MCP group)";

export const SHORTCUT_FORBIDDEN_TOOLS = [
  "shortcuts_execute",
  "shortcuts_save",
  "update_plan",
] as const;

const scalar = z.union([z.string(), z.number(), z.boolean()]);

export const ShortcutSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,64}$/),
  name: z.string().min(1).max(100),
  description: z.string().max(1000).optional(),
  params: z
    .array(
      z.object({
        name: z.string().min(1).max(64),
        description: z.string().max(500).optional(),
        required: z.boolean().optional(),
        default: z.union([z.string().max(500), z.number(), z.boolean()]).optional(),
      }),
    )
    .max(20)
    .optional(),
  steps: z
    .array(z.object({ tool: z.enum(TOOL_NAMES), args: z.record(z.string(), z.unknown()) }))
    .min(1)
    .max(50),
});
export type Shortcut = z.infer<typeof ShortcutSchema>;

export const toolDefinitions = {
  tabs_context_mcp: {
    description:
      "List the tabs in the MCP group (the tabs this server controls). " +
      "With createIfEmpty true and no group yet, it opens the agent window with one about:blank tab and names the group MCP Agent. " +
      "With createIfEmpty false and no group, it returns an empty list. " +
      "Call it first, and again after TAB_NOT_FOUND or TAB_NOT_IN_GROUP. " +
      "Errors: NOT_CONNECTED, CONFIG_INVALID_TOKEN, PORT_IN_USE.",
    needsBridge: "always",
    inputSchema: z.object({
      createIfEmpty: z
        .boolean()
        .default(false)
        .describe("Create the agent window and group if none exist."),
    }),
  },
  tabs_create_mcp: {
    description:
      "Open a new tab in the MCP group, in the agent window. Creates the window and group if they do not exist. " +
      "The url must pass the domain allowlist (DOMAIN_NOT_ALLOWED: use update_plan to list the domain and ask the user to approve it). " +
      "Returns the new tabId.",
    needsBridge: "always",
    inputSchema: z.object({
      url: z.string().min(1).default("about:blank"),
      active: z.boolean().default(true),
    }),
  },
  read_page: {
    description:
      "Return a compact accessibility tree of the page with refs, one line per node, indented by depth. " +
      "Use a ref in computer, form_input, and upload_image. Refs change when the page changes. " +
      "The header shows the viewport size and the scale (CSS px per screenshot px). " +
      `${COORDINATES} ${DIALOG} ` +
      `Errors: REF_NOT_FOUND (unknown ref_id: call read_page again), ${TAB_ERRORS}. ` +
      "Output ends with a truncated marker if it exceeds max_chars.",
    needsBridge: "always",
    inputSchema: z.object({
      tabId,
      filter: z.enum(["interactive", "all"]).default("interactive"),
      depth: z.number().int().min(1).max(100).default(30).describe("Levels below the root, 1-100."),
      ref_id: z
        .string()
        .regex(REF_PATTERN)
        .optional()
        .describe('Use this element as the root, for example "ref_12".'),
      max_chars: z.number().int().min(1000).max(80000).default(40000),
    }),
  },
  find: {
    description:
      "Find elements on the page by a text query. Heuristic search, no model. Returns one line per match, best first: " +
      "ref, role, name, box (x, y, width, height) in screenshot pixels, and score. " +
      `${COORDINATES} ${DIALOG} Errors: ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      tabId,
      query: z.string(),
      limit: z.number().int().min(1).max(50).default(10),
    }),
  },
  get_page_text: {
    description:
      "Return the readable text of the page: title, url, the extraction source (readability or fallback), then the text. " +
      "Headings start with # marks and list items with `- `. Use read_page for interactive elements. " +
      `${DIALOG} Errors: ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      tabId,
      max_chars: z.number().int().min(1000).max(80000).default(40000),
    }),
  },
  javascript_tool: {
    description:
      "Evaluate JavaScript in the page main world. Top-level await works. The value of the last expression is the result. " +
      "Serializable results are returned as JSON. DOM nodes and functions return their description string. " +
      "An exception returns an error result with the exception text and the stack. Output is capped at 20000 characters. " +
      `${DIALOG} Errors: TIMEOUT, DEBUGGER_ATTACH_FAILED, DEBUGGER_BLOCKED (another extension has a frame in the page), ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      tabId,
      code: z.string().min(1),
      timeoutMs: z.number().int().min(100).max(60000).default(10000),
    }),
  },
  computer: {
    description:
      "Act on a tab: screenshot, zoom, click, hover, drag, type, key, scroll, wait, and answer dialogs. " +
      `${COORDINATES} Screenshot text shows the scale. ` +
      "Required fields per action: " +
      "screenshot: none. zoom: region [x0, y0, x1, y1]. " +
      "left_click, right_click, double_click, triple_click, hover: coordinate or ref, not both. " +
      "left_click_drag: start_coordinate and coordinate. " +
      "type: text. key: text (combos separated by spaces, for example cmd+a Backspace; repeat 1-50). " +
      "scroll: scroll_direction (coordinate optional, scroll_amount 1-20). scroll_to: ref. " +
      "wait: duration in seconds (above 30 is clamped to 30; needs no tabId and no extension). " +
      "handle_dialog: accept (text fills a prompt). " +
      "tabId is required for every action except wait. " +
      `${DIALOG} ` +
      "screenshot works while a dialog is open. handle_dialog fails with INVALID_ARGUMENT if no dialog is open. " +
      `Errors: INVALID_ARGUMENT (missing field for the action), REF_NOT_FOUND, ELEMENT_NOT_VISIBLE, WINDOW_MINIMIZED, DEBUGGER_BLOCKED (another extension has a frame in the page; screenshot still works), ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      tabId: tabId.optional(),
      action: z.enum([
        "screenshot",
        "zoom",
        "left_click",
        "right_click",
        "double_click",
        "triple_click",
        "hover",
        "left_click_drag",
        "type",
        "key",
        "scroll",
        "scroll_to",
        "wait",
        "handle_dialog",
      ]),
      coordinate: point.optional().describe("Click or hover target, drag end, or scroll position."),
      ref: ref.optional().describe("Alternative target for click, hover, and scroll_to."),
      start_coordinate: point.optional().describe("Drag start."),
      modifiers: z.array(z.enum(["shift", "ctrl", "alt", "meta", "cmd"])).optional(),
      text: z
        .string()
        .optional()
        .describe("type: text to insert. key: combos. handle_dialog: prompt text."),
      accept: z.boolean().optional().describe("handle_dialog: true accepts, false dismisses."),
      repeat: z.number().int().min(1).max(50).default(1).describe("key: repeat count."),
      scroll_direction: z.enum(["up", "down", "left", "right"]).optional(),
      scroll_amount: z.number().int().min(1).max(20).default(3).describe("Wheel ticks of 100 px."),
      region: z.array(z.number()).length(4).optional().describe("zoom: x0, y0, x1, y1."),
      duration: z.number().min(0).optional().describe("wait: seconds."),
      format: z.enum(["jpeg", "png"]).default("jpeg"),
      quality: z.number().int().min(1).max(100).default(80).describe("jpeg only."),
    }),
  },
  form_input: {
    description:
      "Set the value of a form control by ref. Text-like input, textarea, and contenteditable take a string (number for number inputs). " +
      "select takes a string or an array of strings (multiple), matched by option value, then by label text. " +
      "checkbox takes a boolean. radio takes true. " +
      `${DIALOG} Errors: INVALID_ARGUMENT (wrong value type or no matching option, disabled or readonly element), REF_NOT_FOUND, ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      tabId,
      ref,
      value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
    }),
  },
  upload_image: {
    description:
      "Put an image into a file input or drop it on an element. " +
      "Give exactly one source: imageId (from a computer screenshot or zoom), base64 (optional mimeType and filename), or path (an absolute path on the macOS host). " +
      "Without mimeType, the type comes from the filename extension, then from the first bytes (PNG, JPEG, GIF, WebP). " +
      "The default filename is <imageId>.<ext> or upload.<ext>. " +
      "Give exactly one target: ref (a file input, or an element to drop on) or coordinate (drop target). " +
      "path works only with ref on an input[type=file], and fails with FILE_ACCESS_REQUIRED unless Allow access to file URLs is on for the extension. " +
      `Maximum size 25 MiB decoded. ${COORDINATES} ${DIALOG} ` +
      `Errors: INVALID_ARGUMENT (also for an expired imageId or an unknown type without mimeType), FILE_ACCESS_REQUIRED, DEBUGGER_BLOCKED (path only: another extension has a frame in the page), REF_NOT_FOUND, ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      tabId,
      imageId: z.string().optional().describe("From a computer screenshot or zoom."),
      base64: z.string().optional(),
      mimeType: z.string().optional(),
      filename: z.string().optional(),
      path: z.string().optional().describe("Absolute path on the macOS host."),
      ref: ref.optional().describe("A file input, or an element to drop on."),
      coordinate: point.optional().describe("Drop target."),
    }),
  },
  navigate: {
    description:
      'Go to a URL, or to "back", "forward", or "reload". A URL without a scheme gets https, except localhost, 127.0.0.1, and *.localhost, which get http. ' +
      "Allowed schemes: http, https, about:blank, and file if the extension has file access. Other schemes fail with INVALID_ARGUMENT. " +
      "back or forward with no history entry fails with INVALID_ARGUMENT. " +
      "On timeout the tool still succeeds and reports waited: timeout with the current URL. " +
      `${DIALOG} Errors: DOMAIN_NOT_ALLOWED (use update_plan to list the domain and ask the user to approve it), RESTRICTED_URL, INVALID_ARGUMENT, ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      tabId,
      url: z.string().min(1).describe('A URL, or "back", "forward", "reload".'),
      waitUntil: z.enum(["domcontentloaded", "load", "networkidle"]).default("load"),
      timeoutMs: z.number().int().min(1000).max(120000).default(30000),
    }),
  },
  resize_window: {
    description:
      "Resize the agent window (or the tab window when Allow any tab is on). Sets the window state to normal first if it is maximized, minimized, or fullscreen. " +
      "Returns the window size and the viewport size. Screenshot pixels change with the viewport, so take a new screenshot after a resize. " +
      `${DIALOG} Errors: ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      tabId,
      width: z.number().int().min(200).max(10000),
      height: z.number().int().min(200).max(10000),
    }),
  },
  read_console_messages: {
    description:
      "Read console messages of a tab, one line per entry, newest last. The first call on a tab notes when capture started. " +
      "pattern is a JavaScript regular expression matched against the text. " +
      `${DIALOG} Errors: ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      tabId,
      pattern: z
        .string()
        .optional()
        .describe("JavaScript regular expression, matched against text."),
      onlyErrors: z.boolean().default(false).describe("Error level and uncaught exceptions only."),
      limit: z.number().int().min(1).max(1000).default(100),
      clear: z.boolean().default(false).describe("Clear the buffer after reading."),
    }),
  },
  read_network_requests: {
    description:
      "Read network requests of a tab, one line per request: method, status, type, duration, size, URL. " +
      "urlPattern is a JavaScript regular expression. With includeBodies, request and response bodies follow each line, each cut at maxBodyBytes. " +
      `${DIALOG} Errors: ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      tabId,
      urlPattern: z.string().optional().describe("JavaScript regular expression."),
      limit: z.number().int().min(1).max(1000).default(100),
      clear: z.boolean().default(false),
      includeBodies: z.boolean().default(false),
      maxBodyBytes: z.number().int().min(0).max(1000000).default(10000).describe("Per body."),
    }),
  },
  gif_creator: {
    description:
      "Record a tab and export a GIF. start_recording (needs tabId) clears old frames, captures one frame, and records a frame after each later computer action on that tab. " +
      "stop_recording keeps the frames. export writes the GIF to the data directory under recordings and returns the path, frame count, and size. Export during a recording keeps the recording. " +
      `Errors: INVALID_ARGUMENT (start_recording without tabId, bad filename, or nothing to export), ${TAB_ERRORS}.`,
    needsBridge: "always",
    inputSchema: z.object({
      action: z.enum(["start_recording", "stop_recording", "export"]),
      tabId: tabId.optional().describe("Required for start_recording."),
      filename: z
        .string()
        .optional()
        .describe(
          'export: 1-100 characters from A-Z a-z 0-9 . _ -, not first ".", ends in ".gif". Default "recording-<timestamp>.gif". An existing file is replaced.',
        ),
      width: z
        .number()
        .int()
        .min(200)
        .max(1600)
        .default(800)
        .describe("export: keeps aspect ratio. Not larger than the recorded frames."),
    }),
  },
  shortcuts_list: {
    description: "List the saved shortcuts: id, name, description, and parameters of each.",
    needsBridge: "always",
    inputSchema: z.object({}),
  },
  shortcuts_execute: {
    description:
      "Run a saved shortcut by id. Steps run in order and the first failed step stops the run. " +
      "tabId is available to steps as {{tabId}}. A step cannot use the result of an earlier step: pass values as params. " +
      "Output is one line per step. If the last step returns an image, the image is included. " +
      "Errors: INVALID_ARGUMENT (unknown id, missing or unknown param), plus the errors of each step.",
    needsBridge: "always",
    inputSchema: z.object({
      id: z.string(),
      params: z.record(z.string(), scalar).optional(),
      tabId: tabId.optional(),
    }),
  },
  shortcuts_save: {
    description:
      "Save a shortcut, or delete one. Give exactly one of shortcut and deleteId. " +
      "A shortcut has id ([a-z0-9-], 1-64 characters), name, optional description and params, and 1-50 steps of { tool, args }. " +
      "Limits: name 1-100 characters; description at most 1000; at most 20 params, each with name 1-64 characters, description at most 500, and a string default at most 500. " +
      "String values in args can hold {{param}} placeholders. A value that is only a placeholder keeps the parameter type. " +
      "Steps cannot call shortcuts_execute, shortcuts_save, or update_plan. Each step's args are validated against that tool's schema. " +
      "Errors: INVALID_ARGUMENT.",
    needsBridge: "always",
    inputSchema: z.object({
      shortcut: ShortcutSchema.optional(),
      deleteId: z.string().optional(),
    }),
  },
  update_plan: {
    description:
      "Replace the current plan. The extension popup shows it. " +
      "domains lists the domain patterns the plan needs, with the same syntax as the allowlist. " +
      "Limits: title 1-200 characters; 1-50 steps, each description 1-500 characters; at most 20 domains. " +
      "The output lists the plan as a checklist, then which domains are allowed, blocked, or rejected (invalid pattern). " +
      "Ask the user to approve blocked domains in the extension popup. " +
      "Works without the extension: then the domain check does not run, and the output says so.",
    needsBridge: "optional",
    inputSchema: z.object({
      title: z.string().min(1).max(PLAN_LIMITS.titleChars).optional(),
      steps: z
        .array(
          z.object({
            description: z.string().min(1).max(PLAN_LIMITS.descriptionChars),
            status: PlanStepStatusSchema.default("pending"),
          }),
        )
        .min(1)
        .max(PLAN_LIMITS.steps),
      domains: z
        .array(z.string().min(1).max(PLAN_LIMITS.domainChars))
        .max(PLAN_LIMITS.domains)
        .optional()
        .describe("Patterns, same syntax as the allowlist."),
    }),
  },
} as const satisfies Record<ToolName, ToolDefinition>;

export type ToolArgs<N extends ToolName> = z.output<(typeof toolDefinitions)[N]["inputSchema"]>;

/** The tool table, in the order of TSD-02 section 2. */
export const tools: readonly (ToolDefinition & { name: ToolName })[] = TOOL_NAMES.map((name) => ({
  name,
  ...toolDefinitions[name],
}));

export function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `computer` with `action: "wait"` runs in the server and needs no bridge (TSD-03 section 3.2). */
export function needsBridgeFor(name: ToolName, args: unknown): NeedsBridge {
  if (name === "computer" && isRecord(args) && args.action === "wait") return "never";
  return toolDefinitions[name].needsBridge;
}

export type CheckResult = { ok: true } | { ok: false; message: string };

const has = (args: Record<string, unknown>, key: string): boolean => args[key] !== undefined;
const fail = (message: string): CheckResult => ({ ok: false, message });
const listed = (keys: string[]): string => (keys.length === 0 ? "none" : keys.join(", "));

const COMPUTER_REQUIRED: Record<string, readonly (readonly string[])[]> = {
  zoom: [["region"]],
  left_click: [["coordinate", "ref"]],
  right_click: [["coordinate", "ref"]],
  double_click: [["coordinate", "ref"]],
  triple_click: [["coordinate", "ref"]],
  hover: [["coordinate", "ref"]],
  left_click_drag: [["start_coordinate"], ["coordinate"]],
  type: [["text"]],
  key: [["text"]],
  scroll: [["scroll_direction"]],
  scroll_to: [["ref"]],
  wait: [["duration"]],
  handle_dialog: [["accept"]],
};

const MOUSE_ACTIONS = new Set([
  "left_click",
  "right_click",
  "double_click",
  "triple_click",
  "hover",
]);

function checkComputer(args: Record<string, unknown>): CheckResult {
  const action = String(args.action);
  if (action !== "wait" && !has(args, "tabId")) {
    return fail(`computer action ${action} needs tabId`);
  }
  for (const alternatives of COMPUTER_REQUIRED[action] ?? []) {
    if (!alternatives.some((key) => has(args, key))) {
      return fail(`computer action ${action} needs ${alternatives.join(" or ")}`);
    }
  }
  // The two targets can point at different elements (D-077).
  if (MOUSE_ACTIONS.has(action) && has(args, "coordinate") && has(args, "ref")) {
    return fail(`computer action ${action} needs coordinate or ref, not both`);
  }
  // An empty text is almost always an agent error (D-076).
  if ((action === "type" || action === "key") && args.text === "") {
    return fail(`computer action ${action} needs a text that is not empty`);
  }
  return { ok: true };
}

function checkUploadImage(args: Record<string, unknown>): CheckResult {
  const sources = ["imageId", "base64", "path"].filter((key) => has(args, key));
  if (sources.length !== 1) {
    return fail(
      `upload_image needs exactly one source of imageId, base64, path; got ${listed(sources)}`,
    );
  }
  const targets = ["ref", "coordinate"].filter((key) => has(args, key));
  if (targets.length !== 1) {
    return fail(`upload_image needs exactly one target of ref, coordinate; got ${listed(targets)}`);
  }
  if (has(args, "path") && !has(args, "ref")) {
    return fail("upload_image with path needs ref (an input[type=file])");
  }
  return { ok: true };
}

/** The bridge schema needs at least 1 character. Fail here, not with INTERNAL from the bridge. */
function checkShortcutsExecute(args: Record<string, unknown>): CheckResult {
  return args.id === "" ? fail("id is empty") : { ok: true };
}

function checkShortcutsSave(args: Record<string, unknown>): CheckResult {
  const given = ["shortcut", "deleteId"].filter((key) => has(args, key));
  if (given.length !== 1) {
    return fail(`shortcuts_save needs exactly one of shortcut, deleteId; got ${listed(given)}`);
  }
  if (args.deleteId === "") return fail("deleteId is empty");
  const steps = isRecord(args.shortcut) ? args.shortcut.steps : undefined;
  if (Array.isArray(steps)) {
    for (const [index, step] of steps.entries()) {
      const tool: unknown = isRecord(step) ? step.tool : undefined;
      if ((SHORTCUT_FORBIDDEN_TOOLS as readonly unknown[]).includes(tool)) {
        return fail(`shortcuts_save step ${index + 1} cannot call ${String(tool)}`);
      }
    }
  }
  return { ok: true };
}

/**
 * Cross-field rules of TSD-02 (D-022). Checks only the rules that involve more
 * than one field. The caller validates each field against `toolDefinitions[name].inputSchema`.
 */
export function checkToolArgs(name: ToolName, args: unknown): CheckResult {
  if (!isRecord(args)) return fail(`${name} needs an object as arguments`);
  switch (name) {
    case "computer":
      return checkComputer(args);
    case "upload_image":
      return checkUploadImage(args);
    case "shortcuts_execute":
      return checkShortcutsExecute(args);
    case "shortcuts_save":
      return checkShortcutsSave(args);
    case "gif_creator":
      return args.action === "start_recording" && !has(args, "tabId")
        ? fail("gif_creator action start_recording needs tabId")
        : { ok: true };
    default:
      return { ok: true };
  }
}
