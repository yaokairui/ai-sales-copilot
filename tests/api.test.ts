import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import Database from "better-sqlite3";
import sharp from "sharp";
import { GET as downloadAsset, DELETE as deleteAsset } from "../src/app/api/assets/[id]/route";
import { POST as uploadAssets } from "../src/app/api/assets/route";
import { POST as regenerate } from "../src/app/api/generations/[id]/regenerate/route";
import { DELETE as deleteGeneration, GET as readGeneration, PATCH as editGeneration } from "../src/app/api/generations/[id]/route";
import { GET as listGenerations, POST as generate } from "../src/app/api/generations/route";
import { GET as readHealth, POST as checkHealth } from "../src/app/api/health/ai/route";
import { limits, variantTypes, type AiConfig, type Asset, type ConnectionCheck, type Generation, type GenerationEvent, type GenerationInput } from "../src/lib/contracts";
import { getDatabase } from "../src/lib/db";

const origin = "http://localhost:3100";
const input: GenerationInput = {
  platform: "xiaohongshu",
  tone: "natural",
  description: "一款带柑橘香气的浅烘咖啡豆。",
  audience: "手冲咖啡爱好者",
  extraRequirements: "不提及价格。",
  assetIds: [],
};

function isolate(t: TestContext, mock = false) {
  const directory = mkdtempSync(join(tmpdir(), "sales-copilot-api-"));
  const names = [
    "DATA_DIR", "AI_PROVIDER", "AI_MOCK_ENABLED", "AI_PRICES_USD_PER_MILLION",
    "DEEPSEEK_API_KEY", "DEEPSEEK_BASE_URL", "DEEPSEEK_MODEL", "DEEPSEEK_VISION_MODEL",
  ];
  const original = names.map((key) => [key, process.env[key]] as const);
  for (const key of names) delete process.env[key];
  process.env.DATA_DIR = directory;
  process.env.AI_PROVIDER = "deepseek";
  if (mock) process.env.AI_MOCK_ENABLED = "1";

  t.after(() => {
    try {
      if (existsSync(join(directory, "studio.sqlite"))) getDatabase().$client.close();
      rmSync(directory, { recursive: true });
    } finally {
      for (const [key, value] of original) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  return directory;
}

function request(path: string, method = "GET", value?: unknown) {
  return new Request(origin + path, {
    method,
    ...(value === undefined ? {} : {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value),
    }),
  });
}

function idContext(id: string) {
  return { params: Promise.resolve({ id }) };
}

function file(bytes: Buffer, name: string, type = "image/png") {
  return new File([new Uint8Array(bytes)], name, { type });
}

async function makePng(color: string, width = 36, height = 32) {
  return sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
}

function multipart(...files: File[]) {
  const form = new FormData();
  for (const file of files) form.append("files", file);
  return new Request(origin + "/api/assets", { method: "POST", body: form });
}

function forDraft(base: Request, draftId: string) {
  const headers = new Headers(base.headers);
  headers.set("X-Asset-Draft", draftId);
  return new Request(base, { headers });
}

async function data<T>(response: Response, status = 200) {
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify(payload));
  assert.ok("data" in payload);
  return payload.data as T;
}

async function expectError(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  const payload = await response.json();
  assert.equal(payload.error?.code, code);
  assert.ok(payload.error?.message);
}

async function readEvents(response: Response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Type") ?? "", /^application\/x-ndjson/);
  return (await response.text()).trim().split("\n").map((line) => JSON.parse(line) as GenerationEvent);
}

async function result(response: Response, assets = false) {
  const events = await readEvents(response);
  assert.deepEqual(events.filter((event) => event.type === "progress").map((event) => event.stage),
    assets ? ["preparing", "vision", "writing", "saving"] : ["preparing", "writing", "saving"]);
  const terminal = events.at(-1);
  assert.equal(terminal?.type, "result", JSON.stringify(terminal));
  return terminal.data;
}

test("unconfigured generation fails explicitly and malformed or foreign requests do not create history", async (t) => {
  isolate(t);
  const health = await data<AiConfig>(await readHealth());
  assert.equal(health.mode, "unconfigured");
  assert.equal(health.keyConfigured, false);
  const connection = await data<ConnectionCheck>(await checkHealth(request("/api/health/ai", "POST")));
  assert.equal(connection.connected, false);

  await expectError(await generate(request("/api/generations", "POST", input)), 503, "AI_NOT_CONFIGURED");
  await expectError(await generate(request("/api/generations", "POST", { ...input, description: " " })), 400, "INVALID_INPUT");
  await expectError(await generate(request("/api/generations", "POST", { ...input, description: "a".repeat(132 * 1024) })), 413, "REQUEST_TOO_LARGE");
  await expectError(await generate(new Request(origin + "/api/generations", {
    method: "POST", body: "{", headers: { "Content-Type": "application/json" },
  })), 400, "INVALID_BODY");
  await expectError(await generate(new Request(origin + "/api/generations", {
    method: "POST", body: JSON.stringify(input),
    headers: { "Content-Type": "application/json", Origin: "http://not-local.example" },
  })), 403, "INVALID_ORIGIN");
  await expectError(await listGenerations(request("/api/generations?platform=unsupported")), 400, "INVALID_INPUT");
  assert.deepEqual(await data<Generation[]>(await listGenerations(request("/api/generations"))), []);
});

test("reject an invalid upload batch atomically and enforce count, size and actual image format", async (t) => {
  const directory = isolate(t, true);
  const png = file(await makePng("#193e24"), "good.png");
  const mismatch = file(await makePng("#eedfa0"), "wrong.webp", "image/webp");

  await expectError(await uploadAssets(multipart(png, mismatch)), 415, "INVALID_IMAGE");
  await expectError(await uploadAssets(multipart(...Array.from({ length: 6 }, () => png))), 400, "IMAGE_COUNT");
  const tooLarge = new File([new Uint8Array(limits.imageBytes + 1)], "oversize.png", { type: "image/png" });
  await expectError(await uploadAssets(multipart(tooLarge)), 413, "IMAGE_TOO_LARGE");
  await expectError(await uploadAssets(multipart(new File([], "empty.png", { type: "image/png" }))), 400, "EMPTY_FILE");
  assert.equal(existsSync(join(directory, "uploads")), false);
});

test("resize actual uploads, deduplicate based on content, and serve by private asset ID", async (t) => {
  const directory = isolate(t, true);
  const png = await makePng("#2c4e3a", 2200, 1100);
  const [asset, extra] = await data<Asset[]>(await uploadAssets(multipart(
    file(png, "first.png"), file(png, "duplicate.png"),
  )), 201);
  assert.equal(extra, undefined);
  const [secondUpload] = await data<Asset[]>(await uploadAssets(multipart(file(png, "renamed.png"))), 201);
  assert.deepEqual(asset, secondUpload);
  assert.equal(asset.mimeType, "image/webp");
  assert.deepEqual([asset.width, asset.height], [1600, 800]);
  assert.ok(!("storageKey" in asset));
  assert.ok(!("contentHash" in asset));
  assert.equal(readdirSync(join(directory, "uploads")).length, 1);

  const response = await downloadAsset(request("/api/assets/" + asset.id), idContext(asset.id));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "image/webp");
  assert.match(response.headers.get("Cache-Control") ?? "", /private/);
  const served = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.equal(served.width, 1600);
  await expectError(await downloadAsset(request("/api/assets/invalid"), idContext("../../studio.sqlite")), 400, "INVALID_INPUT");
  await data(await deleteAsset(request("/api/assets/" + asset.id, "DELETE"), idContext(asset.id)));
  await expectError(await downloadAsset(request("/api/assets/" + asset.id), idContext(asset.id)), 404, "ASSET_NOT_FOUND");
  assert.deepEqual(readdirSync(join(directory, "uploads")), []);
});

