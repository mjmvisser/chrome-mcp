import { describe, expect, it } from "vitest";
import { isTimedMethod, methodTimeoutMs } from "../src/index.js";

describe("D-051: default method timeouts (TSD-01 section 5.2)", () => {
  it("has the fixed values of the table", () => {
    expect(methodTimeoutMs("tabs.context")).toBe(10_000);
    expect(methodTimeoutMs("tabs.create")).toBe(10_000);
    expect(methodTimeoutMs("tabs.close")).toBe(5000);
    expect(methodTimeoutMs("window.resize")).toBe(5000);
    expect(methodTimeoutMs("page.upload")).toBe(20_000);
    expect(methodTimeoutMs("network.read")).toBe(20_000);
  });

  it("adds 2 s to timeoutMs for tabs.navigate and js.evaluate", () => {
    expect(methodTimeoutMs("tabs.navigate", { timeoutMs: 30_000 })).toBe(32_000);
    expect(methodTimeoutMs("js.evaluate", { timeoutMs: 1000 })).toBe(3000);
    expect(() => methodTimeoutMs("tabs.navigate")).toThrow("needs timeoutMs");
  });

  it("knows which methods have a timeout", () => {
    expect(isTimedMethod("tabs.navigate")).toBe(true);
    expect(isTimedMethod("constructor")).toBe(false);
    expect(isTimedMethod("nope")).toBe(false);
  });
});
