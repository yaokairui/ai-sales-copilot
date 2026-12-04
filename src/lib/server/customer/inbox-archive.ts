import { crc32 } from "node:zlib";
import { fromBufferPromise, validateFileName, type Entry } from "yauzl";
import { inboxFileLimit } from "../../customer/inbox";
import { AppError } from "../../errors";

export const maxInboxArchiveBytes = 32 * 1024 * 1024;
const maxArchiveEntries = 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const gb18030 = new TextDecoder("gb18030", { fatal: true });

function invalidArchive(message = "无法读取微信聊天 ZIP，请从客户端重新分享。") {
  return new AppError(422, "INBOX_ARCHIVE_INVALID", message);
}

function archivePath(entry: Entry) {
  // Some WeChat exports contain UTF-8 paths without the ZIP language flag.
  const raw = entry.fileNameRaw;
  let path: string;
  try {
    path = utf8.decode(raw);
  } catch {
    if (entry.generalPurposeBitFlag & 0x800) throw invalidArchive("ZIP 中的文件名编码无效。");
    path = gb18030.decode(raw);
  }
  path = path.normalize("NFC");
  if (!path || path.length > 2048 || validateFileName(path) || /[\u0000-\u001f]/u.test(path)) {
    throw invalidArchive("ZIP 包含无效的文件路径。");
  }
  return path;
}

export async function readInboxArchive(bytes: Buffer): Promise<{ transcript: string; attachmentPaths: Set<string> }> {
  if (!bytes.length || bytes.length > maxInboxArchiveBytes) {
    throw new AppError(413, "CHAT_FILE_SIZE", "请选择 32 MB 以内的非空微信聊天 ZIP。");
  }
  try {
    const zip = await fromBufferPromise(bytes, { autoClose: false, decodeStrings: false, validateEntrySizes: true });
    try {
      if (zip.entryCount > maxArchiveEntries) throw invalidArchive("ZIP 内文件过多，请分次分享聊天。");
      const files = new Set<string>();
      const transcripts: Array<{ entry: Entry; path: string }> = [];
      for await (const entry of zip.eachEntry()) {
        const path = archivePath(entry);
        if (entry.isEncrypted()) throw invalidArchive("请先在客户端重新分享聊天。收件箱无法读取加密 ZIP。");
        if (path.endsWith("/") || path.startsWith("__MACOSX/")) continue;
        if (files.has(path)) throw invalidArchive("ZIP 中包含重复的文件路径。");
        files.add(path);
        if (path.split("/").at(-1) === "聊天记录.txt") transcripts.push({ entry, path });
      }
      if (transcripts.length !== 1) throw invalidArchive("请提交一位客户的微信分享 ZIP，包内须有且仅有一份「聊天记录.txt」。");
      const [{ entry, path }] = transcripts;
      if (!entry.uncompressedSize || entry.uncompressedSize > inboxFileLimit) {
        throw new AppError(413, "CHAT_FILE_SIZE", "ZIP 内聊天文字超过 512 KB 或为空，请缩短范围后再分享。");
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        if (!Buffer.isBuffer(chunk)) throw invalidArchive();
        size += chunk.length;
        if (size > inboxFileLimit) throw invalidArchive("ZIP 内聊天文字解压后过大。");
        chunks.push(chunk);
      }
      const expanded = Buffer.concat(chunks, size);
      if (size !== entry.uncompressedSize || crc32(expanded) !== entry.crc32) {
        throw invalidArchive("ZIP 内聊天文字不完整，请重新分享。");
      }
      files.delete(path);
      const directory = path.slice(0, path.lastIndexOf("/") + 1);
      for (const name of [...files]) {
        if (directory && name.startsWith(directory)) files.add(name.slice(directory.length));
      }
      return { transcript: utf8.decode(expanded), attachmentPaths: files };
    } finally {
      zip.close();
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw invalidArchive();
  }
}
