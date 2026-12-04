import { parse as csv } from "csv-parse/sync";
import { parseCommunicationTime } from "../../customer/time";
import { AppError } from "../../errors";
import { cleanImportCell, maxImportBytes, maxImportRows } from "./import-parser";

type RawRow = { sender: string; time: string; body: string };
type InboxTranscript = {
  name: string | null;
  rows: { sender: string; occurredAt: string; body: string }[];
  skippedCount: number;
};

const timestamp = String.raw`\d{4}(?:[-/]\d{1,2}[-/]\d{1,2}|年\d{1,2}月\d{1,2}日)[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?`;
const lineHeader = new RegExp(`^(${timestamp})[ \t]+([^:：]+)[:：][ \t]*(.*)$`, "u");
const timedValue = new RegExp(`^${timestamp}$`, "u");
const csvHeaders = ["时间", "发送人", "内容"];
const mediaMarker = /^(?:\[(?:图片|表情包|动画表情|语音|音频|视频|视频号|链接|小程序|文件|聊天记录|合并转发|转账|红包|撤回|系统消息)\]|【(?:图片|语音|视频|文件|聊天记录)】)(?:\s|$)/u;

function malformed(message = "未识别到完整的聊天格式。请使用带消息时间和发言人的微信流 Markdown、微信原始 TXT，或按示例整理文字。") {
  return new AppError(422, "INBOX_TRANSCRIPT_INVALID", message);
}

function checkCount(count: number) {
  if (count > maxImportRows) throw new AppError(422, "INBOX_TOO_MANY_MESSAGES", `一份聊天最多 ${maxImportRows} 条消息，请分段添加。`);
}

function parseCsv(source: string): RawRow[] {
  let records: string[][];
  try {
    records = csv(source, { trim: true, skip_empty_lines: true, max_record_size: 24 * 1024, to: maxImportRows + 2 }) as string[][];
  } catch {
    throw malformed("无法读取 CSV，请检查逗号、引号和每行列数。");
  }
  const [headers = [], ...data] = records;
  if (headers.length !== csvHeaders.length || csvHeaders.some((header) => !headers.includes(header))) {
    throw malformed("CSV 需要包含「时间、发送人、内容」三列。");
  }
  checkCount(data.length);
  const [timeIndex, senderIndex, bodyIndex] = csvHeaders.map((header) => headers.indexOf(header));
  return data.map((record) => ({ time: record[timeIndex], sender: record[senderIndex], body: record[bodyIndex] }));
}

function parseLines(source: string): RawRow[] {
  const rows = [];
  for (const [index, line] of source.split("\n").entries()) {
    if (!line.trim()) continue;
    const match = lineHeader.exec(line.trim());
    if (!match) throw malformed(`第 ${index + 1} 行无法识别，请按「2026-12-01 14:20 客户: 消息原文」填写。`);
    const [, time, sender, body] = match;
    rows.push({ time, sender, body });
    checkCount(rows.length);
  }
  return rows;
}

function parseBlocks(source: string, header: RegExp, cleanBody: (value: string) => string): RawRow[] {
  const parts = [...source.matchAll(header)];
  if (!parts.length || parts[0].index !== 0) throw malformed();
  checkCount(parts.length);
  return parts.map(([match, sender, time], index) => {
    const start = parts[index].index + match.length;
    const end = parts[index + 1]?.index ?? source.length;
    return { sender, time, body: cleanBody(source.slice(start, end)) };
  });
}

function parseBridge(source: string): { name: string | null; rows: RawRow[] } {
  const frontMatterEnd = source.indexOf("\n---\n", 4);
  if (frontMatterEnd < 0) throw malformed();
  const frontMatter = source.slice(4, frontMatterEnd).split("\n");
  if (!frontMatter.includes("source: WeChat")) throw malformed();
  const chatText = source.slice(frontMatterEnd + 5);
  const heading = /^## 聊天记录[ \t]*$/mu.exec(chatText);
  if (!heading) throw malformed();

  // Read only the quoted chat value emitted by WeChatBridge's Markdown writer.
  const chat = frontMatter.find((line) => line.startsWith("chat: "))?.slice(6);
  let name: string | null = null;
  if (chat && /^"(?:[^"\\]|\\[n"\\])*"$/u.test(chat)) {
    const title = cleanImportCell(chat.slice(1, -1).replace(/\\([n"\\])/gu, (_, char: string) => char === "n" ? " " : char));
    if (title && title.length <= 100) name = title;
  }
  const transcript = chatText.slice(heading.index + heading[0].length).trim();
  const rows = parseBlocks(transcript, /^\*\*(.+?)\*\* · (\d{4}-\d{2}-\d{2} \d{2}:\d{2})(?:\n|$)/gmu,
    (body) => body.split("\n").filter((line) => !/^\s*(?:!?\[\[附件\/.*\]\]|> 追加归档：!?\[\[附件\/.*)$/u.test(line)).join("\n"));
  return { name, rows };
}

export function parseInboxTranscript(text: string, filename?: string, attachmentPaths?: ReadonlySet<string>): InboxTranscript {
  if (Buffer.byteLength(text, "utf8") > maxImportBytes) throw new AppError(413, "INBOX_FILE_SIZE", "请选择 4 MB 以内的聊天文件。");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) throw malformed("无法读取聊天文本，请使用 UTF-8 编码的文本文件。");
  const source = text.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n").trim();
  const firstLine = source.split("\n", 1)[0];
  let name: string | null = null;
  let rawRows: RawRow[];
  if (/\.csv$/iu.test(filename ?? "") || csvHeaders.every((header) => firstLine.split(",").some((field) => field.trim().replace(/^"|"$/gu, "") === header))) {
    rawRows = parseCsv(source);
  } else if (source.startsWith("---\n")) {
    ({ name, rows: rawRows } = parseBridge(source));
  } else if (source.startsWith("·")) {
    rawRows = parseBlocks(source, /^·([^\n]+)\n(\d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2})(?:\n|$)/gmu, (body) => body);
  } else {
    rawRows = parseLines(source);
  }

  const participants = new Set<string>();
  let skippedCount = 0;
  const rows = rawRows.flatMap((raw, index) => {
    const sender = cleanImportCell(raw.sender);
    const time = raw.time.trim();
    const occurredAt = timedValue.test(time) ? parseCommunicationTime(time) : undefined;
    const body = cleanImportCell(raw.body);
    if (!occurredAt || !sender || sender.length > 100 || body.length > 5000) {
      throw malformed(`第 ${index + 1} 条聊天的时间、发言人或消息长度无效。`);
    }
    if (sender !== "系统消息") participants.add(sender);
    if (!body || sender === "系统消息" || mediaMarker.test(body) || attachmentPaths?.has(body.normalize("NFC"))) {
      skippedCount++;
      return [];
    }
    return [{ sender, occurredAt, body }];
  });
  if (participants.size > 2) throw new AppError(422, "INBOX_GROUP_CHAT", "聊天中有超过两位发言人，请每次只添加一位客户的单聊。");
  if (!rows.length) throw malformed("没有可分析的文字消息。请添加带时间和发言人的聊天原文。");
  return { name, rows, skippedCount };
}
