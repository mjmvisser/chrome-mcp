import { fileURLToPath } from "node:url";
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import importX from "eslint-plugin-import-x";
import globals from "globals";
import tseslint from "typescript-eslint";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

// NFR-1: no network calls except the localhost bridge.
// A URL literal is allowed only for localhost, 127.0.0.1, or [::1].
const remoteUrl =
  "/^(https?|wss?):[\\x2F][\\x2F](?!(localhost|127[.]0[.]0[.]1|\\[::1\\])([:\\x2F?#]|$))/i";
const privacyRules = {
  "no-restricted-globals": [
    "error",
    { name: "fetch", message: "NFR-1: no network calls except the localhost bridge." },
    { name: "XMLHttpRequest", message: "NFR-1: no network calls except the localhost bridge." },
  ],
  "no-restricted-properties": [
    "error",
    ...["globalThis", "self", "window"].flatMap((object) => [
      {
        object,
        property: "fetch",
        message: "NFR-1: no network calls except the localhost bridge.",
      },
      {
        object,
        property: "XMLHttpRequest",
        message: "NFR-1: no network calls except the localhost bridge.",
      },
    ]),
  ],
  "no-restricted-syntax": [
    "error",
    {
      selector: `Literal[value=${remoteUrl}]`,
      message: "NFR-1: no URL literals except localhost.",
    },
    {
      selector: `TemplateElement[value.raw=${remoteUrl}]`,
      message: "NFR-1: no URL literals except localhost.",
    },
  ],
};

export default tseslint.config(
  {
    ignores: ["**/dist/", "**/node_modules/", "test-results/", "playwright-report/"],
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
  // Tests can use dev dependencies from the root package.json.
  ...["shared", "mcp-server", "extension"].map((pkg) => ({
    files: [`packages/${pkg}/test/**`],
    rules: {
      "import/no-extraneous-dependencies": [
        "error",
        { packageDir: [rootDir, fileURLToPath(new URL(`packages/${pkg}/`, import.meta.url))] },
      ],
    },
  })),
  {
    files: ["packages/**/*.{ts,mts,js,mjs}"],
    rules: privacyRules,
  },
  {
    files: ["packages/extension/**/*.{ts,mts,js,mjs}"],
    languageOptions: { globals: { ...globals.browser, ...globals.serviceworker } },
  },
  {
    files: ["packages/mcp-server/**/*.{ts,mts,js,mjs}"],
    rules: { "no-console": "error" },
  },
  prettier,
);
