import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { getDatabase, type Transaction } from "../../db";
import { appSettings, conversations, customerActivities, customerExternalIds, customerInsights, customers, followupTasks, messages } from "../../db/schema";
import type { communicationInput, customerCreate, customerPatch, dormantFilter, listFilter, CustomerInput } from "../../customer/contracts";
import { inboxChatSource, inboxSources } from "../../customer/inbox";
import { shanghaiDate, daysBetween } from "../../customer/time";
import { refusesContact } from "../../customer/signals";
import { AppError } from "../../errors";

export type Customer = typeof customers.$inferSelect;
export type Insight = typeof customerInsights.$inferSelect;
type Store = ReturnType<typeof getDatabase> | Transaction;
type Activity = typeof customerActivities.$inferSelect;
export const phoneKey = (phone: string) => phone.replace(/\D/g, "").replace(/^86(?=1\d{10}$)/, "") || null;
export const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const timeAfter = (previous?: string) => new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString();

export function requireCustomer(id: string, db: Store = getDatabase()) {
  const customer = db.select().from(customers).where(eq(customers.id, id)).get();
  if (!customer) throw new AppError(404, "CUSTOMER_NOT_FOUND", "找不到该客户。");
  return customer;
}

export function canContact(customer: Customer) {
  return !customer.contactRefusedAt && (customer.status === "active" || customer.status === "paused");
}

export function findPhone(db: Store, phone: string) {
  const key = phoneKey(phone);
  return key ? db.select().from(customers).where(eq(customers.phoneKey, key)).get() : undefined;
}

export function findExternal(db: Store, source: string, externalId: string) {
  return db.select({ customer: customers }).from(customerExternalIds)
    .innerJoin(customers, eq(customers.id, customerExternalIds.customerId))
    .where(and(eq(customerExternalIds.source, source), eq(customerExternalIds.externalId, externalId))).get()?.customer;
}

export function findSimilar(db: Store, name: string, company: string) {
  if (!company) return undefined;
  return db.select().from(customers).where(and(eq(customers.name, name), eq(customers.company, company))).get();
}

export function addExternalId(db: Store, customerId: string, source: string, externalId: string) {
  db.insert(customerExternalIds).values({ id: randomUUID(), customerId, source, externalId })
    .onConflictDoNothing().run();
}

export function addActivity(db: Store, customerId: string, kind: Activity["kind"], body: string, meaningful = false, occurredAt = timeAfter(), id: string = randomUUID()) {
  return db.insert(customerActivities).values({ id, customerId, kind, body, meaningful, occurredAt, createdAt: timeAfter() })
    .onConflictDoNothing().returning().get();
}

export function addCustomer(db: Store, data: CustomerInput, source: string, id: string = randomUUID()) {
  const now = timeAfter();
  const customer = db.insert(customers).values({
    ...data, id, status: "active", phoneKey: phoneKey(data.phone), source, createdAt: now, updatedAt: now,
  }).returning().get();
  addActivity(db, customer.id, "created", "创建客户");
  return customer;
}

export function createCustomer({ allowSimilar, requestId, ...data }: z.infer<typeof customerCreate>) {
  return getDatabase().transaction((tx) => {
    if (requestId) {
      const existing = tx.select().from(customers).where(eq(customers.id, requestId)).get();
      if (existing) {
        if (existing.source === "manual" && Object.entries(data).every(([key, value]) => existing[key as keyof CustomerInput] === value)) return existing;
        throw new AppError(409, "CUSTOMER_REQUEST_CONFLICT", "该创建请求已被处理，请核对客户列表后重试。");
      }
    }
    if (findPhone(tx, data.phone)) throw new AppError(409, "DUPLICATE_PHONE", "已有客户使用这个手机号，请先查看现有资料。");
    if (!allowSimilar && findSimilar(tx, data.name, data.company)) {
      throw new AppError(409, "SIMILAR_CUSTOMER", "已有同名同公司的客户。确认是另一位客户后再新建。");
    }
    return addCustomer(tx, data, "manual", requestId);
  }, { behavior: "immediate" });
}

