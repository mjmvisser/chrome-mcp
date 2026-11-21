import { describe, expect, it } from "vitest";
import { compilePatternRegex, matchesPattern } from "../src/index.js";

const PATTERNS = {
  "plain host": "allowed.com",
  "wildcard host": "*.allowed.com",
  "host:port": "allowed.com:8080",
  "host:80": "allowed.com:80",
  "host:443": "allowed.com:443",
  IPv4: "10.0.0.7",
  "IPv4:port": "10.0.0.7:3000",
  localhost: "localhost",
  "localhost:port": "localhost:3000",
  "wildcard:port": "*.allowed.com:8080",
} as const;

const SCHEMES = ["http", "https", "HTTP"];
const HOSTS = [
  "allowed.com",
  "ALLOWED.com",
  "Sub.Allowed.Com",
  "a.b.allowed.com",
  "notallowed.com",
  "allowed.com.evil.test",
  "evil.test",
  "xallowed.com",
  "a*b.allowed.com",
  "a_b.allowed.com",
  "a!b.allowed.com",
  "a~b.allowed.com",
  "allowed.comx",
  "allowed.com.",
  "10.0.0.7",
  "110.0.0.7",
  "10.0.0.77",
  "localhost",
  "a.localhost",
  "localhost.evil.test",
  "notlocalhost",
];
const PORTS = ["", ":80", ":443", ":8080", ":3000", ":0080", ":65535", ":"];
const USERINFOS = [
  "",
  "user@",
  "user:pw@",
  "allowed.com@",
  "localhost@",
  "a@b@",
  "10.0.0.7@",
  "evil.test:80@",
];
const TAILS = [
  "",
  "/",
  "/path",
  "/path?x=1",
  "?q=allowed.com",
  "#allowed.com",
  "/allowed.com",
  "/a@allowed.com",
  "?u=http://allowed.com/",
  "\\path",
];

/** Mix of every dimension, 200 or more URLs for each pattern. */
function urlsFor(): string[] {
  const urls: string[] = [];
  for (const scheme of SCHEMES)
    for (const host of HOSTS)
      for (const port of PORTS)
        for (const userinfo of USERINFOS) {
          const tail = TAILS[urls.length % TAILS.length] as string;
          urls.push(`${scheme}://${userinfo}${host}${port}${tail}`);
        }
  return urls;
}

describe("allowlist regex compiler", () => {
  const urls = urlsFor();

  for (const [type, pattern] of Object.entries(PATTERNS)) {
    it(`EX-9: the regex and the matcher agree for ${type} (${pattern})`, () => {
      const source = compilePatternRegex(pattern);
      expect(source).not.toBeNull();
      const regex = new RegExp(source as string, "i");
      expect(urls.length).toBeGreaterThanOrEqual(200);
      let matched = 0;
      for (const url of urls) {
        let expected: boolean;
        try {
          expected = matchesPattern(pattern, url);
        } catch {
          continue;
        }
        if (expected) matched++;
        expect(regex.test(url), `${pattern} vs ${url}`).toBe(expected);
        let href: string | undefined;
        try {
          href = new URL(url).href;
        } catch {
          href = undefined;
        }
        if (href !== undefined)
          expect(regex.test(href), `${pattern} vs href ${href}`).toBe(expected);
      }
      expect(matched).toBeGreaterThan(0);
    });
  }

  it("EX-9: the regex rejects the host in userinfo, path, query, and fragment", () => {
    const regex = new RegExp(compilePatternRegex("allowed.com") as string, "i");
    expect(regex.test("http://allowed.com@evil.test/")).toBe(false);
    expect(regex.test("https://evil.test/allowed.com")).toBe(false);
    expect(regex.test("https://evil.test/?h=allowed.com")).toBe(false);
    expect(regex.test("https://evil.test/#allowed.com")).toBe(false);
    expect(regex.test("https://notallowed.com/")).toBe(false);
    expect(regex.test("https://evil.test@allowed.com/")).toBe(true);
  });

  it("EX-9: the regex is under 2 KB and uses no lookaround or backreference", () => {
    for (const pattern of Object.values(PATTERNS)) {
      const source = compilePatternRegex(pattern) as string;
      expect(source.length).toBeLessThan(2048);
      expect(source).not.toMatch(/\(\?[=!<]/);
      expect(source).not.toMatch(/\\[1-9]/);
    }
  });

  it("EX-9: an invalid pattern gives null", () => {
    expect(compilePatternRegex("http://x.com")).toBeNull();
    expect(compilePatternRegex("")).toBeNull();
  });
});
