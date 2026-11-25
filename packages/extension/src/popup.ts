import { PLAN_KEY } from "./plan.js";
import { getSettings, onSettingsChanged, updateSettings, type Settings } from "./settings.js";
import {
  addPattern,
  allowAnyTabPatch,
  allowlistRows,
  createPermissionWriter,
  generateToken,
  modePatch,
  parsePort,
  planView,
  PORT_INVALID_TEXT,
  removePattern,
  statusView,
  TOKEN_HELP_TEXT,
  tokenCommand,
  tokenError,
  type PermissionEdit,
  type PopupMessage,
  type StoredConnection,
} from "./popupModel.js";

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`popup: missing element #${id}`);
  return node as T;
}

const portInput = el<HTMLInputElement>("port");
const tokenInput = el<HTMLInputElement>("token");
const tokenErr = el<HTMLElement>("token-error");
const portErr = el<HTMLElement>("port-error");
const saveNote = el<HTMLElement>("save-note");

let saved: Pick<Settings, "port" | "token"> = { port: 0, token: "" };
let connection: StoredConnection | undefined;

function setText(id: string, text: string | undefined, hideWhenEmpty = false): void {
  const node = el(id);
  node.textContent = text ?? "-";
  if (hideWhenEmpty) node.hidden = !text;
}

function renderStatus(): void {
  const view = statusView(connection, saved.token !== "");
  el("dot").className = `dot ${view.dot}`;
  setText("state-text", view.text);
  setText("status-port", String(saved.port));
  setText("status-session", view.sessionLabel);
  setText("status-version", view.serverVersion);
  setText("status-error", view.lastError, true);
}

function showError(node: HTMLElement, text: string | undefined): void {
  node.textContent = text ?? "";
  node.hidden = !text;
}

type Permissions = Pick<Settings, "allowlistMode" | "allowlist" | "allowAnyTab">;

const domainInput = el<HTMLInputElement>("domain-input");
const domainErr = el<HTMLElement>("domain-error");
let permissions: Permissions = { allowlistMode: "allowlist", allowlist: [], allowAnyTab: false };

