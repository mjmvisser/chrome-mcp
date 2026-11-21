import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Tests use the shared source, so they never run against a stale dist/.
  resolve: {
    alias: [
      {
        find: /^@local-chrome-mcp\/shared$/,
        replacement: fileURLToPath(new URL("packages/shared/src/index.ts", import.meta.url)),
      },
      {
        find: /^@local-chrome-mcp\/shared\/imageScale$/,
        replacement: fileURLToPath(new URL("packages/shared/src/imageScale.ts", import.meta.url)),
      },
    ],
  },
  test: {
    projects: ["shared", "mcp-server", "extension"].map((name) => ({
      extends: true,
      test: {
        name,
        root: `./packages/${name}`,
        include: ["test/**/*.test.ts"],
      },
    })),
  },
});
