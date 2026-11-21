/** Time on top of a call's own `timeoutMs`, so the extension answers before the bridge gives up. */
export const BRIDGE_MARGIN_MS = 2000;

/** Default timeout of each bridge method in ms (TSD-01 section 5.2). `null` means `timeoutMs` + 2 s. */
export const METHOD_TIMEOUTS_MS = {
  "tabs.context": 10_000,
  "tabs.create": 10_000,
  "tabs.navigate": null,
  "window.resize": 5000,
  "page.read": 15_000,
  "page.find": 15_000,
  "page.text": 15_000,
  "page.formInput": 10_000,
  "page.upload": 20_000,
  "upload.path": 10_000,
  "js.evaluate": null,
  "input.mouse": 10_000,
  "input.drag": 10_000,
  "input.type": 15_000,
  "input.key": 10_000,
  "input.scroll": 5000,
  "input.scrollTo": 5000,
  "dialog.handle": 5000,
  "capture.screenshot": 10_000,
  "capture.zoom": 10_000,
  "console.read": 5000,
  "network.read": 20_000,
  "shortcuts.list": 5000,
  "shortcuts.get": 5000,
  "shortcuts.save": 5000,
  "plan.set": 5000,
} as const satisfies Record<string, number | null>;

export type TimedMethod = keyof typeof METHOD_TIMEOUTS_MS;

export function isTimedMethod(method: string): method is TimedMethod {
  return Object.hasOwn(METHOD_TIMEOUTS_MS, method);
}

/**
 * The bridge timeout of `method` in ms (D-051). Both the server (request timer) and the
 * extension (queue deadline) call it. A method with `null` in the table needs `params.timeoutMs`.
 */
export function methodTimeoutMs(method: TimedMethod, params?: { timeoutMs?: number }): number {
  const fixed = METHOD_TIMEOUTS_MS[method];
  if (fixed !== null) return fixed;
  if (params?.timeoutMs === undefined) throw new Error(`${method} needs timeoutMs`);
  return params.timeoutMs + BRIDGE_MARGIN_MS;
}
