import { z } from "zod"
import type { AiConfig } from "../contracts"
import { isPublicDemo } from "../customer/app-mode"
import { AppError } from "../errors"
import type { AiProvider } from "./ai-provider"
import { createMockProvider } from "./providers/mock-provider"
import { createResponsesProvider } from "./providers/openai-provider"

const providers = {
  deepseek: {
    envPrefix: "DEEPSEEK",
    endpoint: "https://api.deepseek.com",
  },
  openai: {
    envPrefix: "OPENAI",
    endpoint: undefined,
  },
} as const

const ratesSchema = z.record(z.string(), z.strictObject({
  input: z.number().finite().nonnegative(),
  cachedInput: z.number().finite().nonnegative(),
  output: z.number().finite().nonnegative(),
}))

export type PriceTable = z.infer<typeof ratesSchema>

function parseRates(value: string | undefined): PriceTable {
  if (!value?.trim()) return {}

  try {
    return ratesSchema.parse(JSON.parse(value))
  } catch {
    throw new AppError(503, "AI_PRICING_CONFIG_INVALID", "AI 费率配置无效，请检查服务端环境变量 AI_PRICES_USD_PER_MILLION。")
  }
}

function isValidEndpoint(value: string): boolean {
  try {
    const endpoint = new URL(value)
    return ["http:", "https:"].includes(endpoint.protocol)
      && !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash
  } catch {
    return false
  }
}

function getAiOptions() {
  const selected = process.env.AI_PROVIDER?.trim().toLowerCase() || "deepseek"
  const provider: keyof typeof providers | null = selected === "deepseek" || selected === "openai" ? selected : null
  const envPrefix = provider ? providers[provider].envPrefix : null
  const key = envPrefix ? process.env[`${envPrefix}_API_KEY`]?.trim() : undefined
  const model = envPrefix ? process.env[`${envPrefix}_MODEL`]?.trim() || null : null
  const visionModel = (envPrefix ? process.env[`${envPrefix}_VISION_MODEL`]?.trim() : null) || model
  const endpoint = envPrefix ? process.env[`${envPrefix}_BASE_URL`]?.trim() : undefined
  const baseURL = endpoint || (provider ? providers[provider].endpoint : undefined)

  const config: AiConfig = {
    provider: provider ?? selected,
    keyConfigured: Boolean(key),
    model,
    visionModel,
    mode: "unconfigured",
  }

  if (isPublicDemo()) {
    return { config: { ...config, mode: "mock" as const, keyConfigured: false }, provider, baseURL }
  }
  if (!provider) {
    config.issue = "服务端 AI_PROVIDER 必须配置为 deepseek 或 openai。"
  } else if (!key && process.env.AI_MOCK_ENABLED === "1") {
    config.mode = "mock"
  } else if (!key) {
    config.issue = `请设置 ${envPrefix}_API_KEY，或启用 Mock 演示模式。`
  } else if (!model) {
    config.issue = `请设置 ${envPrefix}_MODEL，指定文本生成模型。`
  } else if (endpoint && !isValidEndpoint(endpoint)) {
    config.issue = `${envPrefix}_BASE_URL 必须是有效的 HTTP 或 HTTPS 服务地址。`
  } else {
    config.mode = "live"
  }

  return { config, provider, key, baseURL }
}

export function getAiConfig(): AiConfig {
  return getAiOptions().config
}

export function getAiProvider(): AiProvider {
  const { config, provider, key, baseURL } = getAiOptions()
  if (config.mode === "mock") return createMockProvider(config)
  if (!provider || !key || !config.model || !config.visionModel || config.mode !== "live") {
    throw new AppError(503, "AI_NOT_CONFIGURED", config.issue ?? "请完成服务端 AI 配置。")
  }

  return createResponsesProvider({
    config: { ...config, model: config.model, visionModel: config.visionModel },
    key,
    baseURL,
    provider,
    prices: parseRates(process.env.AI_PRICES_USD_PER_MILLION),
  })
}
