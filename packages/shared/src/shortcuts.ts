import { z } from "zod";
import {
  SHORTCUT_FORBIDDEN_TOOLS,
  ShortcutSchema,
  checkToolArgs,
  toolDefinitions,
  type Shortcut,
  type ToolName,
} from "./tools.js";

/** A parameter value of a shortcut (TSD-02 section 3.16). */
export type ShortcutValue = string | number | boolean;

/** The reserved placeholder name. The `tabId` argument of `shortcuts_execute` gives its value (D-117). */
export const SHORTCUT_TAB_ID = "tabId";

const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const WHOLE_PLACEHOLDER = /^\{\{([^{}]*)\}\}$/;

type Path = (string | number)[];

const owns = (object: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(object, key);

/** Rebuild `value` and replace each string with `fn(string, path)`. The input is not changed. */
function mapStrings(
  value: unknown,
  path: Path,
  fn: (text: string, path: Path) => unknown,
): unknown {
  if (typeof value === "string") return fn(value, path);
  if (Array.isArray(value)) return value.map((item, i) => mapStrings(item, [...path, i], fn));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, mapStrings(item, [...path, key], fn)]),
    );
  }
  return value;
}

/** The names of the `{{name}}` placeholders in the strings of `value`, without duplicates, in order of first use. */
export function findPlaceholders(value: unknown): string[] {
  const names = new Set<string>();
  mapStrings(value, [], (text) => {
    for (const match of text.matchAll(PLACEHOLDER)) names.add(match[1] ?? "");
    return text;
  });
  return [...names];
}

/**
 * Replace the placeholders in the strings of `value` (nested objects and arrays too).
 * A string that is only one placeholder becomes the value with its type.
 * A placeholder inside a longer string becomes the string form of the value.
 * A placeholder that has no entry in `values` stays as it is. The input is not changed.
 */
export function substitutePlaceholders(
  value: unknown,
  values: Readonly<Record<string, ShortcutValue>>,
): unknown {
  return mapStrings(value, [], (text) => {
    const whole = WHOLE_PLACEHOLDER.exec(text);
    const wholeName = whole?.[1] ?? "";
    if (whole && owns(values, wholeName)) return values[wholeName];
    return text.replace(PLACEHOLDER, (match, name: string) =>
      owns(values, name) ? String(values[name]) : match,
    );
  });
}

export type ShortcutCheck = { ok: true; shortcut: Shortcut } | { ok: false; errors: string[] };

const pathKey = (path: readonly PropertyKey[]): string => path.map(String).join("\u0000");

/** Sample values that a placeholder can take, tried in this order. */
const BASE_SAMPLES: readonly ShortcutValue[] = ["sample", "ref_1", 1, true];

/** Extra samples from the limits that a failed check reports (enum values, minimum, maximum). */
function hintsFor(issues: readonly z.core.$ZodIssue[]): ShortcutValue[] {
  const hints: ShortcutValue[] = [];
  for (const issue of issues) {
    if (issue.code === "invalid_value") {
      for (const v of issue.values) {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") hints.push(v);
      }
    } else if (issue.code === "too_small" && typeof issue.minimum === "number") {
      hints.push(issue.minimum);
    } else if (issue.code === "too_big" && typeof issue.maximum === "number") {
      hints.push(issue.maximum);
    }
  }
  return hints;
}

/**
 * Check the `args` of one step against the tool schema and the cross-field rules (TSD-02 section 3.17).
 * A placeholder that is a whole string gets a sample value. The method: start with "sample",
 * then try the base samples and the hints from the schema issues (enum values, minimum, maximum)
 * until the schema reports no issue at that path. `{{tabId}}` takes only a number.
 * An embedded placeholder (in a longer string) becomes "1".
 * Returns the problems, without the step prefix.
 */
