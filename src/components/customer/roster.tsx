"use client";

import { ChevronRight, Clock3, FileUp, ListTodo, Plus, Search, Users } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { customerStatuses, levels } from "@/lib/customer/contracts";
import { displayTime, levelLabel, sourceLabel, statusLabel, valueLabel } from "@/lib/customer/presentation";
import type { customerSummary, listCustomers } from "@/lib/server/customer/customers";
import { CustomerForm } from "./customer-form";
import { Avatar, CustomerFeedback, EmptyState, LevelPill, ResourceState, StatusPill, useCustomerData, WorkspaceHeading } from "./shared";

type Roster = ReturnType<typeof listCustomers>;
type Summary = ReturnType<typeof customerSummary>;

export function CustomerRoster({ readOnly }: { readOnly: boolean }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [intent, setIntent] = useState("all");
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const deferredSearch = useDeferredValue(search);
  const { data, error, loading, reload } = useCustomerData<Roster>(`/api/customers?${new URLSearchParams({ search: deferredSearch, status, intent })}`);
  const summary = useCustomerData<Summary>("/api/dashboard/customer-summary");

  return <div className="customer-workspace customer-stack">
    <WorkspaceHeading title="客户管理">
      {!readOnly && <><Link href="/imports" className="secondary-button"><FileUp size={16} />导入</Link>
        <button className="primary-button" onClick={() => setAdding(true)}><Plus size={17} />新建客户</button></>}
    </WorkspaceHeading>
    {summary.data && <div className="customer-overview">
      <div className="customer-stat"><span><Users size={16} />在册客户</span><strong>{summary.data.customers}</strong></div>
      <Link href="/follow-ups" className="customer-stat"><span><ListTodo size={16} />待确认建议</span><strong>{summary.data.proposed}</strong><ChevronRight size={17} className="customer-stat-arrow" /></Link>
      <Link href="/dormant" className="customer-stat"><span><Clock3 size={16} />沉睡客户</span><strong>{summary.data.dormant}</strong><ChevronRight size={17} className="customer-stat-arrow" /></Link>
    </div>}
    <CustomerFeedback notice={notice} />
    <section className="panel customer-roster" aria-label="客户列表">
      <div className="customer-toolbar">
        <div className="customer-search"><Search size={17} aria-hidden="true" />
          <input className="field" aria-label="搜索客户" placeholder="搜索客户、公司或联系方式" maxLength={160} value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        <div className="customer-filters">
          <select className="field" aria-label="按状态筛选" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="all">全部状态</option>{customerStatuses.map((item) => <option key={item} value={item}>{statusLabel[item]}</option>)}
          </select>
          <select className="field" aria-label="按意向筛选" value={intent} onChange={(event) => setIntent(event.target.value)}>
            <option value="all">全部意向</option>{levels.map((item) => <option key={item} value={item}>{levelLabel[item]}意向</option>)}
          </select>
        </div>
        {data && <span className="customer-muted customer-result-count">{data.length} 位客户</span>}
      </div>
      <ResourceState loading={loading} error={error} reload={reload} />
      {data && data.length === 0 && <EmptyState title={search || status !== "all" || intent !== "all" ? "找不到符合条件的客户" : "还没有客户"}>
        {!search && !readOnly && status === "all" && intent === "all" && <button className="secondary-button" onClick={() => setAdding(true)}>新建第一位客户</button>}
      </EmptyState>}
      {data && data.length > 0 && <>
        <div className="customer-roster-head customer-roster-columns" aria-hidden="true"><span>客户 / 状态</span><span>最近沟通</span><span>AI 采购意向</span><span>AI 客户价值</span><span>待跟进</span><span /></div>
        <ul className="customer-roster-list">
          {data.map((customer) => {
            const recent = [customer.lastMessageAt, customer.lastMeaningfulInteractionAt].filter(Boolean).sort().at(-1);
            return <li key={customer.id}><Link href={`/customers/${customer.id}`} className="customer-roster-columns customer-row">
              <div className="customer-identity"><Avatar name={customer.name} /><div>
                <div className="customer-name-line"><strong>{customer.name}</strong><StatusPill status={customer.status} /></div>
                <span>{[customer.company, sourceLabel(customer.source)].filter(Boolean).join(" · ")}</span>
                {(customer.phone || customer.email) && <span>{[customer.phone, customer.email].filter(Boolean).join(" · ")}</span>}
              </div></div>
              <div className="customer-row-fact customer-row-time">
                <div><small>最近沟通</small><time dateTime={recent ?? undefined}>{displayTime(recent)}</time></div>
                <div className="customer-row-reply"><span>客户回复</span><time dateTime={customer.lastCustomerMessageAt ?? undefined}>{displayTime(customer.lastCustomerMessageAt)}</time></div>
              </div>
              <div className="customer-row-fact"><small>采购意向</small><LevelPill level={customer.intent} />
                {customer.analysisProvider === "mock" && <span className="customer-muted customer-mock-inline">Mock</span>}</div>
              <div className="customer-row-fact"><small>客户价值</small><LevelPill level={customer.value} />
                <span className="customer-muted">{valueLabel[customer.valueAssessmentType]}</span></div>
              <div className="customer-row-fact"><small>待跟进</small><span className={customer.pendingCount ? "customer-row-number has-tasks" : "customer-row-number"}>{customer.pendingCount}</span></div>
              <ChevronRight className="customer-row-chevron" size={17} aria-hidden="true" />
            </Link></li>;
          })}
        </ul>
      </>}
    </section>
    {adding && <CustomerForm close={() => setAdding(false)} saved={(customer) => {
      setAdding(false); setNotice(`已新建客户 ${customer.name}。`); reload(); summary.reload();
    }} />}
  </div>;
}
