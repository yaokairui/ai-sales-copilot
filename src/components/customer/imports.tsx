"use client";

import {
  ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, FileSpreadsheet,
  History, LoaderCircle, Upload, X,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog } from "@/components/ui/dialog";
import { api, errorMessage, jsonRequest } from "@/lib/client-api";
import { mappingFields, type ImportKind, type ImportOptions } from "@/lib/customer/contracts";
import { importLabels } from "@/lib/customer/import-fields";
import type { getImports, readImport } from "@/lib/server/customer/imports";
import styles from "./imports.module.css";

type Preview = ReturnType<typeof readImport>;
type Batch = ReturnType<typeof getImports>[number];
type Row = Preview["rows"][number];
type Field = keyof ImportOptions["mapping"];
type Choice = ImportOptions["choices"][string];
type CustomerChoice = { id: string; name: string; company: string };
type Busy = "upload" | "preview" | "open" | "commit" | null;
type Step = "upload" | "mapping" | "review";

const steps = [
  { id: "upload", label: "上传文件" },
  { id: "mapping", label: "映射字段" },
  { id: "review", label: "核对并导入" },
] as const;
const typeLabels = { customers: "客户资料", messages: "聊天记录" };
const batchLabels = { preview: "待确认", failed: "解析失败", committed: "已导入" };
const rowLabels: Record<Row["state"], string> = {
  preview: "待预览", ready: "可导入", failed: "数据异常", unmatched: "待匹配", similar: "疑似重复",
  duplicate: "重复", skipped: "已跳过", imported: "已导入",
};
const dateFormatter = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Shanghai" });
const perPage = 10;
const maxBytes = 4 * 1024 * 1024;

function labelFor(kind: ImportKind, field: Field) {
  return field === "externalId" && kind === "messages" ? "外部消息 ID" : importLabels[field];
}

function requiredFields(kind: ImportKind): Field[] {
  return kind === "customers" ? ["name"] : ["sender", "body", "occurredAt"];
}

