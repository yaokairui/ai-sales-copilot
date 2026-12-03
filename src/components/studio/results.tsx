"use client";

import { ArrowDown, Check, CircleAlert, Copy, FilePenLine, Files, LoaderCircle, RefreshCw, Sparkles } from "lucide-react";
import { Tabs } from "radix-ui";
import { useId, useState, type RefObject } from "react";
import { formatCopy } from "@/lib/copy";
import { errorMessage } from "@/lib/client-api";
import { variantDraftSchema, variantLabels, variantTypes, type Generation, type GenerationStage, type Variant, type VariantDraft, type VariantType } from "@/lib/contracts";

export const stageLabels: Record<GenerationStage, string> = {
  preparing: "正在读取创作素材…",
  vision: "正在处理图片信息…",
  writing: "正在撰写文案…",
  saving: "正在保存历史记录…",
};

export function isDemo(variant: Variant, generation: Generation) {
  return (variant.provider ?? generation.provider) === "mock";
}

export function copyText(variant: Variant, generation: Generation) {
  const text = formatCopy(variant);
  return isDemo(variant, generation) ? `【Mock 演示文案】\n\n${text}` : text;
}

export function CopyBody({ body }: { body: string }) {
  return <div className="copy-body">{body.split(/\r?\n[ \t]*\r?\n+/u).map((part, index) => <p key={index}>{part}</p>)}</div>;
}

function EmptyIllustration() {
  return <div className="empty-illustration" aria-hidden="true">
    <div className="sheet sheet-back" /><div className="sheet sheet-mid" />
    <div className="sheet sheet-front"><i /><i /><i /><i /><i /></div>
    <span className="illustration-spark"><Sparkles size={23} strokeWidth={1.5} /></span>
  </div>;
}

