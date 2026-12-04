import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { getAiProvider } from "../../ai";
import type { AnalysisEvidence, CustomerAnalysisInput } from "../../ai/prompts/customer-analysis";
import { customerAnalysis, type CustomerAnalysisDraft } from "../../ai/schemas/customer-analysis";
import { canceledFollowUp, declinedPurchase, supportsHighIntent, supportsPurchase } from "../../customer/signals";
import { parseCommunicationTime, resolveTimeExpressions, shanghaiDate } from "../../customer/time";
import { getDatabase } from "../../db";
import { customerActivities, customerInsights, messages } from "../../db/schema";
import { AppError } from "../../errors";
import { recordUsage } from "../generations";
import { addActivity, canContact, digest, latestInsight, requireCustomer, timeAfter, type Insight } from "./customers";
import { createProposedTask, dismissCanceledProposals, findInsightTask } from "./tasks";

const analysisRequests = new Map<string, Promise<Awaited<ReturnType<typeof performAnalysis>>>>();

function suppressContactDetails(text: string) {
  return text.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu, "[邮箱]")
    .replace(/(?<!\d)(?:\+?86[ -]?)?1[3-9]\d{9}(?!\d)/g, "[手机号]");
}

function inputFor(customer: ReturnType<typeof requireCustomer>, purpose: Insight["purpose"], selectedChat: boolean) {
  const db = getDatabase();
  const recent = db.select().from(messages).where(eq(messages.customerId, customer.id))
    .orderBy(desc(messages.occurredAt), desc(messages.id)).limit(101).all();
  const activities = db.select().from(customerActivities).where(and(
    eq(customerActivities.customerId, customer.id), inArray(customerActivities.kind, ["phone", "visit", "other"]),
    eq(customerActivities.meaningful, true),
  )).orderBy(desc(customerActivities.occurredAt), desc(customerActivities.id)).limit(20).all();
  const older = recent.length > 100 ? db.select().from(messages).where(and(eq(messages.customerId, customer.id),
    eq(messages.sender, "customer"), lt(messages.occurredAt, recent[99].occurredAt)))
    .orderBy(desc(messages.occurredAt), desc(messages.id)).limit(100).all()
    .filter(({ body }) => /采购|报价|暂不|拒绝|合同|交货|数量|预算|取消/u.test(body)).slice(0, 6) : [];
  let remaining = 26_000;
  function pack(items: Array<{ id: string; kind: AnalysisEvidence["kind"]; body: string; occurredAt: string }>, max: number) {
    return items.flatMap(({ id, kind, body, occurredAt }) => {
      if (remaining < 40) return [];
      const full = suppressContactDetails(body);
      const limit = Math.min(max, remaining);
      const trimmed = full.length > limit ? full.slice(0, Math.ceil(limit * 0.66)) + " … " + full.slice(-Math.floor(limit * 0.34)) : full;
      remaining -= trimmed.length;
      return [{ id, kind, body: trimmed, occurredAt, dateHints: kind === "sales" ? [] : resolveTimeExpressions(full, occurredAt) }];
    });
  }
  const recentEvidence = pack([
    ...recent.slice(0, 100).map((item) => ({ ...item, kind: item.sender })),
    ...activities.filter((item) => item.kind === "phone" || item.kind === "visit" || item.kind === "other")
      .map((item) => ({ ...item, kind: item.kind as "phone" | "visit" | "other" })),
  ].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)), 205);
  const olderHighlights = pack(older.map((item) => ({ ...item, kind: item.sender })), 185);
  const historical = latestInsight(customer.id, undefined, db);
  return {
    purpose, today: shanghaiDate(),
    profile: { name: customer.name, company: customer.company, notes: suppressContactDetails(customer.notes.slice(0, 1200)),
      status: customer.status, contactBlocked: !canContact(customer) },
    recent: recentEvidence, olderHighlights,
    previous: historical ? { date: historical.createdAt, intent: historical.analysis.purchaseIntentLevel, stage: historical.analysis.purchaseStage } : null,
    contextLimited: recent.length > 100 || activities.length === 20 || recent.some((value) => value.body.length > 205),
    ...(selectedChat && { selectedChat: true }),
  } satisfies CustomerAnalysisInput;
}