function displayFileSize(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Summary({ result, committed = false }: { result: Preview; committed?: boolean }) {
  const counts = committed ? [
    [result.batch.successCount, "已导入"], [result.batch.skippedCount, "已跳过"], [result.batch.failedCount, "失败"],
  ] : [
    [result.counts.ready, "可导入"], [result.counts.unresolved, "待处理"],
    [result.counts.skipped, "将跳过"], [result.counts.failed, "数据异常"],
  ];
  return <dl className={styles.summary}>{counts.map(([count, label]) => (
    <div key={label}><dt>{label}</dt><dd>{count}</dd></div>
  ))}</dl>;
}

function Mapping({ result, options, onChange }: {
  result: Preview; options: ImportOptions; onChange: (field: Field, selection: string) => void;
}) {
  const kind = result.batch.kind;
  return <div className={styles.mapping}>
    {mappingFields[kind].map((field) => {
      const selected = options.mapping[field];
      const example = selected === undefined ? undefined : result.rows.find((row) => row.cells[selected])?.cells[selected];
      return <label key={field} className={styles.mappingRow}>
        <span className={styles.mapLabel}>{labelFor(kind, field)}
          {requiredFields(kind).includes(field) && <span className="required" aria-hidden="true"> *</span>}
        </span>
        <select className="field" value={selected ?? ""} onChange={(event) => onChange(field, event.target.value)}>
          <option value="">{requiredFields(kind).includes(field) ? "选择表头" : "不导入"}</option>
          {result.batch.headers.map((header, index) => <option key={index} value={index}
            disabled={Object.entries(options.mapping).some(([key, value]) => key !== field && value === index)}>
            {header} · 第 {index + 1} 列
          </option>)}
        </select>
        {example && <small title={example} className={styles.sample}>{example}</small>}
      </label>;
    })}
  </div>;
}

function RowDecision({ row, current, onChoice }: {
  row: Row; current: Choice | undefined; onChoice: (row: Row, choice?: Choice) => void;
}) {
  if (current) {
    return <div className={styles.rowActions}>
      <span>{current.action === "skip" ? "已选跳过" : current.action === "keep" ? "将分别保留" : "已选匹配方案"}</span>
      <button type="button" className="quiet-button" onClick={() => onChoice(row, undefined)}>撤销选择</button>
    </div>;
  }
  if (row.createsCustomer) return <div className={styles.rowActions}>
    <button type="button" className="quiet-button" onClick={() => onChoice(row)}>匹配已有客户</button>
  </div>;
  if (row.state === "unmatched") return <div className={styles.rowActions}>
    <button type="button" className="secondary-button" onClick={() => onChoice(row)}>匹配客户</button>
    <button type="button" className="quiet-button" onClick={() => onChoice(row, { action: "skip" })}>跳过</button>
  </div>;
  if (row.state === "similar") return <div className={styles.rowActions}>
    <button type="button" className="secondary-button" onClick={() => onChoice(row, { action: "keep" })}>分别保留</button>
    <button type="button" className="quiet-button" onClick={() => onChoice(row, { action: "skip" })}>跳过</button>
  </div>;
  if (row.state === "failed") return <div className={styles.rowActions}>
    <button type="button" className="quiet-button" onClick={() => onChoice(row, { action: "skip" })}>标记跳过</button>
  </div>;
  return null;
}

function PreviewRows({ result, options, onChoice }: {
  result: Preview; options: ImportOptions; onChoice?: (row: Row, choice?: Choice) => void;
}) {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState("all");
  const [details, setDetails] = useState<Row>();
  const filtered = result.rows.filter(({ state }) => filter === "all" || state === filter
    || filter === "action" && ["unmatched", "similar", "failed"].includes(state));
  const pages = Math.max(1, Math.ceil(filtered.length / perPage));
  const current = Math.min(page, pages - 1);
  const kind = result.batch.kind;
  const displayFields: Field[] = kind === "customers" ? ["name", "company", "phone"]
    : result.yunke ? ["customerName", "body"] : ["customerName", "customerIdentifier", "body"];
  const firstFields = displayFields.filter((field) => options.mapping[field] !== undefined);
  const shown = filtered.slice(current * perPage, current * perPage + perPage);

  return <div className={styles.rows}>
    <div className={styles.rowsToolbar}>
      <h3>记录预览 <span>{filtered.length}</span></h3>
      <select className="field" aria-label="记录状态" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(0); }}>
        <option value="all">所有记录</option>
        {onChoice && <option value="action">需要检查</option>}
        {Object.entries(rowLabels).filter(([key]) => result.rows.some((row) => row.state === key))
          .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </div>
    {!shown.length && <p className={styles.empty}>此筛选条件下没有记录。</p>}
    {shown.length > 0 && <ul className={styles.previewList}>
      {shown.map((row) => {
        const data = firstFields.map((field) => row.cells[options.mapping[field]!] || "").filter(Boolean);
        const title = data[0] || row.cells.find(Boolean) || "空值";
        const currentChoice = options.choices[row.rowNumber];
        const statusText = [row.createsCustomer ? "将新建客户" : undefined,
          row.target !== title ? row.target : undefined, row.note].filter(Boolean).join(" · ");
        return <li key={row.id}>
          <span className={styles.rowIndex}>第 {row.rowNumber} 行</span>
          <div className={styles.rowData}>
            <button type="button" className={styles.rowTitle} onClick={() => setDetails(row)} title={title}>
              {title}
            </button>
            {data.slice(1).length > 0 && <p title={data.slice(1).join(" · ")}>{data.slice(1).join(" · ")}</p>}
          </div>
          <div className={styles.rowStatus}>
            <span className={styles.badge} data-state={row.state}>{rowLabels[row.state]}</span>
            {statusText && <small>{statusText}</small>}
          </div>
          {onChoice && <div className={styles.rowDecision}>
            <RowDecision row={row} current={currentChoice} onChoice={onChoice} />
          </div>}
        </li>;
      })}
    </ul>}
    {pages > 1 && <div className={styles.pagination}>
      <button type="button" className="icon-button" aria-label="上一页" disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft size={18} /></button>
      <span>{current + 1} / {pages}</span>
      <button type="button" className="icon-button" aria-label="下一页" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}><ChevronRight size={18} /></button>
    </div>}
    <Dialog open={Boolean(details)} onOpenChange={(open) => { if (!open) setDetails(undefined); }} title={`第 ${details?.rowNumber ?? ""} 行`}>
      {details && <dl className={styles.rawRow}>
        {result.batch.headers.map((header, index) => <div key={index}><dt>{header}</dt><dd>{details.cells[index] || "—"}</dd></div>)}
      </dl>}
    </Dialog>
  </div>;
}

