import type { Shortcut } from "@local-chrome-mcp/shared";
import {
  checkEditorText,
  checkImportText,
  deleteQuestion,
  EDITOR_TEMPLATE,
  exportText,
  SHORTCUTS_KEY,
  stepCountText,
  storedShortcuts,
  type OptionsMessage,
  type OptionsReply,
} from "./optionsModel.js";

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`options: missing element #${id}`);
  return node as T;
}

const editor = el<HTMLTextAreaElement>("editor");
const importInput = el<HTMLInputElement>("import");

let shortcuts: Shortcut[] = [];

function showNote(id: string, text: string | undefined): void {
  const node = el(id);
  node.textContent = text ?? "";
  node.hidden = !text;
}

function showErrors(id: string, errors: readonly string[]): void {
  const list = el(id);
  list.replaceChildren(
    ...errors.map((error) => {
      const item = document.createElement("li");
      item.textContent = error;
      return item;
    }),
  );
  list.hidden = errors.length === 0;
}

/** Send a write to the service worker. A missing reply or a closed channel becomes an error. */
async function send(message: OptionsMessage): Promise<OptionsReply> {
  try {
    const reply = (await chrome.runtime.sendMessage(message)) as OptionsReply | undefined;
    return reply ?? { ok: false, message: "The service worker did not answer." };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

function button(text: string, label: string, onClick: () => void): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = text;
  node.setAttribute("aria-label", label);
  node.addEventListener("click", onClick);
  return node;
}

function cell(text: string): HTMLTableCellElement {
  const node = document.createElement("td");
  node.textContent = text;
  return node;
}

function render(): void {
  const rows = shortcuts.map((shortcut) => {
    const row = document.createElement("tr");
    row.dataset["id"] = shortcut.id;
    const actions = document.createElement("td");
    actions.className = "actions";
    actions.append(
      button("Edit", `Edit ${shortcut.id}`, () => {
        editor.value = `${JSON.stringify(shortcut, null, 2)}\n`;
        showErrors("editor-errors", []);
        showNote("editor-note", undefined);
      }),
      button("Delete", `Delete ${shortcut.id}`, () => void remove(shortcut)),
    );
    row.append(cell(shortcut.name), cell(shortcut.id), cell(stepCountText(shortcut)), actions);
    return row;
  });
  el("rows").replaceChildren(...rows);
  el("list").hidden = shortcuts.length === 0;
  el("empty").hidden = shortcuts.length > 0;
}

async function remove(shortcut: Shortcut): Promise<void> {
  if (!confirm(deleteQuestion(shortcut))) return;
  const reply = await send({ type: "options-delete", id: shortcut.id });
  showNote("list-error", reply.ok ? undefined : reply.message);
}

async function save(): Promise<void> {
  showNote("editor-note", undefined);
  const check = checkEditorText(editor.value);
  if (!check.ok) {
    showErrors("editor-errors", check.errors);
    return;
  }
  const reply = await send({ type: "options-save", shortcut: check.shortcut });
  showErrors("editor-errors", reply.ok ? [] : [reply.message]);
  showNote("editor-note", reply.ok ? reply.text : undefined);
}

function exportAll(): void {
  const blob = new Blob([exportText(shortcuts)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "shortcuts.json";
  link.click();
  URL.revokeObjectURL(url);
}

async function importFile(): Promise<void> {
  const file = importInput.files?.[0];
  // Clear the input, so the same file can be chosen again after a correction.
  importInput.value = "";
  if (!file) return;
  showNote("import-note", undefined);
  const check = checkImportText(await file.text());
  if (!check.ok) {
    showErrors("import-errors", check.errors);
    return;
  }
  const reply = await send({ type: "options-import", shortcuts: check.shortcuts });
  showErrors("import-errors", reply.ok ? [] : [reply.message]);
  showNote("import-note", reply.ok ? reply.text : undefined);
}

async function init(): Promise<void> {
  // The page reads storage directly; the service worker does all writes.
  chrome.storage.onChanged.addListener((changes, area) => {
    const change = changes[SHORTCUTS_KEY];
    if (area !== "local" || !change) return;
    shortcuts = storedShortcuts(change.newValue);
    render();
  });
  const stored = await chrome.storage.local.get(SHORTCUTS_KEY);
  shortcuts = storedShortcuts(stored[SHORTCUTS_KEY]);
  render();

  el("new").addEventListener("click", () => {
    editor.value = EDITOR_TEMPLATE;
    showErrors("editor-errors", []);
    showNote("editor-note", undefined);
  });
  el("save").addEventListener("click", () => void save());
  el("export").addEventListener("click", exportAll);
  importInput.addEventListener("change", () => void importFile());
}

void init();
