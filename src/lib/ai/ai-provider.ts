import type { AiConfig, GenerationInput, VariantDraft, VariantType } from "../contracts"
import type { CustomerAnalysisInput } from "./prompts/customer-analysis"
import type { CustomerAnalysisDraft } from "./schemas/customer-analysis"
import type { VisionObservation } from "./schemas/content-generation"

export type AiUsage = {
  provider: string
  model: string
  task: "vision" | "generation" | "health" | "customer_analysis"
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
  analyzeCustomer(input: CustomerAnalysisInput, onUsage: UsageSink): Promise<CustomerAnalysisDraft>
  test(onUsage: UsageSink): Promise<void>
}
