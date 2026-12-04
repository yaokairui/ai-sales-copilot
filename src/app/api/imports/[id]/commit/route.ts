import { importCommit } from "@/lib/customer/contracts";
import { customerRoute } from "@/lib/server/customer/http";
import { commitImport } from "@/lib/server/customer/imports";
import { readJson, routeId, validate, type IdContext } from "@/lib/server/http";

export const POST = (request: Request, context: IdContext) => customerRoute(request, async () => {
  const id = await routeId(context);
  const { mapping, choices, previewToken } = validate(importCommit, await readJson(request));
  return commitImport(id, { mapping, choices }, previewToken);
});
