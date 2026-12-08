import { z } from "zod";

/** The shape of a ref: `ref_` and a positive integer (TSD-05 section 3). */
export const REF_PATTERN = /^ref_[1-9][0-9]*$/;

export const ImageTierSchema = z.enum(["standard", "high"]);
export type ImageTier = z.infer<typeof ImageTierSchema>;

export const HelloParamsSchema = z.object({
  protocolVersion: z.number().int(),
  extensionVersion: z.string(),
  chromeVersion: z.string(),
  platform: z.string(),
});
export type HelloParams = z.infer<typeof HelloParamsSchema>;

export const HelloResultSchema = z.object({
  protocolVersion: z.number().int(),
  serverVersion: z.string(),
  sessionLabel: z.string(),
  /** Random ID of the server process: 16 bytes, base64url (D-149, TSD-01 section 2.3). */
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  imageTier: ImageTierSchema,
  /** HMAC over `lcm-server|<nonce>` (D-040, TSD-01 section 2.3). The extension checks it. */
  serverProof: z.string(),
});
export type HelloResult = z.infer<typeof HelloResultSchema>;

export const McpTabSchema = z.object({
  tabId: z.number().int(),
  title: z.string(),
  url: z.string(),
  active: z.boolean(),
});
export type McpTab = z.infer<typeof McpTabSchema>;

export const TabsContextParamsSchema = z.object({ createIfEmpty: z.boolean().default(false) });
export type TabsContextParams = z.infer<typeof TabsContextParamsSchema>;

/** `groupId` and `windowId` are null when no agent window exists (`createIfEmpty` false). */
export const TabsContextResultSchema = z.object({
  groupId: z.number().int().nullable(),
  windowId: z.number().int().nullable(),
  tabs: z.array(McpTabSchema),
});
export type TabsContextResult = z.infer<typeof TabsContextResultSchema>;

export const TabsCreateParamsSchema = z.object({
  url: z.string().min(1).optional(),
  active: z.boolean().optional(),
});
export type TabsCreateParams = z.infer<typeof TabsCreateParamsSchema>;

export const TabsCreateResultSchema = z.object({
  groupId: z.number().int(),
  windowId: z.number().int(),
  tab: McpTabSchema,
});
export type TabsCreateResult = z.infer<typeof TabsCreateResultSchema>;

/** `tabs.close` (D-159). */
export const TabsCloseParamsSchema = z.object({ tabId: z.number().int() });
export type TabsCloseParams = z.infer<typeof TabsCloseParamsSchema>;

/** `url` is the URL that the tab showed before it closed. */
export const TabsCloseResultSchema = z.object({ url: z.string() });
export type TabsCloseResult = z.infer<typeof TabsCloseResultSchema>;

/** `url` is a URL or `back`, `forward`, `reload`. */
export const TabsNavigateParamsSchema = z.object({
  tabId: z.number().int(),
  url: z.string().min(1),
  waitUntil: z.enum(["domcontentloaded", "load", "networkidle"]).default("load"),
  timeoutMs: z.number().int().min(1000).max(120000).default(30000),
});
export type TabsNavigateParams = z.infer<typeof TabsNavigateParamsSchema>;

/** A JavaScript dialog as the agent sees it (D-026). `defaultPrompt` is set for a `prompt` only. */
export const DialogInfoSchema = z.object({
  type: z.string(),
  message: z.string(),
  defaultPrompt: z.string().optional(),
});
export type DialogInfo = z.infer<typeof DialogInfoSchema>;

/**
 * The result of a gated call that a dialog or a file chooser interrupted (TSD-04 section 8).
 * Both shapes are strict, so a normal result never matches.
 */
export const InterruptionSchema = z.union([
  z.strictObject({ dialog: DialogInfoSchema }),
  z.strictObject({ fileChooser: z.strictObject({ note: z.string() }) }),
]);
export type Interruption = z.infer<typeof InterruptionSchema>;

/**
 * `tabId` is the new id if Chrome replaced the tab. `error` is set when `waited` is `error`.
 * A dialog during the call gives an `Interruption` instead of this result (TSD-04 section 8).
 */
