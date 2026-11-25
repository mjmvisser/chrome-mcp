import { describe, expect, it } from "vitest";
import {
  allowlistCovers,
  effectiveScope,
  matchesAllowlist,
  matchesPattern,
  parsePattern,
  patternCovers,
  validatePattern,
} from "../src/index.js";

describe("allowlist matcher", () => {
  it("EX-1: example.com matches the host, subdomains, any scheme and port", () => {
    expect(matchesPattern("example.com", "https://example.com/")).toBe(true);
    expect(matchesPattern("example.com", "http://example.com:8080/x")).toBe(true);
    expect(matchesPattern("example.com", "https://a.b.example.com/")).toBe(true);
    expect(matchesPattern("example.com", "https://badexample.com/")).toBe(false);
    expect(matchesPattern("example.com", "https://example.com.evil.com/")).toBe(false);
  });

  it("EX-1: *.example.com matches subdomains only", () => {
    expect(matchesPattern("*.example.com", "https://a.example.com/")).toBe(true);
    expect(matchesPattern("*.example.com", "https://a.b.example.com/")).toBe(true);
    expect(matchesPattern("*.example.com", "https://example.com/")).toBe(false);
  });

  it("EX-1: localhost:3000 matches that host and port only", () => {
    expect(matchesPattern("localhost:3000", "http://localhost:3000/")).toBe(true);
    expect(matchesPattern("localhost:3000", "http://localhost:3001/")).toBe(false);
    expect(matchesPattern("localhost:3000", "http://localhost/")).toBe(false);
    expect(matchesPattern("localhost:3000", "http://a.localhost:3000/")).toBe(false);
  });

  it("EX-1: *.example.com:3000 matches subdomains on that port only", () => {
    expect(matchesPattern("*.example.com:3000", "http://a.example.com:3000/")).toBe(true);
    expect(matchesPattern("*.example.com:3000", "http://a.example.com:3001/")).toBe(false);
    expect(matchesPattern("*.example.com:3000", "http://example.com:3000/")).toBe(false);
    expect(matchesPattern("example.com:3000", "http://a.example.com:3000/")).toBe(false);
  });

  it("EX-1: 127.0.0.1 matches that IP on any port", () => {
    expect(matchesPattern("127.0.0.1", "http://127.0.0.1:9/")).toBe(true);
    expect(matchesPattern("127.0.0.1", "http://127.0.0.2/")).toBe(false);
    expect(matchesPattern("127.0.0.1", "http://localhost/")).toBe(false);
  });

  it("EX-1: localhost also matches *.localhost", () => {
    expect(matchesPattern("localhost", "http://app.localhost:5173/")).toBe(true);
  });

  it("EX-1: compares after lowercase and IDNA conversion", () => {
    expect(matchesPattern("Example.COM", "https://EXAMPLE.com/")).toBe(true);
    expect(matchesPattern("bücher.example", "https://xn--bcher-kva.example/")).toBe(true);
    expect(matchesPattern("xn--bcher-kva.example", "https://bücher.example/")).toBe(true);
  });

  it("EX-1: a default port equals the explicit port", () => {
    expect(matchesPattern("example.com:443", "https://example.com/")).toBe(true);
    expect(matchesPattern("example.com:80", "http://example.com/")).toBe(true);
    expect(matchesPattern("example.com:443", "http://example.com/")).toBe(false);
  });

  it("EX-1: a URL without a host or with another scheme matches nothing", () => {
    expect(matchesPattern("example.com", "about:blank")).toBe(false);
    expect(matchesPattern("example.com", "data:text/html,example.com")).toBe(false);
    expect(matchesPattern("example.com", "not a url")).toBe(false);
  });

  it("matchesAllowlist is true when any pattern matches", () => {
    expect(matchesAllowlist(["a.com", "b.com"], "https://b.com/")).toBe(true);
    expect(matchesAllowlist([], "https://b.com/")).toBe(false);
  });
});

