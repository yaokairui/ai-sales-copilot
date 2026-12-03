import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, lt, or } from "drizzle-orm";
import { getAiProvider, type AiUsage, type VisionObservation } from "../ai";
import { variantTypes, type Generation, type GenerationInput, type GenerationStage, type Variant, type VariantDraft, type VariantType } from "../contracts";
import { getDatabase, type Transaction } from "../db";
import { dataDirectory } from "../db/paths";
import { aiUsage, assets, generationAssets, generations, generationVariants, visionCache } from "../db/schema";
import { AppError } from "../errors";
import { assertAssetFile, getStoredAsset, publicAsset, readAsset, releaseDraftAssets, removeAssetsWith, type StoredAsset } from "./assets";

type Provider = ReturnType<typeof getAiProvider>;
type GenerationRow = typeof generations.$inferSelect;
type Progress = (stage: GenerationStage) => void;
const PAGE_SIZE = 100;

function requireGenerationRow(id: string) {
  const row = getDatabase().select().from(generations).where(eq(generations.id, id)).get();
  if (!row) throw new AppError(404, "GENERATION_NOT_FOUND", "找不到这条生成记录，可能已经删除。");
  return row;
}

function hydrate(rows: GenerationRow[]): Generation[] {
  if (!rows.length) return [];
  const db = getDatabase();
  const ids = rows.map((row) => row.id);
  const assetRows = db.select({ generationId: generationAssets.generationId, asset: assets })
    .from(generationAssets)
    .innerJoin(assets, eq(assets.id, generationAssets.assetId))
    .where(inArray(generationAssets.generationId, ids))
    .orderBy(asc(generationAssets.sortOrder))
    .all();
  const variantRows = db.select().from(generationVariants)
    .where(inArray(generationVariants.generationId, ids)).all();

  const assetsByGeneration = new Map<string, StoredAsset[]>();
  for (const { generationId, asset } of assetRows) {
    const set = assetsByGeneration.get(generationId) ?? [];
    set.push(asset);
    assetsByGeneration.set(generationId, set);
  }

  const variantsByGeneration = new Map<string, Variant[]>();
  for (const { generationId, ...variant } of variantRows) {
    const set = variantsByGeneration.get(generationId) ?? [];
    set.push(variant);
    variantsByGeneration.set(generationId, set);
  }

  return rows.map((row) => {
    const imageRows = assetsByGeneration.get(row.id) ?? [];
    const variants = variantsByGeneration.get(row.id) ?? [];
    return {
      ...row,
      assetIds: imageRows.map((asset) => asset.id),
      assets: imageRows.map(publicAsset),
      variants: variants.sort((a, b) => variantTypes.indexOf(a.variantType) - variantTypes.indexOf(b.variantType)),
    };
  });
}

function assertGenerationRevision(updatedAt: string, expectedUpdatedAt?: string) {
  if (expectedUpdatedAt && updatedAt !== expectedUpdatedAt) {
    throw new AppError(409, "GENERATION_CHANGED", "这条记录已更新，请重新打开后再试。");
  }
}

export function getGeneration(id: string, expectedUpdatedAt?: string) {
  const row = requireGenerationRow(id);
  assertGenerationRevision(row.updatedAt, expectedUpdatedAt);
  return hydrate([row])[0];
}

export function listGenerations(platform?: GenerationInput["platform"], before?: string) {
  const cursor = before ? requireGenerationRow(before) : undefined;
  const rows = getDatabase().select().from(generations).where(and(
    platform ? eq(generations.platform, platform) : undefined,
    cursor ? or(
      lt(generations.createdAt, cursor.createdAt),
      and(eq(generations.createdAt, cursor.createdAt), lt(generations.id, cursor.id)),
    ) : undefined,
  )).orderBy(desc(generations.createdAt), desc(generations.id)).limit(PAGE_SIZE).all();

  return hydrate(rows);
}

function provenance(provider: Provider) {
  const { mode, provider: name, model } = provider.config;
  if (mode === "mock") return { provider: "mock", model: "mock" };
  if (!model) throw new AppError(503, "AI_NOT_CONFIGURED", "请在服务端配置文本生成模型。");
  return { provider: name, model };
}

export function recordUsage(usage: AiUsage, generationId: string | null = null) {
  getDatabase().insert(aiUsage).values({ ...usage, id: randomUUID(), generationId }).run();
}

const visionGlobal = globalThis as typeof globalThis & {
  salesCopilotVisionCalls?: Map<string, Promise<VisionObservation>>;
};

async function imageObservation(
  provider: Provider,
  asset: StoredAsset,
  onUsage: (usage: AiUsage) => void,
): Promise<VisionObservation> {
  async function analyze() {
    const bytes = await readAsset(asset);
    return provider.analyzeImage(`data:${asset.mimeType};base64,${bytes.toString("base64")}`, onUsage);
  }

  if (provider.config.mode !== "live") return analyze();

  const model = provider.config.visionModel;
  const namespace = provider.visionCacheKey;
  if (!model || !namespace) throw new AppError(503, "VISION_UNCONFIGURED", "请在服务端配置图片理解模型。");

  const { provider: providerName } = provider.config;
  const cacheKey = and(
    eq(visionCache.contentHash, asset.contentHash),
    eq(visionCache.provider, providerName),
    eq(visionCache.model, model),
    eq(visionCache.namespace, namespace),
  );
  const db = getDatabase();
  const cached = db.select({ observation: visionCache.observation }).from(visionCache).where(cacheKey).get();
  if (cached) return cached.observation as VisionObservation;

  const inflight = visionGlobal.salesCopilotVisionCalls ??= new Map();
  const key = JSON.stringify([dataDirectory(), namespace, asset.contentHash]);
  const pending = inflight.get(key);
  if (pending) return pending;

  const request = (async () => {
    const observation = await analyze();
    // The asset can be deleted while the API is running, so recheck inside the write transaction.
    db.transaction((tx) => {
      if (tx.select({ id: assets.id }).from(assets).where(eq(assets.contentHash, asset.contentHash)).get()) {
        tx.insert(visionCache).values({
          contentHash: asset.contentHash,
          provider: providerName,
          model,
          namespace,
          observation,
          createdAt: new Date().toISOString(),
        }).onConflictDoNothing().run();
      }
    }, { behavior: "immediate" });
    return observation;
  })();

  inflight.set(key, request);
  try {
    return await request;
  } finally {
    inflight.delete(key);
  }
}