export const TabsNavigateResultSchema = z.object({
  url: z.string(),
  title: z.string(),
  waited: z.enum(["domcontentloaded", "load", "networkidle", "timeout", "error"]),
  tabId: z.number().int(),
  error: z.string().optional(),
});
export type TabsNavigateResult = z.infer<typeof TabsNavigateResultSchema>;

export const WindowResizeParamsSchema = z.object({
  tabId: z.number().int(),
  width: z.number().int().min(200).max(10000),
  height: z.number().int().min(200).max(10000),
});
export type WindowResizeParams = z.infer<typeof WindowResizeParamsSchema>;

/** The viewport fields are absent when the extension cannot run a script in the tab. */
export const WindowResizeResultSchema = z.object({
  windowId: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
  viewportWidth: z.number().int().optional(),
  viewportHeight: z.number().int().optional(),
});
export type WindowResizeResult = z.infer<typeof WindowResizeResultSchema>;

/** `page.read` (TSD-05 section 4). `refId` is a `read_page` `ref_id` (D-056). */
export const PageReadParamsSchema = z.object({
  tabId: z.number().int(),
  filter: z.enum(["interactive", "all"]).default("interactive"),
  depth: z.number().int().min(1).max(100).default(30),
  refId: z.string().regex(REF_PATTERN).optional(),
  maxChars: z.number().int().min(1000).max(80000).default(40000),
});
export type PageReadParams = z.infer<typeof PageReadParamsSchema>;

/** `text` is the whole `read_page` output: the header line, then one line per node. */
export const PageReadResultSchema = z.object({
  text: z.string(),
  refCount: z.number().int(),
  truncated: z.boolean(),
});
export type PageReadResult = z.infer<typeof PageReadResultSchema>;

/** `page.find` (TSD-05 section 5). */
export const PageFindParamsSchema = z.object({
  tabId: z.number().int(),
  query: z.string(),
  limit: z.number().int().min(1).max(50).default(10),
});
export type PageFindParams = z.infer<typeof PageFindParamsSchema>;

/** Matches best first. `box` is `(x, y, width, height)` in screenshot px. */
export const PageFindResultSchema = z.object({
  matches: z.array(
    z.object({
      ref: z.string().regex(REF_PATTERN),
      role: z.string(),
      name: z.string(),
      box: z.tuple([z.number().int(), z.number().int(), z.number().int(), z.number().int()]),
      score: z.number().min(0).max(1),
      offscreen: z.boolean(),
    }),
  ),
});
export type PageFindResult = z.infer<typeof PageFindResultSchema>;

export const PageTextParamsSchema = z.object({
  tabId: z.number().int(),
  maxChars: z.number().int().min(1000).max(80000).default(40000),
});
export type PageTextParams = z.infer<typeof PageTextParamsSchema>;

/** `text` already ends with the truncation marker when `truncated` is true. */
export const PageTextResultSchema = z.object({
  title: z.string(),
  url: z.string(),
  text: z.string(),
  source: z.enum(["readability", "fallback"]),
  truncated: z.boolean(),
});
export type PageTextResult = z.infer<typeof PageTextResultSchema>;

/** `dialog.handle` (TSD-04 section 8). `text` fills a `prompt`. */
export const DialogHandleParamsSchema = z.object({
  tabId: z.number().int(),
  accept: z.boolean(),
  text: z.string().optional(),
});
export type DialogHandleParams = z.infer<typeof DialogHandleParamsSchema>;

export const DialogHandleResultSchema = z.object({ type: z.string(), message: z.string() });
export type DialogHandleResult = z.infer<typeof DialogHandleResultSchema>;

/** Control role (TSD-01 section 5.3): another server asks the owner to release the port. */
export const BridgeReleaseParamsSchema = z.object({ requesterLabel: z.string().max(256) });
export type BridgeReleaseParams = z.infer<typeof BridgeReleaseParamsSchema>;

