import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  reporter: "list",
  // Specs launch Chromium and sometimes the server. Waits inside a spec use
  // explicit timeouts shorter than this one.
  timeout: 90_000,
  // One Chromium at a time: E2E tests share the bridge port, and the
  // container has little free memory.
  workers: 1,
});