test("release shared image claims without removing the bytes used by another draft", async (t) => {
  const directory = isolate(t, true);
  const [author, collaborator, nextDraft] = Array.from({ length: 3 }, () => randomUUID());
  const bytes = await makePng("#427351");
  const upload = (draftId: string) => uploadAssets(forDraft(multipart(file(bytes, "same.png")), draftId));
  const [asset] = await data<Asset[]>(await upload(author), 201);
  const [shared] = await data<Asset[]>(await upload(collaborator), 201);
  assert.equal(shared.id, asset.id);
  assert.equal(readdirSync(join(directory, "uploads")).length, 1);

  const path = "/api/assets/" + asset.id;
  const context = idContext(asset.id);
  await data(await deleteAsset(forDraft(request(path, "DELETE"), author), context));
  await expectError(await deleteAsset(request(path, "DELETE"), context), 409, "ASSET_IN_USE");
  assert.equal((await downloadAsset(request(path), context)).status, 200);

  const generation = await result(await generate(forDraft(request("/api/generations", "POST", {
    ...input, assetIds: [asset.id],
  }), collaborator)), true);
  const [nextAsset] = await data<Asset[]>(await upload(nextDraft), 201);
  assert.equal(nextAsset.id, asset.id);
  await data(await deleteGeneration(request("/api/generations/" + generation.id, "DELETE"), idContext(generation.id)));
  assert.equal((await downloadAsset(request(path), context)).status, 200);

  await data(await deleteAsset(forDraft(request(path, "DELETE"), nextDraft), context));
  await expectError(await downloadAsset(request(path), context), 404, "ASSET_NOT_FOUND");
  assert.deepEqual(readdirSync(join(directory, "uploads")), []);
});