/** Extension → server notification `approval.waitStarted` (TSD-01 section 9.1, D-152). */
export const ApprovalWaitStartedParamsSchema = z.object({
  requestId: z.number().int(),
  tabId: z.number().int(),
  host: z.string(),
});
export type ApprovalWaitStartedParams = z.infer<typeof ApprovalWaitStartedParamsSchema>;

/** Extension → server notification `approval.waitStopped` (TSD-01 section 9.1, D-152). */
export const ApprovalWaitStoppedParamsSchema = z.object({
  requestId: z.number().int(),
  tabId: z.number().int(),
});
export type ApprovalWaitStoppedParams = z.infer<typeof ApprovalWaitStoppedParamsSchema>;

/** Server → extension notification `request.cancel` (TSD-01 section 9.2). */
export const RequestCancelParamsSchema = z.object({ requestId: z.number().int() });
export type RequestCancelParams = z.infer<typeof RequestCancelParamsSchema>;

export const BridgeReleaseResultSchema = z.object({
  released: z.literal(true),
  previousLabel: z.string(),
  /** HMAC over `lcm-server|<nonce>` of the control connection. The requester checks it. */
  serverProof: z.string(),
});
export type BridgeReleaseResult = z.infer<typeof BridgeReleaseResultSchema>;

export const FormInputValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
]);
export type FormInputValue = z.infer<typeof FormInputValueSchema>;

export const PageFormInputParamsSchema = z.object({
  tabId: z.number().int(),
  ref: z.string().regex(REF_PATTERN),
  value: FormInputValueSchema,
});
export type PageFormInputParams = z.infer<typeof PageFormInputParamsSchema>;

/**
 * `description` is `<role> "<name>"`. `finalValue` is read back after the events: the value of a
 * text-like input or textarea (`•••` for a password with text, D-059), the text of a
 * contenteditable, the selected label of a single select, the selected labels of a multiple
 * select, `checked` of a checkbox or radio.
 */
export const PageFormInputResultSchema = z.object({
  description: z.string(),
  finalValue: z.union([z.string(), z.boolean(), z.array(z.string())]),
});
export type PageFormInputResult = z.infer<typeof PageFormInputResultSchema>;

/** A point `[x, y]` in screenshot px. */
const PointSchema = z.tuple([z.number(), z.number()]);

/** One file of `page.upload`. `base64` holds the bytes of the file, base64-encoded. */
export const UploadFileSchema = z.object({
  name: z.string(),
  mimeType: z.string(),
  base64: z.string(),
});
export type UploadFile = z.infer<typeof UploadFileSchema>;

/**
 * `page.upload` (TSD-05 section 8, D-004). The server sends exactly one of `ref` and
 * `coordinate` (screenshot px).
 */
export const PageUploadParamsSchema = z.object({
  tabId: z.number().int(),
  ref: z.string().regex(REF_PATTERN).optional(),
  coordinate: PointSchema.optional(),
  files: z.array(UploadFileSchema).min(1),
});
export type PageUploadParams = z.infer<typeof PageUploadParamsSchema>;

/**
 * `target` is `<role> "<name>" [ref_N]`. `mode` is `input` for a file input and `drop` for a
 * drop target. `warning` is set when a file does not match the `accept` attribute.
 */
export const PageUploadResultSchema = z.object({
  target: z.string(),
  fileCount: z.number().int(),
  mode: z.enum(["input", "drop"]),
  warning: z.string().optional(),
});
export type PageUploadResult = z.infer<typeof PageUploadResultSchema>;

/** `upload.path` (TSD-06 section 8). `path` is a path on the macOS host. */
export const UploadPathParamsSchema = z.object({
  tabId: z.number().int(),
  ref: z.string().regex(REF_PATTERN),
  path: z.string(),
});
export type UploadPathParams = z.infer<typeof UploadPathParamsSchema>;

/** `target` is `<role> "<name>" [ref_N]` of the file input. */
export const UploadPathResultSchema = z.object({ target: z.string() });
export type UploadPathResult = z.infer<typeof UploadPathResultSchema>;

/** `computer` `modifiers` (TSD-02 section 3.7). `meta` and `cmd` are the same (D-075). */
export const MouseModifierSchema = z.enum(["shift", "ctrl", "alt", "meta", "cmd"]);
export type MouseModifier = z.infer<typeof MouseModifierSchema>;

