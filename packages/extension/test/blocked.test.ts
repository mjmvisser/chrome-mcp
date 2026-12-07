// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// AP-14: the approval prompt page of TSD-04 section 6.4.
const html = readFileSync(resolve(import.meta.dirname, "../static/blocked.html"), "utf8");
const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? "";

type ChangeListener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;

let listeners: ChangeListener[];
let sendMessage: ReturnType<typeof vi.fn>;

async function open(host: string, url: string, approvals?: unknown): Promise<void> {
  listeners = [];
  sendMessage = vi.fn(() => Promise.resolve());
  vi.stubGlobal("chrome", {
    runtime: { sendMessage },
    storage: {
      session: { get: vi.fn(() => Promise.resolve(approvals ? { approvals } : {})) },
      onChanged: { addListener: (fn: ChangeListener) => listeners.push(fn) },
    },
  });
  const query = `host=${encodeURIComponent(host)}&url=${encodeURIComponent(url)}`;
  // happy-dom adds `happyDOM` to the window. The DOM types do not declare it.
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    `chrome-extension://abc/blocked.html?${query}`,
  );
  document.body.innerHTML = body.replace(/<script[\s\S]*?<\/script>/, "");
  vi.resetModules();
  await import("../src/blocked.js");
}

function buttons(): HTMLButtonElement[] {
  return [...document.querySelectorAll("button")];
}

function text(id: string): string {
  return document.getElementById(id)?.textContent ?? "";
}

function change(approvals: unknown): void {
  for (const fn of listeners) fn({ approvals: { newValue: approvals } }, "session");
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("blocked.html (AP-14)", () => {
  it("shows the host, the full URL, and the scope of Allow Always", async () => {
    const url = "http://shop.example.com:8080/a/b?q=1#top";
    await open("shop.example.com", url);
    expect(text("host")).toBe("shop.example.com");
    expect(text("url")).toBe(url);
    expect(text("scope")).toBe("shop.example.com and all subdomains");
    expect(document.getElementById("reason")?.hidden).toBe(true);
  });

  it("shows Allow Once, Allow Always, and Deny in this order", async () => {
    await open("example.com", "http://example.com/");
    expect(buttons().map((b) => b.textContent)).toEqual(["Allow Once", "Allow Always", "Deny"]);
    for (const b of buttons()) expect(b.type).toBe("button");
  });

  it("gives no element the focus after load", async () => {
    await open("example.com", "http://example.com/");
    expect(document.activeElement).toBe(document.body);
    expect(document.querySelector("[autofocus]")).toBeNull();
  });

  it.each([
    ["Allow Once", "allowOnce"],
    ["Allow Always", "allowAlways"],
    ["Deny", "deny"],
  ])("%s sends the answer %s and works from the keyboard", async (label, answer) => {
    await open("example.com", "http://example.com/");
    const button = buttons().find((b) => b.textContent === label) as HTMLButtonElement;
    // A browser fires `click` on a native button for Enter and Space. happy-dom does not
    // simulate this, so the test checks that the button is native, enabled, and in the tab order.
    expect(button).toBeInstanceOf(HTMLButtonElement);
    expect(button.tabIndex).toBe(0);
    expect(button.disabled).toBe(false);
    button.focus();
    expect(document.activeElement).toBe(button);
    button.click();
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ type: "approval.answer", answer });
  });

  it('shows "Denied" and no buttons for a denied host', async () => {
    await open("example.com", "http://example.com/", {
      sessionId: "s",
      allowOnce: [],
      denied: ["example.com"],
    });
    expect(document.getElementById("denied")?.hidden).toBe(false);
    expect(text("denied")).toBe("Denied");
    expect(buttons()).toHaveLength(0);
  });

  it('shows "Denied" after a storage change, and the buttons again when the lists clear', async () => {
    await open("example.com", "http://example.com/");
    expect(document.getElementById("denied")?.hidden).toBe(true);
    change({ sessionId: "s", allowOnce: [], denied: ["example.com"] });
    expect(document.getElementById("denied")?.hidden).toBe(false);
    expect(buttons()).toHaveLength(0);
    change({ sessionId: "t", allowOnce: [], denied: [] });
    expect(document.getElementById("denied")?.hidden).toBe(true);
    expect(buttons()).toHaveLength(3);
  });

  it("ignores a change of another key or another storage area", async () => {
    await open("example.com", "http://example.com/");
    for (const fn of listeners) {
      fn({ approvals: { newValue: { denied: ["example.com"] } } }, "local");
      fn({ connection: { newValue: {} } }, "session");
    }
    expect(buttons()).toHaveLength(3);
  });

  it("shows the reason and no Allow Always button for a host that fails validation", async () => {
    await open("co.uk", "http://co.uk/");
    expect(buttons().map((b) => b.textContent)).toEqual(["Allow Once", "Deny"]);
    const reason = document.getElementById("reason");
    expect(reason?.hidden).toBe(false);
    expect(reason?.textContent).toContain("public suffix");
    expect(document.getElementById("scope")?.hidden).toBe(true);
  });

  it("shows a URL with HTML characters as text", async () => {
    const url = 'http://example.com/<img src=x onerror="alert(1)">&amp;';
    await open("example.com", url);
    expect(text("url")).toBe(url);
    expect(document.querySelector("img")).toBeNull();
  });
});
