import { after } from "next/server";
import { isPublicDemo } from "@/lib/customer/app-mode";
import { inboxChatName, inboxFileLimit, inboxSources, inboxUpload } from "@/lib/customer/inbox";
import { AppError } from "@/lib/errors";
import { customerRoute } from "@/lib/server/customer/http";
import { drainInbox, inboxHasWork, inboxSnapshot, stageInboxChat } from "@/lib/server/customer/inbox";
import { maxInboxArchiveBytes, readInboxArchive } from "@/lib/server/customer/inbox-archive";
import { readForm, readJson, validate } from "@/lib/server/http";

export const GET = (request: Request) => customerRoute(request, () => {
  if (isPublicDemo()) return { entries: [], customers: [] };
  if (inboxHasWork()) after(drainInbox);
  return inboxSnapshot();
});

export const POST = (request: Request) => customerRoute(request, async () => {
  if (request.headers.get("content-type")?.startsWith("application/json")) {
    const { source, transcript, name } = validate(inboxUpload, await readJson(request));
    return stageInboxChat(transcript, source, { name });
  }

  const form = await readForm(request, maxInboxArchiveBytes + 16 * 1024);
  const file = form.get("file");
  if (!(file instanceof File) || form.getAll("file").length !== 1 || !/\.(?:zip|txt|md|csv)$/iu.test(file.name)) {
    throw new AppError(400, "INVALID_CHAT_FILE", "请选择微信聊天 ZIP、TXT、Markdown 或 CSV。");
  }
  const isArchive = /\.zip$/iu.test(file.name);
  const limit = isArchive ? maxInboxArchiveBytes : inboxFileLimit;
  if (!file.size || file.size > limit) {
    throw new AppError(413, "CHAT_FILE_SIZE", `请选择 ${isArchive ? maxInboxArchiveBytes / (1024 * 1024) + " MB" : "512 KB"} 以内的非空文件。`);
  }
  const source = form.get("source");
  if (source !== inboxSources[0] && source !== inboxSources[1]) {
    throw new AppError(400, "INVALID_CHAT_SOURCE", "请选择聊天来自个人微信还是企业微信。");
  }
  const name = validate(inboxChatName, form.get("name") ?? undefined);
  const filename = file.name.split(/[/\\]/u).at(-1)?.slice(0, 150);
  const bytes = await file.arrayBuffer();
  if (isArchive) {
    const { transcript, attachmentPaths } = await readInboxArchive(Buffer.from(bytes));
    return stageInboxChat(transcript, source, { name, filename, attachmentPaths });
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new AppError(400, "INVALID_CHAT_ENCODING", "请将聊天文件保存为 UTF-8 后重新上传。");
  }
  return stageInboxChat(text, source, { name, filename });
}, 201);