function checkStepArgs(tool: ToolName, args: Record<string, unknown>): string[] {
  const schema = toolDefinitions[tool].inputSchema;
  const wholes = new Map<string, string>();
  mapStrings(args, [], (text, path) => {
    const whole = WHOLE_PLACEHOLDER.exec(text);
    if (whole) wholes.set(pathKey(path), whole[1] ?? "");
    return text;
  });
  const samples = new Map<string, ShortcutValue>();
  for (const [key, name] of wholes) samples.set(key, name === SHORTCUT_TAB_ID ? 1 : "sample");
  const build = (): Record<string, unknown> =>
    mapStrings(args, [], (text, path) => {
      const sample = samples.get(pathKey(path));
      return sample !== undefined ? sample : text.replace(PLACEHOLDER, "1");
    }) as Record<string, unknown>;
  const issuesAt = (key: string): z.core.$ZodIssue[] => {
    const parsed = schema.safeParse(build());
    return parsed.success ? [] : parsed.error.issues.filter((i) => pathKey(i.path) === key);
  };
  for (const [key, name] of wholes) {
    if (name === SHORTCUT_TAB_ID) continue;
    const first = issuesAt(key);
    if (first.length === 0) continue;
    let fits = false;
    const queue: ShortcutValue[] = [...BASE_SAMPLES, ...hintsFor(first)];
    for (let i = 0; i < queue.length && i < 20; i++) {
      samples.set(key, queue[i] as ShortcutValue);
      const issues = issuesAt(key);
      if (issues.length === 0) {
        fits = true;
        break;
      }
      // A failed number can show a limit (minimum or maximum). Try the limit.
      queue.push(...hintsFor(issues));
    }
    // No sample fits: report the issues of the first sample.
    if (!fits) samples.set(key, "sample");
  }
  const parsed = schema.safeParse(build());
  if (!parsed.success) {
    return parsed.error.issues.map((i) =>
      i.path.length > 0 ? `args.${i.path.join(".")}: ${i.message}` : i.message,
    );
  }
  const cross = checkToolArgs(tool, parsed.data);
  return cross.ok ? [] : [cross.message];
}

/**
 * Save-time validation of a whole shortcut (TSD-02 sections 3.16 and 3.17, D-117).
 * Each error names the step (1-based) and the problem, so the caller can build `INVALID_ARGUMENT: ...`.
 */
export function validateShortcut(input: unknown): ShortcutCheck {
  const shape = ShortcutSchema.safeParse(input);
  if (!shape.success) {
    return {
      ok: false,
      errors: shape.error.issues.map((i) =>
        i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message,
      ),
    };
  }
  const shortcut = shape.data;
  const errors: string[] = [];
  const declared = new Set<string>();
  const duplicated = new Set<string>();
  for (const param of shortcut.params ?? []) {
    if (param.name === SHORTCUT_TAB_ID) {
      errors.push(`parameter name ${SHORTCUT_TAB_ID} is reserved`);
    }
    if (param.required === true && param.default !== undefined) {
      errors.push(`parameter ${param.name} is required and has a default`);
    }
    if (declared.has(param.name) && !duplicated.has(param.name)) {
      duplicated.add(param.name);
      errors.push(`parameter ${param.name} is declared twice`);
    }
    declared.add(param.name);
  }
  for (const [index, step] of shortcut.steps.entries()) {
    const label = `step ${index + 1} ${step.tool}`;
    if ((SHORTCUT_FORBIDDEN_TOOLS as readonly string[]).includes(step.tool)) {
      errors.push(`step ${index + 1} cannot call ${step.tool}`);
      continue;
    }
    let undeclared = false;
    for (const name of findPlaceholders(step.args)) {
      if (name !== SHORTCUT_TAB_ID && !declared.has(name)) {
        undeclared = true;
        errors.push(
          `${label}: placeholder {{${name}}} is not a declared parameter or ${SHORTCUT_TAB_ID}`,
        );
      }
    }
    if (undeclared) continue;
    for (const problem of checkStepArgs(step.tool, step.args)) errors.push(`${label}: ${problem}`);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, shortcut };
}

