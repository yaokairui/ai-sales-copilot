import { getAiProvider } from "@/lib/ai";
import { generationInputSchema, idSchema, platformSchema } from "@/lib/contracts";
import { createGeneration, listGenerations } from "@/lib/server/generations";
import { checkOrigin, generationStream, readAssetDraft, readJson, responseData, responseError, validate } from "@/lib/server/http";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const platform = params.has("platform") ? validate(platformSchema, params.get("platform")) : undefined;
    const before = params.has("before") ? validate(idSchema, params.get("before")) : undefined;
    return responseData(listGenerations(platform, before));
  } catch (error) {
    return responseError(error);
  }
}

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const draftId = readAssetDraft(request);
    const input = validate(generationInputSchema, await readJson(request));
    const provider = getAiProvider();
    return generationStream((progress) => createGeneration(provider, input, progress, draftId));
  } catch (error) {
    return responseError(error);
  }
}
