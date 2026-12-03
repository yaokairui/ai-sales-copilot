"use client";

import { ArrowUpRight, ChevronDown, CircleAlert, FlaskConical, LoaderCircle, PanelLeft, Sparkles } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiRequestError, errorMessage, jsonRequest, runGeneration } from "@/lib/client-api";
import { generationInputSchema, limits, platformLabels, platformSchema, toneLabels, toneSchema,
  type Asset, type Generation, type GenerationInput, type GenerationStage, type VariantDraft, type VariantType } from "@/lib/contracts";
import { exampleInput } from "@/lib/example";
import { AssetPicker } from "./asset-picker";
import { platformIcons } from "./platform";
import { JumpToResults, Results } from "./results";

const blankForm: GenerationInput = { description: "", platform: "wechat", tone: "natural", audience: "", extraRequirements: "", assetIds: [] };
const imageType = /\.(jpe?g|png|webp)$/i;

export function Studio() {
  const searchId = useSearchParams().get("id");
  const loadedSearch = useRef<string | null>(null);
  const [form, setForm] = useState<GenerationInput>(blankForm);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [generation, setGeneration] = useState<Generation | null>(null);
  const [selected, setSelected] = useState<VariantType>("professional");
  const [working, setWorking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [opening, setOpening] = useState(Boolean(searchId));
  const [stage, setStage] = useState<GenerationStage>("preparing");
  const [message, setMessage] = useState("");
  const [generationError, setGenerationError] = useState("");
  const [editing, setEditing] = useState(false);
  const draftId = useRef<string | null>(null);
  const anchor = useRef<HTMLElement>(null);
  const descriptionInput = useRef<HTMLTextAreaElement>(null);
  const abortGeneration = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!searchId || loadedSearch.current === searchId) return;
    const controller = new AbortController();
    api<Generation>(`/api/generations/${encodeURIComponent(searchId)}`, { signal: controller.signal })
      .then((data) => {
        loadedSearch.current = searchId;
        setForm(data);
        setAssets(data.assets);
        setGeneration(data);
        setMessage("");
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setMessage(errorMessage(error, "无法打开这条历史记录。"));
      })
      .finally(() => { if (!controller.signal.aborted) setOpening(false); });
    return () => controller.abort();
  }, [searchId]);

  useEffect(() => () => { abortGeneration.current?.abort(); }, []);

  const disabled = working || uploading || opening || editing;
  const { description, platform, tone, audience, extraRequirements } = form;

  function update<Key extends keyof GenerationInput>(key: Key, value: GenerationInput[Key]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function currentInput(): GenerationInput {
    return { description: description.trim(), platform, tone, audience: audience.trim(),
      extraRequirements: extraRequirements.trim(), assetIds: assets.map((asset) => asset.id) };
  }

  const inputsChanged = Boolean(generation && (
    generation.description !== description.trim() || generation.platform !== platform ||
    generation.tone !== tone || generation.audience !== audience.trim() ||
    generation.extraRequirements !== extraRequirements.trim() ||
    generation.assetIds.join("|") !== assets.map(({ id }) => id).join("|")
  ));

  function draftHeaders() {
    return { "X-Asset-Draft": draftId.current ??= crypto.randomUUID() };
  }

  async function deleteUnattached(id: string) {
    try {
      await api(`/api/assets/${id}`, { method: "DELETE", headers: draftHeaders() });
    } catch (error) {
      if (!(error instanceof ApiRequestError && ["ASSET_IN_USE", "ASSET_NOT_FOUND"].includes(error.code))) throw error;
    }
  }

  async function sendFiles(files: File[]) {
    const data = new FormData();
    files.forEach((file) => data.append("files", file));
    return api<Asset[]>("/api/assets", { method: "POST", headers: draftHeaders(), body: data });
  }

  async function upload(files: File[], replaceId?: string) {
    if (disabled || !files.length) return;
    setMessage("");
    const capacity = replaceId ? 1 : limits.assets - assets.length;
    if (files.length > capacity) {
      setMessage(replaceId ? "每次只能替换一张图片。" : "每条内容最多上传 5 张图片。");
      return;
    }
    const invalid = files.find((file) => file.size === 0 || file.size > limits.imageBytes || !imageType.test(file.name));
    if (invalid) {
      setMessage(`${invalid.name} 无法上传。请选择不超过 10 MB 的 JPG、PNG 或 WEBP 图片。`);
      return;
    }
    setUploading(true);
    try {
      const incoming = await sendFiles(files);
      const existing = new Set(assets.map(({ id }) => id));
      if (replaceId) {
        const replacement = incoming[0];
        if (!replacement || replacement.id === replaceId) return;
        if (existing.has(replacement.id)) { setMessage("这张图片已在素材中。"); return; }
        setAssets((current) => current.map((asset) => asset.id === replaceId ? replacement : asset));
        await deleteUnattached(replaceId);
      } else {
        const added = incoming.filter(({ id }) => {
          if (existing.has(id)) return false;
          existing.add(id);
          return true;
        });
        setAssets((current) => [...current, ...added]);
        if (added.length < files.length) setMessage("重复图片已合并。");
      }
    } catch (error) {
      setMessage(errorMessage(error, "上传失败，请重试。"));
    } finally {
      setUploading(false);
    }
  }

  async function remove(id: string) {
    setMessage("");
    setUploading(true);
    try {
      await deleteUnattached(id);
      setAssets((current) => current.filter((value) => value.id !== id));
    } catch (error) {
      setMessage(errorMessage(error, "移除失败，请重试。"));
    } finally {
      setUploading(false);
    }
  }

  function reorder(from: number, to: number) {
    setAssets((current) => {
      if (from === to || !current[from] || !current[to]) return current;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  async function loadExample() {
    setMessage("");
    setForm({ ...exampleInput });
    if (assets.length) return;
    setUploading(true);
    try {
      const response = await fetch("/example-coffee.webp");
      if (!response.ok) throw new Error("示例图片加载失败，已填入示例描述。");
      const blob = await response.blob();
      const [asset] = await sendFiles([new File([blob], "山野咖啡示例.webp", { type: "image/webp" })]);
      if (asset) setAssets([asset]);
    } catch (error) {
      setMessage(errorMessage(error, "示例图片加载失败。"));
    } finally {
      setUploading(false);
    }
  }

  function jumpToResults() {
    anchor.current?.focus({ preventScroll: true });
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    anchor.current?.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "start" });
  }

  async function run(path: string, body: unknown, selectedType?: VariantType, regenerating = false) {
    setWorking(true);
    setStage("preparing");
    setMessage("");
    setGenerationError("");
    const controller = new AbortController();
    abortGeneration.current = controller;
    try {
      const data = await runGeneration(path, body, setStage, controller.signal, draftHeaders());
      setGeneration(data);
      setSelected(selectedType ?? "professional");
      if (searchId && searchId !== data.id) {
        loadedSearch.current = data.id;
        window.history.replaceState(null, "", `/studio?id=${data.id}`);
      }
      if (window.matchMedia("(max-width: 820px)").matches && !selectedType) jumpToResults();
    } catch (error) {
      if (!controller.signal.aborted) {
        const report = regenerating ? setGenerationError : setMessage;
        report(errorMessage(error, "生成失败，请重试。"));
      }
    } finally {
      if (!controller.signal.aborted) setWorking(false);
    }
  }

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = generationInputSchema.safeParse(currentInput());
    if (!input.success) {
      setMessage(input.error.issues[0]?.message ?? "请检查创作素材。");
      descriptionInput.current?.focus();
      return;
    }
    void run("/api/generations", input.data);
  }

  function regenerate(type?: VariantType) {
    if (!generation || inputsChanged) return;
    void run(`/api/generations/${generation.id}/regenerate`, { variantType: type, expectedUpdatedAt: generation.updatedAt }, type, true);
  }

  async function save(variant: VariantDraft) {
    if (!generation) return;
    const data = await api<Generation>(`/api/generations/${generation.id}`, jsonRequest("PATCH", {
      variants: [variant], expectedUpdatedAt: generation.updatedAt,
    }));
    setGeneration(data);
  }

  return <>
    <header className="page-heading studio-heading">
      <div>
        <h1>内容创作工作台</h1>
        <p>把产品图与卖点，写成适合发布的营销文案。</p>
      </div>
      <div className="heading-actions">
        <button type="button" className="secondary-button example-button" onClick={() => void loadExample()} disabled={disabled}>
          <FlaskConical size={16} strokeWidth={1.7} /> 载入示例 <ArrowUpRight size={14} />
        </button>
        {generation && <JumpToResults jump={jumpToResults} />}
      </div>
    </header>
    <div className="studio-grid">
      <section className="panel form-panel" aria-labelledby="form-title">
        <div className="panel-heading"><span className="panel-icon"><PanelLeft size={19} strokeWidth={1.65} /></span><h2 id="form-title">创作素材</h2></div>
        <form className="studio-form" onSubmit={generate}>
          <AssetPicker assets={assets} disabled={disabled} uploading={uploading} upload={upload} remove={remove} reorder={reorder} />
          <div className="form-section">
            <label className="field-label" htmlFor="description">内容描述 <span className="required">*</span></label>
            <div className="textarea-wrap">
              <textarea id="description" name="description" ref={descriptionInput} value={description} disabled={disabled} maxLength={limits.description}
                onChange={(event) => update("description", event.target.value)}
                placeholder="例如：这是一款浅烘咖啡豆，带有柑橘与白桃的风味，想向手冲爱好者介绍这款豆子。" aria-required="true" />
              <span className="muted count">{description.length} / {limits.description}</span>
            </div>
          </div>
          <fieldset className="form-section" disabled={disabled}>
            <legend className="field-label">发布平台</legend>
            <div className="platform-options">
              {platformSchema.options.map((item) => {
                const Icon = platformIcons[item];
                return <label className={`option-button ${platform === item ? "chosen" : ""}`} key={item}>
                  <input className="sr-only" type="radio" name="platform" value={item} checked={platform === item} onChange={() => update("platform", item)} />
                  <Icon size={17} strokeWidth={1.7} /><span>{platformLabels[item]}</span>
                </label>;
              })}
            </div>
          </fieldset>
          <div className="form-section">
            <label className="field-label" htmlFor="audience">目标受众 <span className="optional">选填</span></label>
            <input id="audience" className="field" value={audience} disabled={disabled} maxLength={limits.audience}
              onChange={(event) => update("audience", event.target.value)} placeholder="例如：经销商、终端门店、普通消费者" />
          </div>
          <fieldset className="form-section" disabled={disabled}>
            <legend className="field-label">内容风格</legend>
            <div className="tone-options">
              {toneSchema.options.map((item) => <label className={`option-button ${tone === item ? "chosen" : ""}`} key={item}>
                <input className="sr-only" type="radio" name="tone" value={item} checked={tone === item} onChange={() => update("tone", item)} />
                <span>{toneLabels[item]}</span>
              </label>)}
            </div>
          </fieldset>
          <details className="supplemental">
            <summary className="field-label">补充要求 <span className="optional">{extraRequirements ? "已填写" : "选填"}</span><ChevronDown size={15} /></summary>
            <textarea id="extra" aria-label="补充要求" className="field extra-field" value={extraRequirements} disabled={disabled} maxLength={limits.extraRequirements}
              onChange={(event) => update("extraRequirements", event.target.value)} placeholder="例如：控制篇幅，避免使用表情符号" />
          </details>
          {message && <p className="form-error" role="alert"><CircleAlert size={17} />{message}</p>}
          {inputsChanged && <p className="input-change-note">再次生成会保存为一条新记录。</p>}
          <div className="form-actions">
            <button type="submit" className="primary-button generate-button" disabled={disabled}>
              {working ? <LoaderCircle className="spin" size={18} /> : <Sparkles size={18} strokeWidth={1.7} />}
              {working ? "正在生成" : "生成文案"}
            </button>
          </div>
        </form>
      </section>
      <Results key={generation?.id ?? "empty"} generation={generation} selected={selected} setSelected={setSelected}
        busy={working || opening} stage={stage} save={save} regenerate={regenerate} canRegenerate={!inputsChanged && !uploading} anchor={anchor}
        generationError={generationError} onEditingChange={setEditing} />
    </div>
  </>;
}
