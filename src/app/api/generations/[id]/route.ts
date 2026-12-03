import { z } from "zod";
import { variantDraftSchema } from "@/lib/contracts";
import { editGeneration, getGeneration, removeGeneration } from "@/lib/server/generations";
import { checkOrigin, readJson, responseData, responseError, routeId, validate, type IdContext } from "@/lib/server/http";

export const runtime = "nodejs";

const editSchema = z.object({
  variants: z.array(variantDraftSchema).min(1).max(3)
    .refine((variants) => new Set(variants.map(({ variantType }) => variantType)).size === variants.length, {
      message: "每个文案版本只能保存一次。",
    }),
  expectedUpdatedAt: z.iso.datetime().optional(),
});

export async function GET(_request: Request, context: IdContext) {
  try {
    return responseData(getGeneration(await routeId(context)));
  } catch (error) {
    return responseError(error);
  }
}

export async function PATCH(request: Request, context: IdContext) {
  try {
    checkOrigin(request);
    const { variants, expectedUpdatedAt } = validate(editSchema, await readJson(request));
    return responseData(editGeneration(await routeId(context), variants, expectedUpdatedAt));
  } catch (error) {
    return responseError(error);
  }
}

export async function DELETE(request: Request, context: IdContext) {
  try {
    checkOrigin(request);
    return responseData(removeGeneration(await routeId(context)));
  } catch (error) {
    return responseError(error);
  }
}