export function updateCustomer(id: string, { expectedUpdatedAt, ...changes }: z.infer<typeof customerPatch>) {
  return getDatabase().transaction((tx) => {
    const customer = requireCustomer(id, tx);
    if (expectedUpdatedAt !== customer.updatedAt) throw new AppError(409, "CUSTOMER_CHANGED", "客户资料已变化，请刷新后重试。");
    if (!Object.keys(changes).length) return customer;
    const owner = changes.phone === undefined ? undefined : findPhone(tx, changes.phone);
    if (owner && owner.id !== id) throw new AppError(409, "DUPLICATE_PHONE", "已有其他客户使用这个手机号。");

    const next = tx.update(customers).set({
      ...changes,
      ...(changes.phone !== undefined && { phoneKey: phoneKey(changes.phone) }),
      updatedAt: timeAfter(customer.updatedAt),
    }).where(eq(customers.id, id)).returning().get();
    addActivity(tx, id, next.status === "archived" && customer.status !== "archived" ? "archived" : "updated",
      changes.status && changes.status !== customer.status ? `更新状态为 ${changes.status}` : "更新客户资料");
    return next;
  }, { behavior: "immediate" });
}

function latest(current: string | null, candidate?: string) {
  return candidate && (!current || candidate > current) ? candidate : current;
}

function updateInteraction(db: Store, customerId: string, at: string, type: "customer" | "sales" | "activity" | "none", optedOut: boolean, partialHistory = false) {
  const current = requireCustomer(customerId, db);
  const lastMessageAt = latest(current.lastMessageAt, type === "customer" || type === "sales" ? at : undefined);
  const lastCustomerMessageAt = latest(current.lastCustomerMessageAt, type === "customer" ? at : undefined);
  const lastMeaningfulInteractionAt = latest(current.lastMeaningfulInteractionAt, !partialHistory && (type === "customer" || type === "activity") ? at : undefined);
  const status = optedOut && canContact(current) ? "do_not_contact" : current.status;
  db.update(customers).set({
    lastMessageAt, lastCustomerMessageAt, lastMeaningfulInteractionAt, status,
    contactRefusedAt: latest(current.contactRefusedAt, optedOut ? at : undefined),
    updatedAt: timeAfter(current.updatedAt),
  }).where(eq(customers.id, customerId)).run();
  if (status !== current.status) addActivity(db, customerId, "updated", "记录客户拒绝联系");
}

type MessageData = Pick<typeof messages.$inferInsert, "sender" | "kind" | "body" | "occurredAt"> & { externalId?: string };

export function messageFingerprint(customerId: string, message: MessageData) {
  return digest(JSON.stringify([customerId, message.sender, message.body, message.occurredAt]));
}

export function findDuplicateMessage(db: Store, customerId: string, source: string, message: MessageData) {
  const externalMatch = message.externalId ? db.select().from(messages)
    .where(and(eq(messages.source, source), eq(messages.externalId, message.externalId))).get() : undefined;
  return externalMatch ?? db.select().from(messages).where(eq(messages.fingerprint, messageFingerprint(customerId, message))).get();
}

export function addMessage(db: Store, customerId: string, source: string, message: MessageData, partialHistory = false) {
  const now = timeAfter();
  db.insert(conversations).values({ id: randomUUID(), customerId, source, createdAt: now }).onConflictDoNothing().run();
  const conversation = db.select({ id: conversations.id }).from(conversations)
    .where(and(eq(conversations.customerId, customerId), eq(conversations.source, source))).get()!;
  const saved = db.insert(messages).values({
    ...message, id: randomUUID(), conversationId: conversation.id, customerId, source,
    fingerprint: messageFingerprint(customerId, message), createdAt: now,
  }).onConflictDoNothing().returning().get();
  if (saved) updateInteraction(db, customerId, message.occurredAt, message.sender, message.sender === "customer" && refusesContact(message.body), partialHistory);
  return saved;
}

export function recordCommunication(id: string, { kind, body, occurredAt, meaningful, requestId }: z.infer<typeof communicationInput>) {
  return getDatabase().transaction((tx) => {
    requireCustomer(id, tx);
    if (kind === "customer" || kind === "sales") {
      const data = { sender: kind, kind: "text", body, occurredAt, externalId: requestId };
      const message = addMessage(tx, id, "manual", data) ?? findDuplicateMessage(tx, id, "manual", data);
      if (message?.customerId === id && message.body === body && message.occurredAt === occurredAt && message.sender === kind) return message;
    } else {
      const activity = addActivity(tx, id, kind, body, meaningful, occurredAt, requestId);
      if (activity) {
        updateInteraction(tx, id, occurredAt, meaningful ? "activity" : "none", meaningful && refusesContact(body));
        return activity;
      }
      const existing = requestId ? tx.select().from(customerActivities).where(eq(customerActivities.id, requestId)).get() : undefined;
      if (existing?.customerId === id && existing.kind === kind && existing.body === body && existing.occurredAt === occurredAt && existing.meaningful === meaningful) return existing;
    }
    throw new AppError(409, "COMMUNICATION_CONFLICT", "沟通记录与已有请求冲突，请刷新后重试。");
  }, { behavior: "immediate" });
}