export function Results({ generation, selected, setSelected, busy, stage, save, regenerate, canRegenerate, anchor, generationError, onEditingChange }: {
  generation: Generation | null;
  selected: VariantType;
  setSelected: (type: VariantType) => void;
  busy: boolean;
  stage: GenerationStage;
  save: (variant: VariantDraft) => Promise<void>;
  regenerate: (type?: VariantType) => void;
  canRegenerate: boolean;
  anchor: RefObject<HTMLElement | null>;
  generationError: string;
  onEditingChange: (editing: boolean) => void;
}) {
  const fieldId = useId();
  const [draft, setDraft] = useState<VariantDraft | null>(null);
  const [tags, setTags] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [editError, setEditError] = useState("");
  const variant = generation?.variants.find((item) => item.variantType === selected);

  function startEdit(value: Variant) {
    setDraft(value);
    onEditingChange(true);
    setTags(value.hashtags.map((tag) => tag.replace(/^#+/, "")).join(" "));
    setEditError("");
    setNotice("");
  }

  async function submit() {
    if (!draft) return;
    const result = variantDraftSchema.safeParse({
      ...draft,
      hashtags: tags.split(/[\s,，、]+/u).map((tag) => tag.replace(/^#+/, "")).filter(Boolean),
    });
    if (!result.success) {
      setEditError("请填写标题和正文。最多可填写 15 个标签，每个不超过 40 字。");
      return;
    }
    setSaving(true);
    setEditError("");
    try {
      await save(result.data);
      setDraft(null);
      onEditingChange(false);
      setNotice("已保存到历史");
    } catch (error) {
      setEditError(errorMessage(error, "保存失败，请重试。"));
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    if (!variant || !generation) return;
    try {
      await navigator.clipboard.writeText(copyText(variant, generation));
      setNotice("已复制文案");
    } catch {
      setNotice("无法访问剪贴板，可以选中文字手动复制。");
    }
  }

  return <section ref={anchor} tabIndex={-1} className={`panel result-panel ${generation ? "has-result" : ""}`} aria-labelledby="result-title" aria-busy={busy || saving}>
    <div className="panel-heading">
      <span className="panel-icon"><Files size={19} strokeWidth={1.65} /></span>
      <h2 id="result-title">生成结果</h2>
      {generation && <button type="button" className="quiet-button heading-action" disabled={busy || saving || Boolean(draft) || !canRegenerate}
        title={!canRegenerate ? "输入已更改，请先生成一条新记录" : undefined}
        onClick={() => { setNotice(""); regenerate(); }}><RefreshCw size={15} /> 重生成全部</button>}
    </div>
    {busy && <div className="generation-progress" role="status"><LoaderCircle className="spin" size={16} /> {stageLabels[stage]}</div>}
    {generationError && <p className="form-error result-error" role="alert"><CircleAlert size={17} />{generationError}</p>}
    {!generation && <div className="results-empty">
      <EmptyIllustration />
      <h3>文案将在这里生成</h3>
      <p>选择发布平台并填写内容描述，一次获得三种文案。</p>
      <div className="empty-variants">{variantTypes.map((type) => <span key={type}>{variantLabels[type]}</span>)}</div>
    </div>}
    {generation && <Tabs.Root value={selected} onValueChange={(value) => {
      if (!draft && variantTypes.includes(value as VariantType)) {
        setSelected(value as VariantType);
        setNotice("");
      }
    }}>
      <Tabs.List className="result-tabs" aria-label="文案版本">
        {variantTypes.map((type) => <Tabs.Trigger key={type} className="result-tab" value={type}
          disabled={busy || (Boolean(draft) && type !== selected)}>{variantLabels[type]}</Tabs.Trigger>)}
      </Tabs.List>
      {variant && <Tabs.Content value={selected} className="result-content">
        {isDemo(variant, generation) && <span className="demo-label">Mock 演示文案</span>}
        {draft ? <div className="edit-result">
          <div className="edit-field"><label htmlFor={`${fieldId}-title`}>标题</label>
            <input id={`${fieldId}-title`} className="field" value={draft.title} maxLength={120} disabled={saving}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></div>
          <div className="edit-field"><label htmlFor={`${fieldId}-body`}>正文</label>
            <textarea id={`${fieldId}-body`} className="field edit-body" value={draft.body} maxLength={4000} disabled={saving}
              onChange={(event) => setDraft({ ...draft, body: event.target.value })} /></div>
          <div className="edit-field"><label htmlFor={`${fieldId}-tags`}>话题标签</label>
            <input id={`${fieldId}-tags`} className="field" value={tags} onChange={(event) => setTags(event.target.value)} disabled={saving}
              placeholder="用空格或逗号分隔" maxLength={650} /></div>
          <div className="edit-field"><label htmlFor={`${fieldId}-cta`}>行动引导 <small>选填</small></label>
            <input id={`${fieldId}-cta`} className="field" value={draft.callToAction} maxLength={400} disabled={saving}
              onChange={(event) => setDraft({ ...draft, callToAction: event.target.value })} /></div>
          {editError && <p className="form-error" role="alert">{editError}</p>}
          <div className="inline-actions"><button type="button" className="secondary-button" disabled={saving}
            onClick={() => { setDraft(null); onEditingChange(false); setEditError(""); }}>取消</button>
          <button type="button" className="primary-button" disabled={saving} onClick={() => void submit()}>
            {saving ? <LoaderCircle className="spin" size={15} /> : <Check size={16} />} 保存修改</button></div>
        </div> : <>
          <article className="copy-preview">
            <h3>{variant.title}</h3>
            <CopyBody body={variant.body} />
            {variant.callToAction && <p className="copy-cta">{variant.callToAction}</p>}
            {variant.hashtags.length > 0 && <ul className="copy-tags" aria-label="话题标签">
              {variant.hashtags.map((tag, index) => <li key={`${tag}-${index}`}>#{tag.replace(/^#+/, "")}</li>)}
            </ul>}
          </article>
          <dl className="copy-notes">
            {variant.styleNotes && <div><dt>风格</dt><dd>{variant.styleNotes}</dd></div>}
            {variant.complianceNotes && <div><dt>发布提示</dt><dd>{variant.complianceNotes}</dd></div>}
          </dl>
          <div className="result-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void copy()}><Copy size={16} />复制文案</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => startEdit(variant)}><FilePenLine size={16} />编辑</button>
            <button type="button" className="secondary-button regenerate-button" disabled={busy || !canRegenerate}
              aria-label="重新生成当前版本" title="重新生成当前版本" onClick={() => { setNotice(""); regenerate(selected); }}><RefreshCw size={16} />重生成本版</button>
          </div>
        </>}
        {notice && <p className="action-notice" role="status">{notice}</p>}
      </Tabs.Content>}
    </Tabs.Root>}
  </section>;
}

export function JumpToResults({ jump }: { jump: () => void }) {
  return <button type="button" className="quiet-button jump-to-results" onClick={jump}>查看生成结果 <ArrowDown size={15} /></button>;
}