function BatchHistory({ history, loading, error, onOpen, onRetry, busy }: {
  history: Batch[]; loading: boolean; error: string; onOpen: (id: string) => void; onRetry: () => void; busy: Busy;
}) {
  return <section className="panel" aria-labelledby="import-history-title">
    <div className="panel-heading"><span className="panel-icon"><History size={17} /></span><h2 id="import-history-title">导入批次</h2></div>
    {loading ? <p className={styles.empty} role="status"><LoaderCircle className="spin" size={16} />正在读取批次</p>
      : error ? <div className={styles.empty}><p className="form-error" role="alert">{error}</p>
        <button type="button" className="secondary-button" onClick={onRetry}>重新加载</button></div>
      : history.length === 0 ? <p className={styles.empty}>暂无导入批次。</p>
      : <ul className={styles.history}>{history.map((batch) => (
        <li key={batch.id}><button type="button" disabled={Boolean(busy)} onClick={() => onOpen(batch.id)}>
          <FileSpreadsheet size={17} aria-hidden="true" />
          <span className={styles.historyName}>
            <strong>{batch.filename}</strong><small>{typeLabels[batch.kind]} · {dateFormatter.format(new Date(batch.createdAt))}</small>
          </span>
          <span className={styles.badge} data-state={batch.status}>{batchLabels[batch.status]}</span><ChevronRight size={15} aria-hidden="true" />
        </button></li>
      ))}</ul>}
  </section>;
}

function MatchDialog({ row, initialName, yunke, onOpenChange, onChoice }: {
  row: Row; initialName: string; yunke: boolean; onOpenChange: (open: boolean) => void; onChoice: (choice: Choice) => void;
}) {
  const [customers, setCustomers] = useState<CustomerChoice[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [action, setAction] = useState<"link" | "create">("link");
  const [customerId, setCustomerId] = useState("");
  const [name, setName] = useState(initialName.slice(0, 100));

  useEffect(() => {
    const controller = new AbortController();
    api<CustomerChoice[]>("/api/customers", { signal: controller.signal })
      .then(setCustomers)
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(errorMessage(failure, "读取客户失败。")); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action === "create" && name.trim()) onChoice({ action, name: name.trim() });
    if (action === "link" && customerId) onChoice({ action, customerId });
  }

  return <Dialog open onOpenChange={onOpenChange} title={yunke ? `匹配客户 ${initialName}` : `匹配第 ${row.rowNumber} 行`}
    description={yunke ? "本批次中同一云客标识的聊天将归入所选客户。" : undefined}>
    <form className={styles.dialogForm} onSubmit={submit}>
      <fieldset className={styles.typeChoices}><legend className="sr-only">匹配方式</legend>
        <label><input type="radio" name="match-action" checked={action === "link"} onChange={() => setAction("link")} />关联已有客户</label>
        <label><input type="radio" name="match-action" checked={action === "create"} onChange={() => setAction("create")} />创建新客户</label>
      </fieldset>
      {action === "link" ? <>
        <label className="form-section"><span className="field-label">选择客户</span>
          <select className="field" value={customerId} onChange={(event) => setCustomerId(event.target.value)} disabled={loading} required>
            <option value="">{loading ? "正在读取客户…" : "选择已有客户"}</option>
            {customers.map((customer) => <option key={customer.id} value={customer.id}>
              {customer.name}{customer.company && ` · ${customer.company}`}
            </option>)}
          </select>
        </label>
        {error && <div><p className="form-error" role="alert">{error}</p><button type="button" className="quiet-button"
          onClick={() => { setError(""); setLoading(true); setRetry(retry + 1); }}>重新加载</button></div>}
        {!loading && !error && !customers.length && <p className={styles.muted}>已有客户列表为空，可切换到创建新客户。</p>}
      </> : <label className="form-section"><span className="field-label">客户姓名</span>
        <input className="field" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} required />
      </label>}
      <div className={styles.actions}>
        <button type="button" className="secondary-button" onClick={() => onOpenChange(false)}>取消</button>
        <button type="submit" className="primary-button" disabled={action === "link" ? !customerId : !name.trim()}>应用匹配</button>
      </div>
    </form>
  </Dialog>;
}

