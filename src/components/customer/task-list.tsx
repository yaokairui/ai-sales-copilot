"use client";

import { CalendarDays, Check, ChevronRight, ListTodo, Pencil } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api, errorMessage, jsonRequest } from "@/lib/client-api";
import { levelLabel } from "@/lib/customer/presentation";
import { addBusinessDays, shanghaiDate } from "@/lib/customer/time";
import type { listTasks, updateTask } from "@/lib/server/customer/tasks";
import { Dialog } from "../ui/dialog";
import { CustomerFeedback, EmptyState, Field, LevelPill, ResourceState, useCustomerData, WorkspaceHeading } from "./shared";

type TaskRow = ReturnType<typeof listTasks>[number];
type Action = "confirm" | "edit" | "complete" | "postpone" | "ignore";
type EditAction = Extract<Action, "confirm" | "edit" | "postpone">;
const labels: Record<Action, string> = {
  confirm: "确认加入待办", edit: "编辑任务", complete: "完成任务", postpone: "延期任务", ignore: "忽略建议",
};
const tabs = [
  ["proposed", "AI 待确认"], ["today", "今日待跟进"], ["upcoming", "即将到期"],
  ["overdue", "已逾期"], ["completed", "已完成"], ["ignored", "已忽略"],
] as const;
const statuses = { proposed: "AI 待确认", pending: "待跟进", completed: "已完成", ignored: "已忽略" };

export function TaskCards({ rows, readOnly, changed, showCustomer = true }: {
  rows: TaskRow[]; readOnly: boolean; changed: () => void; showCustomer?: boolean;
}) {
  const [edit, setEdit] = useState<{ row: TaskRow; action: EditAction }>();
  const [busy, setBusy] = useState<string>();
  const [feedback, setFeedback] = useState<{ error?: string; notice?: string; row?: string }>({});
  const [dialogError, setDialogError] = useState("");

  async function update(row: TaskRow, action: Action, values?: { dueDate: string; suggestedMessage?: string }) {
    setBusy(row.task.id);
    setFeedback({});
    setDialogError("");
    try {
      await api<ReturnType<typeof updateTask>>(`/api/follow-up-tasks/${row.task.id}`, jsonRequest("PATCH", {
        action, expectedUpdatedAt: row.task.updatedAt, ...values,
      }));
      setEdit(undefined);
      setFeedback({ notice: `${labels[action]}成功。` });
      changed();
    } catch (error) {
      const message = errorMessage(error);
      if (values) setDialogError(message);
      else setFeedback({ error: message, row: row.task.id });
    } finally {
      setBusy(undefined);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edit || busy) return;
    const form = new FormData(event.currentTarget);
    void update(edit.row, edit.action, {
      dueDate: String(form.get("dueDate")),
      ...(edit.action !== "postpone" && { suggestedMessage: String(form.get("suggestedMessage")) }),
    });
  }

  const open = (row: TaskRow, action: EditAction) => {
    setDialogError("");
    setEdit({ row, action });
  };
  return <>
    <CustomerFeedback notice={feedback.notice} />
    {!rows.length && <div className="panel"><EmptyState title="这里还没有跟进任务" action={showCustomer ? { href: "/customers", label: "查看客户" } : undefined} /></div>}
    <ul className="customer-task-list">
      {rows.map((row) => {
        const { task } = row;
        const proposed = task.status === "proposed";
        const pending = task.status === "pending";
        return <li className="panel customer-task" key={task.id}>
          <div className="customer-task-top">
            <span className="panel-icon"><ListTodo size={17} /></span>
            <div><h3>{task.title}</h3>{showCustomer && <Link className="customer-inline-link" href={`/customers/${task.customerId}`}>{row.customerName}
              {row.customerCompany && ` · ${row.customerCompany}`} <ChevronRight size={13} /></Link>}</div>
            <span className="customer-soft-label">{statuses[task.status]}</span>
          </div>
          <div className="customer-task-meta">
            <span><CalendarDays size={15} />{task.dueDate}</span>
            <span aria-label={`${levelLabel[task.priority]}优先级`}><LevelPill level={task.priority} />优先级</span>
            <span>{row.purpose === "wake_up" ? "AI 唤醒分析" : "AI 客户分析"}{row.provider === "mock" && " · Mock"}</span>
          </div>
          {task.reason && <p className="customer-task-reason">{task.reason}</p>}
          {task.suggestedMessage && <details className="customer-disclosure"><summary>推荐话术</summary><p>{task.suggestedMessage}</p></details>}
          {row.contactBlocked && (proposed || pending) && <p className="customer-muted">客户已限制联系。</p>}
          {!readOnly && (proposed || pending) && <div className="customer-actions">
            {proposed && !row.contactBlocked && <button className="primary-button" disabled={Boolean(busy)} onClick={() => open(row, "confirm")}><Check size={15} />确认加入待办</button>}
            {pending && <button className="primary-button" disabled={Boolean(busy)} onClick={() => void update(row, "complete")}><Check size={15} />完成任务</button>}
            {!row.contactBlocked && <button className="secondary-button" disabled={Boolean(busy)} onClick={() => open(row, "edit")}><Pencil size={14} />编辑任务</button>}
            {pending && <button className="secondary-button" disabled={Boolean(busy)} onClick={() => open(row, "postpone")}>延期任务</button>}
            <button className="quiet-button" disabled={Boolean(busy)} onClick={() => void update(row, "ignore")}>忽略建议</button>
          </div>}
          {feedback.row === task.id && <CustomerFeedback error={feedback.error} />}
        </li>;
      })}
    </ul>
    {edit && <Dialog open onOpenChange={(visible) => { if (!visible && !busy) setEdit(undefined); }} title={labels[edit.action]}>
      <form className="customer-dialog-form" onSubmit={submit}>
        <Field label="跟进日期"><input className="field" type="date" name="dueDate" required
          min={edit.action === "postpone" ? [addBusinessDays(edit.row.task.dueDate, 1), shanghaiDate()].sort().at(-1) : undefined}
          defaultValue={edit.action === "postpone" ? [addBusinessDays(edit.row.task.dueDate, 1), shanghaiDate()].sort().at(-1) : edit.row.task.dueDate} /></Field>
        {edit.action !== "postpone" && <Field label="推荐话术"><textarea className="field" name="suggestedMessage" rows={5} maxLength={3000} defaultValue={edit.row.task.suggestedMessage} /></Field>}
        <CustomerFeedback error={dialogError} />
        <div className="customer-actions customer-end">
          <button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => setEdit(undefined)}>取消</button>
          <button className="primary-button" disabled={Boolean(busy)}>{busy ? "正在保存…" : edit.action === "edit" ? "保存修改" : labels[edit.action]}</button>
        </div>
      </form>
    </Dialog>}
  </>;
}

export function FollowUpPage({ readOnly }: { readOnly: boolean }) {
  const [bucket, setBucket] = useState<typeof tabs[number][0]>("proposed");
  const tasks = useCustomerData<TaskRow[]>(`/api/follow-up-tasks?bucket=${bucket}`);
  return <div className="customer-workspace customer-stack customer-followups-workspace">
    <WorkspaceHeading title="跟进任务" />
    <div className="customer-segments" aria-label="任务状态">
      {tabs.map(([value, label]) => <button key={value} type="button" aria-pressed={bucket === value} onClick={() => setBucket(value)}>{label}</button>)}
    </div>
    <ResourceState {...tasks} />
    {tasks.data && <TaskCards rows={tasks.data} readOnly={readOnly} changed={tasks.reload} />}
  </div>;
}
