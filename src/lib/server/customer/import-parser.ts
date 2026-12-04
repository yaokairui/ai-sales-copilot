import { extname } from "node:path";
import { parse as csv } from "csv-parse/sync";
import { parse as html, type DefaultTreeAdapterTypes } from "parse5";
import { read, utils } from "xlsx";
import { fromBufferPromise } from "yauzl";
import { AppError } from "../../errors";
import { readYunkeHtml, readYunkeZip, yunkeHeaders } from "./yunke-import";

export const maxImportBytes = 4 * 1024 * 1024;
export const maxImportRows = 1000;
const maxImportColumns = 64;
const maxWorkbookBytes = 24 * 1024 * 1024;

export type ParsedFile = { headers: string[]; rows: Array<{ rowNumber: number; cells: string[] }> };
type ParsedHtml = { table: ParsedFile | null; visibleText: string; error?: string };
type HtmlNode = DefaultTreeAdapterTypes.Node;
type HtmlElement = DefaultTreeAdapterTypes.Element;

export interface HtmlParser {
  parse(source: string): ParsedHtml;
}

const ignoredElements = new Set(["head", "script", "style", "noscript", "template", "svg", "iframe", "object", "embed"]);
const isElement = (node: HtmlNode): node is HtmlElement => "tagName" in node;
const children = (node: HtmlNode) => "childNodes" in node ? node.childNodes : [];
const hidden = (node: HtmlNode) => isElement(node) && (ignoredElements.has(node.tagName)
  || node.attrs.some(({ name, value }) => name === "hidden" || (name === "aria-hidden" && value === "true")
    || (name === "style" && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(value))));

function* visibleNodes(root: HtmlNode) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if (hidden(node)) continue;
    yield node;
    const descendants = children(node);
    for (let index = descendants.length - 1; index >= 0; index--) stack.push(descendants[index]);
  }
}

export function cleanImportCell(value: string) {
  return value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, "").trim();
}

function visibleText(root: HtmlNode, limit = Number.MAX_SAFE_INTEGER) {
  const parts: string[] = [];
  let length = 0;
  for (const node of visibleNodes(root)) {
    if ("value" in node) {
      parts.push(node.value);
      length += node.value.length;
    } else if (isElement(node) && ["br", "div", "p", "li", "tr", "td", "th"].includes(node.tagName)) {
      parts.push("\n");
      length++;
    }
    if (length >= limit) break;
  }
  return cleanImportCell(parts.join("")).slice(0, limit);
}

function asTable(rows: ParsedFile["rows"]): ParsedFile {
  const [header, ...data] = rows.filter((row) => row.cells.some(Boolean));
  if (!header || header.cells.length < 1 || !data.length || header.cells.some((value) => value.length > 250)) {
    throw new AppError(422, "IMPORT_EMPTY_TABLE", "文件需要包含表头和至少一条非空数据。");
  }
  if (data.length > maxImportRows) throw new AppError(422, "IMPORT_TOO_MANY_ROWS", `单批最多 ${maxImportRows} 行，请拆分文件。`);
  const width = Math.max(header.cells.length, ...data.map(({ cells }) => cells.length));
  if (width > maxImportColumns) throw new AppError(422, "IMPORT_TOO_MANY_COLUMNS", "单批最多 64 列，请精简文件。");
  return {
    headers: Array.from({ length: width }, (_, index) => header.cells[index] || `第 ${index + 1} 列`),
    rows: data,
  };
}

export class GenericHtmlParser implements HtmlParser {
  parse(source: string): ParsedHtml {
    const document = html(source);
    let table: ParsedFile | null = null;
    let error: string | undefined;
    for (const node of visibleNodes(document)) {
      if (!isElement(node) || node.tagName !== "table") continue;
      const rows = children(node).flatMap((child) => isElement(child) && ["thead", "tbody", "tfoot"].includes(child.tagName)
        ? children(child) : [child]).filter((row): row is HtmlElement => isElement(row) && row.tagName === "tr" && !hidden(row));
      if (rows.length < 2) continue;
      const firstCells = children(rows[0]).filter((cell) => isElement(cell) && (cell.tagName === "th" || cell.tagName === "td") && !hidden(cell));
      if (firstCells.length < 2) continue;
      const recordRows = rows.map((row, index) => ({
        rowNumber: index + 1,
        cells: children(row).filter((cell) => isElement(cell) && (cell.tagName === "th" || cell.tagName === "td") && !hidden(cell))
          .map((cell) => visibleText(cell)),
      }));
      try {
        table = asTable(recordRows);
        break;
      } catch (failure) {
        if (!(failure instanceof AppError)) throw failure;
        error ??= failure.message;
      }
    }
    return { table, visibleText: table ? "" : visibleText(document, 2000), error: table ? undefined : error };
  }
}