/** `input.mouse` (TSD-06 section 2). The server sends exactly one of `coordinate` and `ref` (D-077). */
export const InputMouseParamsSchema = z.object({
  tabId: z.number().int(),
  action: z.enum(["left_click", "right_click", "double_click", "triple_click", "hover"]),
  coordinate: PointSchema.optional(),
  ref: z.string().regex(REF_PATTERN).optional(),
  modifiers: z.array(MouseModifierSchema).default([]),
});
export type InputMouseParams = z.infer<typeof InputMouseParamsSchema>;

/**
 * `x`, `y` is the point in screenshot px. `target` names the element hit at that point; it is
 * absent when the hit test had no receiver (the click navigated). `warning` is set when a ref
 * target is covered by another element.
 */
export const InputMouseResultSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  target: z.string().optional(),
  warning: z.string().optional(),
});
export type InputMouseResult = z.infer<typeof InputMouseResultSchema>;

/** `input.drag` (TSD-06 section 4.3). `from` and `to` are in screenshot px. */
export const InputDragParamsSchema = z.object({
  tabId: z.number().int(),
  from: PointSchema,
  to: PointSchema,
  modifiers: z.array(MouseModifierSchema).default([]),
});
export type InputDragParams = z.infer<typeof InputDragParamsSchema>;

export const InputDragResultSchema = z.object({ mode: z.enum(["mouse", "dnd"]) });
export type InputDragResult = z.infer<typeof InputDragResultSchema>;

/** `input.type` (TSD-06 section 3.4). */
export const InputTypeParamsSchema = z.object({ tabId: z.number().int(), text: z.string().min(1) });
export type InputTypeParams = z.infer<typeof InputTypeParamsSchema>;

/** `warning` is set when no editable element has the focus (D-130). */
export const InputTypeResultSchema = z.object({
  length: z.number().int(),
  warning: z.string().optional(),
});
export type InputTypeResult = z.infer<typeof InputTypeResultSchema>;

/** `input.key` (TSD-06 section 3.2). `keys` is the `computer` `key` text. */
export const InputKeyParamsSchema = z.object({
  tabId: z.number().int(),
  keys: z.string().min(1),
  repeat: z.number().int().min(1).max(50).default(1),
});
export type InputKeyParams = z.infer<typeof InputKeyParamsSchema>;

/** The combos as the text gives them, in order. Each one was pressed `repeat` times. */
export const InputKeyResultSchema = z.object({ pressed: z.array(z.string()) });
export type InputKeyResult = z.infer<typeof InputKeyResultSchema>;

/** `input.scroll` (TSD-06 section 4.1). `coordinate` is in screenshot px. */
export const InputScrollParamsSchema = z.object({
  tabId: z.number().int(),
  coordinate: PointSchema.optional(),
  direction: z.enum(["up", "down", "left", "right"]),
  amount: z.number().int().min(1).max(20).default(3),
});
export type InputScrollParams = z.infer<typeof InputScrollParamsSchema>;

/** `x`, `y` is the wheel point in screenshot px. `scrollX`, `scrollY` are the page offsets in CSS px. */
export const InputScrollResultSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  scrollX: z.number(),
  scrollY: z.number(),
});
export type InputScrollResult = z.infer<typeof InputScrollResultSchema>;

/** `input.scrollTo` (TSD-06 section 4.2). */
export const InputScrollToParamsSchema = z.object({
  tabId: z.number().int(),
  ref: z.string().regex(REF_PATTERN),
});
export type InputScrollToParams = z.infer<typeof InputScrollToParamsSchema>;

/** `rect` is `(x, y, width, height)` in screenshot px, after the scroll. */
export const InputScrollToResultSchema = z.object({
  rect: z.tuple([z.number().int(), z.number().int(), z.number().int(), z.number().int()]),
});
export type InputScrollToResult = z.infer<typeof InputScrollToResultSchema>;

/** `computer` screenshot and zoom image formats (TSD-02 section 3.7). */
const ImageFormatSchema = z.enum(["jpeg", "png"]);

