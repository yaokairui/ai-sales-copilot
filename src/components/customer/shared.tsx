"use client";

import Link from "next/link";
import { ArrowRight, CircleAlert, LoaderCircle, Users } from "lucide-react";
import { useEffect, useReducer, useState, type ReactNode } from "react";
import { api, errorMessage } from "@/lib/client-api";
import { levelLabel, statusLabel } from "@/lib/customer/presentation";
import type { CustomerStatus, Level } from "@/lib/customer/contracts";

export function useCustomerData<T>(path: string) {
  const [version, reload] = useReducer((current: number) => current + 1, 0);
  const [result, setResult] = useState<{ path: string; version: number; data?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal }).then((data) => {
      setResult({ path, version, data });
    }).catch((error) => {
      if (!controller.signal.aborted) setResult({ path, version, error: errorMessage(error) });
    });
    return () => controller.abort();
  }, [path, version]);
  const current = result?.path === path ? result : undefined;
  return { data: current?.data, error: current?.version === version ? current.error : undefined,
    loading: (!current || current.version !== version) && !current?.data, reload };
}

export function WorkspaceHeading({ title, children }: { title: string; children?: ReactNode }) {
  return <header className="page-heading customer-heading"><h1>{title}</h1><div className="customer-actions">{children}</div></header>;
}

export function StatusPill({ status }: { status: CustomerStatus }) {
  return <span className={`customer-pill customer-status-${status}`}><i aria-hidden="true" />{statusLabel[status]}</span>;
}

export function LevelPill({ level }: { level: Level }) {
  return <span className={`customer-pill customer-level-${level}`}><i aria-hidden="true" />{levelLabel[level]}</span>;
}

export function Avatar({ name, size = "" }: { name: string; size?: string }) {
  const initial = Array.from(name.trim())[0] || "客";
  return <span aria-hidden="true" className={`customer-avatar ${size}`} data-shade={initial.codePointAt(0)! % 4}>{initial.toUpperCase()}</span>;
}

export function CustomerFeedback({ error, notice }: { error?: string; notice?: string }) {
  if (error) return <div className="customer-feedback customer-error" role="alert"><CircleAlert size={17} />{error}</div>;
  if (notice) return <div className="customer-feedback" role="status">{notice}</div>;
  return null;
}

export function ResourceState({ loading, error, reload }: { loading?: boolean; error?: string; reload?: () => void }) {
  if (loading) return <div className="customer-state panel" role="status"><LoaderCircle size={21} className="customer-spinner" />正在加载…</div>;
  if (error) return <div className="customer-state panel"><CustomerFeedback error={error} />
    {reload && <button type="button" className="secondary-button" onClick={reload}>重试</button>}</div>;
  return null;
}

export function EmptyState({ title, action, children }: { title: string; action?: { href: string; label: string }; children?: ReactNode }) {
  return <div className="customer-state"><span className="customer-empty-icon"><Users size={20} strokeWidth={1.65} /></span>
    <strong>{title}</strong>{children}
    {action && <Link className="quiet-button" href={action.href}>{action.label}<ArrowRight size={15} /></Link>}
  </div>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="form-section customer-field"><span className="field-label">{label}</span>{children}</label>;
}
