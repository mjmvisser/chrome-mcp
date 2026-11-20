import { getSettings, onSettingsChanged, updateSettings, type Settings } from "./settings.js";
import {
  generateToken,
  parsePort,
  PORT_INVALID_TEXT,
  statusView,
  TOKEN_HELP_TEXT,
  tokenCommand,
  tokenError,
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
  const stored = await chrome.storage.session.get("connection");
  connection = stored["connection"] as StoredConnection | undefined;
  renderStatus();

  chrome.storage.onChanged.addListener((changes, area) => {
    const change = changes["connection"];
    if (area !== "session" || !change) return;
    connection = change.newValue as StoredConnection | undefined;
    renderStatus();
  });
  onSettingsChanged(({ newValue }) => {
    saved = { port: newValue.port, token: newValue.token };
    renderStatus();
  });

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