/**
 * The `scale` option of `computer` (D-161): the image to the agent is the full-size image × this
 * value. Below 1, the result adds `scaled`.
 */
const ImageScaleSchema = z.number().min(0.1).max(1).optional();

/** The smaller image of the `scale` option (D-161). `base64` has no data URL prefix. */
const ScaledImageSchema = z.object({
  base64: z.string(),
  mimeType: z.string(),
  width: z.number().int(),
  height: z.number().int(),
});

/**
 * `capture.screenshot` (TSD-06 section 5.1). Give exactly one of `tier` and `maxEdge`. The GIF
 * recorder sends `maxEdge` for smaller frames, which are not used for coordinates.
 */
export const CaptureScreenshotParamsSchema = z
  .object({
    tabId: z.number().int(),
    format: ImageFormatSchema.default("jpeg"),
    quality: z.number().int().min(1).max(100).default(80),
    tier: ImageTierSchema.optional(),
    maxEdge: z.number().int().min(1).optional(),
    imageScale: ImageScaleSchema,
  })
  .refine((p) => (p.tier === undefined) !== (p.maxEdge === undefined), {
    message: "give exactly one of tier and maxEdge",
  });
export type CaptureScreenshotParams = z.infer<typeof CaptureScreenshotParamsSchema>;

/**
 * `base64` has no data URL prefix. `scale` is `s`, CSS px per image px. The fields give the
 * full-size image. `scaled` is the smaller image when `imageScale` is below 1.
 */
export const CaptureScreenshotResultSchema = z.object({
  base64: z.string(),
  mimeType: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  scale: z.number(),
  scaled: ScaledImageSchema.optional(),
});
export type CaptureScreenshotResult = z.infer<typeof CaptureScreenshotResultSchema>;

/** `capture.zoom` (TSD-06 section 5.2). `region` is `[x0, y0, x1, y1]` in screenshot px. */
export const CaptureZoomParamsSchema = z.object({
  tabId: z.number().int(),
  region: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  format: ImageFormatSchema.default("jpeg"),
  quality: z.number().int().min(1).max(100).default(80),
  imageScale: ImageScaleSchema,
});
export type CaptureZoomParams = z.infer<typeof CaptureZoomParamsSchema>;

/** The fields give the full-size zoom image. `scaled` is the smaller image when `imageScale` is below 1. */
export const CaptureZoomResultSchema = z.object({
  base64: z.string(),
  mimeType: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  scaled: ScaledImageSchema.optional(),
});
export type CaptureZoomResult = z.infer<typeof CaptureZoomResultSchema>;

/** `js.evaluate` (TSD-06 section 6). The bridge timeout is `timeoutMs` + 2 s. */
export const JsEvaluateParamsSchema = z.object({
  tabId: z.number().int(),
  code: z.string().min(1),
  timeoutMs: z.number().int().min(100).max(60000),
});
export type JsEvaluateParams = z.infer<typeof JsEvaluateParamsSchema>;

/**
 * `type` is the class name of an object, else the CDP type. `value` is already capped at
 * 20000 characters and ends with the truncation marker when it was longer. `exception` is the
 * exception text with the stack.
 */
export const JsEvaluateResultSchema = z.union([
  z.strictObject({ type: z.string(), value: z.string() }),
  z.strictObject({ exception: z.string() }),
]);
export type JsEvaluateResult = z.infer<typeof JsEvaluateResultSchema>;

/** `console.read` (TSD-07 section 2.4). `pattern` is a regular expression, matched without case. */
export const ConsoleReadParamsSchema = z.object({
  tabId: z.number().int(),
  pattern: z.string().optional(),
  onlyErrors: z.boolean().default(false),
  limit: z.number().int().min(1).max(1000).default(100),
  clear: z.boolean().default(false),
});
export type ConsoleReadParams = z.infer<typeof ConsoleReadParamsSchema>;

/**
 * One console entry (TSD-07 section 2.3). `ts` is ms since epoch. `line` and `column` are
 * 1-based. `pageUrl` is the URL of the page when the entry was captured.
 */
