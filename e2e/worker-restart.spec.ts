import type { Page } from "@playwright/test";
import { expect, test } from "./harness.js";

/** The bridge state that the extension mirrors to `chrome.storage.session`. */
function connectionState(page: Page): Promise<string | undefined> {
  return page.evaluate(async () => {
    const stored = await chrome.storage.session.get("connection");
    return (stored["connection"] as { state?: string } | undefined)?.state;
  });
}

test("EX-4: the worker target is closed; the extension reconnects within 35 s", async ({
  harness,
}) => {
  // An extension page reads the state while the worker is stopped. It opens first: a new tab
  // is an event that would start the worker.
  const extensionPage = await harness.context.newPage();
  await extensionPage.goto(new URL("blocked.html", harness.worker.url()).href);
  expect(await connectionState(extensionPage)).toBe("connected");
  const browser = harness.context.browser();
  if (!browser) throw new Error("the persistent context has no browser object");
  const session = await browser.newBrowserCDPSession();
  const { targetInfos } = (await session.send("Target.getTargets")) as {
    targetInfos: { targetId: string; type: string; url: string }[];
  };
  const workerUrl = harness.worker.url();
  const target = targetInfos.find((t) => t.type === "service_worker" && t.url === workerUrl);
  if (!target) throw new Error(`no worker target in ${JSON.stringify(targetInfos)}`);

  await session.send("Target.closeTarget", { targetId: target.targetId });
  const stoppedAt = Date.now();
  // A stopped worker writes nothing. The restarted worker writes its states again.
  const reconnected = await extensionPage.evaluate(
    (timeoutMs) =>
      new Promise<boolean>((resolve) => {
        setTimeout(() => resolve(false), timeoutMs);
        chrome.storage.session.onChanged.addListener((changes) => {
          const next = changes["connection"]?.newValue as { state?: string } | undefined;
          if (next?.state === "connected") resolve(true);
        });
      }),
    40_000,
  );
  expect(reconnected).toBe(true);
  // The keep-alive alarm (30 s period) started the worker again (TSD-04 section 3.1). The
  // limit adds 5 s for the restart and the connection after the alarm.
  expect(Date.now() - stoppedAt).toBeLessThan(35_000);

  const result = await harness.callTool("tabs_context_mcp");
  expect(result.isError, result.text).toBe(false);
});
