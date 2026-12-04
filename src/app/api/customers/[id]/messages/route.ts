import { communicationInput, timelineFilter } from "@/lib/customer/contracts";
import { recordCommunication, timeline } from "@/lib/server/customer/customers";
import { customerRoute, query } from "@/lib/server/customer/http";
import { readJson, routeId, validate, type IdContext } from "@/lib/server/http";

export const GET = (request: Request, context: IdContext) => customerRoute(request, async () =>
  timeline(await routeId(context), validate(timelineFilter, query(request)).before));
export const POST = (request: Request, context: IdContext) => customerRoute(request, async () =>
  recordCommunication(await routeId(context), validate(communicationInput, await readJson(request))), 201);