export const ConsoleEntrySchema = z.object({
  ts: z.number(),
  level: z.enum(["log", "info", "warn", "error", "debug"]),
  kind: z.enum(["console", "exception", "browser"]),
  text: z.string(),
  url: z.string().optional(),
  line: z.number().int().optional(),
  column: z.number().int().optional(),
  pageUrl: z.string(),
});
export type ConsoleEntry = z.infer<typeof ConsoleEntrySchema>;

/** Entries oldest first. `captureSince` is the start of capture on the tab, in ms since epoch. */
export const ConsoleReadResultSchema = z.object({
  entries: z.array(ConsoleEntrySchema),
  dropped: z.number().int(),
  captureSince: z.number(),
});
export type ConsoleReadResult = z.infer<typeof ConsoleReadResultSchema>;

/** `network.read` (TSD-07 section 3.3). `urlPattern` is a regular expression, matched without case. */
export const NetworkReadParamsSchema = z.object({
  tabId: z.number().int(),
  urlPattern: z.string().optional(),
  limit: z.number().int().min(1).max(1000).default(100),
  clear: z.boolean().default(false),
  includeBodies: z.boolean().default(false),
  maxBodyBytes: z.number().int().min(0).max(1000000).default(10000),
});
export type NetworkReadParams = z.infer<typeof NetworkReadParamsSchema>;

/**
 * One request (TSD-07 section 3.2). `startTime` is ms since epoch. `pageUrl` is the URL of the
 * page when the request started. `requestBody` and `responseBody` are present only with
 * `includeBodies`, already cut to `maxBodyBytes` or replaced by a marker.
 */
export const NetworkEntrySchema = z.object({
  requestId: z.string(),
  url: z.string(),
  method: z.string(),
  resourceType: z.string(),
  status: z.number().int().optional(),
  mimeType: z.string().optional(),
  startTime: z.number(),
  durationMs: z.number().int().optional(),
  encodedBytes: z.number().int().optional(),
  fromCache: z.boolean().optional(),
  failed: z.boolean().optional(),
  errorText: z.string().optional(),
  pageUrl: z.string(),
  requestBody: z.string().optional(),
  responseBody: z.string().optional(),
});
export type NetworkEntry = z.infer<typeof NetworkEntrySchema>;

/** Requests oldest first. `captureSince` is the start of capture on the tab, in ms since epoch. */
export const NetworkReadResultSchema = z.object({
  requests: z.array(NetworkEntrySchema),
  dropped: z.number().int(),
  captureSince: z.number(),
});
export type NetworkReadResult = z.infer<typeof NetworkReadResultSchema>;

/** The length limits of a plan (D-118). `update_plan` and `plan.set` use them. */
export const PLAN_LIMITS = {
  titleChars: 200,
  steps: 50,
  descriptionChars: 500,
  domains: 20,
  domainChars: 253,
} as const;

export const PlanStepStatusSchema = z.enum(["pending", "in_progress", "done", "skipped"]);
export type PlanStepStatus = z.infer<typeof PlanStepStatusSchema>;

/** The plan that `plan.set` sends and that the extension stores in `storage.session` key `plan`. */
export const PlanSchema = z.object({
  title: z.string().min(1).max(PLAN_LIMITS.titleChars).optional(),
  steps: z
    .array(
      z.object({
        description: z.string().min(1).max(PLAN_LIMITS.descriptionChars),
        status: PlanStepStatusSchema,
      }),
    )
    .min(1)
    .max(PLAN_LIMITS.steps),
  domains: z.array(z.string().min(1).max(PLAN_LIMITS.domainChars)).max(PLAN_LIMITS.domains),
});
export type Plan = z.infer<typeof PlanSchema>;

export const PlanSetParamsSchema = z.object({ plan: PlanSchema });
export type PlanSetParams = z.infer<typeof PlanSetParamsSchema>;

/** The plan domains that pass validation and that the allowlist does not cover, as sent. */
export const PlanSetResultSchema = z.object({ blockedDomains: z.array(z.string()) });
export type PlanSetResult = z.infer<typeof PlanSetResultSchema>;
