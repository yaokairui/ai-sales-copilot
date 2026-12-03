import { limits } from "@/lib/contracts";
import { AppError } from "@/lib/errors";
import { storeAssets } from "@/lib/server/assets";
import { checkOrigin, readAssetDraft, readForm, responseData, responseError } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const draftId = readAssetDraft(request);
    const form = await readForm(request, limits.assets * limits.imageBytes + 256 * 1024);
    const parts = Array.from(form.entries());
    if (parts.some(([key, part]) => key !== "files" || typeof part === "string")) {
      throw new AppError(400, "INVALID_INPUT", "请在 files 字段上传图片。");
    }
    const files = form.getAll("files").filter((part): part is File => typeof part !== "string");
    return responseData(await storeAssets(files, draftId), 201);
  } catch (error) {
    return responseError(error);
  }
}
