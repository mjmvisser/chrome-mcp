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

/** `url` is a URL or `back`, `forward`, `reload`. `networkidle` lands in B-062 (M6). */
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