export function ImportsWorkspace({ readOnly = false }: { readOnly?: boolean }) {
  const [kind, setKind] = useState<ImportKind>("customers");
  const [source, setSource] = useState("");
  const [file, setFile] = useState<File>();
  const [step, setStep] = useState<Step>("upload");
  const [result, setResult] = useState<Preview>();
  const [options, setOptions] = useState<ImportOptions>({ mapping: {}, choices: {} });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [matching, setMatching] = useState<Row>();
  const [dragging, setDragging] = useState(false);
  const [history, setHistory] = useState<Batch[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  function loadHistory(signal?: AbortSignal) {
    return api<Batch[]>("/api/imports", { signal })
      .then((batches) => { if (!signal?.aborted) setHistory(batches); })
      .catch((failure: unknown) => { if (!signal?.aborted) setHistoryError(errorMessage(failure, "读取导入批次失败。")); })
      .finally(() => { if (!signal?.aborted) setHistoryLoading(false); });
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadHistory(controller.signal);
    return () => controller.abort();
  }, []);

  function refreshHistory() {
    setHistoryError("");
    setHistoryLoading(true);
    void loadHistory();
  }

  function acceptFile(candidate?: File) {
    setError("");
    if (!candidate) return;
    if (!/\.(?:xlsx?|csv|html?|zip)$/i.test(candidate.name)) {
      setError("请选择 XLSX、XLS、CSV、HTML 或云客聊天 ZIP。");
      return;
    }
    if (!candidate.size || candidate.size > maxBytes) {
      setError("请选择 4 MB 以内的非空文件。");
      return;
    }
    if (/\.zip$/i.test(candidate.name)) setKind("messages");
    setFile(candidate);
  }

  function applyResult(next: Preview, active: Step) {
    setResult(next);
    setOptions(next.options);
    setDirty(false);
    setStep(active);
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy || readOnly) return;
    setBusy("upload");
    setError("");
    const body = new FormData();
    body.set("file", file);
    body.set("kind", /\.zip$/i.test(file.name) ? "messages" : kind);
    if (source.trim()) body.set("source", source.trim());
    try {
      const next = await api<Preview>("/api/imports/preview", { method: "POST", body });
      applyResult(next, next.yunke ? "review" : "mapping");
      refreshHistory();
    } catch (failure) {
      setError(errorMessage(failure, "解析文件失败，请检查格式。"));
    } finally {
      setBusy(null);
    }
  }

  async function openBatch(id: string) {
    if (busy) return;
    setBusy("open");
    setError("");
    try {
      const next = await api<Preview>(`/api/imports/${id}`);
      applyResult(next, next.yunke || next.batch.status === "committed" ? "review" : "mapping");
      window.scrollTo({ top: 0, behavior: "instant" });
    } catch (failure) {
      setError(errorMessage(failure, "读取批次失败。"));
    } finally {
      setBusy(null);
    }
  }

  async function checkPreview() {
    if (!result || busy || readOnly) return;
    setBusy("preview");
    setError("");
    try {
      const next = await api<Preview>("/api/imports/preview", jsonRequest("POST", { id: result.batch.id, ...options }));
      applyResult(next, "review");
    } catch (failure) {
      setError(errorMessage(failure, "检查导入记录失败。"));
    } finally {
      setBusy(null);
    }
  }

  async function commit() {
    if (!result?.previewToken || dirty || busy || readOnly) return;
    setBusy("commit");
    setError("");
    try {
      const next = await api<Preview>(`/api/imports/${result.batch.id}/commit`, jsonRequest("POST", {
        ...options, previewToken: result.previewToken, confirm: true,
      }));
      applyResult(next, "review");
      refreshHistory();
    } catch (failure) {
      setDirty(true);
      setError(errorMessage(failure, "导入失败，请重新预览后重试。"));
    } finally {
      setConfirm(false);
      setBusy(null);
    }
  }

  function setMapping(field: Field, value: string) {
    const mapping = { ...options.mapping };
    if (value === "") delete mapping[field];
    else mapping[field] = Number(value);
    setOptions({ mapping, choices: {} });
    setDirty(true);
  }

  function setChoice(row: Row, choice?: Choice) {
    const choices = { ...options.choices };
    if (choice) choices[row.rowNumber] = choice;
    else delete choices[row.rowNumber];
    setOptions({ ...options, choices });
    setDirty(true);
  }

  function changeChoice(row: Row, choice?: Choice) {
    if ((row.state === "unmatched" || row.createsCustomer) && !choice && !options.choices[row.rowNumber]) setMatching(row);
    else setChoice(row, choice);
  }

  function startOver() {
    setResult(undefined);
    setFile(undefined);
    setOptions({ mapping: {}, choices: {} });
    setDirty(false);
    setError("");
    setStep("upload");
  }

  const blocked = Boolean(busy) || readOnly;
  const canCheck = result && requiredFields(result.batch.kind).every((field) => options.mapping[field] !== undefined);
  const previewing = result?.batch.status === "preview";
  const committed = result?.batch.status === "committed";
  const uploadView = step === "upload" || !result;
  const nameColumn = options.mapping.customerName;
  const currentStep = steps.findIndex(({ id }) => id === step);

  return <div className="customer-workspace">
    <header className="page-heading"><h1>数据导入</h1>
      {!uploadView && <button type="button" className="secondary-button" disabled={Boolean(busy) || readOnly} onClick={startOver}><Upload size={15} />新建导入</button>}
    </header>
    {readOnly && <p className={styles.banner} role="status">公开演示仅展示示例数据，文件导入需在本地工作台进行。</p>}
    <div className={uploadView ? styles.uploadGrid : styles.workflowGrid}>
      <section className="panel" aria-label="导入流程">
        <ol className={styles.steps} aria-label="导入步骤">
          {steps.map(({ id, label }, index) => <li key={id} aria-current={step === id ? "step" : undefined}
            data-complete={index < currentStep || Boolean(committed)}>
            <span className={styles.stepMark} aria-hidden="true">{index < currentStep || committed ? <Check size={15} /> : index + 1}</span>
            <span>{id === "mapping" && result?.yunke ? "自动识别" : label}</span>
          </li>)}
        </ol>
        {error && <p className={`form-error ${styles.error}`} role="alert"><CircleAlert size={17} />{error}</p>}
        {uploadView ? <form className={styles.section} onSubmit={upload}>
          <fieldset className={styles.typeChoices} disabled={blocked}>
            <legend className="field-label">导入类型</legend>
            {(["customers", "messages"] as const).map((value) => <label key={value}>
              <input type="radio" name="import-kind" value={value} checked={kind === value} onChange={() => setKind(value)} />
              {typeLabels[value]}
            </label>)}
          </fieldset>
          <div className={styles.drop} data-dragging={dragging} data-selected={Boolean(file)}
            onDragOver={(event) => { event.preventDefault(); if (!blocked) setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => { event.preventDefault(); setDragging(false); if (!blocked) acceptFile(event.dataTransfer.files[0]); }}>
            <input ref={input} type="file" aria-label="导入文件" className="sr-only" tabIndex={-1}
              accept=".xlsx,.xls,.csv,.html,.htm,.zip" disabled={blocked}
              onChange={(event) => { acceptFile(event.target.files?.[0]); event.target.value = ""; }} />
            <span className={styles.fileIcon}>{file ? <FileSpreadsheet size={23} /> : <Upload size={23} />}</span>
            {file ? <><strong>{file.name}</strong><small>{displayFileSize(file.size)}</small>
              <button type="button" className="icon-button" aria-label="移除文件" disabled={blocked} onClick={() => setFile(undefined)}><X size={17} /></button></>
              : <div><button type="button" className="secondary-button" disabled={blocked} onClick={() => input.current?.click()}>选择文件</button>
                <small>或将文件拖到这里</small></div>}
            <p>XLSX、XLS、CSV、HTML、云客聊天 ZIP · 最大 4 MB</p>
          </div>
          <details className={styles.source}>
            <summary>数据来源<span>可选</span></summary>
            <label className="form-section"><span className="sr-only">数据来源</span>
              <input className="field" value={source} placeholder="例如：展会名单" disabled={blocked} maxLength={64}
                onChange={(event) => setSource(event.target.value)} />
              <small>普通文件请使用一致的来源。云客聊天自动识别来源，支持导入单聊文字。</small>
            </label>
          </details>
          <div className={styles.footer}>
            <button type="submit" className="primary-button" disabled={blocked || !file}>
              {busy === "upload" ? <LoaderCircle className="spin" size={16} /> : <ArrowRight size={16} />}
              {busy === "upload" ? "正在解析…" : "解析文件"}
            </button>
          </div>
        </form> : <>
          <div className={styles.batchTitle}>
            <span className={styles.fileIcon}><FileSpreadsheet size={20} /></span>
            <div><h2>{result.batch.filename}</h2><p>{typeLabels[result.batch.kind]} · {result.batch.source === "file" ? "文件导入" : result.batch.source}</p></div>
            <span className={styles.badge} data-state={result.batch.status}>{batchLabels[result.batch.status]}</span>
          </div>
          {result.batch.status === "failed" && <div className={styles.section}>
            <p className="form-error" role="alert"><CircleAlert size={17} />{result.batch.error}</p>
            {result.batch.visibleText && <details className={styles.source}><summary>可见文本</summary><pre className={styles.excerpt}>{result.batch.visibleText}</pre></details>}
          </div>}
          {previewing && step === "mapping" && <div className={styles.section}>
            <Mapping result={result} options={options} onChange={setMapping} />
            <div className={styles.footer}>
              <button type="button" className="primary-button" disabled={blocked || !canCheck} onClick={() => void checkPreview()}>
                {busy === "preview" ? <LoaderCircle className="spin" size={16} /> : <ArrowRight size={16} />}
                {busy === "preview" ? "正在检查…" : "检查并预览"}
              </button>
            </div>
          </div>}
          {(committed || previewing && step === "review") && <div className={styles.section}>
            {committed && <p className={styles.success} role="status"><CircleCheck size={17} />导入完成</p>}
            <Summary result={result} committed={committed} />
            {previewing && dirty && <div className={styles.banner} role="status">
              <span>处理方案已修改。</span><button type="button" className="secondary-button" disabled={blocked} onClick={() => void checkPreview()}>
                {busy === "preview" ? "正在更新…" : "更新预览"}
              </button>
            </div>}
            {previewing && result.yunke && <div className={styles.yunkeReview}>
              {result.newCustomerCount > 0 && <p className={styles.muted}>
                确认导入后将新建 {result.newCustomerCount} 位客户，并导入相应聊天记录。
              </p>}
              <button type="button" className="primary-button" disabled={blocked || dirty || !result.canCommit} onClick={() => void commit()}>
                {busy === "commit" ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}
                {busy === "commit" ? "正在导入…" : "确认导入"}
              </button>
            </div>}
            <PreviewRows key={`${result.batch.id}:${result.batch.status}`} result={result} options={options} onChoice={previewing && !readOnly ? changeChoice : undefined} />
            {previewing && !result.yunke && <div className={styles.footer}>
              <button type="button" className="quiet-button" disabled={blocked} onClick={() => setStep("mapping")}><ArrowLeft size={16} />返回映射</button>
              <button type="button" className="primary-button"
                disabled={blocked || dirty || !result.canCommit} onClick={() => setConfirm(true)}><Check size={16} />确认导入</button>
            </div>}
          </div>}
        </>}
      </section>
      <BatchHistory history={history} loading={historyLoading} error={historyError} busy={busy}
        onOpen={(id) => void openBatch(id)} onRetry={refreshHistory} />
    </div>
    {matching && <MatchDialog key={matching.id} row={matching} yunke={Boolean(result?.yunke)}
      initialName={nameColumn === undefined ? "" : matching.cells[nameColumn] ?? ""}
      onOpenChange={(open) => { if (!open) setMatching(undefined); }}
      onChoice={(choice) => { setChoice(matching, choice); setMatching(undefined); }} />}
    {result && <Dialog open={confirm} onOpenChange={(open) => { if (!busy) setConfirm(open); }}
      title="确认写入数据" description="本次导入将写入下列可导入记录，并为跳过和异常记录保留处理结果。">
      <div className={styles.dialogForm}>
        <Summary result={result} />
        <div className={styles.actions}>
          <button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => setConfirm(false)}>继续核对</button>
          <button type="button" className="primary-button" disabled={Boolean(busy)} onClick={() => void commit()}>
            {busy === "commit" && <LoaderCircle className="spin" size={16} />}
            {busy === "commit" ? "正在导入…" : "写入数据库"}
          </button>
        </div>
      </div>
    </Dialog>}
  </div>;
}
