"use client";

import { CalendarDays, Quote, Sparkles } from "lucide-react";
import { useState } from "react";
import { api, errorMessage, jsonRequest } from "@/lib/client-api";
import { displayTime, kindLabel, stageLabel, valueLabel } from "@/lib/customer/presentation";
import { shanghaiDate } from "@/lib/customer/time";
import type { analyzeCustomer } from "@/lib/server/customer/analysis";
import type { customerDetail, Insight } from "@/lib/server/customer/customers";
import { Dialog } from "../ui/dialog";
import { CustomerFeedback, LevelPill } from "./shared";

export function AnalyzeButton({ id, purpose = "follow_up", onAnalyzed, label = "分析客户", secondary = false }: {
  id: string; purpose?: Insight["purpose"]; secondary?: boolean; onAnalyzed: (result: Awaited<ReturnType<typeof analyzeCustomer>>) => void; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function analyze() {
    setBusy(true);
    setError("");
    try {
      const result = await api<Awaited<ReturnType<typeof analyzeCustomer>>>(`/api/customers/${id}/analyze`, jsonRequest("POST", { consent: true, purpose }));
      onAnalyzed(result);
      setOpen(false);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className={secondary ? "secondary-button" : "primary-button"} onClick={() => { setError(""); setOpen(true); }}><Sparkles size={15} />{label}</button>
    {open && <Dialog open onOpenChange={(value) => { if (!value && !busy) setOpen(false); }} title="确认 AI 分析"
      description="真实 API 模式会将客户名称、公司、备注和选取的沟通记录发送给当前配置的模型服务商。Mock 模式在本机处理。">
      <div className="customer-dialog-form" aria-busy={busy}>
        <CustomerFeedback error={error} />
        {busy && <p role="status" className="customer-muted">正在分析客户资料和沟通证据…</p>}
        <div className="customer-actions customer-end">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setOpen(false)}>取消</button>
          <button type="button" className="primary-button" disabled={busy} onClick={() => void analyze()}>{busy ? "分析中…" : "同意并分析"}</button>
        </div>
      </div>
    </Dialog>}
  </>;
}

export function AnalysisView({ insight, evidence }: {
  insight: Insight; evidence: ReturnType<typeof customerDetail>["evidence"];
}) {
  const { analysis } = insight;
  return <div className="customer-analysis-body">
    <div className="customer-analysis-metrics">
      <div><small>采购意向 · AI 推断</small><LevelPill level={analysis.purchaseIntentLevel} />
        <span>{stageLabel[analysis.purchaseStage]}{analysis.purchaseIntentScore !== null && ` · ${analysis.purchaseIntentScore}/100`}</span></div>
      <div><small>客户价值 · {valueLabel[analysis.valueAssessmentType]}</small><LevelPill level={analysis.customerValueLevel} />
        <span>分析置信度 {analysis.confidenceScore}/100</span></div>
    </div>
    <div className="customer-analysis-notes">
      <div><h3>客户表达的需求</h3>{analysis.customerNeeds.length ? <ul>{analysis.customerNeeds.map((text, index) => <li key={index}>{text}</li>)}</ul> : <p className="customer-muted">未知</p>}</div>
      <div><h3>主要疑虑</h3>{analysis.mainConcerns.length ? <ul>{analysis.mainConcerns.map((text, index) => <li key={index}>{text}</li>)}</ul> : <p className="customer-muted">未知</p>}</div>
    </div>
    {analysis.valueEvidence.length > 0 && <div className="customer-analysis-line"><h3>潜在价值依据</h3><p>{analysis.valueEvidence.join("；")}</p></div>}
    <div className="customer-next-step">
      <div className="customer-next-head"><CalendarDays size={19} aria-hidden="true" /><h3>建议下一步</h3>{analysis.recommendedFollowUpAt && <strong>{shanghaiDate(analysis.recommendedFollowUpAt)}</strong>}</div>
      <p>{analysis.recommendedAction}</p>
      {analysis.followUpReason && <p>{analysis.followUpReason}</p>}
      {analysis.followUpDateBasis && <p className="customer-muted">{analysis.followUpDateBasis.description}</p>}
      {analysis.suggestedMessage && <details className="customer-disclosure"><summary>推荐话术</summary><p>{analysis.suggestedMessage}</p></details>}
    </div>
    {evidence.length > 0 && <details className="customer-disclosure customer-evidence" open><summary><Quote size={15} />原始证据 <span>{evidence.length}</span></summary>
      <ul>{evidence.map((entry) => <li key={entry.id}>
        <div><strong>{"sender" in entry ? kindLabel[entry.sender] : entry.kind in kindLabel ? kindLabel[entry.kind as keyof typeof kindLabel] : "沟通记录"}</strong>
          <time dateTime={entry.occurredAt}>{displayTime(entry.occurredAt)}</time></div>
        <p>{entry.body}</p>
      </li>)}</ul>
    </details>}
    {analysis.dataLimitations.length > 0 && <details className="customer-disclosure customer-analysis-limit"><summary>数据限制</summary>
      <ul>{analysis.dataLimitations.map((limit) => <li key={limit}>{limit}</li>)}</ul>
    </details>}
  </div>;
}
