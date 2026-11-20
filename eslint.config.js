import { fileURLToPath } from "node:url";
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import { defineConfig } from "eslint/config";
import importX from "eslint-plugin-import-x";
import globals from "globals";
import tseslint from "typescript-eslint";

const rootDir = fileURLToPath(new URL(".", import.meta.url));
const packages = ["shared", "mcp-server", "extension"];
const ext = "{ts,mts,cts,tsx,js,mjs,cjs,jsx}";

// NFR-1: no network calls except the localhost bridge.
const network = "NFR-1: no network calls except the localhost bridge.";
const networkGlobals = ["fetch", "XMLHttpRequest", "EventSource"].map((name) => ({
  name,
  message: network,
}));
const networkProperties = [
  ...["globalThis", "self", "window"].flatMap((object) =>
    ["fetch", "XMLHttpRequest", "EventSource"].map((property) => ({
      object,
      property,
      message: network,
    })),
  ),
  { object: "navigator", property: "sendBeacon", message: network },
];
const networkModules = ["http", "https", "net", "tls", "dgram", "http2"]
  .flatMap((name) => [name, `node:${name}`])
  .concat("undici")
  .map((name) => ({ name, message: `${network} Only bridge/ may use it.` }));

// A URL with a scheme is allowed only for localhost, 127.0.0.1, or [::1].
// A protocol-relative URL ("//host.tld") is never allowed. The URL can be
// anywhere in the string. "\x2F" is "/", which the selector syntax cannot hold.
const remoteUrl =
  "/(^|[^a-z])(https?|wss?):\\x2F\\x2F(?!(localhost|127[.]0[.]0[.]1|\\[::1\\])([:\\x2F?#]|$))" +
  "|(^|[^a-z0-9:\\x2F])\\x2F\\x2F[a-z0-9-]+[.][a-z]/i";
const urlLiteral = "NFR-1: no URL literals except localhost.";

// The server's stdout carries only MCP protocol bytes (CLAUDE.md).
const stdout = { object: "process", property: "stdout", message: "Log to stderr (log.ts)." };

export default defineConfig(
  {
    ignores: [
      "**/dist/",
      "**/node_modules/",
      "test-results/",
      "playwright-report/",
      ".claude/worktrees/",
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    plugins: { import: importX },
    languageOptions: { globals: globals.node },
    rules: {
      "import/no-extraneous-dependencies": "error",
    },
  },
  {
    files: [`packages/*/src/**/*.${ext}`],
    rules: {
      "import/no-extraneous-dependencies": ["error", { devDependencies: false }],
    },
  },
  // Tests can use dev dependencies from the root package.json.
  ...packages.map((pkg) => ({
    files: [`packages/${pkg}/test/**/*.${ext}`],
    rules: {
      "import/no-extraneous-dependencies": [
        "error",
        { packageDir: [rootDir, fileURLToPath(new URL(`packages/${pkg}/`, import.meta.url))] },
      ],
    },
  })),
  {
    files: [`packages/**/*.${ext}`],
    rules: {
      "no-restricted-globals": ["error", ...networkGlobals],
      "no-restricted-properties": ["error", ...networkProperties],
    },
  },
  // Tests need URL literals (allowlist cases) and node:net (port checks).
  {
    files: [`packages/**/*.${ext}`],
    ignores: [`packages/*/test/**`],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=${remoteUrl}]`, message: urlLiteral },
        { selector: `TemplateElement[value.raw=${remoteUrl}]`, message: urlLiteral },
      ],
      "no-restricted-imports": ["error", { paths: networkModules }],
    },
  },
  {
    files: [`packages/mcp-server/src/bridge/**/*.${ext}`],
    rules: { "no-restricted-imports": "off" },
  },
  {
    files: [`packages/extension/**/*.${ext}`],
    languageOptions: { globals: { ...globals.browser, ...globals.serviceworker } },
  },
  // shared also runs in the server process.
  {
    files: [`packages/{shared,mcp-server}/**/*.${ext}`],
    rules: {
      "no-console": "error",
      "no-restricted-properties": ["error", ...networkProperties, stdout],
    },
  },
  // The token CLI prints the token to stdout. Every other rule stays on.
  {
    files: ["packages/mcp-server/src/token.ts"],
    rules: { "no-restricted-properties": ["error", ...networkProperties] },
  },
  prettier,
);
