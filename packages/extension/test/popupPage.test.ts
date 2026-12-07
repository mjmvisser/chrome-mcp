// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// TSD-04 section 11: the checkbox "Bring Chrome to the front for an approval" (D-154).
const html = readFileSync(resolve(import.meta.dirname, "../static/popup.html"), "utf8");
const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? "";

type ChangeListener = (
  changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
  area: string,
) => void;

let local: Record<string, unknown>;
let listeners: ChangeListener[];

async function open(stored?: object): Promise<HTMLInputElement> {
  local = stored ? { settings: stored } : {};
  listeners = [];
  vi.stubGlobal("chrome", {
    runtime: { id: "abc", sendMessage: vi.fn(() => Promise.resolve()) },
    storage: {
      local: {
        get: vi.fn((key: string) => Promise.resolve(key in local ? { [key]: local[key] } : {})),
        set: vi.fn((items: Record<string, unknown>) => {
          const old = local["settings"];
          Object.assign(local, items);
          for (const fn of listeners)
            fn({ settings: { oldValue: old, newValue: local["settings"] } }, "local");
          return Promise.resolve();
        }),
      },
      session: { get: vi.fn(() => Promise.resolve({})) },
      onChanged: {
        addListener: (fn: ChangeListener) => listeners.push(fn),
        removeListener: vi.fn(),
      },
    },
  });
  document.body.innerHTML = body.replace(/<script[\s\S]*?<\/script>/, "");
  vi.resetModules();
  await import("../src/popup.js");
  const box = document.getElementById("focus-on-approval") as HTMLInputElement;
  await vi.waitFor(() => expect(listeners.length).toBeGreaterThan(0));
  return box;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("popup: focusOnApproval checkbox (TSD-04 section 11)", () => {
  it("is a checkbox in the Permissions section with the TSD label", async () => {
    const box = await open();
    expect(box.type).toBe("checkbox");
    expect(box.closest("section")?.id).toBe("permissions");
    expect(box.closest("label")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Bring Chrome to the front for an approval",
    );
  });

  it("is checked by default", async () => {
    expect((await open()).checked).toBe(true);
  });

  it("shows a stored false, and a change writes the setting", async () => {
    const box = await open({ focusOnApproval: false });
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    await vi.waitFor(() =>
      expect(local["settings"]).toMatchObject({ focusOnApproval: true, port: 18765 }),
    );
    box.checked = false;
    box.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(local["settings"]).toMatchObject({ focusOnApproval: false }));
  });

  it("follows a change from another page", async () => {
    const box = await open();
    for (const fn of listeners) {
      fn({ settings: { newValue: { focusOnApproval: false } } }, "local");
    }
    expect(box.checked).toBe(false);
  });
});
