import { beforeAll, describe, expect, it, vi } from "vitest";

interface Registration {
  debugger?: string;
  gated: boolean;
  skipUrlChecks?: boolean;
}

const registrations = new Map<string, Registration>();

vi.mock("../src/router.js", () => ({
  registerMethod: (name: string, def: Registration) => {
    registrations.set(name, def);
  },
  route: vi.fn(),
  cancelRequest: vi.fn(),
}));

/** A chrome stub where each property is an object and each call returns a promise. */
function deepStub(): unknown {
  const fn = (): Promise<object> => Promise.resolve({});
  return new Proxy(fn, {
    get: (_target, prop) => (prop === "then" ? undefined : deepStub()),
    apply: () => Promise.resolve({}),
  });
}

describe("EX-30: background router registrations", () => {
  beforeAll(async () => {
    vi.stubGlobal("chrome", deepStub());
    await import("../src/background.js");
  });

  it("registers upload.path with the default debugger attach (an attach refusal gives DEBUGGER_BLOCKED)", () => {
    const def = registrations.get("upload.path");
    expect(def).toBeDefined();
    expect(def?.gated).toBe(true);
    expect(def?.debugger).toBeUndefined();
  });

  it("registers page.upload with ifPossible (D-094)", () => {
    const def = registrations.get("page.upload");
    expect(def).toBeDefined();
    expect(def?.gated).toBe(true);
    expect(def?.debugger).toBe("ifPossible");
  });

  it("registers tabs.close as gated, with no URL checks and no debugger (D-159)", () => {
    const def = registrations.get("tabs.close");
    expect(def).toBeDefined();
    expect(def?.gated).toBe(true);
    expect(def?.skipUrlChecks).toBe(true);
    expect(def?.debugger).toBe("none");
  });
});