function renderPermissions(): void {
  el<HTMLInputElement>("mode-all").checked = permissions.allowlistMode === "all";
  el<HTMLInputElement>("mode-allowlist").checked = permissions.allowlistMode === "allowlist";
  el<HTMLInputElement>("allow-any-tab").checked = permissions.allowAnyTab;
  el("allowlist-section").hidden = permissions.allowlistMode !== "allowlist";
  const list = el("domain-list");
  list.replaceChildren();
  for (const row of allowlistRows(permissions.allowlist)) {
    const item = document.createElement("li");
    const text = document.createElement("span");
    text.className = "domain";
    text.textContent = row.pattern;
    const scope = document.createElement("span");
    scope.className = "scope";
    scope.textContent = row.scope;
    text.append(scope);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${row.pattern}`);
    remove.addEventListener("click", () => {
      void savePermissions((current) => ({
        patch: { allowlist: removePattern(current.allowlist, row.pattern) },
      }));
    });
    item.append(text, remove);
    list.append(item);
  }
  // The plan domains depend on the allowlist.
  renderPlan();
}

const planErr = el<HTMLElement>("plan-error");
/** The value of `storage.session` key `plan`. */
let storedPlan: unknown;

function domainItem(pattern: string, note: string, noteClass: string): HTMLLIElement {
  const item = document.createElement("li");
  const text = document.createElement("span");
  text.className = "domain";
  text.textContent = pattern;
  const detail = document.createElement("span");
  detail.className = noteClass;
  detail.textContent = note;
  text.append(detail);
  item.append(text);
  return item;
}

/** Approve adds the pattern through the same validation as the add-domain input (D-032). */
function approve(pattern: string): void {
  void savePermissions((current) => {
    const result = addPattern(current.allowlist, pattern);
    return result.ok ? { patch: { allowlist: result.allowlist } } : { reason: result.reason };
  }).then((reason) => showError(planErr, reason && `${pattern}: ${reason}`));
}

function renderPlan(): void {
  const view = planView(storedPlan, permissions);
  el("plan").hidden = view === undefined;
  const title = el("plan-title");
  title.textContent = view?.title ?? "";
  title.hidden = !view?.title;
  const steps = el("plan-steps");
  steps.replaceChildren();
  const blocked = el("plan-blocked");
  blocked.replaceChildren();
  const rejected = el("plan-rejected");
  rejected.replaceChildren();
  for (const step of view?.steps ?? []) {
    const item = document.createElement("li");
    item.className = step.status;
    const status = document.createElement("span");
    status.className = "step-status";
    status.textContent = step.label;
    const text = document.createElement("span");
    text.className = "step-text";
    text.textContent = step.description;
    item.append(status, text);
    steps.append(item);
  }
  for (const row of view?.blocked ?? []) {
    const item = domainItem(row.pattern, row.scope, "scope");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Approve";
    button.setAttribute("aria-label", `Approve ${row.pattern}`);
    button.addEventListener("click", () => approve(row.pattern));
    item.append(button);
    blocked.append(item);
  }
  for (const row of view?.rejected ?? []) {
    rejected.append(domainItem(row.pattern, `Rejected: ${row.reason}`, "reason"));
  }
  el("plan-blocked-section").hidden = blocked.childElementCount === 0;
  el("plan-rejected-section").hidden = rejected.childElementCount === 0;
}

const writePermissions = createPermissionWriter({ getSettings, updateSettings });

/** Write one edit, serialized with the others. Returns the reason when the edit is refused. */
async function savePermissions(edit: PermissionEdit): Promise<string | undefined> {
  const result = await writePermissions(edit);
  if (!result.ok) return result.reason;
  permissions = {
    allowlistMode: result.settings.allowlistMode,
    allowlist: result.settings.allowlist,
    allowAnyTab: result.settings.allowAnyTab,
  };
  renderPermissions();
  return undefined;
}

function addDomain(): void {
  const input = domainInput.value;
  void savePermissions((current) => {
    const result = addPattern(current.allowlist, input);
    return result.ok ? { patch: { allowlist: result.allowlist } } : { reason: result.reason };
  }).then((reason) => {
    showError(domainErr, reason);
    if (reason === undefined && domainInput.value === input) domainInput.value = "";
  });
}

function validate(): { port: number; token: string } | undefined {
  const port = parsePort(portInput.value);
  const token = tokenInput.value.trim();
  const tErr = tokenError(token);
  showError(portErr, port === undefined ? PORT_INVALID_TEXT : undefined);
  showError(tokenErr, tErr);
  return port !== undefined && !tErr ? { port, token } : undefined;
}

function send(message: PopupMessage): void {
  chrome.runtime.sendMessage(message).catch(() => {
    // The worker is starting or has no listener. Ignore.
  });
}

async function save(): Promise<void> {
  const next = validate();
  if (!next) return;
  const changed = next.port !== saved.port || next.token !== saved.token;
  await updateSettings(next);
  saved = next;
  // A changed port or token makes the worker reconnect through chrome.storage.onChanged.
  if (!changed) send({ type: "popup-reconnect" });
  saveNote.textContent = "Saved. Reconnecting.";
  saveNote.hidden = false;
  renderStatus();
}

function generate(): void {
  const token = generateToken();
  tokenInput.value = token;
  tokenInput.type = "text";
  el("show").textContent = "Hide";
  el("command").textContent = tokenCommand(token);
  el("generated").hidden = false;
  validate();
}

async function init(): Promise<void> {
  setText("help-text", TOKEN_HELP_TEXT);
  const settings = await getSettings();
  saved = { port: settings.port, token: settings.token };
  portInput.value = String(settings.port);
  tokenInput.value = settings.token;
  permissions = {
    allowlistMode: settings.allowlistMode,
    allowlist: settings.allowlist,
    allowAnyTab: settings.allowAnyTab,
  };
  renderPermissions();
  const stored = await chrome.storage.session.get(["connection", PLAN_KEY]);
  connection = stored["connection"] as StoredConnection | undefined;
  storedPlan = stored[PLAN_KEY];
  renderStatus();
  renderPlan();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "session") return;
    const change = changes["connection"];
    if (change) {
      connection = change.newValue as StoredConnection | undefined;
      renderStatus();
    }
    const planChange = changes[PLAN_KEY];
    if (planChange) {
      storedPlan = planChange.newValue;
      showError(planErr, undefined);
      renderPlan();
    }
  });
  onSettingsChanged(({ newValue }) => {
    saved = { port: newValue.port, token: newValue.token };
    permissions = {
      allowlistMode: newValue.allowlistMode,
      allowlist: newValue.allowlist,
      allowAnyTab: newValue.allowAnyTab,
    };
    renderPermissions();
    renderStatus();
  });

  for (const id of ["mode-all", "mode-allowlist"]) {
    el<HTMLInputElement>(id).addEventListener("change", (ev) => {
      const input = ev.target as HTMLInputElement;
      const mode = input.value as "all" | "allowlist";
      if (input.checked) void savePermissions(() => ({ patch: modePatch(mode) }));
    });
  }
  el<HTMLInputElement>("allow-any-tab").addEventListener("change", (ev) => {
    const checked = (ev.target as HTMLInputElement).checked;
    void savePermissions(() => ({ patch: allowAnyTabPatch(checked) }));
  });
  el("domain-add").addEventListener("click", addDomain);
  domainInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") addDomain();
  });
  domainInput.addEventListener("input", () => showError(domainErr, undefined));

  el("show").addEventListener("click", () => {
    const hidden = tokenInput.type === "password";
    tokenInput.type = hidden ? "text" : "password";
    el("show").textContent = hidden ? "Hide" : "Show";
  });
  el("save").addEventListener("click", () => void save());
  el("generate").addEventListener("click", generate);
  tokenInput.addEventListener("input", () =>
    showError(tokenErr, tokenError(tokenInput.value.trim())),
  );
  el("options-link").addEventListener("click", (ev) => {
    ev.preventDefault();
    void chrome.runtime.openOptionsPage();
  });

  send({ type: "popup-open" });
}

void init();
