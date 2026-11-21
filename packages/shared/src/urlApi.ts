/**
 * The part of the WHATWG `URL` class that `allowlist.ts` and `url.ts` use.
 * This package compiles without the DOM or Node type libraries. The runtime
 * (Chrome or Node) provides the global class.
 */
export interface ParsedUrl {
  href: string;
  protocol: string;
  hostname: string;
  port: string;
}

declare const URL: new (input: string, base?: string) => ParsedUrl;

/** Parse `input` as an absolute URL. Returns null when it is not valid. */
export function parseUrl(input: string): ParsedUrl | null {
  try {
    return new URL(input);
  } catch {
    return null;
  }
}

const BASES = { http: "http://localhost/", https: "https://localhost/" };

/**
 * Parse `host[:port][/path]` (no scheme) with the given scheme.
 * The text resolves as a network-path reference against a localhost base.
 */
export function parseHostUrl(scheme: "http" | "https", rest: string): ParsedUrl | null {
  try {
    return new URL(`//${rest}`, BASES[scheme]);
  } catch {
    return null;
  }
}