test("preserve the Mock marker, image order and saved copy across history, edit, regeneration and deletion", async (t) => {
  const directory = isolate(t, true);
  const health = await data<ConnectionCheck>(await checkHealth(request("/api/health/ai", "POST")));
  assert.equal(health.mode, "mock");
  assert.equal(health.connected, false);

  const [first, second] = await data<Asset[]>(await uploadAssets(multipart(
    file(await makePng("#678e7a"), "front.png"), file(await makePng("#f0c86f"), "back.png"),
  )), 201);
  const assetIds = [second.id, first.id];
  const original = await result(await generate(request("/api/generations", "POST", { ...input, assetIds })), true);
  const newest = await result(await generate(request("/api/generations", "POST", {
    ...input, platform: "wechat", assetIds: [first.id],
  })), true);

  assert.equal(original.status, "completed");
  assert.equal(original.provider, "mock");
  assert.deepEqual(original.assetIds, assetIds);
  assert.deepEqual(original.assets.map(({ id }) => id), assetIds);
  assert.deepEqual(original.variants.map(({ variantType }) => variantType), variantTypes);
  assert.equal(new Set(original.variants.map(({ body }) => body)).size, 3);
  assert.ok(original.variants.every(({ provider }) => provider === "mock"));
  assert.deepEqual(await data<Generation[]>(await listGenerations(request("/api/generations?platform=wechat"))), [newest]);
  const ordered = await data<Generation[]>(await listGenerations(request("/api/generations")));
  assert.deepEqual(new Set(ordered.map(({ id }) => id)), new Set([original.id, newest.id]));
  assert.deepEqual(await data<Generation[]>(await listGenerations(request(`/api/generations?before=${ordered[0].id}`))), ordered.slice(1));

  const originalContext = idContext(original.id);
  const originalPath = "/api/generations/" + original.id;
  const manual = { ...original.variants[0], title: "手动编辑的标题", body: "这段正文已手工核实。", hashtags: ["咖啡试喝"] };
  const editResponse = await data<Generation>(await editGeneration(request(originalPath, "PATCH", {
    variants: [{ ...manual, provider: "deepseek" }], expectedUpdatedAt: original.updatedAt,
  }), originalContext));
  assert.equal(editResponse.variants[0].title, manual.title);
  assert.equal(editResponse.variants[0].body, manual.body);
  assert.deepEqual(editResponse.variants[0].hashtags, manual.hashtags);
  assert.equal(editResponse.variants[0].provider, "mock");
  assert.deepEqual(editResponse.variants.slice(1), original.variants.slice(1));

  await expectError(await editGeneration(request(originalPath, "PATCH", {
    variants: [{ ...manual, title: "来自旧标签页" }], expectedUpdatedAt: original.updatedAt,
  }), originalContext), 409, "GENERATION_CHANGED");
  assert.deepEqual(await data<Generation>(await readGeneration(request(originalPath), originalContext)), editResponse);

  const regenerationPath = originalPath + "/regenerate";
  const regenerated = await result(await regenerate(request(regenerationPath, "POST", { variantType: "natural" }), originalContext), true);
  assert.equal(regenerated.id, original.id);
  assert.deepEqual(regenerated.variants[0], editResponse.variants[0]);
  assert.notEqual(regenerated.variants[1].id, editResponse.variants[1].id);
  assert.equal(regenerated.variants[1].variantType, "natural");
  assert.deepEqual(regenerated.variants[2], editResponse.variants[2]);

  const replaced = await result(await regenerate(request(regenerationPath, "POST", {}), originalContext), true);
  assert.equal(replaced.id, original.id);
  assert.ok(replaced.variants.every((variant, index) => variant.id !== regenerated.variants[index].id));
  await expectError(await deleteAsset(request(`/api/assets/${first.id}`, "DELETE"), idContext(first.id)), 409, "ASSET_IN_USE");
  await data(await deleteGeneration(request(originalPath, "DELETE"), originalContext));
  await expectError(await readGeneration(request(originalPath), originalContext), 404, "GENERATION_NOT_FOUND");
  await expectError(await downloadAsset(request("/api/assets/" + second.id), idContext(second.id)), 404, "ASSET_NOT_FOUND");
  assert.equal((await downloadAsset(request("/api/assets/" + first.id), idContext(first.id))).status, 200);
  assert.equal(readdirSync(join(directory, "uploads")).length, 1);
  await data(await deleteGeneration(request("/api/generations/" + newest.id, "DELETE"), idContext(newest.id)));
  assert.deepEqual(readdirSync(join(directory, "uploads")), []);
});

