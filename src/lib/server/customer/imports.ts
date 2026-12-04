import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { customerInput, mappingFields, type CustomerInput, type ImportKind, type ImportOptions } from "../../customer/contracts";
import { suggestMapping } from "../../customer/import-fields";
import { parseCommunicationTime } from "../../customer/time";
import { getDatabase, type Transaction } from "../../db";
import { customers, importBatches, importBatchItems, messages } from "../../db/schema";
import { AppError } from "../../errors";
import {
  addCustomer, addExternalId, addMessage, digest, findDuplicateMessage,
  findExternal, findPhone, findSimilar, messageFingerprint, phoneKey, timeAfter,
} from "./customers";
import { importFilename, maxImportBytes, parseImport } from "./import-parser";
import { yunkeHeaders, yunkeSource } from "./yunke-import";

type Store = ReturnType<typeof getDatabase> | Transaction;
type Batch = Omit<typeof importBatches.$inferSelect, "original">;
type Item = typeof importBatchItems.$inferSelect;
type Message = Parameters<typeof addMessage>[3];
type Target = { key: string; name: string; existing: boolean };
type Action =
  | { type: "customer"; target: Target; input: CustomerInput; externalId?: string }
  | { type: "message"; target: Target; message: Message; externalId?: string; create?: CustomerInput }
  | { type: "attach"; target: Target; externalId: string };

type PlanRow = {
  row: Item; state: "ready" | "failed" | "unmatched" | "similar" | "duplicate" | "skipped";
  note?: string;
  target?: Target;
  action?: Action;
};

const batchFields = importBatches;
const batchColumns = {
  id: batchFields.id, kind: batchFields.kind, source: batchFields.source, filename: batchFields.filename,
  fileHash: batchFields.fileHash, status: batchFields.status, headers: batchFields.headers, error: batchFields.error,
  visibleText: batchFields.visibleText, successCount: batchFields.successCount, skippedCount: batchFields.skippedCount,
  failedCount: batchFields.failedCount, createdAt: batchFields.createdAt, committedAt: batchFields.committedAt,
};

function getBatch(db: Store, id: string) {
  const batch = db.select(batchColumns).from(importBatches).where(eq(importBatches.id, id)).get();
  if (!batch) throw new AppError(404, "IMPORT_NOT_FOUND", "找不到该导入批次。");
  return batch;
}

function batchRows(db: Store, id: string) {
  return db.select().from(importBatchItems).where(eq(importBatchItems.batchId, id)).orderBy(importBatchItems.rowNumber).all();
}

export function getImports() {
  return getDatabase().select(batchColumns).from(importBatches).orderBy(desc(importBatches.createdAt)).limit(25).all();
}

export async function startImport(file: File, kind: ImportKind, source: string) {
  if (!file.size || file.size > maxImportBytes) throw new AppError(413, "IMPORT_FILE_SIZE", "请选择 4 MB 以内的非空文件。");
  const filename = importFilename(file.name);
  const original = Buffer.from(await file.arrayBuffer());
  let result: Awaited<ReturnType<typeof parseImport>>;
  try {
    result = await parseImport(original, filename, undefined, kind === "messages");
  } catch (error) {
    result = { table: null, visibleText: null, error: error instanceof AppError ? error.message : "文件结构无法读取，请检查原文件格式或重新导出。" };
  }
  if (result.table && result.format !== "yunke" && isYunkeBatch({ kind, source, filename, headers: result.table.headers })) {
    throw new AppError(400, "IMPORT_SOURCE_RESERVED", "「云客聊天」由系统识别，请为普通文件选择其他来源。");
  }
  const db = getDatabase();
  const id = randomUUID();
  db.transaction((tx) => {
    tx.insert(importBatches).values({
      id, filename, kind, source: result.format === "yunke" ? yunkeSource : source, original, fileHash: digest(original), status: result.table ? "preview" : "failed",
      headers: result.table?.headers ?? [], error: result.error, visibleText: result.visibleText,
      createdAt: timeAfter(),
    }).run();
    for (const row of result.table?.rows ?? []) {
      tx.insert(importBatchItems).values({ id: randomUUID(), batchId: id, ...row, status: "preview" }).run();
    }
  }, { behavior: "immediate" });
  return readImport(id);
}

const asTarget = (customer: { id: string; name: string } | undefined) => customer
  ? { key: customer.id, name: customer.name, existing: true } : undefined;
