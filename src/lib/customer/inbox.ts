import { z } from "zod";
import { idSchema } from "../contracts";

export const inboxSources = ["wechat", "wecom"] as const;
export type InboxSource = typeof inboxSources[number];
export type InboxLine = { sender: string; occurredAt: string; body: string };
export const inboxFileLimit = 512 * 1024;
export const inboxChatName = z.string().trim().max(100).optional();
export const inboxSourceLabels = { wechat: "个人微信", wecom: "企业微信" } as const;
export const inboxChatSource = (source: InboxSource) => `selected-${source}`;

const target = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("link"), customerId: idSchema }),
  z.strictObject({ action: z.literal("create"), name: z.string().trim().min(1, "请填写客户名称。").max(100) }),
]);
export const inboxUpload = z.strictObject({
  source: z.enum(inboxSources),
  name: inboxChatName,
  transcript: z.string().min(1, "请粘贴要分析的聊天。").max(32_000),
});
export const inboxConfirm = z.strictObject({
  consent: z.literal(true, "请先确认本次分析的数据范围。"),
  entries: z.array(z.strictObject({
    id: idSchema,
    salesSender: z.string().max(200).nullable(),
    target,
    excluded: z.array(z.number().int().min(0).max(999)).max(999).default([]),
  })).min(1, "请选择要分析的记录。").max(25),
});

export function explicitRoles(senders: string[]) {
  const own = senders.find((value) => /^(我|本人|我方|销售|sales)$/iu.test(value));
  const customer = senders.find((value) => /^(客户|对方|customer)$/iu.test(value));
  return { sales: own ?? (customer ? senders.find((sender) => sender !== customer) ?? null : undefined), customer };
}
