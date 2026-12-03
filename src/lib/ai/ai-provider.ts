import type { AiConfig, GenerationInput, VariantDraft, VariantType } from "../contracts"
import type { VisionObservation } from "./schemas/content-generation"

export type AiUsage = {
  provider: string
  model: string
  task: "vision" | "generation" | "health"
  inputTokens: number | null
  cachedInputTokens: number | null
  outputTokens: number | null
  estimatedCostUsd: number | null
  status: "success" | "error" | "invalid"
  createdAt: string
}

export type UsageSink = (usage: AiUsage) => void | Promise<void>

export interface AiProvider {
  config: AiConfig
  visionCacheKey: string | null
  analyzeImage(dataUrl: string, onUsage: UsageSink): Promise<VisionObservation>
  generate(
    input: GenerationInput,
    observations: VisionObservation[],
    types: VariantType[],
    onUsage: UsageSink,
  ): Promise<VariantDraft[]>
  test(onUsage: UsageSink): Promise<void>
}
