import { chromium, type BrowserContext, type Worker } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The built extension. Assumes `npm run build` ran before the E2E tests. */
export const builtExtensionDir = fileURLToPath(
  new URL("../packages/extension/dist", import.meta.url),
);

const WORKER_TIMEOUT_MS = 30_000;

export interface LaunchedExtension {
  context: BrowserContext;
  worker: Worker;
  /** Extension id, from the service worker URL. */
  id: string;
  close(): Promise<void>;
}

/** Subscribe first, then look at the list, so the event cannot fall between the two. */
async function serviceWorkerOf(context: BrowserContext): Promise<Worker> {
  const event = context.waitForEvent("serviceworker", { timeout: WORKER_TIMEOUT_MS });
  event.catch(() => undefined); // The listed worker wins: ignore a later timeout.
  const listed = context.serviceWorkers()[0];
  return listed ?? event;
}

/**
 * Launch Chromium with an unpacked extension and return its service worker. Each of
 * `otherExtensionDirs` is loaded too. It must have no service worker.
 */
export async function launchExtension(
  extensionDir: string,
  prefix: string,
  extraArgs: string[] = [],
  otherExtensionDirs: string[] = [],
): Promise<LaunchedExtension> {
  const dirs = [extensionDir, ...otherExtensionDirs].join(",");
  const userDataDir = await mkdtemp(join(tmpdir(), `${prefix}-`));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    // No viewport emulation: pages use the real window size, as in Chrome.
    viewport: null,
    args: [`--disable-extensions-except=${dirs}`, `--load-extension=${dirs}`, ...extraArgs],
  });
  const close = async (): Promise<void> => {
    await context.close();
    await rm(userDataDir, { recursive: true, force: true });
  };
  try {
    const worker = await serviceWorkerOf(context);
    return { context, worker, id: new URL(worker.url()).host, close };
  } catch (err) {
    await close();
    throw err;
  }
}
