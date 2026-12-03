"use client";

import { ArrowUpRight, BookOpen, ChevronRight, History, Settings2, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { AiConfig } from "@/lib/contracts";
import { api } from "@/lib/client-api";

const pages = [
  { href: "/studio", label: "内容创作", icon: Sparkles },
  { href: "/history", label: "历史记录", icon: History },
  { href: "/settings", label: "模型设置", icon: Settings2 },
];

export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 38 38" fill="none" width="22" height="22">
        <path d="M4 29 17 8l4 6L10.5 31M16 30 26.5 13 34 26" stroke="currentColor" strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M22 29h10" stroke="currentColor" strokeWidth="3.1" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export function ModeBadge({ mode }: { mode?: AiConfig["mode"] }) {
  if (!mode) return null;
  return <span className={`mode-badge mode-${mode}`}><span />
    {mode === "live" ? "真实 API" : mode === "mock" ? "Mock 演示模式" : "API 未配置"}</span>;
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [mode, setMode] = useState<AiConfig["mode"]>();
  const active = pages.find((page) => pathname.startsWith(page.href)) ?? pages[0];

  useEffect(() => {
    const controller = new AbortController();
    api<AiConfig>("/api/health/ai", { signal: controller.signal }).then((data) => setMode(data.mode)).catch(() => undefined);
    return () => controller.abort();
  }, []);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <aside className="sidebar">
        <Link href="/studio" className="brand"><BrandMark /><span>AI Sales Copilot<small>销售工作台</small></span></Link>
        <nav aria-label="主导航" className="app-nav">
          {pages.map(({ href, icon: Icon, label }) => (
            <Link key={href} href={href} className={active.href === href ? "nav-link active" : "nav-link"}
              aria-current={active.href === href ? "page" : undefined}><Icon size={18} strokeWidth={1.7} />{label}</Link>
          ))}
        </nav>
        <Link className="sidebar-footer" href="/settings">
          <BookOpen size={16} strokeWidth={1.65} /> 模型配置指南 <ArrowUpRight size={14} />
        </Link>
      </aside>
      <div className="app-mode"><ModeBadge mode={mode} /></div>
      <div className="app-main">
        <header className="topbar">
          <div className="breadcrumb"><span>工作台</span><ChevronRight size={13} /><span>{active.label}</span></div>
        </header>
        <main id="main-content" className="main-wrap">{children}</main>
      </div>
    </div>
  );
}
