import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, inArray, lt, or } from "drizzle-orm";
import type { z } from "zod";
import { customerInput } from "../../customer/contracts";
import { explicitRoles, inboxChatSource, type inboxConfirm, type InboxSource } from "../../customer/inbox";
import { getDatabase } from "../../db";
import { customers, inboxChats } from "../../db/schema";
import { AppError } from "../../errors";
import { analyzeCustomer } from "./analysis";
import { addCustomer, addMessage, canContact, digest, requireCustomer, timeAfter } from "./customers";
import { parseInboxTranscript } from "./inbox-parser";

type Chat = typeof inboxChats.$inferSelect;
type Database = ReturnType<typeof getDatabase>;
const staleBefore = () => new Date(Date.now() - 5 * 60_000).toISOString();
const workerGlobal = globalThis as typeof globalThis & { copilotInboxWorkers?: WeakMap<Database, Promise<void>> };

function summarize(chat: Chat) {
  const dates = chat.rows.map((row) => row.occurredAt).sort();
  const senders = [...new Set(chat.rows.map((row) => row.sender))];
  const roles = explicitRoles(senders);
  return {
    id: chat.id, source: chat.source, filename: chat.filename, name: chat.name, status: chat.status,
    customerId: chat.customerId, skippedCount: chat.skippedCount, error: chat.error, createdAt: chat.createdAt,
    firstAt: dates[0], lastAt: dates.at(-1), count: chat.rows.length, senders,
    suggestedSalesSender: roles.sales ?? null, hasSuggestedSalesSender: roles.sales !== undefined,
    suggestedName: chat.name ?? (roles.sales !== undefined ? senders.find((sender) => sender !== roles.sales && sender !== roles.customer) : null) ?? "",
    rows: chat.status === "preview" ? chat.rows : [],
  };
}

export function inboxSnapshot() {
  const db = getDatabase();
  const active = db.select().from(inboxChats).where(inArray(inboxChats.status, ["preview", "queued", "running", "failed"]))
    .orderBy(asc(inboxChats.createdAt)).all();
  const history = db.select().from(inboxChats).where(inArray(inboxChats.status, ["analyzed", "duplicate", "blocked"]))
    .orderBy(desc(inboxChats.createdAt)).limit(20).all();
  const choices = db.select({ id: customers.id, name: customers.name, company: customers.company }).from(customers)
    .where(inArray(customers.status, ["active", "paused", "do_not_contact"])).orderBy(asc(customers.name)).all();
  return { entries: [...active, ...history].map(summarize), customers: choices };
}

export function stageInboxChat(transcript: string, source: InboxSource, options: {
  name?: string;
  filename?: string;
  attachmentPaths?: ReadonlySet<string>;
} = {}) {
  const { name, filename, attachmentPaths } = options;
  const parsed = parseInboxTranscript(transcript, filename, attachmentPaths);
  const fingerprint = digest(JSON.stringify([source, parsed.rows]));
  return getDatabase().transaction((tx) => {
    const existing = tx.select().from(inboxChats).where(eq(inboxChats.fingerprint, fingerprint)).get();
    if (existing) return { chat: summarize(existing), duplicate: true };
    const total = tx.select({ count: count() }).from(inboxChats).where(eq(inboxChats.status, "preview")).get()!.count;
    if (total >= 25) throw new AppError(409, "INBOX_FULL", "收件箱最多暂存 25 段待确认聊天，请先处理已有记录。");
    const chat = tx.insert(inboxChats).values({
      id: randomUUID(), source, name: name || parsed.name, filename, rows: parsed.rows,
      fingerprint, status: "preview", skippedCount: parsed.skippedCount, createdAt: timeAfter(),
    }).returning().get();
    return { chat: summarize(chat), duplicate: false };
  }, { behavior: "immediate" });
}

export function removeInboxChat(id: string) {
  const chat = getDatabase().delete(inboxChats).where(and(eq(inboxChats.id, id), eq(inboxChats.status, "preview"))).returning({ id: inboxChats.id }).get();
  if (!chat) throw new AppError(409, "INBOX_ALREADY_CONFIRMED", "该记录已处理，请刷新收件箱。");
  return chat;
}

