// The approval prompt of TSD-04 section 6.4. The page shows the query values with `textContent` only.
import { effectiveScope, validatePattern } from "@local-chrome-mcp/shared";

type Answer = "allowOnce" | "allowAlways" | "deny";

/** The value of `storage.session` key `approvals` (TSD-04 section 6.4). */
interface StoredApprovals {
  denied?: string[];
}

function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`blocked: missing element #${id}`);
  return node;
}

const query = new URL(location.href).searchParams;
const host = query.get("host") ?? "";
const url = query.get("url") ?? "";
const validation = validatePattern(host);

el("host").textContent = host === "" ? "(unknown host)" : host;
el("url").textContent = url === "" ? "(unknown URL)" : url;
if (validation.ok) {
  el("scope").textContent = effectiveScope(host);
} else {
  el("scope-label").hidden = true;
  el("scope").hidden = true;
  el("reason").textContent = `Allow Always is not available: ${validation.reason}`;
  el("reason").hidden = false;
}

const buttons: { answer: Answer; label: string }[] = [
  { answer: "allowOnce", label: "Allow Once" },
  { answer: "allowAlways", label: "Allow Always" },
  { answer: "deny", label: "Deny" },
];

// The page sets no focus: a key press that the user meant for another page must not answer.
function render(approvals: StoredApprovals | undefined): void {
  const denied = approvals?.denied?.includes(host.toLowerCase()) ?? false;
  el("denied").hidden = !denied;
  el("reason").hidden = denied || validation.ok;
  const actions = el("actions");
  actions.replaceChildren();
  if (denied) return;
  for (const { answer, label } of buttons) {
    if (answer === "allowAlways" && !validation.ok) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      void chrome.runtime.sendMessage({ type: "approval.answer", answer });
    });
    actions.append(button);
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  const change = changes["approvals"];
  if (area === "session" && change) render(change.newValue as StoredApprovals | undefined);
});
const stored = await chrome.storage.session.get("approvals");
render(stored["approvals"] as StoredApprovals | undefined);
