import { customerPatch } from "@/lib/customer/contracts";
import { customerDetail, updateCustomer } from "@/lib/server/customer/customers";
import { customerRoute } from "@/lib/server/customer/http";
import { readJson, routeId, validate, type IdContext } from "@/lib/server/http";

export const GET = (request: Request, context: IdContext) => customerRoute(request, async () => customerDetail(
  await routeId(context), validate(idSchema.optional(), new URL(request.url).searchParams.get("insight") ?? undefined),
));
export const PATCH = (request: Request, context: IdContext) => customerRoute(request, async () =>
  updateCustomer(await routeId(context), validate(customerPatch, await readJson(request))));
import { idSchema } from "@/lib/contracts";
