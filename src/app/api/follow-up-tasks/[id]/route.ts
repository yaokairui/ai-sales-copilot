import { taskPatch } from "@/lib/customer/contracts";
import { customerRoute } from "@/lib/server/customer/http";
import { updateTask } from "@/lib/server/customer/tasks";
import { readJson, routeId, validate, type IdContext } from "@/lib/server/http";

export const PATCH = (request: Request, context: IdContext) => customerRoute(request, async () =>
  updateTask(await routeId(context), validate(taskPatch, await readJson(request))));
