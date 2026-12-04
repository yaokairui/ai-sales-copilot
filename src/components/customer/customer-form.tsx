"use client";

import { useState, type FormEvent } from "react";
import { api, ApiRequestError, errorMessage, jsonRequest } from "@/lib/client-api";
import { customerStatuses, type CustomerInput } from "@/lib/customer/contracts";
import { statusLabel } from "@/lib/customer/presentation";
import type { Customer } from "@/lib/server/customer/customers";
import { Dialog } from "../ui/dialog";
import { CustomerFeedback, Field } from "./shared";

export function CustomerForm({ customer, close, saved }: {
  customer?: Customer;
  close: () => void;
  saved: (customer: Customer) => void;
}) {
  const [error, setError] = useState("");
  const [similar, setSimilar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const fields = Object.fromEntries(["name", "company", "phone", "email", "notes"].map((field) => [field, form.get(field)])) as CustomerInput;
    setBusy(true);
    setError("");
    try {
      const result = customer
        ? await api<Customer>(`/api/customers/${customer.id}`, jsonRequest("PATCH", { ...fields, status: form.get("status"), expectedUpdatedAt: customer.updatedAt }))
        : await api<Customer>("/api/customers", jsonRequest("POST", { ...fields, allowSimilar: similar, requestId }));
      saved(result);
    } catch (error) {
      setSimilar(error instanceof ApiRequestError && error.code === "SIMILAR_CUSTOMER");
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) close(); }} title={customer ? "编辑客户" : "新建客户"}>
    <form className="customer-dialog-form" onSubmit={submit} onChange={() => setSimilar(false)}>
      <div className="customer-field-grid">
        <Field label="姓名"><input className="field" name="name" required maxLength={100} defaultValue={customer?.name} autoComplete="off" /></Field>
        <Field label="公司"><input className="field" name="company" maxLength={160} defaultValue={customer?.company} autoComplete="off" /></Field>
        <Field label="手机号"><input className="field" name="phone" type="tel" maxLength={40} defaultValue={customer?.phone} /></Field>
        <Field label="邮箱"><input className="field" name="email" type="email" maxLength={254} defaultValue={customer?.email} /></Field>
      </div>
      {customer && <Field label="客户状态"><select className="field" name="status" defaultValue={customer.status}>
        {customerStatuses.map((status) => <option key={status} value={status}>{statusLabel[status]}</option>)}
      </select></Field>}
      {customer?.contactRefusedAt && <p className="customer-muted">沟通记录中有拒绝联系的原话，系统会继续屏蔽联系建议。</p>}
      <Field label="备注"><textarea className="field" name="notes" rows={3} maxLength={3000} defaultValue={customer?.notes} /></Field>
      <CustomerFeedback error={error} />
      <div className="customer-actions customer-end"><button type="button" className="secondary-button" onClick={close} disabled={busy}>取消</button>
        <button className="primary-button" disabled={busy}>{busy ? "正在保存…" : similar ? "确认新建独立客户" : "保存客户"}</button></div>
    </form>
  </Dialog>;
}
