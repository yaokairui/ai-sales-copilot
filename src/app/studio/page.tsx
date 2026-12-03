import type { Metadata } from "next";
import { Suspense } from "react";
import { Studio } from "@/components/studio/studio";

export const metadata: Metadata = { title: "内容创作" };

export default function StudioPage() {
  return <Suspense fallback={<div className="page-loading" role="status">正在打开创作台…</div>}><Studio /></Suspense>;
}
