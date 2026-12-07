import { parseHostUrl, parseUrl } from "./urlApi.js";

/** Multi-label suffixes that a pattern must not equal (D-032): country second levels and shared hosts. */
const MULTI_LABEL_SUFFIXES =
  "co.uk org.uk me.uk ltd.uk plc.uk ac.uk gov.uk net.uk sch.uk com.au net.au org.au edu.au gov.au " +
  "co.nz org.nz net.nz co.jp or.jp ne.jp ac.jp co.kr or.kr co.in net.in org.in com.br net.br org.br " +
  "com.cn net.cn org.cn com.mx com.ar com.tr com.tw com.hk com.sg co.za co.il co.id com.ua com.pl " +
  "github.io gitlab.io vercel.app netlify.app pages.dev workers.dev herokuapp.com azurewebsites.net " +
  "cloudfront.net appspot.com web.app firebaseapp.com onrender.com fly.dev surge.sh glitch.me repl.co " +
  "blogspot.com wordpress.com amazonaws.com s3.amazonaws.com ngrok.io ngrok-free.app trycloudflare.com " +
  "myshopify.com wixsite.com weebly.com";

/** Generic top-level domains. A single label fails anyway; the entries keep the list complete. */
const GENERIC_TLDS =
  "com net org edu gov mil int info biz name pro io dev app ai co xyz online site tech cloud page " +
  "blog shop store top club live";

const COUNTRY_CODES =
  "ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz " +
  "ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr " +
  "ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it " +
  "je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly " +
  "ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om " +
  "pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw " +
  "sa sb sc sd se sg sh si sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz " +
  "ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw";

const PUBLIC_SUFFIXES: ReadonlySet<string> = new Set(
  `${MULTI_LABEL_SUFFIXES} ${GENERIC_TLDS} ${COUNTRY_CODES}`.split(" "),
);

/** TSD-04 section 6.3: the most patterns the network rules can hold. The popup refuses more. */
export const MAX_ALLOWLIST_PATTERNS = 900;

export interface AllowlistPattern {
  /** The pattern had a `*.` prefix: subdomains only. */
  wildcard: boolean;
  /** Lowercase ASCII host (IDNA applied) without the `*.` prefix. */
  host: string;
  isIp: boolean;
  /** `null` means any port. */
  port: number | null;
}

