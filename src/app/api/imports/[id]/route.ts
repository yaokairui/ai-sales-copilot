import { customerRoute } from "@/lib/server/customer/http";
import { readImport } from "@/lib/server/customer/imports";
import { routeId, type IdContext } from "@/lib/server/http";

export const GET = (request: Request, context: IdContext) => customerRoute(request, async () => readImport(await routeId(context)));