function normalize(draft: CustomerAnalysisDraft, input: CustomerAnalysisInput) {
  const { recommendedCalendarDate, dateEvidenceId, dateExpression, ...core } = draft;
  const evidence = [...input.recent, ...input.olderHighlights];
  const firstParty = evidence.filter((entry) => entry.kind !== "sales");
  const allowed = new Set(firstParty.map((entry) => entry.id));
  const dateEvidence = firstParty.find((entry) => entry.id === dateEvidenceId);
  const hint = dateEvidence?.dateHints.find((entry) => entry.expression === dateExpression);
  const stance = firstParty.find((entry) => declinedPurchase(entry.body) || supportsPurchase(entry.body));
  const declined = stance && declinedPurchase(stance.body);
  const limitations = [
    ...(!firstParty.length ? ["缺少客户回复或有效沟通，无法判断采购意向。"] : firstParty.length < 3 ? ["有效沟通较少，建议结合原始记录复核。"] : []),
    ...(input.contextLimited ? ["本次分析使用有限的近期记录与历史摘录。"] : []),
    ...(input.selectedChat ? ["选取的聊天范围可能不完整，需核对后来是否有进展。"] : []),
    "未接入订单数据，不能确认实际成交额或历史采购额。",
  ];
  const currentHint = hint && hint.date >= input.today ? hint : undefined;
  let date = currentHint?.date ?? recommendedCalendarDate;
  if (date && date < input.today) date = input.today;

  if (input.profile.contactBlocked || !firstParty.length) date = null;
  const evidenceMessageIds = [...new Set(core.evidenceMessageIds.filter((id) => allowed.has(id)))];
  if (hint && dateEvidence && !evidenceMessageIds.includes(dateEvidence.id)) evidenceMessageIds.unshift(dateEvidence.id);
  if (declined && stance && !evidenceMessageIds.includes(stance.id)) evidenceMessageIds.unshift(stance.id);
  const canceled = input.selectedChat ? latestCancellation(input) : undefined;
  if (canceled && !evidenceMessageIds.includes(canceled.id)) evidenceMessageIds.unshift(canceled.id);
  const backed = evidenceMessageIds.length > 0;
  const historicPromise = input.selectedChat && hint && !currentHint;
  if (input.selectedChat && (!backed || canceled)) date = null;
  if (historicPromise && date && !input.profile.contactBlocked && backed) date = input.today;
  const hasPurchaseEvidence = firstParty.some((entry) => evidenceMessageIds.includes(entry.id) && supportsHighIntent(entry.body));
  const intent = declined ? "low" : !backed ? "unknown" :
    core.purchaseIntentLevel === "high" && !hasPurchaseEvidence ? "unknown" : core.purchaseIntentLevel;
  const potential = backed && core.valueAssessmentType === "potential" && core.valueEvidence.length > 0;
  const basis = date ? currentHint && dateEvidence ? {
    kind: currentHint.approximate ? "estimated_window" as const : "customer_expression" as const,
    description: `${currentHint.base} 的沟通提到「${currentHint.expression}」，按上海时区推算为 ${currentHint.date}${currentHint.approximate ? "，属于建议日期，需人工确认" : ""}。`,
    evidenceId: dateEvidence.id, requiresConfirmation: currentHint.approximate,
  } : {
    kind: "ai_suggestion" as const,
    description: hint ? `${hint.base} 的「${hint.expression}」对应 ${hint.date}，该日期已过。当前安排需销售确认。`
      : "模型建议时间，需销售核对并确认。",
    evidenceId: hint && dateEvidence ? dateEvidence.id : null, requiresConfirmation: true,
  } : null;
  return customerAnalysis.parse({
    ...core,
    customerNeeds: backed ? core.customerNeeds : [],
    mainConcerns: backed ? core.mainConcerns : [],
    purchaseIntentLevel: intent,
    purchaseIntentScore: declined ? Math.min(30, core.purchaseIntentScore ?? 20)
      : intent !== "unknown" ? core.purchaseIntentScore : null,
    purchaseStage: declined ? core.purchaseStage === "declined" ? "declined" : "paused" : intent !== "unknown" ? core.purchaseStage : "unknown",
    customerValueLevel: potential ? core.customerValueLevel : "unknown",
    valueAssessmentType: potential ? "potential" : "insufficient_data",
    valueEvidence: potential ? core.valueEvidence : [],
    confidenceScore: Math.min(core.confidenceScore, backed ? (firstParty.length < 3 ? 70 : 100) : 25),
    evidenceMessageIds: evidenceMessageIds.slice(0, 12),
    recommendedFollowUpAt: date ? parseCommunicationTime(date + "T09:00") ?? null : null,
    followUpDateBasis: basis,
    ...(!date && { suggestedMessage: "" }),
    ...(historicPromise && date && {
      followUpReason: `核实历史约定是否已完成。原约定日期为 ${hint.date}。`,
      recommendedAction: "先核实执行情况，再决定是否联系客户。",
      suggestedMessage: "",
    }),
    ...(canceled && {
      followUpReason: "客户最新的相关回复取消或暂缓了这项沟通。",
      recommendedAction: "查看原话，等待客户更新需求。",
    }),
    ...(input.profile.contactBlocked && { followUpReason: "客户已限制联系。", recommendedAction: "尊重客户的联系意愿。" }),
    ...(!firstParty.length && !input.profile.contactBlocked && { followUpReason: "缺少有效互动。", recommendedAction: "补充有效沟通后重新分析。" }),
    dataLimitations: [...new Set([...limitations, ...core.dataLimitations])].slice(0, 8),
  });
}