export type PatternResult = { ok: true; pattern: AllowlistPattern } | { ok: false; reason: string };

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** Parse the grammar `["*."] host [":" port]` of TSD-04 section 6.2. No public-suffix check. */
export function parsePattern(input: string): PatternResult {
  const text = input.trim();
  if (text === "") return { ok: false, reason: "The pattern is empty." };
  const match = /^(\*\.)?([^:/\s*?#@\\[\]]+)(?::(\d+))?$/.exec(text);
  if (!match) {
    return {
      ok: false,
      reason: "Use the form host, *.host, or host:port. No scheme, path, IPv6, or other wildcard.",
    };
  }
  const wildcard = match[1] !== undefined;
  const rawHost = match[2] as string;
  let port: number | null = null;
  if (match[3] !== undefined) {
    port = Number(match[3]);
    if (port < 1 || port > 65535) return { ok: false, reason: "The port must be 1-65535." };
  }
  const url = parseHostUrl("http", `${rawHost}/`);
  if (!url || url.hostname === "") {
    return { ok: false, reason: `"${rawHost}" is not a valid host.` };
  }
  const host = url.hostname;
  // `new URL` turns "127.1", "0x7f.1" and "%31%32%37.0.0.1" into "127.0.0.1". Decide from the
  // canonical host, and accept an IP only when the user wrote the canonical four octets.
  if (IPV4.test(host)) {
    if (rawHost !== host) return { ok: false, reason: "Write an IPv4 address as four octets." };
    if (wildcard) return { ok: false, reason: "A wildcard does not apply to an IP address." };
    return { ok: true, pattern: { wildcard, host, isIp: true, port } };
  }
  if (/^[\d.]+$/.test(rawHost)) {
    return { ok: false, reason: "Write an IPv4 address as four octets." };
  }
  if (host.length > 253 || !host.split(".").every((label) => LABEL.test(label))) {
    return { ok: false, reason: `"${rawHost}" is not a valid DNS name.` };
  }
  return { ok: true, pattern: { wildcard, host, isIp: false, port } };
}

/** Grammar plus the D-032 rules. On rejection, `reason` is the text for the popup. */
export function validatePattern(input: string): PatternResult {
  const parsed = parsePattern(input);
  if (!parsed.ok) return parsed;
  const { host, isIp } = parsed.pattern;
  if (isIp) return parsed;
  if (!host.includes(".") && host !== "localhost") {
    return { ok: false, reason: `"${host}" has one label. Use a full domain name.` };
  }
  if (PUBLIC_SUFFIXES.has(host)) {
    return {
      ok: false,
      reason: `"${host}" is a public suffix. It would allow every site under it.`,
    };
  }
  return parsed;
}

function defaultPort(protocol: string): number | null {
  if (protocol === "http:") return 80;
  if (protocol === "https:") return 443;
  return null;
}

/** TSD-04 section 6.2: does `url` match one pattern? An invalid pattern matches nothing. */
export function matchesPattern(patternText: string, url: string): boolean {
  const parsed = parsePattern(patternText);
  if (!parsed.ok) return false;
  const { wildcard, host: base, isIp, port } = parsed.pattern;
  const target = parseUrl(url);
  if (!target || target.hostname === "") return false;
  if (target.protocol !== "http:" && target.protocol !== "https:") return false;
  if (port !== null) {
    const actual = target.port === "" ? defaultPort(target.protocol) : Number(target.port);
    if (actual !== port) return false;
  }
  const host = target.hostname;
  if (isIp) return host === base;
  if (wildcard) return host.endsWith(`.${base}`);
  // A pattern with a port names one host (TSD-04 section 6.2). Only `*.` adds subdomains.
  if (port !== null) return host === base;
  return host === base || host.endsWith(`.${base}`);
}

const URL_END = "(?:[/\\\\?#]|$)";
const USERINFO = "(?:[^/\\\\?#]*@)?";
// The prefix excludes only URL delimiters and whitespace, so it accepts every host that
// `matchesPattern` accepts, such as "a*b.example.com". It cannot cross into userinfo or the path.
const SUBDOMAIN_PREFIX = "[^/\\\\?#@:\\s]*\\.";

/**
 * Compile a pattern into an RE2 `regexFilter` for `declarativeNetRequest` (TSD-04 section 6.3).
 * Match it case-insensitively against the full URL. It accepts the same http and https URLs as
 * `matchesPattern`. Returns null for an invalid pattern. The text has no lookaround and no
 * backreference, so RE2 accepts it.
 */
export function compilePatternRegex(patternText: string): string | null {
  const parsed = parsePattern(patternText);
  if (!parsed.ok) return null;
  const { wildcard, host, isIp, port } = parsed.pattern;
  const escaped = host.replace(/\./g, "\\.");
  // `matchesPattern` allows subdomains for a plain host without a port only.
  const hostPart =
    isIp || (!wildcard && port !== null)
      ? escaped
      : wildcard
        ? `${SUBDOMAIN_PREFIX}${escaped}`
        : `(?:${SUBDOMAIN_PREFIX})?${escaped}`;
  const head = (scheme: string): string => `${scheme}://${USERINFO}${hostPart}`;
  if (port === null) return `^${head("https?")}(?::[0-9]*)?${URL_END}`;
  const explicit = (scheme: string): string => `${head(scheme)}:0*${port}${URL_END}`;
  const implicit = (scheme: string): string => `${head(scheme)}(?::)?${URL_END}`;
  if (port === 80) return `^(?:${implicit("http")}|${explicit("http")}|${explicit("https")})`;
  if (port === 443) return `^(?:${implicit("https")}|${explicit("https")}|${explicit("http")})`;
  return `^${explicit("https?")}`;
}

/**
 * An RE2 `regexFilter` for one host only, any port, http and https. The network rules use it for
 * the Allow Once hosts (TSD-04 section 6.3, D-149). Match it case-insensitively.
 */
export function compileHostRegex(host: string): string {
  const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `^https?://${USERINFO}${escaped}(?::[0-9]*)?${URL_END}`;
}

/** True when any pattern in `allowlist` matches `url`. */
export function matchesAllowlist(allowlist: readonly string[], url: string): boolean {
  return allowlist.some((pattern) => matchesPattern(pattern, url));
}

/** Scope text for the popup, for example "example.com and all subdomains". */
export function effectiveScope(patternText: string): string {
  const parsed = parsePattern(patternText);
  if (!parsed.ok) return "Not a valid pattern";
  const { wildcard, host, isIp, port } = parsed.pattern;
  const portText = port === null ? "" : `, port ${port} only`;
  if (isIp) return `${host} only${portText}`;
  if (wildcard) return `Subdomains of ${host} only${portText}`;
  if (port !== null) return `${host} only${portText}`;
  return `${host} and all subdomains`;
}

/** True when `allowPattern` matches every URL that `patternText` matches. An invalid pattern gives false. */
export function patternCovers(allowPattern: string, patternText: string): boolean {
  const allow = parsePattern(allowPattern);
  const target = parsePattern(patternText);
  if (!allow.ok || !target.ok) return false;
  const a = allow.pattern;
  const p = target.pattern;
  // A pattern without a port matches every port.
  if (a.port !== null && a.port !== p.port) return false;
  if (a.isIp) return p.isIp && p.host === a.host;
  if (p.isIp) return false;
  const under = p.host.endsWith(`.${a.host}`);
  if (a.wildcard) return under || (p.wildcard && p.host === a.host);
  // A plain pattern with a port names one host (TSD-04 section 6.2).
  if (a.port !== null) return !p.wildcard && p.host === a.host;
  return under || p.host === a.host;
}

/** True when one pattern of `allowlist` covers `patternText` (`patternCovers`). */
export function allowlistCovers(allowlist: readonly string[], patternText: string): boolean {
  return allowlist.some((allowPattern) => patternCovers(allowPattern, patternText));
}