function decodeText(buffer: Buffer) {
  const encoding = buffer.subarray(0, 2).equals(Buffer.from([0xff, 0xfe])) ? "utf-16le"
    : buffer.subarray(0, 2).equals(Buffer.from([0xfe, 0xff])) ? "utf-16be" : "utf-8";
  let value: string;
  try {
    value = new TextDecoder(encoding, { fatal: true }).decode(buffer);
  } catch {
    throw new AppError(422, "IMPORT_ENCODING", "无法读取文本编码，请导出为 UTF-8 或带 BOM 的 UTF-16。");
  }
  if (/[\u0000-\u0008\u000e-\u001f]/u.test(value)) throw new AppError(415, "IMPORT_FILE_TYPE", "内容与声明的文本文件类型不符。");
  return value;
}

async function validateWorkbookArchive(buffer: Buffer) {
  const zip = await fromBufferPromise(buffer, { validateEntrySizes: true, strictFileNames: true });
  try {
    if (zip.entryCount > 2048) throw new AppError(422, "IMPORT_WORKBOOK_SIZE", "工作簿结构过大，请精简文件。");
    let size = 0;
    let hasWorkbook = false;
    let hasContentTypes = false;
    const filenames = new Set<string>();
    for await (const entry of zip.eachEntry()) {
      size += entry.uncompressedSize;
      if (size > maxWorkbookBytes || filenames.has(entry.fileName)) {
        throw new AppError(422, "IMPORT_WORKBOOK_SIZE", "工作簿解压后过大或目录不合法。");
      }
      filenames.add(entry.fileName);
      hasWorkbook ||= entry.fileName === "xl/workbook.xml";
      hasContentTypes ||= entry.fileName === "[Content_Types].xml";
      if (entry.fileName.endsWith("/")) continue;
      const stream = await zip.openReadStreamPromise(entry);
      // Reading validates the actual inflated size before the workbook parser reopens the archive.
      for await (const chunk of stream) {
        if (!Buffer.isBuffer(chunk)) throw new AppError(422, "IMPORT_WORKBOOK_INVALID", "工作簿内容无法读取。");
      }
    }
    if (!hasWorkbook || !hasContentTypes) throw new AppError(415, "IMPORT_FILE_TYPE", "ZIP 文件不是受支持的 XLSX 工作簿。");
  } finally {
    if (zip.isOpen) zip.close();
  }
}

function readWorkbook(buffer: Buffer) {
  const workbook = read(buffer, {
    type: "buffer", sheets: 0, sheetRows: maxImportRows + 2, cellDates: true, cellFormula: false,
    cellHTML: false, cellStyles: false, dense: true,
  });
  const name = workbook.SheetNames[0];
  const sheet = name ? workbook.Sheets[name] : undefined;
  if (!sheet?.["!ref"]) throw new AppError(422, "IMPORT_EMPTY_TABLE", "工作簿的第一张工作表没有可导入的数据。");
  const range = utils.decode_range(sheet["!ref"]);
  if (range.e.c - range.s.c + 1 > maxImportColumns) throw new AppError(422, "IMPORT_TOO_MANY_COLUMNS", "单批最多 64 列，请精简文件。");
  if (range.e.r - range.s.r > maxImportRows
    || sheet["!fullref"] && utils.decode_range(sheet["!fullref"]).e.r - range.s.r > maxImportRows) {
    throw new AppError(422, "IMPORT_TOO_MANY_ROWS", `单批最多 ${maxImportRows} 行，请拆分文件。`);
  }
  const rows = utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "", dateNF: "yyyy-mm-dd", blankrows: true });
  return asTable(rows.map((row, index) => ({
    rowNumber: range.s.r + index + 1,
    cells: row.map((value, column) => {
      const cell = sheet["!data"]?.[range.s.r + index]?.[range.s.c + column];
      if (cell?.t === "d" && cell.v instanceof Date && Number.isFinite(cell.v.getTime())) {
        // SheetJS stores Excel wall-clock fields in the Date's UTC fields.
        return cell.v.toISOString().slice(0, -1);
      }
      return cleanImportCell(String(value ?? ""));
    }),
  })));
}

