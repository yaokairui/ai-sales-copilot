import { z } from "zod";
import { idSchema } from "../contracts";

export const customerStatuses = ["active", "paused", "closed", "do_not_contact", "archived"] as const;
export const levels = ["high", "medium", "low", "unknown"] as const;
export const communicationKinds = ["customer", "sales", "phone", "visit", "other"] as const;
export const taskStatuses = ["proposed", "pending", "completed", "ignored"] as const;
export const priorities = ["high", "medium", "low"] as const;
export const importTypes = ["customers", "messages"] as const;
export const isoTime = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
export const businessDate = z.iso.date();
export const sourceName = z.string().trim().min(1).max(64).regex(/^[\p{L}\p{N}_. -]+$/u);
const optionalText = (max: number) => z.string().trim().max(max);

const customerFields = z.strictObject({
  name: z.string().trim().min(1, "请输入客户姓名。").max(100),
  company: optionalText(160),
  phone: optionalText(40).refine((value) => !value || /^\+?[\d\s().-]+$/.test(value) && value.replace(/\D/g, "").length >= 5, "手机号格式无效。"),
  email: optionalText(254).refine((value) => !value || z.email().safeParse(value).success, "邮箱格式无效。"),
  notes: optionalText(3000),
});
export const customerInput = customerFields.extend({
  company: customerFields.shape.company.default(""),
  phone: customerFields.shape.phone.default(""),
  email: customerFields.shape.email.default(""),
  notes: customerFields.shape.notes.default(""),
});
export const customerCreate = customerInput.extend({ allowSimilar: z.boolean().default(false), requestId: idSchema.optional() });
export const customerPatch = customerFields.partial().extend({
  status: z.enum(customerStatuses).optional(),
  expectedUpdatedAt: isoTime,
});
export const listFilter = z.strictObject({
  search: z.string().trim().max(160).default(""),
  status: z.enum([...customerStatuses, "all"]).default("all"),
  intent: z.enum([...levels, "all"]).default("all"),
});
export const communicationInput = z.strictObject({
  kind: z.enum(communicationKinds),
  body: z.string().trim().min(1, "请输入沟通内容。").max(5000),
  occurredAt: isoTime,
  meaningful: z.boolean().default(true),
  requestId: idSchema.optional(),
});
export const timelineFilter = z.strictObject({
  before: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\|[\da-f-]{36}$/i).optional(),
});
export const dormantFilter = z.strictObject({
  days: z.coerce.number().int().min(1).max(3650).optional(),
  intent: z.enum([...levels, "all"]).default("all"),
});
export const analyzeInput = z.strictObject({
  consent: z.literal(true, "请先确认模型服务商的数据处理说明。"),
  purpose: z.enum(["follow_up", "wake_up"]).default("follow_up"),
});
export const taskListFilter = z.strictObject({
  bucket: z.enum(["proposed", "today", "upcoming", "overdue", "completed", "ignored"]).optional(),
  customerId: idSchema.optional(),
});
export const taskCreate = z.strictObject({ customerId: idSchema, insightId: idSchema });
export const taskPatch = z.strictObject({
  action: z.enum(["confirm", "edit", "complete", "postpone", "ignore"]),
  dueDate: businessDate.optional(),
  suggestedMessage: z.string().trim().max(3000).optional(),
  expectedUpdatedAt: isoTime,
});
export const importUpload = z.strictObject({ kind: z.enum(importTypes), source: sourceName.default("file") });
export const mappingFields = {
  customers: ["name", "company", "phone", "email", "notes", "externalId"],
  messages: ["customerIdentifier", "customerName", "sender", "messageType", "body", "occurredAt", "externalId"],
} as const;
export const mapping = z.partialRecord(
  z.enum([...mappingFields.customers, ...mappingFields.messages]),
  z.number().int().min(0).max(63),
);
const rowChoice = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("skip") }),
  z.strictObject({ action: z.literal("keep") }),
  z.strictObject({ action: z.literal("link"), customerId: idSchema }),
  z.strictObject({ action: z.literal("create"), name: z.string().trim().min(1).max(100) }),
]);
export const importOptions = z.strictObject({
  mapping,
  choices: z.record(z.string().regex(/^[1-9]\d{0,7}$/), rowChoice).default({}),
});
export const importCommit = importOptions.extend({
  confirm: z.literal(true, "请确认导入预览。"),
  previewToken: z.string().regex(/^[a-f0-9]{64}$/),
});

export type CustomerStatus = typeof customerStatuses[number];
export type Level = typeof levels[number];
export type CommunicationKind = typeof communicationKinds[number];
export type TaskStatus = typeof taskStatuses[number];
export type Priority = typeof priorities[number];
export type ImportKind = typeof importTypes[number];
export type CustomerInput = z.infer<typeof customerInput>;
export type ImportOptions = z.infer<typeof importOptions>;
