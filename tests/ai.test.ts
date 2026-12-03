import assert from "node:assert/strict"
import { createServer } from "node:http"
import { test, type TestContext } from "node:test"
import sharp from "sharp"
import { type GenerationInput, type VariantDraft, type VariantType } from "../src/lib/contracts"
import { getAiConfig, getAiProvider, type AiUsage } from "../src/lib/ai"
import { exampleInput } from "../src/lib/example"
import { calculateUsage, createResponsesProvider } from "../src/lib/ai/providers/openai-provider"
import { parseDrafts, parseObservations } from "../src/lib/ai/schemas/content-generation"

const generation: GenerationInput = {
  platform: "xiaohongshu",
  tone: "natural",
  description: "山野浅烘咖啡豆，带柑橘与茉莉香气。",
  audience: "喜欢手冲的咖啡爱好者",
  assetIds: [],
  extraRequirements: "",
}

function draft(variantType: VariantType, body: string): VariantDraft {
  return {
    variantType,
    title: "浅烘咖啡豆怎么选",
    body,
    hashtags: ["手冲咖啡"],
    callToAction: "",
    styleNotes: "从具体的冲煮偏好切入。",
    complianceNotes: "",
  }
}

function upstreamReply(text: string) {
  return {
    object: "response",
    status: "completed",
    model: "fixture-snapshot",
    output: [{ type: "message", content: [{ type: "output_text", text }] }],
    usage: {
      input_tokens: 300,
      output_tokens: 100,
      total_tokens: 400,
      input_tokens_details: { cached_tokens: 30 },
      output_tokens_details: { reasoning_tokens: 0 },
    },
  }
}

type TestReply = { status?: number; body: object }

async function fixtureProvider(t: TestContext, replies: TestReply[], visionModel = "fixture-vision") {
  const requests: { path?: string; authorization?: string; body: Record<string, unknown> }[] = []
  const server = createServer(async (request, response) => {
    const chunks: Uint8Array[] = []
    for await (const chunk of request) chunks.push(chunk as Uint8Array)
    requests.push({
      path: request.url,
      authorization: request.headers.authorization,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    })
    const reply = replies.shift() ?? { status: 500, body: { error: { message: "Unexpected request" } } }
    response.writeHead(reply.status ?? 200, { "content-type": "application/json" })
    response.end(JSON.stringify(reply.body))
  })

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve())
  }))

  const address = server.address()
  assert.ok(address && typeof address === "object")
  const baseURL = `http://127.0.0.1:${address.port}`
  const provider = createResponsesProvider({
    config: {
      provider: "deepseek",
      mode: "live",
      model: "fixture-text",
      visionModel,
      keyConfigured: true,
    },
    provider: "deepseek",
    key: "fixture-only-key",
    baseURL,
    prices: { "deepseek:fixture-text": { input: 0.3, cachedInput: 0.006, output: 1.2 } },
  })
  return { provider, requests, baseURL }
}

test("validate exactly the requested variants and reject duplicate drafts and bad JSON", () => {
  const professional = draft("professional", "以口味和冲煮方式介绍这款咖啡豆。")
  const natural = draft("natural", "周末泡一杯偏清爽的手冲。")
  const requested: VariantType[] = ["natural", "professional"]
  assert.deepEqual(parseDrafts(JSON.stringify({ variants: [professional, natural] }), requested), [natural, professional])
  assert.equal(parseDrafts(JSON.stringify({ variants: [professional, { ...natural, body: professional.body + "！" }] }), requested), null)
  assert.equal(parseDrafts(JSON.stringify({ variants: [professional, { ...natural, variantType: "professional" }] }), requested), null)
  assert.equal(parseDrafts("不是 JSON", requested), null)
  assert.equal(parseObservations('{"subject":"咖啡豆"}'), null)
})