export function importFilename(filename: string) {
  const name = filename.split(/[\\/]/).pop()?.trim() ?? "";
  return cleanImportCell(name).slice(-240) || "upload";
}

function yunkeTable(rows: string[][]) {
  return asTable([yunkeHeaders, ...rows].map((cells, index) => ({ cells, rowNumber: index + 1 })));
}

export async function parseImport(buffer: Buffer, filename: string, htmlParser: HtmlParser = new GenericHtmlParser(), allowYunke = false): Promise<{ table: ParsedFile | null; visibleText: string | null; error: string | null; format?: "yunke" }> {
  const extension = extname(filename).toLowerCase();
  if (extension === ".zip" && allowYunke) {
    return { table: yunkeTable(await readYunkeZip(buffer, decodeText, maxImportRows)), visibleText: null, error: null, format: "yunke" };
  }
  if (extension === ".xlsx") {
    if (buffer.subarray(0, 4).toString("hex") !== "504b0304") throw new AppError(415, "IMPORT_FILE_TYPE", "内容与 XLSX 文件类型不符。");
    await validateWorkbookArchive(buffer);
    return { table: readWorkbook(buffer), visibleText: null, error: null };
  }
  if (extension === ".xls") {
    if (buffer.subarray(0, 8).toString("hex") !== "d0cf11e0a1b11ae1") throw new AppError(415, "IMPORT_FILE_TYPE", "内容与 Excel XLS 文件类型不符。");
    return { table: readWorkbook(buffer), visibleText: null, error: null };
  }
  if (extension !== ".csv" && extension !== ".html" && extension !== ".htm") {
    throw new AppError(415, "IMPORT_FILE_TYPE", "请选择 XLSX、XLS、CSV 或 HTML 文件。");
  }
  const source = decodeText(buffer);
  const looksLikeHtml = /<!doctype\s+html|<!--[\s\S]*?-->|<\/?[a-z][\w:-]*(?:\s[^>]*|\/)?>/i.test(source);
  if (extension === ".csv") {
    if (source.trimStart().startsWith("<") && looksLikeHtml) throw new AppError(415, "IMPORT_FILE_TYPE", "CSV 文件包含 HTML 文档。");
    const records = csv(source, { bom: true, relax_column_count: true, skip_empty_lines: true, max_record_size: 128 * 1024, info: true, to: maxImportRows + 2 }) as unknown as
      Array<{ record: string[]; info: { lines: number } }>;
    if (records.length > maxImportRows + 1) {
      throw new AppError(422, "IMPORT_TOO_MANY_ROWS", `单批最多 ${maxImportRows} 行，请拆分文件。`);
    }
    const rows = records.map(({ record, info }) => ({ rowNumber: info.lines, cells: record.map(cleanImportCell) }));
    return { table: asTable(rows), visibleText: null, error: null };
  }
  if (!looksLikeHtml) throw new AppError(415, "IMPORT_FILE_TYPE", "内容与 HTML 文件类型不符。");
  if (allowYunke) {
    const rows = readYunkeHtml(source);
    if (rows && !rows.length) return { table: null, visibleText: null, error: "没有可导入的云客单聊文字。语音、图片、系统通知和撤回暂不导入。", format: "yunke" };
    if (rows) return { table: yunkeTable(rows), visibleText: null, error: null, format: "yunke" };
  }
  const parsed = htmlParser.parse(source);
  return {
    ...parsed,
    error: parsed.table ? null : parsed.error ?? "无法识别可导入的 HTML 表格。原文件和可见文本已保留。",
  };
}
