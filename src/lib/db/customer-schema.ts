import { blob, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { CustomerStatus, ImportKind, Priority, TaskStatus } from "../customer/contracts";
import type { CustomerAnalysis } from "../ai/schemas/customer-analysis";
import type { InboxLine, InboxSource } from "../customer/inbox";

export const customers = sqliteTable("customers", {
  id: text().primaryKey(),
  name: text().notNull(),
  company: text().notNull(),
  phone: text().notNull(),
  phoneKey: text("phone_key"),
  email: text().notNull(),
  notes: text().notNull(),
  status: text().$type<CustomerStatus>().notNull(),
  source: text().notNull(),
  contactRefusedAt: text("contact_refused_at"),
  lastMessageAt: text("last_message_at"),
  lastCustomerMessageAt: text("last_customer_message_at"),
  lastMeaningfulInteractionAt: text("last_meaningful_interaction_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customers_phone_unique").on(table.phoneKey),
  index("customers_name_company").on(table.name, table.company),
  index("customers_status_interaction").on(table.status, table.lastMeaningfulInteractionAt),
]);

export const customerExternalIds = sqliteTable("customer_external_ids", {
  id: text().primaryKey(),
  customerId: text("customer_id").notNull().references(() => customers.id),
  source: text().notNull(),
  externalId: text("external_id").notNull(),
}, (table) => [
  uniqueIndex("customer_external_source_id").on(table.source, table.externalId),
  index("customer_external_customer").on(table.customerId),
]);

export const conversations = sqliteTable("conversations", {
  id: text().primaryKey(),
  customerId: text("customer_id").notNull().references(() => customers.id),
  source: text().notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [uniqueIndex("conversations_customer_source").on(table.customerId, table.source)]);

export const messages = sqliteTable("messages", {
  id: text().primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id),
  customerId: text("customer_id").notNull().references(() => customers.id),
  sender: text().$type<"customer" | "sales">().notNull(),
  kind: text().notNull(),
  body: text().notNull(),
  occurredAt: text("occurred_at").notNull(),
  source: text().notNull(),
  externalId: text("external_id"),
  fingerprint: text().notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("messages_fingerprint").on(table.fingerprint),
  uniqueIndex("messages_source_external").on(table.source, table.externalId),
  index("messages_customer_time").on(table.customerId, table.occurredAt, table.id),
  index("messages_conversation").on(table.conversationId),
]);

export const customerActivities = sqliteTable("customer_activities", {
  id: text().primaryKey(),
  customerId: text("customer_id").notNull().references(() => customers.id),
  kind: text().$type<"phone" | "visit" | "other" | "created" | "updated" | "archived" | "analyzed" | "task">().notNull(),
  body: text().notNull(),
  meaningful: integer({ mode: "boolean" }).notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [index("customer_activities_time").on(table.customerId, table.occurredAt, table.id)]);

export const importBatches = sqliteTable("import_batches", {
  id: text().primaryKey(),
  kind: text().$type<ImportKind>().notNull(),
  source: text().notNull(),
  filename: text().notNull(),
  fileHash: text("file_hash").notNull(),
  original: blob({ mode: "buffer" }).notNull(),
  status: text().$type<"preview" | "failed" | "committed">().notNull(),
  headers: text({ mode: "json" }).$type<string[]>().notNull(),
  error: text(),
  visibleText: text("visible_text"),
  successCount: integer("success_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  createdAt: text("created_at").notNull(),
  committedAt: text("committed_at"),
}, (table) => [
  index("import_batches_recent").on(table.createdAt),
  index("import_batches_file_hash").on(table.fileHash),
]);

export const importBatchItems = sqliteTable("import_batch_items", {
  id: text().primaryKey(),
  batchId: text("batch_id").notNull().references(() => importBatches.id),
  rowNumber: integer("row_number").notNull(),
  cells: text({ mode: "json" }).$type<string[]>().notNull(),
  status: text().$type<"preview" | "imported" | "skipped" | "failed">().notNull(),
  error: text(),
  customerId: text("customer_id").references(() => customers.id),
  messageId: text("message_id").references(() => messages.id),
}, (table) => [uniqueIndex("import_batch_items_row").on(table.batchId, table.rowNumber)]);

export const customerInsights = sqliteTable("customer_insights", {
  id: text().primaryKey(),
  customerId: text("customer_id").notNull().references(() => customers.id),
  purpose: text().$type<"follow_up" | "wake_up">().notNull(),
  inputHash: text("input_hash").notNull(),
  analysis: text({ mode: "json" }).$type<CustomerAnalysis>().notNull(),
  provider: text().notNull(),
  model: text().notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("customer_insights_input").on(table.customerId, table.purpose, table.inputHash),
  index("customer_insights_recent").on(table.customerId, table.createdAt, table.id),
]);

export const inboxChats = sqliteTable("inbox_chats", {
  id: text().primaryKey(),
  source: text().$type<InboxSource>().notNull(),
  filename: text(),
  name: text(),
  rows: text({ mode: "json" }).$type<InboxLine[]>().notNull(),
  fingerprint: text().notNull(),
  status: text().$type<"preview" | "queued" | "running" | "analyzed" | "failed" | "duplicate" | "blocked">().notNull(),
  customerId: text("customer_id").references(() => customers.id),
  skippedCount: integer("skipped_count").notNull(),
  error: text(),
  createdAt: text("created_at").notNull(),
  startedAt: text("started_at"),
  runToken: text("run_token"),
}, (table) => [
  uniqueIndex("inbox_chats_fingerprint").on(table.fingerprint),
  index("inbox_chats_queue").on(table.status, table.createdAt),
]);

export const followupTasks = sqliteTable("followup_tasks", {
  id: text().primaryKey(),
  customerId: text("customer_id").notNull().references(() => customers.id),
  insightId: text("insight_id").notNull().references(() => customerInsights.id),
  sourceKey: text("source_key").notNull(),
  status: text().$type<TaskStatus>().notNull(),
  title: text().notNull(),
  dueDate: text("due_date").notNull(),
  priority: text().$type<Priority>().notNull(),
  reason: text().notNull(),
  suggestedMessage: text("suggested_message").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  completedAt: text("completed_at"),
}, (table) => [
  uniqueIndex("followup_tasks_source").on(table.sourceKey),
  index("followup_tasks_status_due").on(table.status, table.dueDate),
  index("followup_tasks_customer").on(table.customerId, table.status),
]);

export const appSettings = sqliteTable("app_settings", {
  id: text().primaryKey(),
  value: text().notNull(),
  updatedAt: text("updated_at").notNull(),
});
