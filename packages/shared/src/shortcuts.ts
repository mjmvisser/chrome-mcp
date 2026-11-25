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

/** Rounds of the per-path sample search. Each round is one schema parse for all paths (D-124). */
const MAX_SAMPLE_ROUNDS = 32;
/** Sample sets that the cross-field search tries. Each set is one schema parse (D-124). */
const MAX_SAMPLE_SETS = 64;

/** The per-path search state of one whole placeholder. */
interface SampleSearch {
  /** Values to test, without duplicates. Index 0 is "sample", which the first parse tested. */
  candidates: ShortcutValue[];
  next: number;
  /** The candidates that the schema accepts at the path, in test order. */
  accepted: ShortcutValue[];
  /** The path had an enum issue. Then each accepted value is a choice for the cross-field search. */
  isEnum: boolean;
}

function addCandidates(search: SampleSearch, issues: readonly z.core.$ZodIssue[]): void {
  for (const value of hintsFor(issues)) {
    if (!search.candidates.includes(value)) search.candidates.push(value);
  }
  if (issues.some((i) => i.code === "invalid_value")) search.isEnum = true;
}

function issuesByPath(result: { error?: z.ZodError }): Map<string, z.core.$ZodIssue[]> {
  const map = new Map<string, z.core.$ZodIssue[]>();
  for (const issue of result.error?.issues ?? []) {
    const key = pathKey(issue.path);
    const list = map.get(key);
    if (list) list.push(issue);
    else map.set(key, [issue]);
  }
  return map;
}

/**
 * Check the `args` of one step against the tool schema and the cross-field rules (TSD-02 section 3.17, D-124).
 * A placeholder that is a whole string gets a sample value. `{{tabId}}` takes only the number 1.
 * An embedded placeholder (in a longer string) becomes "1".
 * The search has a fixed bound, so the number of schema parses does not grow with the number of placeholders:
 * 1. Parse once with "sample" for each placeholder. Only the paths with an issue are searched.
 * 2. Per-path search, all paths in the same parse: try the base samples and the hints from the issues
 *    (enum values, minimum, maximum). At most MAX_SAMPLE_ROUNDS parses.
 * 3. Cross-field search: try sets of samples until the schema and `checkToolArgs` both pass.
 *    A path takes its first accepted value, or each accepted value for an enum. At most MAX_SAMPLE_SETS parses.
 * If no set passes, the result has the problems of the first set. Returns the problems, without the step prefix.
 */
function checkStepArgs(tool: ToolName, args: Record<string, unknown>): string[] {
  const schema = toolDefinitions[tool].inputSchema;
  const samples = new Map<string, ShortcutValue>();
  const searchable: string[] = [];
  mapStrings(args, [], (text, path) => {
    const whole = WHOLE_PLACEHOLDER.exec(text);
    if (whole) {
      const key = pathKey(path);
      const isTab = whole[1] === SHORTCUT_TAB_ID;
      samples.set(key, isTab ? 1 : "sample");
      if (!isTab) searchable.push(key);
    }
    return text;
  });
  const parse = () =>
    schema.safeParse(
      mapStrings(args, [], (text, path) => {
        const sample = samples.get(pathKey(path));
        return sample !== undefined ? sample : text.replace(PLACEHOLDER, "1");
      }),
    );

  const firstIssues = issuesByPath(parse());
  const searches = new Map<string, SampleSearch>();
  for (const key of searchable) {
    const issues = firstIssues.get(key);
    if (issues === undefined) continue;
    const search: SampleSearch = {
      candidates: [...BASE_SAMPLES],
      next: 1,
      accepted: [],
      isEnum: false,
    };
    addCandidates(search, issues);
    searches.set(key, search);
  }
  for (let round = 0; round < MAX_SAMPLE_ROUNDS; round++) {
    const trying = [...searches].filter(([, s]) => s.next < s.candidates.length);
    if (trying.length === 0) break;
    for (const [key, s] of trying) samples.set(key, s.candidates[s.next] as ShortcutValue);
    const issues = issuesByPath(parse());
    for (const [key, s] of trying) {
      const value = s.candidates[s.next++] as ShortcutValue;
      const at = issues.get(key);
      if (at === undefined) {
        s.accepted.push(value);
        // A field that is not an enum needs only one value.
        if (!s.isEnum) s.next = s.candidates.length;
      } else {
        // A failed number can show a limit (minimum or maximum). Try the limit.
        addCandidates(s, at);
      }
    }
  }

  const choices: [string, ShortcutValue[]][] = [...searches].map(([key, s]) => {
    const values = s.isEnum ? s.accepted : s.accepted.slice(0, 1);
    return [key, values.length > 0 ? values : ["sample"]];
  });
  // A path that no sample fits fails every set. Then only the first set is checked.
  const fits = [...searches.values()].every((s) => s.accepted.length > 0);
  const sets = fits ? choices.reduce((n, [, values]) => n * values.length, 1) : 1;
  let firstProblems: string[] = [];
  for (let set = 0; set < Math.min(sets, MAX_SAMPLE_SETS); set++) {
    let rest = set;
    for (const [key, values] of choices) {
      samples.set(key, values[rest % values.length] as ShortcutValue);
      rest = Math.floor(rest / values.length);
    }
    const problems = stepProblems(tool, parse());
    if (problems.length === 0) return [];
    if (set === 0) firstProblems = problems;
  }
  return firstProblems;
}

function stepProblems(tool: ToolName, parsed: ReturnType<z.ZodObject["safeParse"]>): string[] {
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
 * Each error names the step (1-based, also for a shape error under `steps`) and the problem, so the caller can build `INVALID_ARGUMENT: ...`.
 */
export function validateShortcut(input: unknown): ShortcutCheck {
  const shape = ShortcutSchema.safeParse(input);
  if (!shape.success) {
    return {
      ok: false,
      errors: shape.error.issues.map((i) => {
        // A path under `steps.<i>` uses the same 1-based step number as the argument errors.
        const [head, index, ...rest] = i.path;
        if (head === "steps" && typeof index === "number") {
          return [`step ${index + 1}`, ...rest.map(String), i.message].join(": ");
        }
        return i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message;
      }),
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

// Bridge methods `shortcuts.*` (TSD-01 section 5.2). They live here, not in methods.ts, because
// tools.ts imports methods.ts and these schemas use `ShortcutSchema` from tools.ts.

/** One shortcut in the `shortcuts.list` result (TSD-01 section 5.2). */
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
