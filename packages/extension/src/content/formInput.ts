import type { FormInputValue, PageFormInputResult } from "@local-chrome-mcp/shared";
import { clip, describe } from "./describe.js";
import { ContentError } from "./error.js";
import { resolve } from "./refs.js";

/** Input types that take a value through the native setter (TSD-02 section 3.8). */
const TEXT_TYPES = new Set([
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
  "range",
  "color",
]);

/** The password mask of D-059. The typed password does not leave the page. */
const MASK = "•••";

function invalid(message: string): ContentError {
  return new ContentError("INVALID_ARGUMENT", message);
}

function typeName(value: FormInputValue): string {
  return Array.isArray(value) ? "an array" : `a ${typeof value}`;
}

/** The option label text, whitespace collapsed. */
function labelOf(option: HTMLOptionElement): string {
  return clip(option.label || option.text, Number.MAX_SAFE_INTEGER);
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(
    new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: value }),
  );
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
}

/** Option match order: `value`, then exact label, then case-insensitive label. */
function findOption(options: HTMLOptionElement[], wanted: string): HTMLOptionElement | undefined {
  const lower = wanted.toLowerCase();
  return (
    options.find((o) => o.value === wanted) ??
    options.find((o) => labelOf(o) === wanted) ??
    options.find((o) => labelOf(o).toLowerCase() === lower)
  );
}

function setSelect(el: HTMLSelectElement, value: FormInputValue): string | string[] {
  if (el.multiple) {
    if (typeof value !== "string" && !Array.isArray(value)) {
      throw invalid(
        `A multiple select takes a string or an array of strings, not ${typeName(value)}.`,
      );
    }
  } else if (typeof value !== "string") {
    throw invalid(`A single select takes a string, not ${typeName(value)}.`);
  }
  const options = Array.from(el.options);
  const wanted = typeof value === "string" ? [value] : value;
  const chosen = wanted.map((w) => {
    const option = findOption(options, w);
    if (!option) {
      const labels = options.map((o) => JSON.stringify(labelOf(o))).join(", ");
      throw invalid(`No option matches ${JSON.stringify(w)}. Options: ${labels}.`);
    }
    return option;
  });
  el.focus();
  if (el.multiple) {
    for (const option of options) option.selected = chosen.includes(option);
  } else if (chosen[0]) {
    chosen[0].selected = true;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  const selected = Array.from(el.selectedOptions, labelOf);
  return el.multiple ? selected : (selected[0] ?? "");
}

function setInput(el: HTMLInputElement, value: FormInputValue): string | boolean {
  const type = el.type;
  if (type === "checkbox") {
    if (typeof value !== "boolean")
      throw invalid(`A checkbox takes a boolean, not ${typeName(value)}.`);
    el.focus();
    if (el.checked !== value) el.click();
    return el.checked;
  }
  if (type === "radio") {
    if (value !== true)
      throw invalid("A radio button takes true. Set another radio button to change the choice.");
    el.focus();
    if (!el.checked) el.click();
    return el.checked;
  }
  if (TEXT_TYPES.has(type)) {
    if (typeof value !== "string" && typeof value !== "number") {
      throw invalid(`An input of type ${type} takes a string or a number, not ${typeName(value)}.`);
    }
    el.focus();
    setNativeValue(el, String(value));
    if (type === "password") return el.value ? MASK : "";
    return el.value;
  }
  const hint = type === "file" ? " Use upload_image for a file input." : "";
  throw invalid(`form_input cannot set an input of type ${type}.${hint}`);
}

function setTextarea(el: HTMLTextAreaElement, value: FormInputValue): string {
  if (typeof value !== "string")
    throw invalid(`A textarea takes a string, not ${typeName(value)}.`);
  el.focus();
  setNativeValue(el, value);
  return el.value;
}

function setEditable(el: HTMLElement, value: FormInputValue): string {
  if (typeof value !== "string") {
    throw invalid(`A contenteditable element takes a string, not ${typeName(value)}.`);
  }
  el.focus();
  document.execCommand("selectAll");
  if (!document.execCommand("insertText", false, value)) {
    el.textContent = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return el.textContent ?? "";
}

/** `page.formInput` (TSD-05 section 7). */
export function formInput(params: unknown): PageFormInputResult {
  const { ref, value } = params as { ref: string; value: FormInputValue };
  const el = resolve(ref);
  const description = describe(el);
  if (el.matches(":disabled")) {
    throw invalid(`[${ref}] ${description} is disabled.`);
  }
  if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.readOnly) {
    throw invalid(`[${ref}] ${description} is read-only.`);
  }
  let finalValue: string | boolean | string[];
  if (el instanceof HTMLInputElement) finalValue = setInput(el, value);
  else if (el instanceof HTMLTextAreaElement) finalValue = setTextarea(el, value);
  else if (el instanceof HTMLSelectElement) finalValue = setSelect(el, value);
  else if (el instanceof HTMLElement && el.isContentEditable) finalValue = setEditable(el, value);
  else {
    throw invalid(
      `[${ref}] ${description} is not a form control. form_input sets input, textarea, select, and contenteditable elements.`,
    );
  }
  return { description, finalValue };
}
