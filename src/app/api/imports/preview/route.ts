import { idSchema } from "@/lib/contracts";
import { importOptions, importUpload } from "@/lib/customer/contracts";
import { AppError } from "@/lib/errors";
import { customerRoute } from "@/lib/server/customer/http";
import { maxImportBytes } from "@/lib/server/customer/import-parser";
import { readImport, startImport } from "@/lib/server/customer/imports";
import { readForm, readJson, validate } from "@/lib/server/http";

export const POST = (request: Request) => customerRoute(request, async () => {
  if (request.headers.get("content-type")?.startsWith("application/json")) {
    const { id, ...options } = validate(importOptions.extend({ id: idSchema }), await readJson(request));
    return readImport(id, options);
  }
  const form = await readForm(request, maxImportBytes + 32 * 1024);
  const file = form.get("file");
  if (!(file instanceof File) || form.getAll("file").length !== 1) throw new AppError(400, "IMPORT_FILE_REQUIRED", "请选择一个导入文件。");
  const { kind, source } = validate(importUpload, { kind: form.get("kind"), source: form.get("source") || undefined });
  return startImport(file, kind, source);
});
