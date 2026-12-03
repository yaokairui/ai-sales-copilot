import { z } from "zod";

export const platformLabels = {
  wechat: "微信朋友圈",
  xiaohongshu: "小红书",
  douyin: "抖音",
  business: "通用商务文案",
} as const;

export const toneLabels = {
  natural: "自然分享",
  professional: "专业商务",
  marketing: "轻营销推广",
} as const;

export const variantLabels = {
  professional: "专业可信",
  natural: "自然分享",
  conversion: "营销转化",
} as const;

export const platformSchema = z.enum(["wechat", "xiaohongshu", "douyin", "business"]);
export const toneSchema = z.enum(["natural", "professional", "marketing"]);
export const variantTypeSchema = z.enum(["professional", "natural", "conversion"]);
export const variantTypes = variantTypeSchema.options;
export const idSchema = z.uuid();

export const limits = {
  assets: 5,
  imageBytes: 10 * 1024 * 1024,
  description: 1200,
  audience: 100,
  extraRequirements: 600,
} as const;

export const generationInputSchema = z.object({
  platform: platformSchema,
  tone: toneSchema,
  description: z.string().trim().min(1, "请填写内容描述。").max(limits.description),
  audience: z.string().trim().max(limits.audience).default(""),
  extraRequirements: z.string().trim().max(limits.extraRequirements).default(""),
  assetIds: z.array(idSchema).max(limits.assets).default([])
    .refine((ids) => new Set(ids).size === ids.length, "图片不能重复。"),
});

export const variantDraftSchema = z.object({
  variantType: variantTypeSchema,
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(4000),
  hashtags: z.array(z.string().trim().min(1).max(40)).max(15),
  callToAction: z.string().trim().max(400),
  styleNotes: z.string().trim().max(400),
  complianceNotes: z.string().trim().max(600),
});

export type Platform = z.infer<typeof platformSchema>;
export type VariantType = z.infer<typeof variantTypeSchema>;
export type GenerationInput = z.infer<typeof generationInputSchema>;
export type VariantDraft = z.infer<typeof variantDraftSchema>;
export type Variant = VariantDraft & { id: string; createdAt: string; provider?: string; model?: string };

export type Asset = {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  width: number;
  height: number;
  createdAt: string;
};

export type Generation = GenerationInput & {
  id: string;
  provider: string;
  model: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  assets: Asset[];
  variants: Variant[];
};

export type AiConfig = {
  provider: string;
  mode: "live" | "mock" | "unconfigured";
  model: string | null;
  visionModel: string | null;
  keyConfigured: boolean;
  issue?: string;
};

export type ConnectionCheck = AiConfig & { connected: boolean; message: string };
export type GenerationStage = "preparing" | "vision" | "writing" | "saving";
export type ApiError = { code: string; message: string };
export type GenerationEvent =
  | { type: "progress"; stage: GenerationStage }
  | { type: "result"; data: Generation }
  | { type: "error"; error: ApiError };
