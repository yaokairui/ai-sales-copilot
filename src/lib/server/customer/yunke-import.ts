import { createHash } from "node:crypto";
import { extname } from "node:path";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { fromBufferPromise } from "yauzl";
import { AppError } from "../../errors";

export const yunkeSource = "云客聊天";
export const yunkeHeaders = ["客户标识", "客户名称", "发送方", "消息类型", "消息正文", "消息时间", "外部消息 ID"];
const maxExpanded = 24 * 1024 * 1024;
const htmlExtensions = new Set([".html", ".htm"]);

function error(message: string) {
  return new AppError(422, "IMPORT_YUNKE_FORMAT", message);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function display(value: unknown) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, "").trim() : "";
}

function digest(values: string[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

// The export stores data in strict JSON literals in an inline script. Never execute that script.
function literal(source: string, offset: number): unknown {
  const start = source[offset];
  if (start !== "{" && start !== "[") return undefined;
  let depth = 0, quoted = false, escaped = false;
  for (let i = offset; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === "{" || c === "[") {
      if (++depth > 96) return undefined;
    } else if (c === "}" || c === "]") {
      if (--depth === 0) {
        if (!/^[ \t]*(?:;|\r?\n|$)/.test(source.slice(i + 1, i + 64))) return undefined;
        try { return JSON.parse(source.slice(offset, i + 1)); } catch { return undefined; }
      }
    }
  }
}

function declaration(source: string, name: "arr" | "wxInfo") {
  const match = new RegExp("\\b(?:const|let|var)\\s+" + name + "\\s*=\\s*").exec(source);
  return match ? literal(source, match.index + match[0].length) : undefined;
}

export function readYunkeHtml(source: string): string[][] | undefined {
  if (!/\b(?:const|let|var)\s+wxInfo\s*=/.test(source) || !/\b(?:const|let|var)\s+arr\s*=/.test(source)) return;
  const root = parse(source);
  const stack: DefaultTreeAdapterTypes.Node[] = [root];
  let payload: { info: Record<string, unknown>; messages: unknown[] } | undefined;
  while (stack.length) {
    const n = stack.pop()!;
    if ("tagName" in n && n.tagName === "script" && !n.attrs.some(({ name }) => name === "src")) {
      const script = n.childNodes.map((child) => "value" in child ? child.value : "").join("");
      const info = record(declaration(script, "wxInfo"));
      const messages = declaration(script, "arr");
      if (info && Array.isArray(messages) && "friendId" in info && "wechatId" in info) {
        if (payload) throw error("云客 HTML 含多套会话数据，请重新导出。");
        payload = { info, messages };
      }
    }
    if ("childNodes" in n) for (const child of n.childNodes) stack.push(child);
  }
  if (!payload) return;
  const { info, messages } = payload;
  const peer = display(info.friendId);
  const account = display(info.wechatId);
  if (!peer || !account || peer.endsWith("@chatroom")) throw error("只支持能确定客户身份的云客单聊。");
  const customer = "yunke:" + digest([account, peer]);
  const name = (display(info.friendRemark) || display(info.friendName) || "云客客户").slice(0, 100);
  const rows: string[][] = [];
  for (const value of messages) {
    const msg = record(value);
    if (!msg || msg.type !== 1 || (msg.messageType !== undefined && String(msg.messageType) !== "1")
      || (msg.isDel !== 0 && msg.isDel !== "0" && msg.isDel !== false) || (msg.mine !== true && msg.mine !== false)) continue;
    if (display(msg.roomid) || display(msg.wechatId) !== account
      || (!msg.mine && display(msg.oriTalker) !== peer)) continue;
    const when = typeof msg.timestamp === "number" ? msg.timestamp : /^\d{13}$/.test(display(msg.timestamp)) ? Number(msg.timestamp) : NaN;
    const body = display(msg.text);
    if (!Number.isSafeInteger(when) || when < Date.UTC(2000, 0, 1) || when >= Date.UTC(2100, 0, 1) || !body) continue;
    const id = typeof msg.msgSvrId === "string" && /^\d{1,32}$/.test(msg.msgSvrId) && !/^0+$/.test(msg.msgSvrId) ? msg.msgSvrId : "";
    rows.push([customer, name, msg.mine ? "销售" : "客户", "text", body, new Date(when).toISOString(),
      id ? "yunke:" + digest([account, peer, id]) : ""]);
  }
  return rows;
}

export async function readYunkeZip(buffer: Buffer, decode: (bytes: Buffer) => string, rowLimit: number) {
  if (buffer.subarray(0, 4).toString("hex") !== "504b0304") throw error("该文件不是有效的云客 ZIP。");
  const zip = await fromBufferPromise(buffer, { validateEntrySizes: true, strictFileNames: true });
  try {
    if (zip.entryCount > 512) throw error("压缩包文件过多，请分批导出。");
    const rows: string[][] = [];
    let expanded = 0;
    for await (const entry of zip.eachEntry()) {
      if (!htmlExtensions.has(extname(entry.fileName).toLowerCase())) continue;
      if (entry.isEncrypted()) throw error("不支持加密的云客 ZIP。");
      expanded += entry.uncompressedSize;
      if (expanded > maxExpanded) throw error("压缩包内 HTML 解压后过大，请分批导出。");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const part of await zip.openReadStreamPromise(entry)) {
        if (!Buffer.isBuffer(part)) throw error("无法读取云客 HTML。");
        size += part.length;
        if (size > entry.uncompressedSize || size > maxExpanded) throw error("压缩包内 HTML 大小异常。");
        chunks.push(part);
      }
      const parsed = readYunkeHtml(decode(Buffer.concat(chunks)));
      if (!parsed) throw error("压缩包含无法识别的 HTML，请使用云客的「导出聊天记录」。");
      if (rows.length + parsed.length > rowLimit) throw error("单批最多 " + rowLimit + " 条文字，请缩小日期范围或减少客户。");
      rows.push(...parsed);
    }
    if (!rows.length) throw error("ZIP 内没有可导入的云客单聊文字。");
    return rows;
  } finally {
    if (zip.isOpen) zip.close();
  }
}
