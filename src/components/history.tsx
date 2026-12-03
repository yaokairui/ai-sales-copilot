"use client";

import { ArrowDown, ArrowRight, CircleAlert, Copy, FilePenLine, History, ImageIcon, LoaderCircle, Trash2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, assetUrl, errorMessage } from "@/lib/client-api";
import { formatDate } from "@/lib/copy";
import { platformLabels, platformSchema, variantLabels, type Generation, type Platform, type Variant } from "@/lib/contracts";
import { Dialog } from "./ui/dialog";
import { PlatformBadge } from "./studio/platform";
import { CopyBody, copyText, isDemo } from "./studio/results";

export function HistoryView() {
  const [platform, setPlatform] = useState<Platform | "">("");
  const [items, setItems] = useState<Generation[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<Generation | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Generation | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const activeRequest = useRef<AbortController | null>(null);

  const fetchItems = useCallback(async (before?: string) => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const { signal } = controller;
    const query = new URLSearchParams();
    if (platform) query.set("platform", platform);
    if (before) query.set("before", before);
    setLoading(true);
    setError("");
    try {
      const data = await api<Generation[]>(`/api/generations?${query}`, { signal });
      if (signal.aborted) return;
      setItems((current) => before ? [...current, ...data] : data);
      setMore(data.length >= 100);
    } catch (failure) {
      if (!signal.aborted) setError(errorMessage(failure, "无法加载历史记录。"));
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [platform]);

  useEffect(() => {
    const request = window.setTimeout(() => { void fetchItems(); }, 0);
    return () => {
      window.clearTimeout(request);
      activeRequest.current?.abort();
    };
  }, [fetchItems]);

  async function copy(item: Generation, variant = item.variants[0]) {
    if (!variant) return;
    try {
      await navigator.clipboard.writeText(copyText(variant, item));
      setNotice("已复制文案");
    } catch {
      setNotice("无法访问剪贴板，可以打开文案后手动复制。");
    }
  }

  function askDelete(item: Generation) {
    setDeleteError("");
    setPendingDelete(item);
  }

  async function remove() {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await api(`/api/generations/${pendingDelete.id}`, { method: "DELETE" });
      setItems((current) => current.filter((item) => item.id !== pendingDelete.id));
      setPendingDelete(null);
      setNotice("已删除历史记录");
    } catch (failure) {
      setDeleteError(errorMessage(failure, "删除失败，请重试。"));
    } finally {
      setDeleting(false);
    }
  }

  return <>
    <header className="page-heading"><div><h1>历史记录</h1><p>查看、编辑和复用保存过的文案。</p></div>
      <Link href="/studio" className="primary-button">新建文案 <ArrowRight size={16} /></Link>
    </header>
    <section className="panel history-panel" aria-label="历史记录列表">
      <div className="history-toolbar">
        <h2>已保存文案</h2>
        <label className="history-filter"><span className="sr-only">按平台筛选</span>
          <select className="field" value={platform} onChange={(event) => { activeRequest.current?.abort(); setItems([]); setLoading(true); setNotice(""); setPlatform(event.target.value as Platform | ""); }}>
            <option value="">全部平台</option>
            {platformSchema.options.map((item) => <option key={item} value={item}>{platformLabels[item]}</option>)}
          </select></label>
      </div>
      {notice && <p className="history-notice action-notice" role="status">{notice}</p>}
      {error && <div className="history-state" role="alert"><CircleAlert size={28} /><p>{error}</p>
        <button type="button" className="secondary-button" onClick={() => void fetchItems()}>重试</button></div>}
      {!error && !loading && items.length === 0 && <div className="history-state">
        <span className="state-icon"><History size={27} strokeWidth={1.55} /></span>
        <h3>{platform ? "该平台暂无记录" : "还没有历史文案"}</h3>
        {platform ? <button type="button" className="secondary-button" onClick={() => setPlatform("")}>查看全部平台</button> :
          <Link className="secondary-button" href="/studio">前往创作台 <ArrowRight size={15} /></Link>}
      </div>}
      <ul className="history-list">
        {items.map((item) => {
          const variant = item.variants[0];
          const asset = item.assets[0];
          return <li key={item.id} className="history-row">
            <button type="button" className="history-thumb" aria-label={`查看 ${variant?.title ?? item.description}`} onClick={() => { setDetail(item); setNotice(""); }}>
              {asset ? <Image src={assetUrl(asset.id)} alt={asset.originalName} fill sizes="80px" unoptimized /> : <ImageIcon size={24} strokeWidth={1.5} />}
            </button>
            <div className="history-row-copy">
              <div className="history-meta"><PlatformBadge platform={item.platform} />
                {item.variants.some((version) => isDemo(version, item)) && <span className="demo-label">含 Mock 文案</span>}
                <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
              </div>
              <button type="button" className="history-title" onClick={() => { setDetail(item); setNotice(""); }}>
                {variant?.title ?? item.description}</button>
              <p className="history-description">{item.description}</p>
              {variant?.body && <p className="history-snippet">{variant.body}</p>}
            </div>
            <div className="history-actions">
              <Link className="icon-button" href={`/studio?id=${item.id}`} aria-label={`编辑 ${variant?.title ?? "文案"}`} title="再次编辑"><FilePenLine size={17} /></Link>
              <button type="button" className="icon-button" aria-label={`复制 ${variant?.title ?? "文案"}`} title="复制文案" onClick={() => void copy(item)}><Copy size={17} /></button>
              <button type="button" className="icon-button danger-icon" aria-label={`删除 ${variant?.title ?? "文案"}`} title="删除记录" onClick={() => askDelete(item)}><Trash2 size={17} /></button>
            </div>
          </li>;
        })}
      </ul>
      {loading && <p className="history-loading" role="status"><LoaderCircle className="spin" size={18} />正在读取历史记录</p>}
      {more && !loading && !error && <button type="button" className="quiet-button history-more" onClick={() => void fetchItems(items.at(-1)?.id)}>
        加载更多 <ArrowDown size={15} /></button>}
    </section>
    <Dialog open={Boolean(detail)} onOpenChange={(open) => { if (!open) setDetail(null); }} title="文案详情" className="history-dialog">
      {detail && <div className="history-detail">
        <div className="history-meta"><PlatformBadge platform={detail.platform} /><time dateTime={detail.createdAt}>{formatDate(detail.createdAt)}</time></div>
        {detail.assets.length > 0 && <div className="history-detail-images">
          {detail.assets.map((asset) => <a key={asset.id} href={assetUrl(asset.id)} target="_blank" rel="noreferrer">
            <Image src={assetUrl(asset.id)} alt={asset.originalName} fill sizes="92px" unoptimized /></a>)}
        </div>}
        <p className="detail-brief">{detail.description}</p>
        {detail.variants.map((variant: Variant) => <article key={variant.id} className="detail-variant">
          <div className="detail-variant-top"><span>{variantLabels[variant.variantType]}</span>
            {isDemo(variant, detail) && <span className="demo-label">Mock 演示文案</span>}
            <button type="button" className="icon-button" title="复制版本" aria-label={`复制${variantLabels[variant.variantType]}版本`}
              onClick={() => void copy(detail, variant)}><Copy size={16} /></button></div>
          <h3>{variant.title}</h3><CopyBody body={variant.body} />
          {variant.callToAction && <p className="copy-cta">{variant.callToAction}</p>}
          {variant.hashtags.length > 0 && <p className="detail-tags">{variant.hashtags.map((tag) => `#${tag.replace(/^#+/, "")}`).join("　")}</p>}
          {(variant.styleNotes || variant.complianceNotes) && <dl className="copy-notes">
            {variant.styleNotes && <div><dt>风格</dt><dd>{variant.styleNotes}</dd></div>}
            {variant.complianceNotes && <div><dt>发布提示</dt><dd>{variant.complianceNotes}</dd></div>}
          </dl>}
        </article>)}
        {notice && <p className="action-notice" role="status">{notice}</p>}
        <Link className="primary-button" href={`/studio?id=${detail.id}`}><FilePenLine size={16} />再次编辑</Link>
      </div>}
    </Dialog>
    <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => { if (!open && !deleting) setPendingDelete(null); }}
      title="删除这条历史记录？" description="这条记录中的所有文案版本将被永久删除。其他记录正在使用的图片会保留。">
      {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
      <div className="inline-actions">
        <button type="button" className="secondary-button" onClick={() => setPendingDelete(null)} disabled={deleting}>取消</button>
        <button type="button" className="danger-button" onClick={() => void remove()} disabled={deleting}>
          {deleting ? <LoaderCircle className="spin" size={16} /> : <Trash2 size={16} />}删除记录</button>
      </div>
    </Dialog>
  </>;
}
