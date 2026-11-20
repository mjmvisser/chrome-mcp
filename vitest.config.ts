import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["shared", "mcp-server", "extension"].map((name) => ({
      test: {
        name,
        root: `./packages/${name}`,
        include: ["test/**/*.test.ts"],
      },
    })),
  },
});
