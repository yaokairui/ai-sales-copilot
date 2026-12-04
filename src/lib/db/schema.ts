import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { Generation, GenerationInput, VariantType } from "../contracts";

export const assets = sqliteTable("assets", {
  id: text().primaryKey(),
  originalName: text("original_name").notNull(),
  storageKey: text("storage_key").notNull().unique(),
  contentHash: text("content_hash").notNull().unique(),
  mimeType: text("mime_type").notNull(),
  size: integer().notNull(),
  width: integer().notNull(),
  height: integer().notNull(),
  createdAt: text("created_at").notNull(),
});

export const assetDrafts = sqliteTable("asset_drafts", {
  assetId: text("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
  draftId: text("draft_id").notNull(),
  expiresAt: text("expires_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.assetId, table.draftId] }),
  index("asset_drafts_expiration").on(table.expiresAt),
]);

export const generations = sqliteTable("generations", {
  id: text().primaryKey(),
  platform: text().$type<GenerationInput["platform"]>().notNull(),
  tone: text().$type<GenerationInput["tone"]>().notNull(),
  description: text().notNull(),
  audience: text().notNull(),
  extraRequirements: text("extra_requirements").notNull(),
  provider: text().notNull(),
  model: text().notNull(),
  status: text().$type<Generation["status"]>().notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("generations_recent").on(table.createdAt, table.id),
  index("generations_platform_recent").on(table.platform, table.createdAt, table.id),
]);

export const generationAssets = sqliteTable("generation_assets", {
  generationId: text("generation_id").notNull().references(() => generations.id, { onDelete: "cascade" }),
  assetId: text("asset_id").notNull().references(() => assets.id, { onDelete: "restrict" }),
  sortOrder: integer("sort_order").notNull(),
}, (table) => [
  primaryKey({ columns: [table.generationId, table.assetId] }),
  uniqueIndex("generation_assets_order").on(table.generationId, table.sortOrder),
  index("generation_assets_asset").on(table.assetId),
]);

export const generationVariants = sqliteTable("generation_variants", {
  id: text().primaryKey(),
  generationId: text("generation_id").notNull().references(() => generations.id, { onDelete: "cascade" }),
  variantType: text("variant_type").$type<VariantType>().notNull(),
  title: text().notNull(),
  body: text().notNull(),
  hashtags: text({ mode: "json" }).$type<string[]>().notNull(),
  callToAction: text("call_to_action").notNull(),
  styleNotes: text("style_notes").notNull(),
  complianceNotes: text("compliance_notes").notNull(),
  provider: text().notNull(),
  model: text().notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("generation_variants_type").on(table.generationId, table.variantType),
]);

export const visionCache = sqliteTable("vision_cache", {
  contentHash: text("content_hash").notNull().references(() => assets.contentHash, { onDelete: "cascade" }),
  provider: text().notNull(),
  model: text().notNull(),
  namespace: text().notNull(),
  observation: text({ mode: "json" }).$type<unknown>().notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.contentHash, table.provider, table.model, table.namespace] }),
]);

export const aiUsage = sqliteTable("ai_usage", {
  id: text().primaryKey(),
  generationId: text("generation_id"),
  provider: text().notNull(),
  model: text().notNull(),
  task: text().notNull(),
  inputTokens: integer("input_tokens"),
  cachedInputTokens: integer("cached_input_tokens"),
  outputTokens: integer("output_tokens"),
  estimatedCostUsd: real("estimated_cost_usd"),
  status: text().notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("ai_usage_generation").on(table.generationId),
  index("ai_usage_recent").on(table.createdAt),
]);

export * from "./customer-schema";