test("require explicit mock and choose live when a real key and model are configured", async (t) => {
  const settings = ["AI_PROVIDER", "AI_MOCK_ENABLED", "DEEPSEEK_API_KEY", "DEEPSEEK_MODEL", "DEEPSEEK_VISION_MODEL", "DEEPSEEK_BASE_URL"]
  const previous = settings.map((name) => [name, process.env[name]] as const)
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  for (const [name] of previous) delete process.env[name]
  assert.equal(getAiConfig().mode, "unconfigured")
  assert.throws(getAiProvider, { code: "AI_NOT_CONFIGURED" })

  process.env.AI_MOCK_ENABLED = "1"
  const mock = getAiProvider()
  assert.equal(mock.config.mode, "mock")
  assert.equal(mock.visionCacheKey, null)
  const records: AiUsage[] = []
  const result = await mock.generate(generation, [], ["natural", "professional", "conversion"], (usage) => { records.push(usage) })
  assert.equal(new Set(result.map((item) => item.body)).size, 3)
  assert.ok(result.every((item) => item.styleNotes.includes("演示文案")))
  assert.equal(records.length, 0)

  const examples = await mock.generate(exampleInput, [], ["professional", "natural", "conversion"], (usage) => { records.push(usage) })
  assert.equal(new Set(examples.map(({ body }) => body)).size, 3)
  assert.ok(examples.every(({ body, complianceNotes }) => body.includes("茉莉") && complianceNotes.includes("虚构示例")))
  assert.ok(examples.every(({ body }) => /埃塞俄比亚.*哥伦比亚/u.test(body)))
  assert.equal(records.length, 0)

  process.env.DEEPSEEK_API_KEY = "fixture-key"
  assert.equal(getAiConfig().mode, "unconfigured")
  process.env.DEEPSEEK_MODEL = "environment-model"
  assert.equal(getAiConfig().mode, "live")
  assert.equal(getAiConfig().visionModel, "environment-model")
  assert.ok(!JSON.stringify(getAiConfig()).includes("fixture-key"))
})

test("invalid structured output is retried once and both attempts retain metering", async (t) => {
  const expected = draft("natural", "周末泡一杯偏清爽的手冲。")
  const { provider, requests } = await fixtureProvider(t, [
    { body: upstreamReply("{}") },
    { body: upstreamReply(JSON.stringify({ variants: [expected] })) },
  ])
  const records: AiUsage[] = []
  const result = await provider.generate(generation, [], ["natural"], (usage) => { records.push(usage) })
  assert.deepEqual(result, [expected])
  assert.deepEqual(records.map((record) => record.status), ["invalid", "success"])
  assert.deepEqual(records.map((record) => record.inputTokens), [300, 300])
  assert.ok(Math.abs(records[1].estimatedCostUsd! - 0.00020118) < 1e-12)
  assert.equal(requests.length, 2)
  assert.equal(requests[0].path, "/responses")
  assert.equal(requests[0].authorization, "Bearer fixture-only-key")
  assert.deepEqual(requests[0].body.reasoning, { effort: "none" })
  assert.equal(requests[0].body.store, false)
  assert.ok(!JSON.stringify(requests[0].body.input).includes("data:image"))
  assert.match(String(requests[1].body.instructions), /上一次返回未通过结构校验/u)
})

test("send an image to the configured vision model and stop after repeated invalid output", async (t) => {
  const observation = {
    subject: "咖啡豆包装",
    scene: "木桌",
    visibleText: ["山野"],
    visualElements: ["白色包装袋"],
    theme: "手冲咖啡",
    marketingDetails: ["包装袋为白色"],
    uncertainties: ["产地说明模糊"],
  }
  const { provider, requests } = await fixtureProvider(t, [
    { body: upstreamReply(JSON.stringify(observation)) },
    { body: upstreamReply("无效 JSON") },
    { body: upstreamReply("{}") },
  ])
  const records: AiUsage[] = []
  const record = (usage: AiUsage) => { records.push(usage) }
  assert.deepEqual(await provider.analyzeImage("data:image/webp;base64,ZmFrZQ==", record), observation)
  assert.equal(requests[0].body.model, "fixture-vision")
  assert.match(JSON.stringify(requests[0].body.input), /data:image\/webp;base64,/u)
  await assert.rejects(provider.generate(generation, [observation], ["natural"], record), { code: "AI_INVALID_OUTPUT" })
  assert.equal(requests.length, 3)
  assert.equal(records[0].estimatedCostUsd, null)
  assert.deepEqual(records.map((item) => item.status), ["success", "invalid", "invalid"])
})

test("upstream authentication errors are recorded, redacted and never retried as mock", async (t) => {
  const { provider, requests } = await fixtureProvider(t, [
    { status: 401, body: { error: { message: "request included fixture-only-key" } } },
  ])
  const records: AiUsage[] = []
  await assert.rejects(provider.generate(generation, [], ["natural"], (usage) => { records.push(usage) }), (error) => {
    assert.ok(error instanceof Error)
    assert.doesNotMatch(error.message, /fixture-only-key/u)
    assert.equal((error as { code?: string }).code, "AI_AUTH_FAILED")
    return true
  })
  assert.equal(requests.length, 1)
  assert.equal(records[0].status, "error")
  assert.equal(records[0].inputTokens, null)
  assert.equal(records[0].estimatedCostUsd, null)
  assert.equal(calculateUsage("deepseek", "fixture", "fixture", {}).outputTokens, null)
})

