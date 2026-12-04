"use client";

import { Archive, ArrowDown, ArrowLeft, CalendarDays, ChevronDown, MessageSquare, Pencil, Plus, Sparkles, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { api, errorMessage, jsonRequest } from "@/lib/client-api";
import { communicationKinds } from "@/lib/customer/contracts";
import { displayTime, kindLabel, sourceLabel } from "@/lib/customer/presentation";
import { parseCommunicationTime, shanghaiTime } from "@/lib/customer/time";
import type { customerDetail, Customer, timeline } from "@/lib/server/customer/customers";
import type { listTasks } from "@/lib/server/customer/tasks";
import { Dialog } from "../ui/dialog";
import { AnalysisView, AnalyzeButton } from "./analysis-view";
import { CustomerForm } from "./customer-form";
import { Avatar, CustomerFeedback, EmptyState, Field, ResourceState, StatusPill, useCustomerData } from "./shared";
import { TaskCards } from "./task-list";

type Detail = ReturnType<typeof customerDetail>;
type Timeline = ReturnType<typeof timeline>;
type TaskList = ReturnType<typeof listTasks>;
const eventLabel = { created: "创建客户", updated: "资料更新", archived: "归档", analyzed: "AI 分析", task: "跟进任务" };

function CommunicationForm({ id, close, onSaved }: { id: string; close: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState("customer");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const occurredAt = parseCommunicationTime(String(form.get("occurredAt")));
    if (!occurredAt) { setError("请输入有效的沟通时间。"); return; }
    setBusy(true);
    setError("");
    try {
      await api(`/api/customers/${id}/messages`, jsonRequest("POST", {
        kind, occurredAt, body: form.get("body"), meaningful: form.get("meaningful") === "on", requestId,
      }));
      onSaved();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return <Dialog open title="添加沟通" onOpenChange={(value) => { if (!value && !busy) close(); }}>
    <form className="customer-dialog-form" onSubmit={submit}>
      <div className="customer-field-grid">
        <Field label="沟通类型"><select className="field" value={kind} onChange={(event) => setKind(event.target.value)}>
          {communicationKinds.map((value) => <option key={value} value={value}>{value === "customer" || value === "sales" ? `${kindLabel[value]}消息` : kindLabel[value]}</option>)}
        </select></Field>
        <Field label="沟通时间（上海）"><input className="field" name="occurredAt" type="datetime-local" required defaultValue={shanghaiTime()} /></Field>
      </div>
      <Field label="沟通内容"><textarea className="field" name="body" rows={5} required maxLength={5000} /></Field>
      {kind !== "customer" && kind !== "sales" && <label className="customer-check"><input name="meaningful" type="checkbox" defaultChecked />计为有效互动</label>}
      <CustomerFeedback error={error} />
      <div className="customer-actions customer-end"><button type="button" className="secondary-button" disabled={busy} onClick={close}>取消</button>
        <button className="primary-button" disabled={busy}>{busy ? "正在保存…" : "保存沟通"}</button></div>
    </form>
  </Dialog>;
}

function TimelineView({ id, readOnly, added }: { id: string; readOnly: boolean; added: () => void }) {
  const [adding, setAdding] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [extra, setExtra] = useState<Timeline>();
  const resource = useCustomerData<Timeline>(`/api/customers/${id}/messages`);
  const items = [...(resource.data?.items ?? []), ...(extra?.items ?? [])];
  const cursor = extra ? extra.next : resource.data?.next;

  async function next() {
    if (!cursor || moreBusy) return;
    setMoreBusy(true);
    setMoreError("");
    try {
      const newPage = await api<Timeline>(`/api/customers/${id}/messages?${new URLSearchParams({ before: cursor })}`);
      setExtra({ ...newPage, items: [...(extra?.items ?? []), ...newPage.items] });
    } catch (error) {
      setMoreError(errorMessage(error));
    } finally {
      setMoreBusy(false);
    }
  }

  return <section className="panel customer-section" aria-labelledby="timeline-title">
    <div className="panel-heading"><span className="panel-icon"><MessageSquare size={17} /></span><h2 id="timeline-title">沟通时间线</h2>
      {!readOnly && <button className="secondary-button heading-action" onClick={() => setAdding(true)}><Plus size={14} />添加沟通</button>}</div>
    <ResourceState {...resource} />
    {resource.data && !items.length && <EmptyState title="还没有沟通记录" />}
    {items.length > 0 && <ol className="customer-timeline">
      {items.map((item) => {
        const kind = item.kind as keyof typeof kindLabel;
        return <li key={item.id} className={`customer-timeline-${kind}`} id={`evidence-${item.id}`}>
          <span className="customer-timeline-dot" aria-hidden="true" />
          <div className="customer-timeline-content">
            <div><span className="customer-speaker">{kindLabel[kind]}</span>
              {"meaningful" in item && item.meaningful && <span className="customer-muted">有效互动</span>}
              <time dateTime={item.occurredAt}>{displayTime(item.occurredAt)}</time></div>
            <p>{item.body}</p>
          </div>
        </li>;
      })}
    </ol>}
    {cursor && <div className="customer-load-more"><button className="secondary-button" disabled={moreBusy} onClick={() => void next()}>{moreBusy ? "加载中…" : "加载更早记录"}<ChevronDown size={15} /></button></div>}
    <CustomerFeedback error={moreError} />
    {adding && <CommunicationForm id={id} close={() => setAdding(false)} onSaved={() => {
      setAdding(false); setExtra(undefined); resource.reload(); added();
    }} />}
  </section>;
}

export function CustomerDetailView({ id, insightId, readOnly }: { id: string; insightId?: string; readOnly: boolean }) {
  const resource = useCustomerData<Detail>(`/api/customers/${id}${insightId ? `?${new URLSearchParams({ insight: insightId })}` : ""}`);
  const tasks = useCustomerData<TaskList>(`/api/follow-up-tasks?customerId=${id}`);
  const [edit, setEdit] = useState(false);
  const [archive, setArchive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const detail = resource.data;
  const proposed = tasks.data?.some(({ task, contactBlocked }) => task.status === "proposed" && !contactBlocked);
  const loadedId = detail?.insight?.id ?? detail?.customer.id;
  useEffect(() => {
    const section = window.location.hash.slice(1);
    if (loadedId && ["customer-tasks", "analysis"].includes(section)) {
      document.getElementById(section)?.scrollIntoView();
    }
  }, [loadedId]);

  async function archiveCustomer() {
    if (!detail || busy) return;
    setBusy(true);
    setError("");
    try {
      await api<Customer>(`/api/customers/${id}`, jsonRequest("PATCH", { status: "archived", expectedUpdatedAt: detail.customer.updatedAt }));
      setArchive(false); setNotice("客户已归档。"); resource.reload(); tasks.reload();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <div className="customer-workspace customer-stack">
    <Link className="customer-back" href="/customers"><ArrowLeft size={16} />客户管理</Link>
    <ResourceState {...resource} />
    <CustomerFeedback notice={notice} />
    {detail && <>
      <header className="customer-detail-hero">
        <Avatar name={detail.customer.name} size="customer-avatar-lg" />
        <div className="customer-detail-name"><div><h1>{detail.customer.name}</h1><StatusPill status={detail.customer.status} /></div>
          <p>{[detail.customer.company, sourceLabel(detail.customer.source)].filter(Boolean).join(" · ")}</p></div>
        {!readOnly && <div className="customer-actions">
          <button className="secondary-button" onClick={() => setEdit(true)}><Pencil size={15} />编辑客户</button>
          <AnalyzeButton id={id} secondary={proposed} onAnalyzed={({ task }) => {
            setNotice(task?.status === "proposed" ? "分析已保存，跟进建议待确认。" : "客户分析已保存。"); resource.reload(); tasks.reload();
          }} />
          {proposed && <a href="#customer-tasks" className="primary-button">查看跟进建议<ArrowDown size={14} /></a>}
        </div>}
      </header>
      <div className="customer-detail-grid">
        <div className="customer-stack">
          <section id="analysis" className="panel customer-section" aria-label="AI 客户分析">
            <div className="panel-heading"><span className="panel-icon"><Sparkles size={18} /></span><h2>AI 客户分析</h2>
              {detail.insight && <span className="customer-muted heading-action">{detail.insight.provider === "mock" ? "Mock" : detail.insight.model} · {displayTime(detail.insight.createdAt)}</span>}
            </div>
            {detail.insight ? <AnalysisView insight={detail.insight} evidence={detail.evidence} /> : <EmptyState title="尚无客户分析" />}
          </section>
          <TimelineView id={id} readOnly={readOnly} added={() => { resource.reload(); tasks.reload(); setNotice("沟通已记录。"); }} />
        </div>
        <div className="customer-stack customer-detail-side">
          <section className="panel customer-section" aria-label="基本资料">
            <div className="panel-heading"><span className="panel-icon"><UserRound size={17} /></span><h2>基本资料</h2></div>
            <dl className="customer-profile">
              <div><dt>公司</dt><dd>{detail.customer.company || "—"}</dd></div>
              <div><dt>手机</dt><dd>{detail.customer.phone || "—"}</dd></div>
              <div><dt>邮箱</dt><dd>{detail.customer.email || "—"}</dd></div>
              <div><dt>客户来源</dt><dd>{sourceLabel(detail.customer.source)}</dd></div>
              <div><dt>已记录的最近客户回复</dt><dd>{displayTime(detail.customer.lastCustomerMessageAt)}</dd></div>
              {detail.selectedRange && <div><dt>选取聊天覆盖范围</dt><dd>{displayTime(detail.selectedRange.firstAt)} — {displayTime(detail.selectedRange.lastAt)}</dd></div>}
              <div><dt>最后有效互动</dt><dd>{displayTime(detail.customer.lastMeaningfulInteractionAt)}</dd></div>
              {detail.externalIds.map((identity) => <div key={identity.id}><dt>{sourceLabel(identity.source)} ID</dt><dd>{identity.externalId}</dd></div>)}
              {detail.customer.notes && <div className="customer-profile-note"><dt>备注</dt><dd>{detail.customer.notes}</dd></div>}
              {detail.customer.contactRefusedAt && <div><dt>拒绝联系</dt><dd>{displayTime(detail.customer.contactRefusedAt)}</dd></div>}
            </dl>
            {!readOnly && detail.customer.status !== "archived" && <div className="customer-profile-action">
              <button className="quiet-button" onClick={() => { setError(""); setArchive(true); }}><Archive size={15} />归档客户</button>
            </div>}
          </section>
          <section id="customer-tasks" aria-label="客户跟进任务" className="customer-stack customer-aside-section">
            <h2><CalendarDays size={17} />跟进任务</h2>
            <ResourceState {...tasks} />
            {tasks.data && <TaskCards rows={tasks.data} readOnly={readOnly} showCustomer={false} changed={() => { tasks.reload(); resource.reload(); }} />}
          </section>
          <section className="panel customer-section" aria-label="客户活动记录">
            <div className="panel-heading"><span className="panel-icon"><CalendarDays size={17} /></span><h2>客户活动记录</h2></div>
            <ul className="customer-audit">{detail.activities.map((activity) => <li key={activity.id}>
              <div><strong>{eventLabel[activity.kind as keyof typeof eventLabel] || activity.kind}</strong><span>{activity.body}</span></div>
              <time dateTime={activity.occurredAt}>{displayTime(activity.occurredAt)}</time>
            </li>)}</ul>
          </section>
        </div>
      </div>
      {edit && <CustomerForm customer={detail.customer} close={() => setEdit(false)} saved={() => {
        setEdit(false); setNotice("客户资料已更新。"); resource.reload(); tasks.reload();
      }} />}
      {archive && <Dialog open onOpenChange={(value) => { if (!value && !busy) setArchive(false); }} title="归档客户"
        description="归档后，客户将退出沉睡唤醒名单，并停止生成新的联系建议。资料和沟通历史继续保留。">
        <div className="customer-dialog-form">
          <CustomerFeedback error={error} />
          <div className="customer-actions customer-end"><button className="secondary-button" disabled={busy} onClick={() => setArchive(false)}>取消</button>
            <button className="danger-button" disabled={busy} onClick={() => void archiveCustomer()}>确认归档</button></div>
        </div>
      </Dialog>}
    </>}
  </div>;
}