export function confirmInbox({ entries }: z.infer<typeof inboxConfirm>) {
  const ids = [...new Set(entries.map(({ id }) => id))];
  if (ids.length !== entries.length) throw new AppError(400, "INBOX_REPEATED", "确认列表有重复记录。");
  return getDatabase().transaction((tx) => {
    const chats = new Map(tx.select().from(inboxChats).where(inArray(inboxChats.id, ids)).all().map((chat) => [chat.id, chat]));
    const result: string[] = [];
    for (const { id, target, salesSender, excluded } of entries) {
      const chat = chats.get(id);
      if (!chat) throw new AppError(404, "INBOX_NOT_FOUND", "找不到一段待确认聊天，请刷新收件箱。");
      if (chat.status !== "preview") continue;

      const rows = chat.rows.filter((_, index) => !excluded.includes(index));
      const senders = [...new Set(rows.map((row) => row.sender))];
      if (!rows.length) throw new AppError(400, "INBOX_EMPTY_SELECTION", "请至少保留一条聊天，或移除整段记录。");
      if (salesSender === null && senders.length > 1 || salesSender !== null && !chat.rows.some((row) => row.sender === salesSender)) {
        throw new AppError(400, "INBOX_UNKNOWN_SENDER", "请核对每段聊天中哪位发言人是销售。");
      }
      const roles = explicitRoles(senders);
      if ((roles.sales !== undefined && roles.sales !== null && salesSender !== roles.sales)
        || (roles.customer && salesSender === roles.customer)) {
        throw new AppError(400, "INBOX_WRONG_SENDER", "发言人已标为自己或客户，请核对发送方向。");
      }

      const source = inboxChatSource(chat.source);
      const customer = target.action === "link" ? requireCustomer(target.customerId, tx)
        : addCustomer(tx, customerInput.parse({ name: target.name }), source);
      let imported = 0;
      for (const { sender, occurredAt, body } of rows) {
        if (addMessage(tx, customer.id, source, { sender: sender === salesSender ? "sales" : "customer", occurredAt, body, kind: "text" }, true)) {
          imported++;
        }
      }
      const status = !imported ? "duplicate" : canContact(requireCustomer(customer.id, tx)) ? "queued" : "blocked";
      tx.update(inboxChats).set({
        customerId: customer.id, status, rows, skippedCount: chat.skippedCount + chat.rows.length - imported,
      }).where(eq(inboxChats.id, id)).run();
      result.push(id);
    }
    return { ids: result };
  }, { behavior: "immediate" });
}

export function retryInboxChat(id: string) {
  const db = getDatabase();
  const chat = db.update(inboxChats).set({ status: "queued", error: null })
    .where(and(eq(inboxChats.id, id), eq(inboxChats.status, "failed"))).returning({ id: inboxChats.id }).get();
  if (!chat) throw new AppError(409, "INBOX_NOT_FAILED", "该记录不需要重试，请刷新收件箱。");
  return chat;
}

export function inboxHasWork() {
  return Boolean(getDatabase().select({ id: inboxChats.id }).from(inboxChats).where(or(
    eq(inboxChats.status, "queued"), and(eq(inboxChats.status, "running"), lt(inboxChats.startedAt, staleBefore())),
  )).limit(1).get());
}

async function drain(db: Database) {
  for (;;) {
    const job = db.transaction((tx) => {
      tx.update(inboxChats).set({ status: "queued", runToken: null }).where(and(
        eq(inboxChats.status, "running"), lt(inboxChats.startedAt, staleBefore()),
      )).run();
      const first = tx.select({ customerId: inboxChats.customerId }).from(inboxChats).where(eq(inboxChats.status, "queued"))
        .orderBy(asc(inboxChats.createdAt)).limit(1).get();
      if (!first?.customerId) return null;
      const runToken = randomUUID();
      tx.update(inboxChats).set({ status: "running", startedAt: timeAfter(), runToken, error: null })
        .where(and(eq(inboxChats.customerId, first.customerId), eq(inboxChats.status, "queued"))).run();
      return { customerId: first.customerId, runToken };
    }, { behavior: "immediate" });
    if (!job) return;
    const claimed = eq(inboxChats.runToken, job.runToken);
    try {
      const eligible = canContact(requireCustomer(job.customerId, db));
      if (eligible) await analyzeCustomer(job.customerId, "follow_up", true);
      db.update(inboxChats).set({ status: eligible ? "analyzed" : "blocked", runToken: null }).where(claimed).run();
    } catch (error) {
      db.update(inboxChats).set({
        status: "failed", runToken: null,
        error: error instanceof AppError ? error.message : "暂时无法完成分析，请检查模型配置后重试。",
      }).where(claimed).run();
    }
  }
}

export function drainInbox() {
  const db = getDatabase();
  const workers = workerGlobal.copilotInboxWorkers ??= new WeakMap();
  const running = workers.get(db);
  if (running) return running;
  const work = Promise.resolve().then(() => drain(db)).finally(() => workers.delete(db));
  workers.set(db, work);
  return work;
}
