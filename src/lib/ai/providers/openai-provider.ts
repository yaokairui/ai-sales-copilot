import { createHash } from "node:crypto"
import OpenAI from "openai"
import type { Response, ResponseCreateParamsNonStreaming, ResponseInput, ResponseUsage } from "openai/resources/responses/responses"
import type { AiConfig } from "../../contracts"
import { AppError } from "../../errors"
import type { PriceTable } from "../ai-factory"
import type { AiProvider, AiUsage, UsageSink } from "../ai-provider"
import { generationInstructions, generationMessage, imageInstructions } from "../prompts/content-generation"
import { customerAnalysisInstructions } from "../prompts/customer-analysis"
import { customerAnalysisResponseSchema, parseCustomerAnalysis } from "../schemas/customer-analysis"
import { draftsResponseSchema, parseDrafts, parseObservations, visionResponseSchema } from "../schemas/content-generation"

type Options = {
  config: AiConfig & { model: string; visionModel: string }
  key: string
  baseURL?: string
  provider: "deepseek" | "openai"
  prices: PriceTable
}

type Invocation = {
  task: AiUsage["task"]
  model: string
  input: string | ResponseInput
  instructions?: string
  maxTokens: number
  schema?: { name: string; definition: Record<string, unknown> }
}

// Bump for changes to vision validation or request semantics outside the hashed prompt and schema.
const visionCacheVersion = 1
const readImagePrompt = "请读取图片并记录可确认的营销素材信息。"
// Synthetic 64 × 64 PNG with a black square on a white background.
const healthImage = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAApElEQVR4nO3ZQQqAMBADwPn/p+Mjeig1GfAqItpuEykn5aSclJNyUk7KSTkpJ+WknJSTclJOykk5xzfg6rUXcMjxDfYF2C9ga4AtgrYL2DZoc4ANQjYJ2ihsZwE7DNlp0I7DlgdYIGKJkEVilglaKGqpsMXi1gtYMWLNkFVj1g1aOWrtsH/U46+TclJOykk5KSflpJyUk3JSTspJOSkn5dx+gNs+SzvO/qwjqjYAAAAASUVORK5CYII="
const retryInstructions = "上一次返回未通过结构校验。严格遵守给定结构、字段限制和指定版本，只返回符合结构的数据。"

function imageInput(text: string, image: string, detail: "auto" | "low"): ResponseInput {
  return [{
    role: "user",
    content: [
      { type: "input_text", text },
      { type: "input_image", image_url: image, detail },
    ],
  }]
}

function tokenCount(value: number | undefined | null): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function calculateUsage(
  provider: string,
  requestedModel: string,
  model: string,
  prices: PriceTable,
  usage?: ResponseUsage | null,
) {
  const inputTokens = tokenCount(usage?.input_tokens)
  const reportedCachedTokens = tokenCount(usage?.input_tokens_details?.cached_tokens)
  const cachedInputTokens = inputTokens != null && reportedCachedTokens != null
    ? Math.min(reportedCachedTokens, inputTokens)
    : null
  const outputTokens = tokenCount(usage?.output_tokens)
  const price = prices[`${provider}:${model}`] ?? prices[`${provider}:${requestedModel}`]
  const estimatedCostUsd = price && inputTokens != null && outputTokens != null
    ? ((inputTokens - (cachedInputTokens ?? 0)) * price.input
      + (cachedInputTokens ?? 0) * price.cachedInput
      + outputTokens * price.output) / 1_000_000
    : null
  return { inputTokens, cachedInputTokens, outputTokens, estimatedCostUsd }
}

function upstreamError(error: unknown): AppError {
  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new AppError(504, "AI_TIMEOUT", "模型响应超时，请稍后重试。")
  }
  if (error instanceof OpenAI.APIError) {
    if (error.status === 401 || error.status === 403) {
      return new AppError(502, "AI_AUTH_FAILED", "AI 服务拒绝鉴权，请检查 API Key 和模型访问权限。")
    }
    if (error.status === 429) {
      return new AppError(429, "AI_RATE_LIMITED", "模型请求受到限制，请检查余额或稍后重试。")
    }
    if (error.status === 400 || error.status === 404) {
      return new AppError(502, "AI_REQUEST_REJECTED", "AI 服务拒绝请求，请检查服务地址、模型 ID 和模型能力。")
    }
  }
  return new AppError(502, "AI_UPSTREAM_ERROR", "AI 服务暂时无法响应，请稍后重试。")
}

function isRefused(response: Response): boolean {
  if (response.incomplete_details?.reason === "content_filter") return true
  return (response.output ?? []).some((item) => item.type === "message"
    && (item.content ?? []).some((part) => part.type === "refusal"))
}