const existingTarget = (db: Store, id: string) => asTarget(db.select({ id: customers.id, name: customers.name })
  .from(customers).where(eq(customers.id, id)).get());

function messageSender(value: string): Message["sender"] | undefined {
  const normalized = value.toLowerCase().trim();
  if (["客户", "客户消息", "对方", "客户回复", "customer", "incoming", "inbound", "received"].includes(normalized)) return "customer";
  if (["销售", "销售消息", "我", "我方", "客服", "sales", "agent", "outgoing", "outbound", "sent"].includes(normalized)) return "sales";
}

function isYunkeBatch(batch: Pick<Batch, "kind" | "source" | "filename" | "headers">) {
  // Previously parsed batches already store the source and canonical Yunke columns.
  return batch.kind === "messages" && batch.source === yunkeSource && /\.(zip|html?)$/i.test(batch.filename)
    && batch.headers.length === yunkeHeaders.length && yunkeHeaders.every((header, index) => batch.headers[index] === header);
}

function planImport(db: Store, batch: Batch, rows: Item[], options: ImportOptions) {
  const fields: readonly string[] = mappingFields[batch.kind];
  const entries = Object.entries(options.mapping);
  if (entries.some(([name, index]) => !fields.includes(name) || index >= batch.headers.length)
    || new Set(entries.map(([, index]) => index)).size !== entries.length) {
    throw new AppError(400, "IMPORT_MAPPING_INVALID", "请将有效的不同表头分配给各字段。");
  }
  const required = batch.kind === "customers" ? ["name"] : ["sender", "body", "occurredAt"];
  const missing = required.filter((key) => !entries.some(([field]) => field === key));
  const mappingReady = missing.length === 0;
  const mayCreateYunkeContact = isYunkeBatch(batch)
    && options.mapping.customerIdentifier === 0 && options.mapping.customerName === 1;
  const external = new Map<string, Target>();
  const phones = new Map<string, Target>();
  const similar = new Map<string, Target>();
  const seenMessages = new Map<string, Target>();
  const priorRows = batch.kind === "messages" ? db.select({
    number: importBatchItems.rowNumber,
    customerId: customers.id,
    name: customers.name,
    sender: messages.sender,
    body: messages.body,
    occurredAt: messages.occurredAt,
  }).from(importBatches)
    .innerJoin(importBatchItems, eq(importBatches.id, importBatchItems.batchId))
    .innerJoin(messages, eq(messages.id, importBatchItems.messageId))
    .innerJoin(customers, eq(customers.id, messages.customerId))
    .where(and(eq(importBatches.kind, "messages"), eq(importBatches.status, "committed"),
      eq(importBatches.source, batch.source), eq(importBatches.fileHash, batch.fileHash)))
    .orderBy(desc(importBatches.committedAt)).all() : [];
  const priorTargets = new Map<string, Target>();
  for (const row of priorRows) {
    const key = JSON.stringify([row.number, row.sender, row.body, row.occurredAt]);
    if (!priorTargets.has(key)) priorTargets.set(key, { key: row.customerId, name: row.name, existing: true });
  }
  const getIdentifier = (value: string) => external.get(value) ?? asTarget(findExternal(db, batch.source, value));

  const plans = rows.map((row): PlanRow => {
    const choice = options.choices[row.rowNumber];
    if (choice?.action === "skip") return { row, state: "skipped", note: "已选择跳过" };
    if (!mappingReady) return { row, state: "failed", note: "请先映射必填字段" };
    const read = (field: keyof ImportOptions["mapping"]) => {
      const index = options.mapping[field];
      return index === undefined ? "" : row.cells[index] ?? "";
    };
    const externalId = read("externalId") || undefined;
    const fail = (note: string): PlanRow => ({ row, state: "failed", note });
    if (externalId && externalId.length > 200) return fail("外部 ID 过长");
    if (batch.kind === "customers") {
      const parsed = customerInput.safeParse({
        name: read("name"), company: read("company"), phone: read("phone"), email: read("email"), notes: read("notes"),
      });
      if (!parsed.success) return fail(parsed.error.issues[0]?.message || "客户资料无效");
      const input = parsed.data;
      const phone = phoneKey(input.phone);
      const externalMatch = externalId ? getIdentifier(externalId) : undefined;
      const phoneMatch = phone ? phones.get(phone) ?? asTarget(findPhone(db, input.phone)) : undefined;
      if (externalMatch && phoneMatch && externalMatch.key !== phoneMatch.key) return fail("外部客户 ID 与手机号指向不同客户");
      const match = externalMatch ?? phoneMatch;
      if (match) {
        const action = externalId && !externalMatch ? { type: "attach" as const, target: match, externalId } : undefined;
        if (externalId) external.set(externalId, match);
        return { row, state: "duplicate", note: externalMatch ? "外部 ID 已存在" : "手机号已存在", target: match, action };
      }
      const similarity = JSON.stringify([input.name, input.company]);
      const close = input.company ? similar.get(similarity) ?? asTarget(findSimilar(db, input.name, input.company)) : undefined;
      if (close && choice?.action !== "keep") return { row, state: "similar", note: "同名同公司，请确认是否分别保留", target: close };
      const target = { key: row.id, name: input.name, existing: false };
      if (externalId) external.set(externalId, target);
      if (phone) phones.set(phone, target);
      if (input.company) similar.set(similarity, target);
      return { row, state: "ready", target, action: { type: "customer", target, input, externalId } };
    }

    const identifier = read("customerIdentifier");
    const name = read("customerName");
    const sender = messageSender(read("sender"));
    const occurredAt = parseCommunicationTime(read("occurredAt"));
    const body = read("body");
    const kind = read("messageType") || "text";
    if (!sender) return fail("发送方无法识别，请使用客户或销售");
    if (!occurredAt) return fail("消息时间无效，请使用 YYYY-MM-DD HH:mm");
    if (!body || body.length > 5000 || kind.length > 60 || identifier.length > 200) return fail("消息正文为空，或字段超过长度上限");
    if (/^(?:system|notice|recall|deleted|withdrawn|系统|系统消息|系统通知|撤回|消息撤回)$/iu.test(kind)) {
      return { row, state: "skipped", note: "系统通知或撤回记录不计入沟通" };
    }
    const message = { sender, kind, occurredAt, body, externalId };
    let target = identifier ? getIdentifier(identifier) ?? existingTarget(db, identifier)
      ?? (/^\+?[\d\s().-]+$/.test(identifier) ? asTarget(findPhone(db, identifier)) : undefined) : undefined;
    target ??= priorTargets.get(JSON.stringify([row.rowNumber, sender, body, occurredAt]));
    let create: CustomerInput | undefined;
    let newAlias: string | undefined;
    if (choice?.action === "link") {
      const selected = existingTarget(db, choice.customerId);
      if (!selected) return fail("选择的客户不存在");
      if (target && target.key !== selected.key) return fail("所选客户与客户标识冲突");
      target = selected;
      if (identifier && !getIdentifier(identifier)) newAlias = identifier;
    } else if (!target) {
      const newName = choice?.action === "create" ? choice.name
        : mayCreateYunkeContact && /^yunke:[a-f0-9]{64}$/.test(identifier) ? name : "";
      if (newName) {
        const parsed = customerInput.safeParse({ name: newName });
        if (!parsed.success) return fail(parsed.error.issues[0]?.message || "客户姓名无效");
        create = parsed.data;
        target = { key: row.id, name: create.name, existing: false };
        if (identifier) newAlias = identifier;
      }
    }

    if (!target) return { row, state: "unmatched", note: name ? `待匹配客户：${name.slice(0, 100)}` : "没有匹配的客户" };
    const duplicate = findDuplicateMessage(db, target.key, batch.source, message);
    const fingerprint = messageFingerprint(target.key, message);
    const externalKey = externalId ? `external:${externalId}` : "";
    const batchMatch = externalKey ? seenMessages.get(externalKey) : undefined;
    if (duplicate && duplicate.customerId !== target.key || batchMatch && batchMatch.key !== target.key) {
      return fail("外部消息 ID 已关联到其他客户");
    }
    if (duplicate || batchMatch || seenMessages.has(fingerprint)) {
      if (newAlias) external.set(newAlias, target);
      const action = newAlias ? { type: "attach" as const, target, externalId: newAlias } : undefined;
      return { row, state: "duplicate", note: "重复消息", target, action };
    }
    if (newAlias) external.set(newAlias, target);
    if (externalKey) seenMessages.set(externalKey, target);
    seenMessages.set(fingerprint, target);
    return { row, state: "ready", target, action: { type: "message", target, message, externalId: newAlias, create } };
  });
  const unresolved = plans.filter(({ state }) => state === "unmatched" || state === "similar").length;
  const counts = {
    ready: plans.filter(({ state }) => state === "ready").length,
    failed: plans.filter(({ state }) => state === "failed").length,
    skipped: plans.filter(({ state }) => state === "skipped" || state === "duplicate").length,
    unresolved,
  };
  const previewToken = digest(JSON.stringify([batch.id, entries.sort(([a], [b]) => a.localeCompare(b)),
    plans.map(({ row, state, action, target }) => [row.rowNumber, state, action, target])]));
  return { plans, counts, previewToken, canCommit: mappingReady && unresolved === 0 };
}

