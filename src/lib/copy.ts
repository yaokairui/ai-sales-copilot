import type { VariantDraft } from "./contracts";

export function formatCopy(variant: VariantDraft) {
  const tags = variant.hashtags.map((tag) => `#${tag.replace(/^#+/, "")}`).join(" ");
  return [variant.title, variant.body, variant.callToAction, tags].filter(Boolean).join("\n\n");
}

export function formatDate(date: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).format(new Date(date));
}
