import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

// PLAN M0 warning: the Dockerfile must install the browser build that
// @playwright/test in package.json expects.
test("Dockerfile PLAYWRIGHT_VERSION equals @playwright/test in package.json", async () => {
  const root = new URL("../", import.meta.url);
  const dockerfile = await readFile(new URL(".devcontainer/Dockerfile", root), "utf8");
  const pkg = JSON.parse(await readFile(new URL("package.json", root), "utf8")) as {
    devDependencies: Record<string, string>;
  };
  const arg = /^ARG PLAYWRIGHT_VERSION=(\S+)$/m.exec(dockerfile)?.[1];
  expect(arg).toBe(pkg.devDependencies["@playwright/test"]);
});