export type ParamResolution =
  { ok: true; values: Record<string, ShortcutValue> } | { ok: false; message: string };

/**
 * Execute-time parameters (TSD-03 section 6 step 2, D-117). The value map has the defaults applied,
 * the `params` values, and `tabId` when it is given.
 * The error names the parameter: unknown name, missing required parameter, or a placeholder with no value.
 */
export function resolveShortcutParams(
  shortcut: Shortcut,
  params: Readonly<Record<string, ShortcutValue>> | undefined,
  tabId: number | undefined,
): ParamResolution {
  const declared = new Map((shortcut.params ?? []).map((p) => [p.name, p]));
  const given = params ?? {};
  for (const name of Object.keys(given)) {
    if (!declared.has(name)) return { ok: false, message: `unknown parameter ${name}` };
  }
  // No prototype, so a parameter named __proto__ is an own property.
  const values: Record<string, ShortcutValue> = Object.create(null) as Record<
    string,
    ShortcutValue
  >;
  for (const [name, param] of declared) {
    const value = owns(given, name) ? given[name] : param.default;
    if (value !== undefined) {
      values[name] = value;
    } else if (param.required === true) {
      return { ok: false, message: `missing required parameter ${name}` };
    }
  }
  if (tabId !== undefined) values[SHORTCUT_TAB_ID] = tabId;
  for (const [index, step] of shortcut.steps.entries()) {
    for (const name of findPlaceholders(step.args)) {
      if (owns(values, name)) continue;
      return {
        ok: false,
        message:
          name === SHORTCUT_TAB_ID
            ? `step ${index + 1} uses {{${SHORTCUT_TAB_ID}}}, but the call has no tabId`
            : `step ${index + 1} uses {{${name}}}, but parameter ${name} has no value`,
      };
    }
  }
  return { ok: true, values };
}

// Bridge methods `shortcuts.*` (TSD-01 section 4). They live here, not in methods.ts, because
// tools.ts imports methods.ts and these schemas use `ShortcutSchema` from tools.ts.

/** One shortcut in the `shortcuts.list` result (TSD-01 section 4). */
export const ShortcutSummarySchema = ShortcutSchema.pick({
  id: true,
  name: true,
  description: true,
  params: true,
});
export type ShortcutSummary = z.infer<typeof ShortcutSummarySchema>;

export const ShortcutsListParamsSchema = z.object({});
export type ShortcutsListParams = z.infer<typeof ShortcutsListParamsSchema>;

export const ShortcutsListResultSchema = z.object({ shortcuts: z.array(ShortcutSummarySchema) });
export type ShortcutsListResult = z.infer<typeof ShortcutsListResultSchema>;

export const ShortcutsGetParamsSchema = z.object({ id: z.string().min(1) });
export type ShortcutsGetParams = z.infer<typeof ShortcutsGetParamsSchema>;

export const ShortcutsGetResultSchema = z.object({ shortcut: ShortcutSchema });
export type ShortcutsGetResult = z.infer<typeof ShortcutsGetResultSchema>;

/** A save (`shortcut`) or a delete (`id` and `delete: true`). The server translates `deleteId`. */
export const ShortcutsSaveParamsSchema = z.union([
  z.object({ shortcut: ShortcutSchema }).strict(),
  z.object({ id: z.string().min(1), delete: z.literal(true) }).strict(),
]);
export type ShortcutsSaveParams = z.infer<typeof ShortcutsSaveParamsSchema>;

/** `created` or `replaced` for a save (D-121), `deleted` for a delete. */
export const ShortcutsSaveResultSchema = z.object({
  id: z.string(),
  status: z.enum(["created", "replaced", "deleted"]),
});
export type ShortcutsSaveResult = z.infer<typeof ShortcutsSaveResultSchema>;
