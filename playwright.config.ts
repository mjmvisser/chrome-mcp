import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  reporter: "list",
  // One Chromium at a time: E2E tests share the bridge port, and the
  // container has little free memory.
  workers: 1,
});