async function generateVariants(
  provider: Provider,
  generationId: string,
  input: GenerationInput,
  types: VariantType[],
  progress: Progress,
) {
  progress("preparing");
  const images = input.assetIds.map(getStoredAsset);
  await Promise.all(images.map(assertAssetFile));
  const onUsage = (usage: AiUsage) => recordUsage(usage, generationId);

  const observations: VisionObservation[] = [];
  if (images.length) {
    progress("vision");
    // Keep vision calls sequential to bound per-generation request volume and preserve the user's order.
    for (const image of images) observations.push(await imageObservation(provider, image, onUsage));
  }

  progress("writing");
  const drafts = await provider.generate(input, observations, types, onUsage);
  progress("saving");
  return drafts;
}

function insertVariants(
  tx: Transaction,
  generationId: string,
  drafts: VariantDraft[],
  source: ReturnType<typeof provenance>,
  createdAt: string,
) {
  tx.insert(generationVariants).values(drafts.map((draft) => ({
    ...draft,
    ...source,
    generationId,
    id: randomUUID(),
    createdAt,
  }))).run();
}

function updateTime(previous: string) {
  return new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();
}

export async function createGeneration(provider: Provider, input: GenerationInput, progress: Progress, draftId?: string) {
  const id = randomUUID();
  const drafts = await generateVariants(provider, id, input, variantTypes, progress);
  const { assetIds, ...fields } = input;
  const now = new Date().toISOString();
  const source = provenance(provider);

  getDatabase().transaction((tx) => {
    if (assetIds.length && tx.select({ id: assets.id }).from(assets).where(inArray(assets.id, assetIds)).all().length !== assetIds.length) {
      throw new AppError(409, "ASSET_CHANGED", "生成期间有图片被删除，请重新选择图片。");
    }

    tx.insert(generations).values({
      ...fields, ...source, id, status: "completed", createdAt: now, updatedAt: now,
    }).run();

    if (assetIds.length) {
      tx.insert(generationAssets).values(assetIds.map((assetId, sortOrder) => ({
        generationId: id, assetId, sortOrder,
      }))).run();
    }
    insertVariants(tx, id, drafts, source, now);
    if (draftId) releaseDraftAssets(tx, draftId, assetIds);
  }, { behavior: "immediate" });

  return getGeneration(id);
}

export async function regenerateGeneration(
  provider: Provider,
  previous: Generation,
  variantType: VariantType | undefined,
  progress: Progress,
) {
  const types = variantType ? [variantType] : variantTypes;
  const drafts = await generateVariants(provider, previous.id, previous, types, progress);
  const now = updateTime(previous.updatedAt);
  const source = provenance(provider);

  getDatabase().transaction((tx) => {
    // A slow provider response must never overwrite a newer edit or regeneration.
    const updated = tx.update(generations).set({ ...source, updatedAt: now }).where(and(
      eq(generations.id, previous.id),
      eq(generations.updatedAt, previous.updatedAt),
    )).run();

    if (!updated.changes) {
      throw new AppError(409, "GENERATION_CHANGED", "这条记录在生成期间已变更，请重新打开后再试。");
    }

    tx.delete(generationVariants).where(and(
      eq(generationVariants.generationId, previous.id),
      inArray(generationVariants.variantType, types),
    )).run();
    insertVariants(tx, previous.id, drafts, source, now);
  }, { behavior: "immediate" });

  return getGeneration(previous.id);
}

export function editGeneration(id: string, variants: VariantDraft[], expectedUpdatedAt?: string) {
  getDatabase().transaction((tx) => {
    const generation = requireGenerationRow(id);
    assertGenerationRevision(generation.updatedAt, expectedUpdatedAt);

    for (const { variantType, title, body, hashtags, callToAction, styleNotes, complianceNotes } of variants) {
      const result = tx.update(generationVariants).set({
        title, body, hashtags, callToAction, styleNotes, complianceNotes,
      }).where(and(
        eq(generationVariants.generationId, id),
        eq(generationVariants.variantType, variantType),
      )).run();
      if (!result.changes) throw new AppError(404, "VARIANT_NOT_FOUND", "这条记录没有所选的文案版本。");
    }

    tx.update(generations).set({ updatedAt: updateTime(generation.updatedAt) }).where(eq(generations.id, id)).run();
  }, { behavior: "immediate" });

  return getGeneration(id);
}

export function removeGeneration(id: string) {
  return removeAssetsWith((tx, removeUnlinked) => {
    const linked = tx.select({ id: generationAssets.assetId }).from(generationAssets)
      .where(eq(generationAssets.generationId, id)).all();
    const deleted = tx.delete(generations).where(eq(generations.id, id)).run();
    if (!deleted.changes) throw new AppError(404, "GENERATION_NOT_FOUND", "找不到这条生成记录，可能已经删除。");
    for (const asset of linked) removeUnlinked(asset.id);
    return { id };
  });
}
