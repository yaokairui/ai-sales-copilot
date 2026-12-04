import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, lt, type SQL } from "drizzle-orm";
import type { z } from "zod";
import { getDatabase, type Transaction } from "../../db";
import { customerInsights, customers, followupTasks } from "../../db/schema";
import type { taskCreate, taskListFilter, taskPatch } from "../../customer/contracts";
import { shanghaiDate } from "../../customer/time";
import { AppError } from "../../errors";
import { addActivity, canContact, requireCustomer, timeAfter, type Customer, type Insight } from "./customers";

export function findInsightTask(db: Transaction | ReturnType<typeof getDatabase>, insightId: string) {
  return db.select().from(followupTasks).where(eq(followupTasks.sourceKey, `insight:${insightId}`)).get() ?? null;
}

export function createProposedTask(tx: Transaction, customer: Customer, insight: Insight) {
  const sourceKey = `insight:${insight.id}`;
  const existing = findInsightTask(tx, insight.id);
  if (existing) return existing;
  const { analysis } = insight;
  if (!canContact(customer) || !analysis.recommendedFollowUpAt) return null;
  const now = timeAfter();
  const priority = analysis.purchaseIntentLevel === "high" && analysis.confidenceScore >= 60
    ? "high" : analysis.purchaseIntentLevel === "medium" ? "medium" : "low";
  const task = tx.insert(followupTasks).values({
    id: randomUUID(), customerId: customer.id, insightId: insight.id, sourceKey, status: "proposed",
    title: insight.purpose === "wake_up" ? "唤醒客户" : "跟进采购进展",
    dueDate: shanghaiDate(analysis.recommendedFollowUpAt), priority, reason: analysis.followUpReason,
    suggestedMessage: analysis.suggestedMessage, createdAt: now, updatedAt: now,
  }).returning().get();
  addActivity(tx, customer.id, "task", "生成 AI 跟进建议");
  return task;
}

export function createTask({ customerId, insightId }: z.infer<typeof taskCreate>) {
  return getDatabase().transaction((tx) => {
    const customer = requireCustomer(customerId, tx);
    const insight = tx.select().from(customerInsights)
      .where(and(eq(customerInsights.id, insightId), eq(customerInsights.customerId, customerId))).get();
    if (!insight) throw new AppError(404, "INSIGHT_NOT_FOUND", "找不到该客户的分析结果。");
    if (!canContact(customer)) throw new AppError(409, "CONTACT_BLOCKED", "该客户已限制联系，无法建立跟进任务。");
    const task = createProposedTask(tx, customer, insight);
    if (!task) throw new AppError(409, "NO_TASK_SUGGESTION", "该分析没有推荐跟进日期。");
    return task;
  }, { behavior: "immediate" });
}

export function listTasks({ bucket, customerId }: z.infer<typeof taskListFilter>) {
  const today = shanghaiDate();
  const pending = eq(followupTasks.status, "pending");
  const filters: Record<NonNullable<typeof bucket>, SQL | undefined> = {
    proposed: eq(followupTasks.status, "proposed"),
    today: and(pending, eq(followupTasks.dueDate, today)),
    upcoming: and(pending, gt(followupTasks.dueDate, today)),
    overdue: and(pending, lt(followupTasks.dueDate, today)),
    completed: eq(followupTasks.status, "completed"),
    ignored: eq(followupTasks.status, "ignored"),
  };
  return getDatabase().select({
    task: followupTasks, customerName: customers.name, customerCompany: customers.company,
    customerStatus: customers.status, contactRefusedAt: customers.contactRefusedAt,
    purpose: customerInsights.purpose, provider: customerInsights.provider,
  }).from(followupTasks).innerJoin(customers, eq(customers.id, followupTasks.customerId))
    .innerJoin(customerInsights, eq(customerInsights.id, followupTasks.insightId))
    .where(and(bucket ? filters[bucket] : undefined, customerId ? eq(followupTasks.customerId, customerId) : undefined))
    .orderBy(asc(followupTasks.dueDate), asc(followupTasks.id)).all()
    .map(({ customerStatus, contactRefusedAt, ...row }) => ({
      ...row, contactBlocked: Boolean(contactRefusedAt) || !["active", "paused"].includes(customerStatus),
    }));
}

export function updateTask(id: string, input: z.infer<typeof taskPatch>) {
  return getDatabase().transaction((tx) => {
    const current = tx.select().from(followupTasks).where(eq(followupTasks.id, id)).get();
    if (!current) throw new AppError(404, "TASK_NOT_FOUND", "找不到该任务。");
    if (current.updatedAt !== input.expectedUpdatedAt) throw new AppError(409, "TASK_CHANGED", "任务已变化，请刷新后重试。");

    const states = {
      confirm: ["proposed"], edit: ["proposed", "pending"], complete: ["pending"],
      postpone: ["pending"], ignore: ["proposed", "pending"],
    };
    if (!states[input.action].includes(current.status)) {
      throw new AppError(409, "INVALID_TASK_STATE", "当前任务状态不支持此操作。");
    }
    if (input.action === "confirm" && !canContact(requireCustomer(current.customerId, tx))) {
      throw new AppError(409, "CONTACT_BLOCKED", "该客户已限制联系，无法确认任务。");
    }
    if (input.action === "postpone" && (!input.dueDate || input.dueDate <= current.dueDate || input.dueDate < shanghaiDate())) {
      throw new AppError(400, "INVALID_TASK_DATE", "延期日期需晚于当前安排，且不得早于今天。");
    }
    const newStatus = { confirm: "pending", complete: "completed", ignore: "ignored" } as const;
    const status = input.action === "edit" || input.action === "postpone" ? current.status : newStatus[input.action];
    const now = timeAfter(current.updatedAt);
    const task = tx.update(followupTasks).set({
      status, dueDate: input.dueDate ?? current.dueDate,
      suggestedMessage: input.suggestedMessage ?? current.suggestedMessage,
      completedAt: status === "completed" ? now : null, updatedAt: now,
    }).where(eq(followupTasks.id, id)).returning().get();
    const labels = { confirm: "确认", edit: "编辑", complete: "完成", postpone: "延期", ignore: "忽略" };
    addActivity(tx, current.customerId, "task", `${labels[input.action]}跟进任务`);
    return task;
  }, { behavior: "immediate" });
}
