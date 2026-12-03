import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { and, eq, gt, inArray, lte } from "drizzle-orm";
import sharp from "sharp";
import { limits, type Asset } from "../contracts";
import { getDatabase, type Transaction } from "../db";
import { assetPath, uploadsDirectory } from "../db/paths";
import { assetDrafts, assets, generationAssets } from "../db/schema";
import { AppError } from "../errors";

const MIME_FORMATS = new Map([
  ["image/jpeg", "jpeg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);
const MAX_EDGE = 1600;
const DRAFT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export type StoredAsset = typeof assets.$inferSelect;

function isMissingFile(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

export function publicAsset({ id, originalName, mimeType, size, width, height, createdAt }: StoredAsset): Asset {
  return { id, originalName, mimeType, size, width, height, createdAt };
}

export function getStoredAsset(id: string) {
  const asset = getDatabase().select().from(assets).where(eq(assets.id, id)).get();
  if (!asset) throw new AppError(404, "ASSET_NOT_FOUND", "找不到这张图片，可能已经删除。");
  return asset;
}

export async function readAsset(asset: StoredAsset) {
  try {
    return await readFile(assetPath(asset.storageKey));
  } catch (error) {
    if (isMissingFile(error)) throw new AppError(404, "ASSET_NOT_FOUND", "图片文件已不存在。");
    throw error;
  }
}

function validateFile(file: File) {
  if (file.size > limits.imageBytes) {
    throw new AppError(413, "IMAGE_TOO_LARGE", "单张图片最多 10 MB。");
  }
  if (!file.size) throw new AppError(400, "EMPTY_FILE", "上传的图片为空。");
  if (!MIME_FORMATS.has(file.type)) {
    throw new AppError(415, "INVALID_IMAGE", "仅支持 JPG、PNG 和 WEBP 图片。");
  }
}

async function optimize(file: File) {
  let output;
  const source = Buffer.from(await file.arrayBuffer());

  try {
    const image = sharp(source, { limitInputPixels: 75_000_000, failOn: "warning" });
    const metadata = await image.metadata();
    if (metadata.format !== MIME_FORMATS.get(file.type)) {
      throw new AppError(415, "INVALID_IMAGE", "图片实际格式与上传的文件类型不符。");
    }
    output = await image
      .autoOrient()
      .resize(MAX_EDGE, MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 88 })
      .toBuffer({ resolveWithObject: true });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(415, "INVALID_IMAGE", "无法读取图片，请换一张有效的 JPG、PNG 或 WEBP 图片。");
  }

  const id = randomUUID();
  return {
    data: output.data,
    asset: {
      id,
      originalName: basename(file.name.replaceAll("\\", "/")).slice(0, 255) || "image",
      storageKey: `${id}.webp`,
      contentHash: createHash("sha256").update(output.data).digest("hex"),
      mimeType: "image/webp",
      size: output.info.size,
      width: output.info.width,
      height: output.info.height,
      createdAt: new Date().toISOString(),
    } satisfies StoredAsset,
  };
}

function removeStoredFile(path: string) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (!isMissingFile(error)) console.error("Could not delete asset file", error);
  }
}

function writeAsset(path: string, data: Buffer) {
  try {
    writeFileSync(path, data, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "EEXIST") {
      removeStoredFile(path);
    }
    throw error;
  }
}

export async function storeAssets(files: File[], draftId?: string) {
  if (files.length < 1 || files.length > limits.assets) {
    throw new AppError(400, "IMAGE_COUNT", "一次可上传 1 至 5 张图片。");
  }
  files.forEach(validateFile);

  // Validate the whole selection before persisting any files.
  const optimized: Awaited<ReturnType<typeof optimize>>[] = [];
  for (const file of files) optimized.push(await optimize(file));

  removeExpiredDrafts();
  const db = getDatabase();
  const written: string[] = [];
  mkdirSync(uploadsDirectory(), { recursive: true });

  try {
    return db.transaction((tx) => {
      const rows = new Map<string, StoredAsset>();

      for (const { asset, data } of optimized) {
        const existing = tx.select().from(assets).where(eq(assets.contentHash, asset.contentHash)).get();
        if (existing) {
          const existingPath = assetPath(existing.storageKey);
          if (!existsSync(existingPath)) writeAsset(existingPath, data);
          rows.set(existing.id, existing);
          continue;
        }

        const path = assetPath(asset.storageKey);
        writeAsset(path, data);
        written.push(path);
        tx.insert(assets).values(asset).run();
        rows.set(asset.id, asset);
      }

      if (draftId) {
        const expiresAt = new Date(Date.now() + DRAFT_LIFETIME_MS).toISOString();
        tx.insert(assetDrafts).values(Array.from(rows.keys(), (assetId) => ({ assetId, draftId, expiresAt })))
          .onConflictDoUpdate({
            target: [assetDrafts.assetId, assetDrafts.draftId],
            set: { expiresAt },
          }).run();
      }

      return Array.from(rows.values(), publicAsset);
    }, { behavior: "immediate" });
  } catch (error) {
    written.forEach(removeStoredFile);
    throw error;
  }
}

type StagedRemoval = { original: string; quarantined: string };

function stageRemoval(asset: StoredAsset): StagedRemoval | undefined {
  const original = assetPath(asset.storageKey);
  const quarantined = original + "." + randomUUID() + ".deleting";
  try {
    renameSync(original, quarantined);
    return { original, quarantined };
  } catch (error) {
    if (isMissingFile(error)) return;
    throw error;
  }
}

// Keep the DB row and file recoverable until the same SQLite mutation commits.
export function removeAssetsWith<T>(work: (tx: Transaction, removeUnlinked: (id: string) => boolean) => T): T {
  const staged: StagedRemoval[] = [];

  try {
    const result = getDatabase().transaction((tx) => work(tx, (id) => {
      const asset = tx.select().from(assets).where(eq(assets.id, id)).get();
      if (!asset) return true;
      const inUse = tx.select({ id: generationAssets.assetId }).from(generationAssets)
        .where(eq(generationAssets.assetId, id)).get();
      if (inUse) return false;
      const held = tx.select({ id: assetDrafts.assetId }).from(assetDrafts).where(and(
        eq(assetDrafts.assetId, id),
        gt(assetDrafts.expiresAt, new Date().toISOString()),
      )).get();
      if (held) return false;

      const removal = stageRemoval(asset);
      if (removal) staged.push(removal);
      tx.delete(assets).where(eq(assets.id, id)).run();
      return true;
    }), { behavior: "immediate" });

    for (const { quarantined } of staged) removeStoredFile(quarantined);
    return result;
  } catch (error) {
    for (const { original, quarantined } of staged.reverse()) {
      try {
        renameSync(quarantined, original);
      } catch (restoreError) {
        console.error("Could not restore asset after failure", restoreError);
      }
    }
    throw error;
  }
}

function removeExpiredDrafts() {
  const expiredAt = lte(assetDrafts.expiresAt, new Date().toISOString());
  if (!getDatabase().select({ id: assetDrafts.assetId }).from(assetDrafts).where(expiredAt).get()) return;

  removeAssetsWith((tx, removeUnlinked) => {
    // A future upload can reuse the bytes but must never remove assets still claimed by a draft or history.
    const released = tx.delete(assetDrafts).where(expiredAt).returning({ id: assetDrafts.assetId }).all();
    for (const id of new Set(released.map((asset) => asset.id))) removeUnlinked(id);
  });
}

export function releaseDraftAssets(tx: Transaction, draftId: string, assetIds: string[]) {
  if (!assetIds.length) return 0;
  return tx.delete(assetDrafts).where(and(
    eq(assetDrafts.draftId, draftId),
    inArray(assetDrafts.assetId, assetIds),
  )).run().changes;
}

export function removeAsset(id: string, draftId?: string) {
  return removeAssetsWith((tx, removeUnlinked) => {
    if (!tx.select({ id: assets.id }).from(assets).where(eq(assets.id, id)).get()) {
      throw new AppError(404, "ASSET_NOT_FOUND", "找不到这张图片，可能已经删除。");
    }

    if (draftId) {
      if (releaseDraftAssets(tx, draftId, [id])) removeUnlinked(id);
    } else if (!removeUnlinked(id)) {
      throw new AppError(409, "ASSET_IN_USE", "这张图片还在草稿或历史记录中使用。");
    }
    return { id };
  });
}

export async function assertAssetFile(asset: StoredAsset) {
  try {
    if (!(await stat(assetPath(asset.storageKey))).isFile()) {
      throw new AppError(404, "ASSET_NOT_FOUND", "图片文件已不存在。");
    }
  } catch (error) {
    if (isMissingFile(error)) throw new AppError(404, "ASSET_NOT_FOUND", "图片文件已不存在。");
    throw error;
  }
}
