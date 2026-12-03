"use client";

import { ArrowLeft, ArrowRight, ImagePlus, Info, MoreHorizontal, Replace, Trash2, UploadCloud } from "lucide-react";
import Image from "next/image";
import { DropdownMenu } from "radix-ui";
import { useRef, useState, type DragEvent } from "react";
import { assetUrl } from "@/lib/client-api";
import { limits, type Asset } from "@/lib/contracts";
import { Dialog } from "@/components/ui/dialog";

export const supportedImages = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

export function AssetPicker({ assets, disabled, uploading, upload, remove, reorder }: {
  assets: Asset[];
  disabled: boolean;
  uploading: boolean;
  upload: (files: File[], replaceId?: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  reorder: (from: number, to: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const replacement = useRef<string>(undefined);
  const [draggingFile, setDraggingFile] = useState(false);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [preview, setPreview] = useState<Asset | null>(null);

  function choose(replaceId?: string) {
    replacement.current = replaceId;
    if (input.current) {
      input.current.multiple = !replaceId;
      input.current.click();
    }
  }

  function dropFiles(event: DragEvent) {
    event.preventDefault();
    setDraggingFile(false);
    if (!disabled && event.dataTransfer.files.length) void upload(Array.from(event.dataTransfer.files));
  }

  return (
    <section className="form-section asset-section" aria-labelledby="assets-label">
      <div className="field-label"><span id="assets-label">产品图片</span><span className="muted count">{assets.length} / {limits.assets}</span></div>
      <input ref={input} type="file" accept={supportedImages} multiple hidden aria-label="选择产品图片"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          const replaceId = replacement.current;
          replacement.current = undefined;
          event.currentTarget.value = "";
          if (files.length) void upload(files, replaceId);
        }} />
      {assets.length > 0 && <div className="asset-grid">
        {assets.map((asset, index) => (
          <div key={asset.id} className={`asset-tile ${draggingIndex === index ? "asset-dragging" : ""}`}
            draggable={!disabled}
            onDragStart={(event) => {
              setDraggingIndex(index);
              event.dataTransfer.setData("text/plain", asset.id);
              event.dataTransfer.effectAllowed = "move";
            }}
            onDragEnd={() => setDraggingIndex(null)}
            onDragOver={(event) => { if (draggingIndex !== null) event.preventDefault(); }}
            onDrop={(event) => {
              event.preventDefault();
              if (draggingIndex !== null && !disabled) reorder(draggingIndex, index);
              setDraggingIndex(null);
            }}>
            <button type="button" className="asset-preview" aria-label={`预览 ${asset.originalName}`} onClick={() => setPreview(asset)}>
              <Image src={assetUrl(asset.id)} alt={asset.originalName} fill sizes="120px" draggable={false} unoptimized />
            </button>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger className="asset-menu-trigger" type="button" disabled={disabled}
                aria-label={`图片操作 ${asset.originalName}`}><MoreHorizontal size={16} /></DropdownMenu.Trigger>
              <DropdownMenu.Portal><DropdownMenu.Content className="dropdown" sideOffset={5} align="end">
                <DropdownMenu.Item onSelect={(event) => { event.preventDefault(); choose(asset.id); }}><Replace size={15} /> 替换图片</DropdownMenu.Item>
                <DropdownMenu.Item disabled={index === 0} onSelect={() => reorder(index, index - 1)}><ArrowLeft size={15} /> 向前移动</DropdownMenu.Item>
                <DropdownMenu.Item disabled={index === assets.length - 1} onSelect={() => reorder(index, index + 1)}><ArrowRight size={15} /> 向后移动</DropdownMenu.Item>
                <DropdownMenu.Separator className="dropdown-divider" />
                <DropdownMenu.Item className="danger-text" onSelect={() => void remove(asset.id)}><Trash2 size={15} /> 移除图片</DropdownMenu.Item>
              </DropdownMenu.Content></DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        ))}
        {assets.length < limits.assets && <button type="button" className="asset-add" onClick={() => choose()} disabled={disabled} onDrop={dropFiles}
          onDragOver={(event) => event.preventDefault()} aria-label="添加图片">
          <ImagePlus size={23} strokeWidth={1.55} /><span>{uploading ? "上传中" : "添加图片"}</span>
        </button>}
      </div>}
      {assets.length === 0 && <button type="button" className={`upload-area ${draggingFile ? "is-over" : ""}`}
        disabled={disabled} onClick={() => choose()} aria-label="上传产品图片"
        onDragOver={(event) => { event.preventDefault(); setDraggingFile(true); }}
        onDragLeave={() => setDraggingFile(false)} onDrop={dropFiles}>
        <span className="upload-icon"><UploadCloud size={22} strokeWidth={1.6} /></span>
        <span>{uploading ? <strong>正在优化并上传图片…</strong> : <strong>
          <span className="upload-desktop">点击上传或拖拽图片</span><span className="upload-mobile">选择图片</span>
        </strong>}<small>JPG、PNG、WEBP · 单张最大 10 MB</small></span>
      </button>}
      <p className="asset-privacy"><Info size={13} /><span>生成时，图片可能会发送给所配置的 AI 服务商进行分析。</span></p>
      <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open) setPreview(null); }} title={preview?.originalName ?? "图片预览"} className="preview-dialog">
        {preview && <Image className="preview-image" src={assetUrl(preview.id)} alt={preview.originalName}
          width={preview.width} height={preview.height} unoptimized />}
      </Dialog>
    </section>
  );
}