export function latestInsight(customerId: string, purpose?: Insight["purpose"], db: Store = getDatabase()) {
  return db.select().from(customerInsights)
    .where(and(eq(customerInsights.customerId, customerId), purpose ? eq(customerInsights.purpose, purpose) : undefined))
    .orderBy(desc(customerInsights.createdAt), desc(customerInsights.id)).get();
}

function listCustomersWithInsight(db: Store, filter?: z.infer<typeof listFilter>) {
  const search = filter?.search.toLowerCase();
  const pendingCount = sql<number>`(select count(*) from ${followupTasks} as t where t.customer_id = ${customers.id} and t.status = 'pending')`;
  return db.select({ customer: customers, insight: customerInsights, pendingCount }).from(customers)
    .leftJoin(customerInsights, sql`${customerInsights.id} = (
      select i.id from ${customerInsights} as i where i.customer_id = ${customers.id}
      order by i.created_at desc, i.id desc limit 1)`)
    .where(and(
      search ? or(sql`instr(lower(${customers.name}), ${search}) > 0`, sql`instr(lower(${customers.company}), ${search}) > 0`,
        sql`instr(${customers.phone}, ${search}) > 0`, sql`instr(lower(${customers.email}), ${search}) > 0`) : undefined,
      filter?.status && filter.status !== "all" ? eq(customers.status, filter.status) : undefined,
      filter?.intent && filter.intent !== "all"
        ? sql`coalesce(json_extract(${customerInsights.analysis}, '$.purchaseIntentLevel'), 'unknown') = ${filter.intent}`
        : undefined,
    ))
    .orderBy(desc(sql`coalesce(nullif(max(coalesce(${customers.lastMessageAt}, ''), coalesce(${customers.lastMeaningfulInteractionAt}, '')), ''), ${customers.createdAt})`), desc(customers.id))
    .all();
}

export function listCustomers(filter: z.infer<typeof listFilter>) {
  return listCustomersWithInsight(getDatabase(), filter).map(({ customer, insight, pendingCount }) => ({
    ...customer, pendingCount, intent: insight?.analysis.purchaseIntentLevel ?? "unknown",
    value: insight?.analysis.customerValueLevel ?? "unknown",
    valueAssessmentType: insight?.analysis.valueAssessmentType ?? "insufficient_data",
    analysisProvider: insight?.provider ?? null,
  }));
}

const activityKinds = ["phone", "visit", "other"] as const;
const auditKinds = ["created", "updated", "archived", "analyzed", "task"] as const;

export function customerDetail(id: string, insightId?: string) {
  const db = getDatabase();
  const customer = requireCustomer(id, db);
  const insight = insightId ? db.select().from(customerInsights)
    .where(and(eq(customerInsights.id, insightId), eq(customerInsights.customerId, id))).get() : latestInsight(id, undefined, db);
  if (insightId && !insight) throw new AppError(404, "INSIGHT_NOT_FOUND", "找不到该客户的分析结果。");
  const evidenceIds = insight?.analysis.evidenceMessageIds ?? [];
  const selectedRange = db.select({ firstAt: sql<string | null>`min(${messages.occurredAt})`, lastAt: sql<string | null>`max(${messages.occurredAt})` })
    .from(messages).where(and(eq(messages.customerId, id), inArray(messages.source, inboxSources.map(inboxChatSource)))).get();
  return {
    customer, insight: insight ?? null, selectedRange: selectedRange?.firstAt ? selectedRange : null,
    externalIds: db.select().from(customerExternalIds).where(eq(customerExternalIds.customerId, id)).all(),
    activities: db.select().from(customerActivities).where(and(eq(customerActivities.customerId, id),
      inArray(customerActivities.kind, auditKinds))).orderBy(desc(customerActivities.occurredAt)).limit(30).all(),
    evidence: evidenceIds.length ? [
      ...db.select().from(messages).where(and(eq(messages.customerId, id), inArray(messages.id, evidenceIds))).all(),
      ...db.select().from(customerActivities).where(and(eq(customerActivities.customerId, id), inArray(customerActivities.id, evidenceIds))).all(),
    ] : [],
  };
}

