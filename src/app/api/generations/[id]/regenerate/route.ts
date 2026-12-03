import { z } from "zod";
import { getAiProvider } from "@/lib/ai";
import { variantTypeSchema } from "@/lib/contracts";
import { getGeneration, regenerateGeneration } from "@/lib/server/generations";
import { checkOrigin, generationStream, readJson, responseError, routeId, validate, type IdContext } from "@/lib/server/http";

export const runtime = "nodejs";

const regenerateSchema = z.object({
  variantType: variantTypeSchema.optional(),
  expectedUpdatedAt: z.iso.datetime().optional(),
});

export async function POST(request: Request, context: IdContext) {
  try {
    checkOrigin(request);
    const { variantType, expectedUpdatedAt } = validate(regenerateSchema, await readJson(request));
    const generation = getGeneration(await routeId(context), expectedUpdatedAt);
    const provider = getAiProvider();
    return generationStream((progress) => regenerateGeneration(provider, generation, variantType, progress));
  } catch (error) {
    return responseError(error);
  }
}
