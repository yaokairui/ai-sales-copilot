"use client";

import { ArrowRight, ArrowUpRight, Clock3, ListPlus } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { api, errorMessage, jsonRequest } from "@/lib/client-api";
import { levels } from "@/lib/customer/contracts";
import { displayTime, levelLabel } from "@/lib/customer/presentation";
import type { dormantCustomers } from "@/lib/server/customer/customers";
import { AnalyzeButton } from "./analysis-view";
import { Avatar, CustomerFeedback, EmptyState, LevelPill, ResourceState, useCustomerData, WorkspaceHeading } from "./shared";

type Dormant = ReturnType<typeof dormantCustomers>;
type DormantItem = Dormant["items"][number];

function DormantCard({ item, readOnly, refresh }: { item: DormantItem; readOnly: boolean; refresh: () => void }) {
  const { customer, days, insight, taskStatus } = item;
  const [feedback, setFeedback] = useState<{ error?: string; notice?: string }>({});
  const [creating, setCreating] = useState(false);

  async function createTask() {
    if (!insight || creating) return;
    setCreating(true);
    setFeedback({});
    try {
      await api("/api/follow-up-tasks", jsonRequest("POST", { customerId: customer.id, insightId: insight.id }));
      setFeedback({ notice: "任务已列入 AI 待确认。" });
      refresh();
    } catch (error) {
      setFeedback({ error: errorMessage(error) });
    } finally {
      setCreating(false);
    }
  }

  return <article className="panel customer-dormant-card">
    <div className="customer-dormant-top">
      <Link href={`/customers/${customer.id}`} className="customer-identity"><Avatar name={customer.name} /><div>
        <strong>{customer.name}<ArrowUpRight size={14} /></strong><span>{customer.company || "个人客户"}</span></div></Link>
      <div className="customer-dormant-days"><strong>{days}</strong><span>天未互动</span></div>
    </div>
    <div className="customer-dormant-facts">
      <span><Clock3 size={15} />{displayTime(customer.lastMeaningfulInteractionAt)}</span>
      <span>历史意向 <LevelPill level={item.intent} /></span><span>客户价值 <LevelPill level={item.value} /></span>
    </div>
    {insight && <div className="customer-dormant-advice">
      <h3>AI 唤醒建议 {insight.provider === "mock" && <span className="customer-muted">Mock</span>}</h3>
      <p>{insight.analysis.followUpReason}</p>
      {insight.analysis.recommendedAction && <p>{insight.analysis.recommendedAction}</p>}
      {insight.analysis.suggestedMessage && <details className="customer-disclosure"><summary>推荐话术</summary><p>{insight.analysis.suggestedMessage}</p></details>}
    </div>}
    {!readOnly && <div className="customer-actions">
      <AnalyzeButton id={customer.id} purpose="wake_up" secondary={Boolean(insight)} label={insight ? "重新评估" : "生成唤醒建议"} onAnalyzed={() => {
        setFeedback({ notice: "唤醒建议已保存。" }); refresh();
      }} />
      {taskStatus && <Link className="primary-button" href={`/customers/${customer.id}#customer-tasks`}>查看跟进任务<ArrowRight size={15} /></Link>}
      {!taskStatus && insight?.analysis.recommendedFollowUpAt && <button className="primary-button" disabled={creating} onClick={() => void createTask()}><ListPlus size={15} />创建跟进任务</button>}
    </div>}
    <CustomerFeedback {...feedback} />
  </article>;
}

export function DormantView({ readOnly }: { readOnly: boolean }) {
  const [days, setDays] = useState("15");
  const [intent, setIntent] = useState("all");
  const desiredDays = useDeferredValue(days);
  const parsed = Number(desiredDays);
  const params = new URLSearchParams({ intent, ...(parsed >= 1 && parsed <= 3650 ? { days: desiredDays } : {}) });
  const resource = useCustomerData<Dormant>(`/api/customers/dormant?${params}`);
  return <div className="customer-workspace customer-stack">
    <WorkspaceHeading title="沉睡客户" />
    <div className="panel customer-dormant-toolbar">
      <div className="customer-filters">
        <label className="customer-inline-field">至少 <input aria-label="最少沉睡天数" className="field" type="number" min={1} max={3650} value={days} onChange={(event) => setDays(event.target.value)} /> 天</label>
        <select aria-label="按意向筛选" className="field" value={intent} onChange={(event) => setIntent(event.target.value)}>
          <option value="all">全部意向</option>{levels.map((item) => <option key={item} value={item}>{levelLabel[item]}意向</option>)}
        </select>
      </div>
      {resource.data && <span className="customer-muted">{resource.data.items.length} 位客户 · 按客户价值、采购意向和沉睡天数排序</span>}
    </div>
    <ResourceState {...resource} />
    {resource.data && <>
      {resource.data.items.length ? <div className="customer-dormant-grid">
        {resource.data.items.map((item) => <DormantCard key={item.customer.id} item={item} readOnly={readOnly} refresh={resource.reload} />)}
      </div> : <div className="panel"><EmptyState title="没有符合条件的沉睡客户" /></div>}
      <section className="panel customer-section" aria-label="缺少互动数据">
        <div className="panel-heading"><h2>缺少互动数据</h2><span className="customer-muted heading-action">{resource.data.missing.length} 位客户</span></div>
        {resource.data.missing.length > 0 ? <ul className="customer-missing">
          {resource.data.missing.map((customer) => <li key={customer.id}><Link href={`/customers/${customer.id}`} className="customer-inline-link">
            <Avatar name={customer.name} /><span><strong>{customer.name}</strong>{customer.company && <small>{customer.company}</small>}</span><ArrowUpRight size={15} />
          </Link></li>)}
        </ul> : <p className="customer-muted customer-padded">暂无待补充沟通的客户。</p>}
      </section>
    </>}
  </div>;
}