export function timeline(id: string, before?: string) {
  const db = getDatabase();
  requireCustomer(id, db);
  const [at, cursor] = before?.split("|") ?? [];
  const size = 40;
  const chat = db.select().from(messages).where(and(eq(messages.customerId, id),
    at ? or(lt(messages.occurredAt, at), and(eq(messages.occurredAt, at), lt(messages.id, cursor))) : undefined))
    .orderBy(desc(messages.occurredAt), desc(messages.id)).limit(size + 1).all()
    .map((row) => ({ ...row, kind: row.sender }));
  const interactions = db.select().from(customerActivities).where(and(eq(customerActivities.customerId, id),
    inArray(customerActivities.kind, activityKinds),
    at ? or(lt(customerActivities.occurredAt, at), and(eq(customerActivities.occurredAt, at), lt(customerActivities.id, cursor))) : undefined))
    .orderBy(desc(customerActivities.occurredAt), desc(customerActivities.id)).limit(size + 1).all();
  const sorted = [...chat, ...interactions].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id));
  const last = sorted[size - 1];
  return { items: sorted.slice(0, size), next: sorted.length > size ? `${last.occurredAt}|${last.id}` : null };
}

export function dormantCustomers(filter: z.infer<typeof dormantFilter>) {
  const db = getDatabase();
  const stored = Number(db.select().from(appSettings).where(eq(appSettings.id, "dormantDays")).get()?.value);
  const threshold = filter.days ?? (Number.isInteger(stored) && stored > 0 ? stored : 15);
  const today = shanghaiDate();
  const rank = { high: 3, medium: 2, low: 1, unknown: 0 };
  const eligible = listCustomersWithInsight(db).filter(({ customer }) => canContact(customer));
  const partial = new Map(db.select({ id: messages.customerId, latest: sql<string>`max(${messages.occurredAt})` }).from(messages)
    .where(inArray(messages.source, inboxSources.map(inboxChatSource))).groupBy(messages.customerId).all()
    .map((row) => [row.id, row.latest]));
  const known = (customer: Customer) => customer.lastMeaningfulInteractionAt
    && (partial.get(customer.id) ?? "") <= customer.lastMeaningfulInteractionAt;
  const missing = eligible.filter(({ customer }) => !known(customer)).map(({ customer }) => customer);
  const items = eligible.flatMap(({ customer, insight }) => {
    if (!customer.lastMeaningfulInteractionAt || !known(customer)) return [];
    const days = daysBetween(today, shanghaiDate(customer.lastMeaningfulInteractionAt));
    const intent = insight?.analysis.purchaseIntentLevel ?? "unknown";
    if (days < threshold || filter.intent !== "all" && intent !== filter.intent) return [];
    const wake = latestInsight(customer.id, "wake_up", db);
    const task = wake ? db.select({ status: followupTasks.status }).from(followupTasks)
      .where(eq(followupTasks.sourceKey, `insight:${wake.id}`)).get() : undefined;
    return [{ customer, days, intent, value: insight?.analysis.customerValueLevel ?? "unknown", insight: wake ?? null,
      taskStatus: task?.status ?? null }];
  }).sort((a, b) => rank[b.value] - rank[a.value] || rank[b.intent] - rank[a.intent] || b.days - a.days);
  return { threshold, items, missing };
}

export function customerSummary() {
  const db = getDatabase();
  const today = shanghaiDate();
  const count = (where?: ReturnType<typeof and>) => db.select({ count: sql<number>`count(*)` }).from(followupTasks).where(where).get()!.count;
  const dormant = dormantCustomers({ intent: "all" });
  return {
    customers: db.select({ count: sql<number>`count(*)` }).from(customers).where(sql`${customers.status} != 'archived'`).get()!.count,
    proposed: count(eq(followupTasks.status, "proposed")),
    dueToday: count(and(eq(followupTasks.status, "pending"), eq(followupTasks.dueDate, today))),
    overdue: count(and(eq(followupTasks.status, "pending"), lt(followupTasks.dueDate, today))),
    dormant: dormant.items.length,
    missingInteraction: dormant.missing.length,
  };
}
