import { shanghaiTime } from "./time";

export const statusLabel = {
  active: "跟进中", paused: "已暂停", closed: "已关闭", do_not_contact: "请勿联系", archived: "已归档",
};
export const levelLabel = { high: "高", medium: "中", low: "低", unknown: "未知" };
export const valueLabel = { actual: "实际价值", potential: "潜在价值", insufficient_data: "数据不足" };
export const kindLabel = { customer: "客户", sales: "销售", phone: "电话沟通", visit: "客户拜访", other: "其他沟通" };
export const stageLabel = { unknown: "未知", exploring: "初步了解", evaluating: "评估中", planning: "采购规划", declined: "已拒绝", paused: "暂缓采购" };
const sourceLabels: Record<string, string> = {
  manual: "手动录入", file: "文件导入", demo: "虚构演示", "selected-wechat": "个人微信选取", "selected-wecom": "企业微信选取",
};
export const sourceLabel = (source: string) => sourceLabels[source] ?? source;
export const displayTime = (value: string | null | undefined) => value ? shanghaiTime(value).replace("T", " ") : "—";