export function createResponsesProvider({ config, key, baseURL, provider, prices }: Options): AiProvider {
  const client = new OpenAI({ apiKey: key, baseURL: baseURL ?? null, timeout: 40_000, maxRetries: 0 })
  const endpoint = new URL(client.baseURL).toString().replace(/\/$/u, "")
  const visionCacheKey = createHash("sha256").update(JSON.stringify([
    provider,
    endpoint,
    config.visionModel,
    visionCacheVersion,
    imageInstructions,
    readImagePrompt,
    visionResponseSchema,
  ])).digest("hex")

  async function run<T>(
    invocation: Invocation,
    parse: (value: string) => T | null,
    onUsage: UsageSink,
  ): Promise<T> {
    const { task, model, input, instructions, maxTokens, schema } = invocation
    const attempts = schema ? 2 : 1

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const request: ResponseCreateParamsNonStreaming = {
        model,
        input,
        instructions: attempt ? `${instructions}\n${retryInstructions}` : instructions,
        max_output_tokens: attempt ? Math.round(maxTokens * 1.35) : maxTokens,
        store: false,
        ...(provider === "deepseek" && { reasoning: { effort: "none" } }),
        ...(schema && { text: { format: { type: "json_schema", name: schema.name, schema: schema.definition, strict: true } } }),
      }
      const createdAt = new Date().toISOString()
      let response: Response

      try {
        response = await client.responses.create(request)
      } catch (error) {
        await onUsage({ provider, model, task, status: "error", createdAt, ...calculateUsage(provider, model, model, prices) })
        throw upstreamError(error)
      }

      const responseModel = response.model || model
      const usage = calculateUsage(provider, model, responseModel, prices, response.usage)
      const refused = isRefused(response)
      const failed = response.status === "failed" || Boolean(response.error)
      const parsed = refused || failed || response.status === "incomplete"
        ? null
        : parse(response.output_text ?? "")
      const status = parsed !== null ? "success" : refused || failed ? "error" : "invalid"
      await onUsage({ provider, model: responseModel, task, status, createdAt, ...usage })

      if (parsed !== null) return parsed
      if (refused) throw new AppError(422, "AI_CONTENT_REFUSED", "模型拒绝处理本次素材，请调整描述或图片后重试。")
      if (failed) throw new AppError(502, "AI_UPSTREAM_ERROR", "AI 服务暂时无法完成请求，请稍后重试。")
    }

    if (task === "health") {
      throw new AppError(502, "AI_HEALTH_INVALID_RESPONSE", "模型未通过连接测试，请检查文本生成和图片理解模型配置。")
    }
    throw new AppError(502, "AI_INVALID_OUTPUT", "模型连续返回无效结果，请简化输入或稍后重试。")
  }

  return {
    config,
    visionCacheKey,
    analyzeImage(dataUrl, onUsage) {
      return run({
        task: "vision",
        model: config.visionModel,
        instructions: imageInstructions,
        input: imageInput(readImagePrompt, dataUrl, "auto"),
        maxTokens: 850,
        schema: { name: "image_observation", definition: visionResponseSchema },
      }, parseObservations, onUsage)
    },
    generate(input, observations, types, onUsage) {
      return run({
        task: "generation",
        model: config.model,
        instructions: generationInstructions,
        input: generationMessage(input, observations, types),
        maxTokens: types.length === 1 ? 850 : 2200,
        schema: { name: "marketing_drafts", definition: draftsResponseSchema },
      }, (value) => parseDrafts(value, types), onUsage)
    },
    analyzeCustomer(input, onUsage) {
      return run({
        task: "customer_analysis",
        model: config.model,
        input: JSON.stringify(input),
        instructions: customerAnalysisInstructions,
        maxTokens: 2500,
        schema: { name: "customer_analysis", definition: customerAnalysisResponseSchema },
      }, parseCustomerAnalysis, onUsage)
    },
    async test(onUsage) {
      if (config.model !== config.visionModel) {
        await run({
          task: "health",
          model: config.model,
          input: "仅回复 OK。",
          maxTokens: 40,
        }, (value) => /^ok[。.!！]?$/iu.test(value.trim()) ? true : null, onUsage)
      }

      await run({
        task: "health",
        model: config.visionModel,
        input: imageInput("图片中央的黑色图形是什么？只用英文单词 circle 或 square 回答。", healthImage, "low"),
        maxTokens: 64,
      }, (value) => /^square[。.!！]?$/iu.test(value.trim()) ? true : null, onUsage)
    },
  }
}