test("check each configured model and decode the built-in vision probe", async (t) => {
  const { provider, requests } = await fixtureProvider(t, [
    { body: upstreamReply("OK") },
    { body: upstreamReply("square") },
  ])
  const records: AiUsage[] = []
  await provider.test((usage) => { records.push(usage) })
  assert.deepEqual(requests.map(({ body }) => body.model), ["fixture-text", "fixture-vision"])
  assert.equal(requests[0].body.input, "仅回复 OK。")
  const probe = requests[1].body.input as { content: { type: string; image_url?: string }[] }[]
  const image = probe[0].content.find(({ type }) => type === "input_image")?.image_url
  assert.ok(image && image.startsWith("data:image/png;base64,"))
  const bytes = Buffer.from(image.split(",")[1], "base64")
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  assert.deepEqual([info.width, info.height], [64, 64])
  assert.deepEqual([...data.subarray(0, 3)], [255, 255, 255])
  const center = (32 * info.width + 32) * info.channels
  assert.deepEqual([...data.subarray(center, center + 3)], [0, 0, 0])
  assert.deepEqual(records.map(({ task, status }) => [task, status]), [["health", "success"], ["health", "success"]])
})

test("run only the image probe for an identical model and reject an incorrect answer", async (t) => {
  const { provider, requests } = await fixtureProvider(t, [{ body: upstreamReply("circle") }], "fixture-text")
  const records: AiUsage[] = []
  await assert.rejects(provider.test((usage) => { records.push(usage) }), { code: "AI_HEALTH_INVALID_RESPONSE" })
  assert.equal(requests.length, 1)
  assert.match(JSON.stringify(requests[0].body.input), /input_image/u)
  assert.deepEqual(records.map(({ task, status }) => [task, status]), [["health", "invalid"]])
})

test("separate vision cache keys by effective endpoint and vision model", () => {
  function cacheKey(baseURL: string, visionModel: string) {
    return createResponsesProvider({
      config: { provider: "deepseek", mode: "live", model: "text", visionModel, keyConfigured: true },
      provider: "deepseek",
      key: "fixture-only-key",
      baseURL,
      prices: {},
    }).visionCacheKey
  }
  const key = cacheKey("https://api.deepseek.com", "vision")
  assert.match(key ?? "", /^[a-f0-9]{64}$/u)
  assert.equal(key, cacheKey("https://api.deepseek.com/", "vision"))
  assert.notEqual(key, cacheKey("https://api.deepseek.com", "vision-other"))
  assert.notEqual(key, cacheKey("https://api.deepseek.com/v1", "vision"))
  assert.notEqual(key, cacheKey("https://other.invalid", "vision"))
})

test("recognize refusals without sending the same request again", async (t) => {
  const { provider, requests } = await fixtureProvider(t, [
    {
      body: {
        ...upstreamReply(""),
        output: [{ type: "message", content: [{ type: "refusal", refusal: "cannot comply" }] }],
      },
    },
  ])
  const records: AiUsage[] = []
  await assert.rejects(provider.generate(generation, [], ["natural"], (usage) => { records.push(usage) }), {
    code: "AI_CONTENT_REFUSED",
  })
  assert.equal(requests.length, 1)
  assert.equal(records[0].inputTokens, 300)
  assert.equal(records[0].status, "error")
})


test("select OpenAI by environment, normalize an empty endpoint and send a compatible Responses request", async (t) => {
  const expected = draft("natural", "试试周末的清爽手冲。")
  const { requests, baseURL } = await fixtureProvider(t, [{ body: upstreamReply(JSON.stringify({ variants: [expected] })) }])
  const env = {
    AI_PROVIDER: "openai",
    OPENAI_API_KEY: "openai-fixture-key",
    OPENAI_MODEL: "chosen-openai-model",
    OPENAI_VISION_MODEL: "",
    OPENAI_BASE_URL: "   ",
    AI_PRICES_USD_PER_MILLION: "",
  }
  const previous = Object.keys(env).map((name) => [name, process.env[name]] as const)
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  Object.assign(process.env, env)

  assert.match(getAiProvider().visionCacheKey ?? "", /^[a-f0-9]{64}$/u)
  process.env.OPENAI_BASE_URL = baseURL + "/v1"
  const provider = getAiProvider()
  assert.deepEqual(await provider.generate(generation, [], ["natural"], () => undefined), [expected])
  assert.equal(requests[0].path, "/v1/responses")
  assert.equal(requests[0].authorization, "Bearer openai-fixture-key")
  assert.equal(requests[0].body.model, "chosen-openai-model")
  assert.equal(requests[0].body.reasoning, undefined)
})
