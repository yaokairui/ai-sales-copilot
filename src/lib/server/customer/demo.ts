import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createMockProvider } from "../../ai/providers/mock-provider";
import { customerAnalysis } from "../../ai/schemas/customer-analysis";
import { addBusinessDays, parseCommunicationTime, resolveTimeExpressions, shanghaiDate } from "../../customer/time";
import { getDatabase } from "../../db";
import { appSettings, customerInsights } from "../../db/schema";
import { addActivity, addCustomer, addMessage, digest, timeAfter } from "./customers";
import { createProposedTask } from "./tasks";

const fixtures = [
  { name: "沈时雨", company: "纸云咖啡实验室", days: 1, body: "下周采购 24 箱滤泡咖啡，想先确认报价和交货周期。", purpose: "follow_up" },
  { name: "陆见秋", company: "栖野选物社", days: 24, body: "采购计划里有一批冷萃礼盒，先看 30 套的报价和样品。", purpose: "wake_up" },
  { name: "许明禾", company: "浅川餐桌工作室", days: 42, body: "暂时不需要采购，春季再看新品。", purpose: "wake_up" },
  { name: "林初霁", company: "小屿面包研发室", days: 5, body: "我们想试一下样品，确认盒子的规格和起订量。", purpose: "follow_up" },
  { name: "周雾青", company: "山白食集", days: 12, body: "谢谢，收到了。", purpose: "follow_up" },
  { name: "孟知夏", company: "方寸零售研究社", days: -1, body: "", purpose: "follow_up" },
] as const;

// All inputs below are application-owned fixtures. The demo data directory is separate from local customer data.
let setup: Promise<void> | undefined;
export function ensureDemoCustomers() {
  setup ??= populate().catch((error) => {
    setup = undefined;
    throw error;
  });
  return setup;
}

async function populate() {
  const db = getDatabase();
  if (db.select().from(appSettings).where(eq(appSettings.id, "demoCustomersV1")).get()) return;
  const today = shanghaiDate();
  const provider = createMockProvider({ mode: "mock", provider: "mock", model: null, visionModel: null, keyConfigured: false });
  const prepared = await Promise.all(fixtures.map(async (sample) => {
    const instant = parseCommunicationTime(addBusinessDays(today, -sample.days) + "T10:30")!;
    const id = randomUUID();
    const evidence = { id, kind: "customer" as const, body: sample.body, occurredAt: instant, dateHints: resolveTimeExpressions(sample.body, instant) };
    const draft = await provider.analyzeCustomer({
      profile: { name: sample.name, company: sample.company, notes: "", status: "active", contactBlocked: false },
      purpose: sample.purpose, today, recent: sample.body ? [evidence] : [], olderHighlights: [], previous: null, contextLimited: false,
    }, () => undefined);
    return { sample, instant, draft };
  }));

  db.transaction((tx) => {
    if (tx.select().from(appSettings).where(eq(appSettings.id, "demoCustomersV1")).get()) return;
    for (const { sample, instant, draft } of prepared) {
      const customer = addCustomer(tx, { name: sample.name, company: sample.company, phone: "", email: "", notes: "虚构演示客户" }, "demo");
      if (!sample.body) continue;
      addMessage(tx, customer.id, "demo", { sender: "sales", kind: "text", body: "您好，上次提到的样品和规格资料已经整理好了，可以按您的使用场景进一步确认。", occurredAt: new Date(Date.parse(instant) - 3_600_000).toISOString() });
      const reply = addMessage(tx, customer.id, "demo", { sender: "customer", kind: "text", body: sample.body, occurredAt: instant })!;
      const { recommendedCalendarDate, dateEvidenceId, dateExpression, ...rest } = draft;
      const analysis = customerAnalysis.parse({
        ...rest,
        evidenceMessageIds: [reply.id],
        recommendedFollowUpAt: recommendedCalendarDate ? parseCommunicationTime(recommendedCalendarDate + "T09:00") : null,
        followUpDateBasis: recommendedCalendarDate ? {
          kind: dateEvidenceId ? "estimated_window" : "ai_suggestion",
          description: dateExpression ? `根据 ${shanghaiDate(instant)} 的「${dateExpression}」推算，需销售确认。` : "Mock 建议日期，需销售确认。",
          evidenceId: dateEvidenceId ? reply.id : null, requiresConfirmation: true,
        } : null,
      });
      const insight = tx.insert(customerInsights).values({
        id: randomUUID(), customerId: customer.id, purpose: sample.purpose, analysis, provider: "mock", model: "mock-customer",
        inputHash: digest(sample.body), createdAt: timeAfter(),
      }).returning().get();
      addActivity(tx, customer.id, "analyzed", "生成 Mock 演示分析");
      createProposedTask(tx, customer, insight);
    }
    tx.insert(appSettings).values({ id: "demoCustomersV1", value: "1", updatedAt: timeAfter() }).run();
  }, { behavior: "immediate" });
}
