"use client";

import { ArrowRight, ChevronDown, ClipboardPaste, FileUp, Inbox, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Dialog } from "@/components/ui/dialog";
import { api, errorMessage, jsonRequest } from "@/lib/client-api";
import type { AiConfig } from "@/lib/contracts";
import { inboxSourceLabels, inboxSources, type InboxSource } from "@/lib/customer/inbox";
import { displayTime } from "@/lib/customer/presentation";
import type { inboxSnapshot, stageInboxChat } from "@/lib/server/customer/inbox";
import { CustomerFeedback, Field, ResourceState, useCustomerData, WorkspaceHeading } from "./shared";
import styles from "./chat-inbox.module.css";

type Snapshot = ReturnType<typeof inboxSnapshot>;
type Chat = Snapshot["entries"][number];
type Decision = { sales: string | null | undefined; choice: string; name: string; excluded: number[] };
type BatchSales = Partial<Record<InboxSource, string>>;
const statuses = {
  preview: "待确认", queued: "排队中", running: "正在分析", analyzed: "分析完成", failed: "分析失败",
  duplicate: "重复记录", blocked: "客户限制联系",
};
const newCustomer = "new";
const allCustomer = "__customer_only";

function commonSenders(drafts: Chat[], source: InboxSource) {
  const counts = new Map<string, number>();
  for (const chat of drafts) {
    if (chat.source !== source || chat.hasSuggestedSalesSender || chat.senders.length !== 2) continue;
    for (const sender of chat.senders) counts.set(sender, (counts.get(sender) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count > 1).map(([sender]) => sender);
}

function buildDecisions(drafts: Chat[], customers: Snapshot["customers"],
  edits: Record<string, Partial<Decision>>, batchSales: BatchSales) {
  const nameCounts = new Map<string, number>();
  const namesInRoster = new Set(customers.map((customer) => customer.name));
  const entries = drafts.map((chat) => {
    const edit = edits[chat.id];
    const commonSender = batchSales[chat.source];
    const selected = commonSender && chat.senders.length === 2 && chat.senders.includes(commonSender) ? commonSender : undefined;
    const sales = chat.hasSuggestedSalesSender ? chat.suggestedSalesSender
      : edit && "sales" in edit ? edit.sales : selected;
    const otherSender = sales !== undefined ? chat.senders.find((sender) => sender !== sales) : undefined;
    const name = edit?.name ?? (chat.suggestedName || (otherSender && !/^(客户|对方|customer)$/iu.test(otherSender) ? otherSender : ""));
    if (name) nameCounts.set(name.trim(), (nameCounts.get(name.trim()) ?? 0) + 1);
    return { chat, sales, name, edit };
  });
  return entries.map(({ chat, sales, name, edit }) => ({
    chat, decision: {
      name, sales, excluded: edit?.excluded ?? [],
      choice: edit?.choice ?? (namesInRoster.has(name.trim()) || (nameCounts.get(name.trim()) ?? 0) > 1 ? "" : newCustomer),
    } satisfies Decision,
  }));
}

function DraftCard({ chat, customers, decision, disabled, change, remove }: {
  chat: Chat; customers: Snapshot["customers"]; decision: Decision; disabled: boolean;
  change: (next: Partial<Decision>) => void; remove: () => void;
}) {
  const displayName = decision.name || chat.filename || chat.senders.join(" / ");
  return <article className={styles.draft}>
    <header className={styles.draftHeader}>
      <div><h3>{displayName}</h3><p>{inboxSourceLabels[chat.source]} · {chat.count - decision.excluded.length} 条文字
        {chat.skippedCount > 0 && ` · 跳过 ${chat.skippedCount} 条非文字`}</p></div>
      <button className="icon-button" type="button" title="移除待确认记录" aria-label={`移除 ${displayName}`}
        onClick={remove} disabled={disabled}><Trash2 size={17} /></button>
    </header>
    <p className={styles.range}>{displayTime(chat.firstAt)} — {displayTime(chat.lastAt)}</p>
    <div className={styles.fields}>
      <Field label="归入客户">
        <select className="field" value={decision.choice} disabled={disabled} onChange={(event) => change({ choice: event.target.value })}>
          <option value="">选择客户</option><option value={newCustomer}>新建客户</option>
          {customers.map(({ id, name, company }) => <option key={id} value={id}>{name}{company ? ` · ${company}` : ""}{` · ${id.slice(0, 6)}`}</option>)}
        </select>
      </Field>
      {decision.choice === newCustomer && <Field label="客户名称"><input className="field" value={decision.name}
        maxLength={100} placeholder="输入名称" disabled={disabled} onChange={(event) => change({ name: event.target.value })} /></Field>}
      {!chat.hasSuggestedSalesSender && <Field label="谁是销售">
        <select className="field" value={decision.sales === null ? allCustomer : decision.sales ?? ""} disabled={disabled}
          onChange={(event) => change({ sales: event.target.value === allCustomer ? null : event.target.value || undefined })}>
          <option value="">选择自己的微信昵称</option>
          {chat.senders.map((sender) => <option key={sender} value={sender}>{sender}</option>)}
          {chat.senders.length === 1 && <option value={allCustomer}>这段全是客户发言</option>}
        </select>
      </Field>}
    </div>
    <details className={styles.preview}>
      <summary>核对原文 <ChevronDown size={14} aria-hidden="true" /></summary>
      <ul>{chat.rows.map((row, index) => <li key={index}>
        <label><input type="checkbox" checked={!decision.excluded.includes(index)} disabled={disabled}
          onChange={(event) => change({ excluded: event.target.checked
            ? decision.excluded.filter((value) => value !== index) : [...decision.excluded, index] })} />
          <div><span>{row.sender} · {displayTime(row.occurredAt)}</span><p>{row.body}</p></div></label>
      </li>)}</ul>
    </details>
  </article>;
}

export function ChatInbox({ readOnly }: { readOnly: boolean }) {
  const resource = useCustomerData<Snapshot>("/api/inbox");
  const health = useCustomerData<AiConfig>("/api/health/ai");
  const { data, reload } = resource;
  const [source, setSource] = useState<InboxSource>("wechat");
  const [inputMode, setInputMode] = useState<"file" | "paste">("file");
  const [transcript, setTranscript] = useState("");
  const [name, setName] = useState("");
  const [edits, setEdits] = useState<Record<string, Partial<Decision>>>({});
  const [batchSales, setBatchSales] = useState<BatchSales>({});
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState<Chat>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const drafts = data?.entries.filter((chat) => chat.status === "preview") ?? [];
  const assignments = buildDecisions(drafts, data?.customers ?? [], edits, batchSales);
  const batchOptions = inboxSources.map((value) => ({ value, senders: commonSenders(drafts, value) }));
  const processed = data?.entries.filter((chat) => chat.status !== "preview") ?? [];
  const running = processed.some((chat) => chat.status === "queued" || chat.status === "running");
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(reload, 3500);
    return () => window.clearInterval(timer);
  }, [running, reload]);

  const ready = assignments.length > 0 && assignments.every(({ chat, decision }) =>
    decision.choice && decision.sales !== undefined && (decision.choice !== newCustomer || decision.name.trim())
    && decision.excluded.length < chat.count);

  async function action(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
      reload();
    }
  }

  async function upload(files: File[]) {
    if (!files.length || readOnly) return;
    await action(async () => {
      const errors: string[] = [];
      let added = 0;
      let repeated = 0;
      for (const file of files) {
        const form = new FormData();
        form.set("source", source);
        form.set("file", file);
        try {
          const result = await api<ReturnType<typeof stageInboxChat>>("/api/inbox", { method: "POST", body: form });
          if (result.duplicate) repeated++;
          else added++;
        } catch (cause) {
          errors.push(`${file.name}　${errorMessage(cause)}`);
        }
      }
      if (errors.length) setError([`已加入 ${added} 份，重复 ${repeated} 份。`, ...errors].join(" "));
      else setNotice(`已加入 ${added} 份聊天${repeated ? `，跳过 ${repeated} 份重复记录` : ""}。`);
    });
  }

  async function paste(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await action(async () => {
      const result = await api<ReturnType<typeof stageInboxChat>>("/api/inbox", jsonRequest("POST", { source, transcript, name }));
      setNotice(result.duplicate ? "这段聊天已在收件箱中。" : "已加入 1 份聊天。");
      setTranscript("");
      setName("");
    });
  }

  async function confirm() {
    await action(async () => {
      await api("/api/inbox/confirm", jsonRequest("POST", {
        consent: true,
        entries: assignments.map(({ chat, decision }) => {
          const { choice, name, sales, excluded } = decision;
          return { id: chat.id, salesSender: sales, excluded, target: choice === newCustomer
            ? { action: "create", name } : { action: "link", customerId: choice } };
        }),
      }));
      setEdits({});
      setBatchSales({});
      setNotice("已提交。分析将在后台完成，建议会出现在跟进首页。");
    });
  }

  const model = health.data?.mode === "mock" ? "Mock 演示（本机处理）"
    : health.data?.mode === "live" ? `${health.data.provider} · ${health.data.model}` : "未配置";
  return <div className={`customer-workspace customer-stack ${styles.workspace}`}>
    <WorkspaceHeading title="聊天收件箱"><Link className="secondary-button" href="/">跟进首页<ArrowRight size={15} /></Link></WorkspaceHeading>
    {readOnly ? <div className={`panel ${styles.panel}`}>公开演示仅展示虚构数据。请在本机工作台导入聊天。</div> : <>
      <section className={`panel ${styles.panel}`} aria-labelledby="inbox-intake">
        <div className="panel-heading"><span className="panel-icon"><Inbox size={17} /></span><h2 id="inbox-intake">添加客户聊天</h2></div>
        <div className={styles.intake}>
          <div className={styles.intakeBar}>
            <div className={styles.mode} aria-label="导入方式">
              <button type="button" aria-pressed={inputMode === "file"} onClick={() => setInputMode("file")}><FileUp size={15} />上传文件</button>
              <button type="button" aria-pressed={inputMode === "paste"} onClick={() => setInputMode("paste")}><ClipboardPaste size={15} />粘贴聊天</button>
            </div>
            <label className={styles.source}>来源<select className="field" value={source} disabled={busy}
              onChange={(event) => setSource(event.target.value as InboxSource)}>
              {Object.entries(inboxSourceLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select></label>
          </div>
          {inputMode === "file" ? <div className={styles.drop} onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => { event.preventDefault(); void upload(Array.from(event.dataTransfer.files)); }}>
            <FileUp size={23} aria-hidden="true" />
            <label className={styles.pick}><input aria-label="选择聊天文件" type="file" accept=".zip,.txt,.md,.csv" multiple disabled={busy}
              onChange={(event) => { void upload(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
              <span>{busy ? "正在处理…" : "选择或拖入聊天文件"}</span></label>
            <p>每份对应一位客户的单聊。支持微信分享 ZIP、微信流 Markdown、聊天 TXT、三列 CSV。</p>
          </div> : <form className={styles.paste} onSubmit={paste}>
            <Field label="客户名称（可稍后填写）"><input className="field" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} /></Field>
            <Field label="聊天原文"><textarea className="field" value={transcript} maxLength={32_000} rows={5} required
              placeholder={"2026-12-01 14:20 客户: 请发我 50 台报价\n2026-12-01 14:22 我: 收到"}
              onChange={(event) => setTranscript(event.target.value)} /></Field>
            <button className="secondary-button" disabled={busy || !transcript.trim()}>加入收件箱</button>
          </form>}
          <CustomerFeedback error={error} notice={notice} />
        </div>
      </section>
      <ResourceState {...resource} />
      {data && <section className={`panel ${styles.panel}`} aria-labelledby="inbox-review">
        <div className="panel-heading"><span className="panel-icon"><Sparkles size={17} /></span><h2 id="inbox-review">待确认聊天</h2>
          <span className={styles.count}>{drafts.length}</span></div>
        {drafts.length ? <>
          {batchOptions.some(({ senders }) => senders.length) && <div className={styles.batch}>
            {batchOptions.filter(({ senders }) => senders.length).map(({ value, senders }) =>
              <Field key={value} label={`统一填写${inboxSourceLabels[value]}里的销售昵称`}>
                <select className="field" value={batchSales[value] ?? ""} disabled={busy}
                  onChange={(event) => setBatchSales({ ...batchSales, [value]: event.target.value || undefined })}>
                  <option value="">逐段填写</option>
                  {senders.map((sender) => <option key={sender} value={sender}>{sender}</option>)}
                </select>
              </Field>)}
          </div>}
          <div className={styles.drafts}>
          {assignments.map(({ chat, decision }) => <DraftCard key={chat.id} chat={chat} customers={data.customers} decision={decision} disabled={busy}
            change={(change) => setEdits((current) => ({ ...current, [chat.id]: { ...current[chat.id], ...change } }))} remove={() => setRemove(chat)} />)}
        </div><div className={styles.submit}>
          <div className={styles.consent}>
            <p>分析会使用所选聊天及该客户已入库的相关沟通、姓名、公司和备注。模型服务为 {model}。</p>
            {!ready && <p>请选择客户归属、核对发言人，并保留至少一条消息。</p>}
            {health.data?.mode === "unconfigured" && <Link href="/settings" className="quiet-button">前往配置模型<ArrowRight size={14} /></Link>}
            <ResourceState error={health.error} reload={health.reload} />
          </div>
          <button className="primary-button" type="button" disabled={!ready || busy || !health.data || health.data.mode === "unconfigured"}
            onClick={() => void confirm()}>
            <Sparkles size={16} />确认并分析 {drafts.length} 份</button></div></>
          : <p className={styles.empty}>添加聊天后，可以在这里一次确认并分析。</p>}
      </section>}
      {processed.length > 0 && <section className={`panel ${styles.panel}`} aria-labelledby="inbox-progress">
        <div className="panel-heading"><span className="panel-icon"><ClipboardPaste size={17} /></span><h2 id="inbox-progress">处理记录</h2></div>
        <ul className={styles.history}>
          {processed.map((chat) => <li key={chat.id}>
            <div><strong>{data?.customers.find((customer) => customer.id === chat.customerId)?.name ?? chat.name ?? chat.filename ?? chat.senders.join(" / ")}</strong>
              <p>{chat.error || `${inboxSourceLabels[chat.source]} · ${chat.count} 条文字`}</p></div>
            <span className={styles.status} data-status={chat.status}>{statuses[chat.status]}</span>
            {chat.status === "failed" ? <button className="secondary-button" disabled={busy || !health.data || health.data.mode === "unconfigured"}
              title={`使用 ${model}重试分析`}
              onClick={() => void action(async () => { await api(`/api/inbox/${chat.id}`, { method: "POST" }); })}>重试</button>
              : chat.customerId && <Link className="quiet-button" href={`/customers/${chat.customerId}`}>客户详情<ArrowRight size={14} /></Link>}
          </li>)}
        </ul>
      </section>}
    </>}
    {remove && <Dialog open title="移除待确认聊天" onOpenChange={(open) => { if (!open && !busy) setRemove(undefined); }}>
      <div className="customer-dialog-form"><p>这份记录将从收件箱删除。</p><CustomerFeedback error={error} />
        <div className="customer-actions customer-end"><button className="secondary-button" disabled={busy} onClick={() => setRemove(undefined)}>取消</button>
          <button className="danger-button" disabled={busy} onClick={() => void action(async () => {
            await api(`/api/inbox/${remove.id}`, { method: "DELETE" });
            setRemove(undefined);
          })}>确认移除</button></div>
      </div>
    </Dialog>}
  </div>;
}
