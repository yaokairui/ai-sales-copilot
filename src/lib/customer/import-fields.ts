import type { ImportKind, ImportOptions } from "./contracts";

export const importLabels = {
  name: "客户名称", company: "公司", phone: "手机号", email: "邮箱", notes: "备注",
  externalId: "外部客户 ID", customerIdentifier: "客户标识", customerName: "客户名称",
  sender: "发送方", messageType: "消息类型", body: "消息正文", occurredAt: "消息时间",
};

const aliases = {
  customers: {
    name: ["客户名称", "姓名", "客户姓名", "name", "customer name"],
    company: ["公司", "公司名称", "企业名称", "company", "organization"],
    phone: ["手机号", "手机", "电话", "联系方式", "phone", "mobile"],
    email: ["邮箱", "电子邮件", "email"],
    notes: ["备注", "notes", "note"],
    externalId: ["外部客户id", "客户id", "external id", "customer id", "external customer id", "id"],
  },
  messages: {
    customerIdentifier: ["客户标识", "客户id", "外部客户id", "手机号", "customer id", "customer identifier", "phone"],
    customerName: ["客户名称", "客户姓名", "姓名", "customer name", "name"],
    sender: ["发送方", "发送者", "sender", "direction"],
    messageType: ["消息类型", "类型", "message type", "type"],
    body: ["消息正文", "消息内容", "内容", "正文", "message", "body", "text", "content"],
    occurredAt: ["消息时间", "时间", "发送时间", "timestamp", "time", "date", "occurred at"],
    externalId: ["外部消息id", "消息id", "external id", "message id", "external message id"],
  },
};

function key(value: string) {
  return value.toLowerCase().replace(/[\s_-]+/g, "");
}

export function suggestMapping(kind: ImportKind, headers: string[]): ImportOptions["mapping"] {
  return Object.fromEntries(Object.entries(aliases[kind]).flatMap(([field, options]) => {
    const index = headers.findIndex((header) => options.some((option) => key(option) === key(header)));
    return index < 0 ? [] : [[field, index]];
  }));
}
