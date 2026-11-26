// Privacy check, part 1 (B-094, D-136): list the URL literals in the built bundles. A URL that is
// not loopback, not of a non-network scheme, and not in `REVIEWED` fails. Run it with
// `npm run privacy:bundles` after `npm run build`. Procedure: docs/PLAN.md 5.2.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { isLoopbackHostname } from "./privacy-netlog.js";

const repoDir = fileURLToPath(new URL("..", import.meta.url));

/**
 * URL literals that are not request targets. A template expression is written with `${}`. Add an
 * entry only after you read the code that uses the string.
 */
const REVIEWED: readonly { url: string; reason: string }[] = [
  {
    url: "https://json-schema.org/draft/2020-12/schema",
    reason: "zod JSON Schema output: the `$schema` identifier. zod does not fetch it.",
  },
  {
    url: "http://json-schema.org/draft-07/schema#",
    reason: "zod JSON Schema output: the `$schema` identifier. zod does not fetch it.",
  },
  {
    url: "http://json-schema.org/draft-04/schema#",
    reason: "zod JSON Schema output: the `$schema` identifier. zod does not fetch it.",
  },
  {
    url: "http://[${}]",
    reason: "zod IPv6 check: `canParseURL` gives the string to the URL parser. No request.",
  },
];

/** Schemes with a network host. A URL of another scheme (`chrome://`, `chrome-extension://`) passes. */
const NETWORK_SCHEMES = new Set(["http", "https", "ws", "wss", "ftp", ""]);

export type UrlClass = "loopback" | "non-network scheme" | "reviewed" | "comment" | "unreviewed";

/** A URL with a scheme, or a protocol-relative URL at the start of a literal. */
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>\\]*/gi;

/** The host of a URL with `${}` for a template expression, or undefined if it is dynamic. */
export function urlHost(url: string): string | undefined {
  const authority = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]*)/i.exec(url)?.[1] ?? "";
  const hostPort = authority.replace(/^.*@/, "");
  const bracketed = /^\[([^\]]*)\]/.exec(hostPort);
  // A template expression in the port is valid: `ws://127.0.0.1:${port}/`.
  const host = bracketed ? (bracketed[1] as string) : hostPort.replace(/:(\d*|\$\{\})$/, "");
  return host.includes("${") ? undefined : host.toLowerCase();
}

/** The class of a URL found in a literal (or in an HTML, CSS, or JSON file). */
export function classifyUrl(url: string): UrlClass {
  if (REVIEWED.some((entry) => entry.url === url)) return "reviewed";
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase() ?? "";
  if (!NETWORK_SCHEMES.has(scheme)) return "non-network scheme";
  const host = urlHost(url);
  return host !== undefined && isLoopbackHostname(host) ? "loopback" : "unreviewed";
}

export interface Finding {
  url: string;
  line: number;
  class: UrlClass;
}

function urlsIn(text: string): string[] {
  const urls = [...text.matchAll(URL_PATTERN)].map((m) => m[0]);
  const relativeUrl = /^\/\/[a-z0-9-]+(\.[a-z0-9-]+)+[^\s"'`<>\\]*/i.exec(text);
  if (relativeUrl) urls.push(relativeUrl[0]);
  return urls;
}

/**
 * The URLs in a JavaScript file. URLs in string, template, and regular expression literals are
 * classified. A URL elsewhere in the text is in a comment, because a URL cannot be code.
 */
export function scanJs(text: string): Finding[] {
  const source = ts.createSourceFile(
    "bundle.js",
    text,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.JS,
  );
  const findings: Finding[] = [];
  const ranges: [number, number][] = [];
  const lineOf = (pos: number): number => source.getLineAndCharacterOfPosition(pos).line + 1;
  const visit = (node: ts.Node): void => {
    let literal: string | undefined;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) literal = node.text;
    else if (ts.isTemplateExpression(node)) {
      literal =
        node.head.text + node.templateSpans.map((span) => "${}" + span.literal.text).join("");
    } else if (ts.isRegularExpressionLiteral(node)) literal = node.text;
    if (literal !== undefined) {
      const start = node.getStart(source);
      ranges.push([start, node.end]);
      for (const url of urlsIn(literal))
        findings.push({ url, line: lineOf(start), class: classifyUrl(url) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const match of text.matchAll(URL_PATTERN)) {
    const index = match.index;
    if (!ranges.some(([start, end]) => index >= start && index < end)) {
      findings.push({ url: match[0], line: lineOf(index), class: "comment" });
    }
  }
  return findings;
}

/** The URLs in an HTML, CSS, or JSON file. Each one counts. */
export function scanText(text: string): Finding[] {
  return text.split("\n").flatMap((line, i) =>
    [...line.matchAll(URL_PATTERN)].map((m) => ({
      url: m[0],
      line: i + 1,
      class: classifyUrl(m[0]),
    })),
  );
}

function filesIn(dir: string, skip: (path: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (skip(path)) return [];
    return statSync(path).isDirectory() ? filesIn(path, skip) : [path];
  });
}

/** The `.js` files of a package `dist` directory, without the compiled tests. */
function packageJsFiles(dir: string): string[] {
  return filesIn(dir, (f) => f === join(dir, "test")).filter((f) => extname(f) === ".js");
}

/**
 * The shipped files: the extension, the server, and the shared package that the server loads at
 * run time. The server and the shared package without their compiled tests, maps, and `.d.ts` files.
 */
function bundleFiles(): string[] {
  const extensionDir = join(repoDir, "packages/extension/dist");
  const extension = filesIn(extensionDir, () => false).filter((f) =>
    [".js", ".html", ".css", ".json"].includes(extname(f)),
  );
  return [
    ...extension,
    ...packageJsFiles(join(repoDir, "packages/mcp-server/dist")),
    ...packageJsFiles(join(repoDir, "packages/shared/dist")),
  ];
}

function main(): number {
  let files: string[];
  try {
    files = bundleFiles();
  } catch (err) {
    console.log(`${err instanceof Error ? err.message : err}\nRun "npm run build" first.`);
    return 1;
  }
  const rows: { file: string; finding: Finding }[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const findings = extname(file) === ".js" ? scanJs(text) : scanText(text);
    for (const finding of findings) rows.push({ file: relative(repoDir, file), finding });
  }
  const order: UrlClass[] = ["unreviewed", "reviewed", "loopback", "non-network scheme", "comment"];
  console.log(`scanned files: ${files.length}`);
  for (const urlClass of order) {
    const own = rows.filter((row) => row.finding.class === urlClass);
    console.log(`\n${urlClass}: ${own.length}`);
    for (const { file, finding } of own) console.log(`  ${file}:${finding.line}  ${finding.url}`);
  }
  const failed = rows.filter((row) => row.finding.class === "unreviewed").length;
  console.log(
    `\nRESULT: ${failed === 0 ? "PASS" : `FAIL (${failed} unreviewed URLs; read the code, then fix it or add a REVIEWED entry)`}`,
  );
  return failed === 0 && files.length > 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