function latestCancellation(input: CustomerAnalysisInput) {
  const latest = input.recent.find((entry) => entry.kind === "customer"
    && (canceledFollowUp(entry.body) || supportsPurchase(entry.body)));
  return latest && canceledFollowUp(latest.body) ? latest : undefined;
}

async function performAnalysis(customer: ReturnType<typeof requireCustomer>, input: CustomerAnalysisInput,
  provider: ReturnType<typeof getAiProvider>, hash: string) {
  const db = getDatabase();
  const draft = await provider.analyzeCustomer(input, recordUsage);
  const analysis = normalize(draft, input);
  return db.transaction((tx) => {
    const fresh = requireCustomer(customer.id, tx);
    if (fresh.updatedAt !== customer.updatedAt) {
      throw new AppError(409, "ANALYSIS_INPUT_CHANGED", "分析期间客户资料或沟通记录发生变化，请重新分析。");
    }
    const insight = tx.insert(customerInsights).values({
      id: randomUUID(), customerId: customer.id, purpose: input.purpose, inputHash: hash,
      analysis, provider: provider.config.mode === "mock" ? "mock" : provider.config.provider,
      model: provider.config.mode === "mock" ? "mock-customer" : provider.config.model ?? "unknown", createdAt: timeAfter(),
    }).onConflictDoNothing().returning().get();
    const result = insight ?? tx.select().from(customerInsights).where(and(eq(customerInsights.customerId, customer.id),
      eq(customerInsights.purpose, input.purpose), eq(customerInsights.inputHash, hash))).get()!;
    if (insight) {
      addActivity(tx, customer.id, "analyzed", input.purpose === "wake_up" ? "生成 AI 唤醒分析" : "生成 AI 客户分析");
      if (input.selectedChat && latestCancellation(input)) dismissCanceledProposals(tx, customer.id);
    }
    return { insight: result, task: result.purpose === "follow_up"
      ? createProposedTask(tx, fresh, result, input.selectedChat) : findInsightTask(tx, result.id) };
  }, { behavior: "immediate" });
}

export async function analyzeCustomer(id: string, purpose: Insight["purpose"], selectedChat = false) {
  const customer = requireCustomer(id);
  const input = inputFor(customer, purpose, selectedChat);
  const provider = getAiProvider();
  const hash = digest(JSON.stringify([2, provider.config.mode, provider.config.provider, provider.config.model, provider.visionCacheKey,
    input.profile, input.recent, input.olderHighlights, ...(selectedChat ? ["selected-chat"] : [])]));
  const db = getDatabase();
  const saved = db.select().from(customerInsights).where(and(eq(customerInsights.customerId, id),
    eq(customerInsights.purpose, purpose), eq(customerInsights.inputHash, hash))).get();
  if (saved) {
    const task = saved.purpose === "follow_up"
      ? db.transaction((tx) => createProposedTask(tx, requireCustomer(id, tx), saved, selectedChat), { behavior: "immediate" })
      : findInsightTask(db, saved.id);
    return { insight: saved, task };
  }

  const key = `${id}:${purpose}:${hash}`;
  const inflight = analysisRequests.get(key);
  if (inflight) return inflight;
  const work = performAnalysis(customer, input, provider, hash);
  analysisRequests.set(key, work);
  try {
    return await work;
  } finally {
    analysisRequests.delete(key);
  }
}