function describePreview(db: Store, batch: Batch, options?: ImportOptions) {
  const selected = options ?? { mapping: suggestMapping(batch.kind, batch.headers), choices: {} };
  const rows = batchRows(db, batch.id);
  const preview = batch.status === "preview" ? planImport(db, batch, rows, selected) : null;
  const yunke = isYunkeBatch(batch);
  const createsCustomer = (action?: Action) => action?.type === "message" && Boolean(action.create);
  return {
    batch, options: selected, previewToken: preview?.previewToken ?? null, yunke,
    newCustomerCount: yunke ? preview?.plans.filter(({ action }) => createsCustomer(action)).length ?? 0 : 0,
    counts: preview?.counts ?? { ready: 0, failed: batch.failedCount, skipped: batch.skippedCount, unresolved: 0 },
    canCommit: preview?.canCommit ?? false,
    rows: preview ? preview.plans.map(({ row, state, note, target, action }) => ({
      ...row, state, note, target: target?.name, createsCustomer: yunke && createsCustomer(action),
    })) : rows.map((row) => ({ ...row, state: row.status, note: row.error ?? undefined, target: undefined, createsCustomer: false })),
  };
}

export function readImport(id: string, options?: ImportOptions) {
  const db = getDatabase();
  const batch = getBatch(db, id);
  return describePreview(db, batch, options);
}