test("an unavailable image ends the generation stream with an error and leaves no record", async (t) => {
  isolate(t, true);
  const response = await generate(request("/api/generations", "POST", { ...input, assetIds: [randomUUID()] }));
  const events = await readEvents(response);
  assert.equal(events[0].type, "progress");
  const failure = events.at(-1);
  assert.equal(failure?.type, "error");
  assert.equal(failure.error.code, "ASSET_NOT_FOUND");
  assert.deepEqual(await data<Generation[]>(await listGenerations(request("/api/generations"))), []);
});

test("reuse live image observations across concurrent requests and persist actual upstream usage", async (t) => {
  const directory = isolate(t);
  const imagePayloads: string[] = [];
  const textPayloads: string[] = [];
  const healthPayloads: { model: string; input: string }[] = [];
  let authFailure = false;

  const server = createServer(async (incoming, outgoing) => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Uint8Array);
    const payload = JSON.parse(Buffer.concat(chunks).toString());
    const vision = payload.model === "fixture-vision";
    const serialized = JSON.stringify(payload.input);
    const health = payload.max_output_tokens === 40 || payload.max_output_tokens === 64;
    if (health) healthPayloads.push({ model: payload.model, input: serialized });
    else (vision ? imagePayloads : textPayloads).push(serialized);

    if (authFailure) {
      outgoing.writeHead(401, { "Content-Type": "application/json" });
      outgoing.end(JSON.stringify({ error: { message: "fixture-secret-authentication-failed" } }));
      return;
    }

    const generated = vision ? {
      subject: "咖啡豆包装", scene: "咖啡店", visibleText: ["山野"], visualElements: ["白纸袋"],
      theme: "手冲", marketingDetails: ["袋身较小"], uncertainties: ["规格文字不清晰"],
    } : {
      variants: variantTypes.map((variantType, index) => ({
        variantType,
        title: ["咖啡豆的产品定位", "周末冲一杯咖啡", "预约试喝"][index],
        body: ["浅度烘焙，包装为白纸袋。", "我喜欢在下午手冲浅烘豆。", "想了解风味，欢迎留言交流。"][index],
        hashtags: ["手冲咖啡"],
        callToAction: "",
        styleNotes: "包含原始描述中可核实的信息。",
        complianceNotes: "",
      })),
    };
    const output = health ? (serialized.includes('"input_image"') ? "square" : "OK") : JSON.stringify(generated);
    outgoing.writeHead(200, { "Content-Type": "application/json" });
    outgoing.end(JSON.stringify({
      object: "response",
      status: "completed",
      model: payload.model,
      output: [{ type: "message", content: [{ type: "output_text", text: output }] }],
      usage: { input_tokens: 200, output_tokens: 100, input_tokens_details: { cached_tokens: 50 } },
    }));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  process.env.DEEPSEEK_API_KEY = "fixture-secret";
  process.env.DEEPSEEK_BASE_URL = `http://127.0.0.1:${address.port}`;
  process.env.DEEPSEEK_MODEL = "fixture-text";
  process.env.DEEPSEEK_VISION_MODEL = "fixture-vision";
  process.env.AI_MOCK_ENABLED = "1";
  const rate = { input: 0.3, cachedInput: 0.006, output: 1.2 };
  process.env.AI_PRICES_USD_PER_MILLION = JSON.stringify({
    "deepseek:fixture-text": rate, "deepseek:fixture-vision": rate,
  });

  const [asset] = await data<Asset[]>(await uploadAssets(multipart(file(await makePng("#578305"), "reference.png"))), 201);
  const generateWithImage = async () => result(await generate(request("/api/generations", "POST", {
    ...input, assetIds: [asset.id],
  })), true);
  const [first, second] = await Promise.all([generateWithImage(), generateWithImage()]);
  assert.equal(first.provider, "deepseek");
  assert.notEqual(first.id, second.id);
  assert.ok([first, second].every((item) => item.variants.every((variant) => variant.provider === "deepseek")));
  assert.equal(imagePayloads.length, 1);
  assert.match(imagePayloads[0], /data:image\/webp;base64,/);
  assert.equal(textPayloads.length, 2);
  assert.ok(textPayloads.every((payload) => payload.includes("山野") && !payload.includes("data:image/")));
  assert.ok(!JSON.stringify(await data<AiConfig>(await readHealth())).includes("fixture-secret"));

  const firstPath = "/api/generations/" + first.id;
  const firstContext = idContext(first.id);
  await data(await editGeneration(request(firstPath, "PATCH", {
    variants: [{ ...first.variants[0], title: "已保存的新标题" }], expectedUpdatedAt: first.updatedAt,
  }), firstContext));
  await expectError(await regenerate(request(firstPath + "/regenerate", "POST", {
    variantType: "professional", expectedUpdatedAt: first.updatedAt,
  }), firstContext), 409, "GENERATION_CHANGED");
  assert.equal(textPayloads.length, 2);
  assert.equal(imagePayloads.length, 1);

  const healthPath = "/api/health/ai";
  assert.equal((await data<ConnectionCheck>(await checkHealth(request(healthPath, "POST")))).connected, true);
  assert.deepEqual(healthPayloads.map(({ model }) => model), ["fixture-text", "fixture-vision"]);
  assert.match(healthPayloads[1].input, /data:image\/png;base64,/);
  process.env.DEEPSEEK_VISION_MODEL = "fixture-text";
  assert.equal((await data<ConnectionCheck>(await checkHealth(request(healthPath, "POST")))).connected, true);
  assert.equal(healthPayloads.length, 3);
  assert.match(healthPayloads[2].input, /data:image\/png;base64,/);
  process.env.DEEPSEEK_VISION_MODEL = "fixture-vision";

  authFailure = true;
  const failed = await readEvents(await generate(request("/api/generations", "POST", { ...input, assetIds: [asset.id] })));
  const terminal = failed.at(-1);
  assert.equal(terminal?.type, "error");
  assert.equal(terminal.error.code, "AI_AUTH_FAILED");
  assert.doesNotMatch(terminal.error.message, /fixture-secret/);
  assert.equal(imagePayloads.length, 1);
  assert.equal(textPayloads.length, 3);
  assert.equal((await data<Generation[]>(await listGenerations(request("/api/generations")))).length, 2);

  const database = new Database(join(directory, "studio.sqlite"), { readonly: true });
  try {
    const rows = database.prepare(`SELECT task, status, input_tokens, cached_input_tokens, output_tokens,
      estimated_cost_usd FROM ai_usage ORDER BY task, status`).all() as {
        task: string; status: string; input_tokens: number | null; cached_input_tokens: number | null;
        output_tokens: number | null; estimated_cost_usd: number | null;
      }[];
    assert.deepEqual(rows.map(({ task, status }) => [task, status]), [
      ["generation", "error"], ["generation", "success"], ["generation", "success"],
      ["health", "success"], ["health", "success"], ["health", "success"], ["vision", "success"],
    ]);
    assert.equal(rows[0].estimated_cost_usd, null);
    for (const row of rows.slice(1)) {
      assert.deepEqual([row.input_tokens, row.cached_input_tokens, row.output_tokens], [200, 50, 100]);
      assert.ok(Math.abs((row.estimated_cost_usd ?? 0) - 0.0001653) < 1e-12);
    }
  } finally {
    database.close();
  }
});