describe("pattern validation", () => {
  it("EX-19: rejects com, co.uk, github.io, foo", () => {
    for (const bad of ["com", "co.uk", "github.io", "foo", "*.com", "*.github.io", "uk"]) {
      const result = validatePattern(bad);
      expect(result.ok, bad).toBe(false);
      if (!result.ok) expect(result.reason.length).toBeGreaterThan(0);
    }
  });

  it("EX-19: accepts localhost, example.com, *.example.com, app.github.io, localhost:3000", () => {
    for (const good of [
      "localhost",
      "example.com",
      "*.example.com",
      "app.github.io",
      "localhost:3000",
      "127.0.0.1",
      "127.0.0.1:8080",
    ]) {
      expect(validatePattern(good).ok, good).toBe(true);
    }
  });

  it("rejects text outside the grammar", () => {
    for (const bad of [
      "",
      "https://example.com",
      "example.com/path",
      "ex*mple.com",
      "*.*.example.com",
      "[::1]",
      "example.com:0",
      "example.com:99999",
      "127.1",
      "1.2.3.4.5",
      "*.0x7f.1",
      "0x7f.0.0.1",
      "%31%32%37.0.0.1",
      "*.%31%32%37.0.0.1",
      "*.127.0.0.1",
      "exa mple.com",
      "-a.example.com",
    ]) {
      expect(validatePattern(bad).ok, bad).toBe(false);
    }
  });

  it("parsePattern decides isIp from the canonical host", () => {
    for (const bad of ["*.0x7f.1", "%31%32%37.0.0.1", "0x7f.1", "127.1", "0177.0.0.1"]) {
      expect(parsePattern(bad).ok, bad).toBe(false);
    }
    expect(parsePattern("127.0.0.1")).toMatchObject({ ok: true, pattern: { isIp: true } });
  });

  it("parsePattern lowercases the host", () => {
    expect(parsePattern("*.Example.COM:81")).toEqual({
      ok: true,
      pattern: { wildcard: true, host: "example.com", isIp: false, port: 81 },
    });
  });
});

describe("effectiveScope", () => {
  it("describes each pattern type", () => {
    expect(effectiveScope("example.com")).toBe("example.com and all subdomains");
    expect(effectiveScope("*.example.com")).toBe("Subdomains of example.com only");
    expect(effectiveScope("localhost:3000")).toBe("localhost only, port 3000 only");
    expect(effectiveScope("*.example.com:3000")).toBe(
      "Subdomains of example.com only, port 3000 only",
    );
    expect(effectiveScope("localhost")).toBe("localhost and all subdomains");
    expect(effectiveScope("127.0.0.1")).toBe("127.0.0.1 only");
  });
});

describe("patternCovers", () => {
  const table: [allow: string, pattern: string, covered: boolean][] = [
    ["example.com", "example.com", true],
    ["example.com", "app.example.com", true],
    ["example.com", "*.example.com", true],
    ["example.com", "example.com:8080", true],
    ["example.com", "example.org", false],
    ["example.com", "badexample.com", false],
    ["*.example.com", "*.example.com", true],
    ["*.example.com", "app.example.com", true],
    ["*.example.com", "*.app.example.com", true],
    ["*.example.com", "example.com", false],
    ["localhost:3000", "localhost:3000", true],
    ["localhost:3000", "localhost", false],
    ["localhost:3000", "localhost:4000", false],
    ["localhost:3000", "app.localhost:3000", false],
    ["localhost:3000", "*.localhost:3000", false],
    ["localhost", "localhost:3000", true],
    ["localhost", "app.localhost", true],
    ["127.0.0.1", "127.0.0.1", true],
    ["127.0.0.1", "127.0.0.1:8080", true],
    ["127.0.0.1:80", "127.0.0.1", false],
    ["127.0.0.1", "127.0.0.2", false],
    ["127.0.0.1", "localhost", false],
    ["EXAMPLE.com", "App.Example.COM", true],
    ["a/b", "example.com", false],
    ["example.com", "a/b", false],
  ];
  for (const [allow, pattern, covered] of table) {
    it(`${allow} ${covered ? "covers" : "does not cover"} ${pattern}`, () => {
      expect(patternCovers(allow, pattern)).toBe(covered);
    });
  }

  it("agrees with the matcher: a covered pattern matches no URL that the allow pattern misses", () => {
    const hosts = [
      "example.com",
      "app.example.com",
      "x.app.example.com",
      "localhost",
      "a.localhost",
    ];
    const ports = ["", ":80", ":443", ":3000", ":8080"];
    const urls = hosts.flatMap((h) =>
      ports.flatMap((p) => [`http://${h}${p}/`, `https://${h}${p}/`]),
    );
    for (const [allow, pattern, covered] of table) {
      if (!covered) continue;
      for (const url of urls) {
        if (matchesPattern(pattern, url))
          expect(matchesPattern(allow, url), `${allow} ${url}`).toBe(true);
      }
    }
  });

  it("allowlistCovers checks each pattern", () => {
    expect(allowlistCovers(["localhost", "127.0.0.1"], "localhost:5173")).toBe(true);
    expect(allowlistCovers(["localhost", "127.0.0.1"], "blocked.test")).toBe(false);
    expect(allowlistCovers([], "localhost")).toBe(false);
  });
});
