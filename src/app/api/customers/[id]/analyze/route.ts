import { analyzeInput } from "@/lib/customer/contracts";
import { analyzeCustomer } from "@/lib/server/customer/analysis";
import { customerRoute } from "@/lib/server/customer/http";
import { readJson, routeId, validate, type IdContext } from "@/lib/server/http";

export const POST = (request: Request, context: IdContext) => customerRoute(request, async () =>
  analyzeCustomer(await routeId(context), validate(analyzeInput, await readJson(request)).purpose));