export function commitImport(id: string, options: ImportOptions, previewToken: string) {
  const db = getDatabase();
  return db.transaction((tx) => {
    const batch = getBatch(tx, id);
    if (batch.status === "committed") return describePreview(tx, batch);
    if (batch.status !== "preview") throw new AppError(409, "IMPORT_UNAVAILABLE", "此批次无法提交，请检查原文件。");
    const plan = planImport(tx, batch, batchRows(tx, id), options);
    if (plan.previewToken !== previewToken) throw new AppError(409, "IMPORT_PREVIEW_CHANGED", "映射、客户匹配或重复检查结果已变化，请重新预览后确认。");
    if (!plan.canCommit) throw new AppError(409, "IMPORT_UNRESOLVED", "请先完成字段映射及待匹配记录处理。");
    const created = new Map<string, string>();
    for (const { row, state, note, action } of plan.plans) {
      let customerId: string | undefined;
      let messageId: string | undefined;
      if (action) {
        const input = action.type === "customer" ? action.input : action.type === "message" ? action.create : undefined;
        if (input) created.set(action.target.key, addCustomer(tx, input, batch.source).id);
        customerId = action.target.existing ? action.target.key : created.get(action.target.key);
        if (!customerId) throw new AppError(409, "IMPORT_PREVIEW_CHANGED", "目标客户已变化，请重新预览。");
        if (action.externalId) addExternalId(tx, customerId, batch.source, action.externalId);
        if (action.type === "message") {
          const saved = addMessage(tx, customerId, batch.source, action.message);
          if (!saved) throw new AppError(409, "IMPORT_PREVIEW_CHANGED", "消息重复检查已变化，请重新预览。");
          messageId = saved.id;
        }
      }
      tx.update(importBatchItems).set({
        status: state === "ready" ? "imported" : state === "failed" ? "failed" : "skipped",
        error: note, customerId, messageId,
      }).where(and(eq(importBatchItems.batchId, id), eq(importBatchItems.id, row.id))).run();
    }
    const saved = tx.update(importBatches).set({
      status: "committed", committedAt: timeAfter(), successCount: plan.counts.ready,
      skippedCount: plan.counts.skipped, failedCount: plan.counts.failed,
    }).where(eq(importBatches.id, id)).returning(batchColumns).get();
    return describePreview(tx, saved);
  }, { behavior: "immediate" });
}
