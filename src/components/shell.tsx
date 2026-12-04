"use client";

import { ArrowUpRight, BookOpen, ChevronRight, Clock3, FileUp, History, House, Inbox, ListTodo, Settings2, Sparkles, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { AiConfig } from "@/lib/contracts";
import { api } from "@/lib/client-api";

const contentPages = [
  { href: "/studio", label: "内容创作", icon: Sparkles },
  { href: "/history", label: "历史记录", icon: History },
  { href: "/settings", label: "模型设置", icon: Settings2 },
];
const followUpPages = [
  { href: "/", label: "跟进首页", icon: House },
  { href: "/inbox", label: "聊天收件箱", icon: Inbox },
  { href: "/follow-ups", label: "跟进任务", icon: ListTodo },
];
const customerPages = [
  { href: "/customers", label: "客户管理", icon: Users },
  { href: "/dormant", label: "沉睡客户", icon: Clock3 },
  { href: "/imports", label: "数据导入", icon: FileUp },
];
const pageGroups = [followUpPages, customerPages, contentPages];
type NavPage = (typeof pageGroups)[number][number];

function NavLink({ page, active }: { page: NavPage; active: boolean }) {
  const { href, label, icon: Icon } = page;
  return <Link href={href} className={active ? "nav-link active" : "nav-link"}
    aria-current={active ? "page" : undefined}><Icon size={18} strokeWidth={1.7} />{label}</Link>;
}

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

export function ModeBadge({ mode, demo = false }: { mode?: AiConfig["mode"]; demo?: boolean }) {
  if (!mode) return null;
  return <span className={`mode-badge mode-${mode}`}><span />
    {demo ? "公开演示 · Mock" : mode === "live" ? "真实 API" : mode === "mock" ? "Mock 演示模式" : "API 未配置"}</span>;
}

export function Shell({ children, demo = false }: { children: ReactNode; demo?: boolean }) {
  const pathname = usePathname();
  const [mode, setMode] = useState<AiConfig["mode"]>();
  const active = pageGroups.flat().find(({ href }) => pathname === href || href !== "/" && pathname.startsWith(href + "/"))
    ?? followUpPages[0];
  const section = pageGroups.find((group) => group.some(({ href }) => href === active.href)) ?? followUpPages;
  const subnav = [section, ...pageGroups.filter((group) => section !== group)].flatMap((group) => group.slice(1));

  useEffect(() => {
    const controller = new AbortController();
    api<AiConfig>("/api/health/ai", { signal: controller.signal }).then((data) => setMode(data.mode)).catch(() => undefined);
    return () => controller.abort();
  }, []);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <aside className="sidebar">
        <Link href="/" className="brand"><BrandMark /><span>AI Sales Copilot<small>销售工作台</small></span></Link>
        <nav aria-label="主导航" className="app-nav">
          {pageGroups.map((group) => <div className="nav-group" key={group[0].href}>
            {group.map((page) => <NavLink key={page.href} page={page} active={page.href === active.href} />)}
          </div>)}
        </nav>
        <nav aria-label="主导航" className="mobile-nav">
          <div className="nav-group">
            {pageGroups.map(([page]) => <NavLink key={page.href} page={page} active={page.href === section[0].href} />)}
          </div>
          <div key={section[0].href} className="nav-group mobile-subnav">
            {subnav.map((page) => <NavLink key={page.href} page={page} active={page.href === active.href} />)}
          </div>
        </nav>
        <Link className="sidebar-footer" href="/settings">
          <BookOpen size={16} strokeWidth={1.65} /> 模型配置指南 <ArrowUpRight size={14} />
        </Link>
      </aside>
      <div className="app-mode"><ModeBadge mode={demo ? "mock" : mode} demo={demo} /></div>
      <div className="app-main">
        <header className="topbar">
          <div className="breadcrumb"><span>工作台</span><ChevronRight size={13} /><span>{active.label}</span></div>
        </header>
        <main id="main-content" className="main-wrap">{children}</main>
      </div>
    </div>
  );
}
