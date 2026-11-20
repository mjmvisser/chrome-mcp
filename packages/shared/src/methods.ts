import { z } from "zod";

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
});
export type HelloResult = z.infer<typeof HelloResultSchema>;
