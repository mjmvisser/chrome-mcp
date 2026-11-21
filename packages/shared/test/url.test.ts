import { describe, expect, it } from "vitest";
import { normalizeUrl, TabsCreateParamsSchema, toolDefinitions } from "../src/index.js";

function url(input: string): string | undefined {
  const r = normalizeUrl(input);
  return r.ok ? r.url : undefined;
}

describe("normalizeUrl", () => {
  it("adds https:// when there is no scheme", () => {
    expect(url("example.com")).toBe("https://example.com/");
    expect(url("example.com/a?b=1#c")).toBe("https://example.com/a?b=1#c");
    expect(url("example.com:8443/x")).toBe("https://example.com:8443/x");
    expect(url("  example.com  ")).toBe("https://example.com/");
  });

  it("adds http:// for localhost, 127.0.0.1, and *.localhost, with or without port and path", () => {
    expect(url("localhost")).toBe("http://localhost/");
    expect(url("localhost:3000")).toBe("http://localhost:3000/");
    expect(url("localhost:3000/app?x=1")).toBe("http://localhost:3000/app?x=1");
    expect(url("127.0.0.1")).toBe("http://127.0.0.1/");
    expect(url("127.0.0.1:8080/p")).toBe("http://127.0.0.1:8080/p");
    expect(url("app.localhost:5173")).toBe("http://app.localhost:5173/");
    expect(url("localhost/path")).toBe("http://localhost/path");
  });

  it("keeps an explicit scheme", () => {
    expect(url("http://example.com")).toBe("http://example.com/");
    expect(url("https://localhost:3000/")).toBe("https://localhost:3000/");
    expect(url("HTTPS://Example.com/")).toBe("https://example.com/");
  });

  it("passes about:blank and file URLs", () => {
    expect(url("about:blank")).toBe("about:blank");
    expect(url("ABOUT:BLANK")).toBe("about:blank");
    expect(url("file:///tmp/a.html")).toBe("file:///tmp/a.html");
  });

  it("rejects other schemes with a message", () => {
    for (const bad of [
      "javascript:1",
      "javascript:alert(1)",
      "data:text/html,x",
      "blob:https://example.com/id",
      "chrome://settings",
      "chrome-extension://abc/page.html",
      "view-source:https://example.com",
      "ftp://example.com/",
      "about:srcdoc",
      "about:config",
    ]) {
      const r = normalizeUrl(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.message).toContain("scheme");
    }
  });

  it("rejects an empty or invalid URL", () => {
    expect(normalizeUrl("").ok).toBe(false);
    expect(normalizeUrl("   ").ok).toBe(false);
    expect(normalizeUrl("exa mple.com").ok).toBe(false);
  });
});

describe("url schema rules (D-045)", () => {
  it("rejects an empty url for navigate", () => {
    expect(toolDefinitions.navigate.inputSchema.safeParse({ tabId: 1, url: "" }).success).toBe(
      false,
    );
  });

  it("rejects an empty url for tabs_create_mcp and the tabs.create method", () => {
    expect(toolDefinitions.tabs_create_mcp.inputSchema.safeParse({ url: "" }).success).toBe(false);
    expect(TabsCreateParamsSchema.safeParse({ url: "" }).success).toBe(false);
  });

  it("defaults an omitted url to about:blank", () => {
    expect(toolDefinitions.tabs_create_mcp.inputSchema.parse({})).toMatchObject({
      url: "about:blank",
    });
  });
});
