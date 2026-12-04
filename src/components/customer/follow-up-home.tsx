"use client";

import { ArrowRight, CalendarCheck, ChevronRight, Inbox, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { shanghaiDate } from "@/lib/customer/time";
import type { listTasks } from "@/lib/server/customer/tasks";
import { Avatar, ResourceState, useCustomerData, WorkspaceHeading } from "./shared";
import styles from "./follow-up-home.module.css";

type TaskRow = ReturnType<typeof listTasks>[number];
const priorityRank = { high: 0, medium: 1, low: 2 };
const previewCount = 5;

function TodayList({ rows, today, kind }: {
  rows: TaskRow[]; today: string; kind: "due" | "proposed";
}) {
  const [expanded, setExpanded] = useState(false);
  const proposed = kind === "proposed";
  const Icon = proposed ? Sparkles : CalendarCheck;
  const headingId = `home-${kind}`;
  const listId = `${headingId}-list`;

  return <section className={`panel ${styles.section}`} aria-labelledby={headingId}>
    <div className="panel-heading">
      <span className="panel-icon"><Icon size={17} aria-hidden="true" /></span>
      <h2 id={headingId}>{proposed ? "待确认的跟进建议" : "今日待跟进"}</h2>
      <span className={styles.count}>{rows.length}</span>
    </div>
    {rows.length === 0 ? <p className={styles.empty}>{proposed ? "还没有待确认的建议" : "今天没有到期的跟进任务"}</p>
      : <ul id={listId} className={styles.list}>
        {(expanded ? rows : rows.slice(0, previewCount)).map(({ task, customerName, customerCompany, provider }) => {
          const overdue = !proposed && task.dueDate < today;
          return <li key={task.id}>
            <Link href={`/customers/${task.customerId}?insight=${task.insightId}#analysis`} className={styles.row}>
              <Avatar name={customerName} />
              <div className={styles.customer}>
                <div className={styles.customerLabel}>
                  <strong>{customerName}</strong>
                  {customerCompany && <small>{customerCompany}</small>}
                  {provider === "mock" && <small className={styles.mock}>Mock</small>}
                </div>
                <p>{task.reason || task.title}</p>
              </div>
              <div className={styles.when}>
                <time dateTime={task.dueDate}>{task.dueDate === today ? "今天" : task.dueDate}</time>
                {overdue && <span className={styles.overdue}>已逾期</span>}
                {proposed && task.priority === "high" && <span className={styles.priority}>高优先级</span>}
              </div>
              <ChevronRight className={styles.chevron} size={16} aria-hidden="true" />
            </Link>
          </li>;
        })}
      </ul>}
    {rows.length > previewCount && <div className={styles.footer}>
      <button type="button" className="quiet-button" aria-expanded={expanded} aria-controls={listId}
        onClick={() => setExpanded(!expanded)}>{expanded ? "收起" : `再看 ${rows.length - previewCount} 条`}</button>
    </div>}
  </section>;
}

export function FollowUpHome({ readOnly }: { readOnly: boolean }) {
  const resource = useCustomerData<TaskRow[]>("/api/follow-up-tasks");
  const { reload } = resource;

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") reload(); };
    const timer = window.setInterval(refresh, 10_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [reload]);

  const today = shanghaiDate();
  const rows = resource.data?.filter((row) => !row.contactBlocked) ?? [];
  const byDate = (first: TaskRow, second: TaskRow) => first.task.dueDate.localeCompare(second.task.dueDate);
  const byPriority = (first: TaskRow, second: TaskRow) => priorityRank[first.task.priority] - priorityRank[second.task.priority];
  const due = rows.filter(({ task }) => task.status === "pending" && task.dueDate <= today)
    .sort((a, b) => byDate(a, b) || byPriority(a, b));
  const proposed = rows.filter(({ task }) => task.status === "proposed")
    .sort((a, b) => Number(a.task.dueDate > today) - Number(b.task.dueDate > today) || byPriority(a, b) || byDate(a, b));

  return <div className={`customer-workspace customer-stack ${styles.workspace}`}>
    <WorkspaceHeading title="跟进首页">
      <Link className="secondary-button" href="/follow-ups">全部任务<ArrowRight size={15} aria-hidden="true" /></Link>
      {!readOnly && <Link className="primary-button" href="/inbox"><Inbox size={16} aria-hidden="true" />导入聊天</Link>}
    </WorkspaceHeading>
    <ResourceState {...resource} />
    {resource.data && <div className={styles.grid}>
      <TodayList rows={due} today={today} kind="due" />
      <TodayList rows={proposed} today={today} kind="proposed" />
    </div>}
  </div>;
}
