import { taskCreate, taskListFilter } from "@/lib/customer/contracts";
import { customerRoute, query } from "@/lib/server/customer/http";
import { createTask, listTasks } from "@/lib/server/customer/tasks";
import { readJson, validate } from "@/lib/server/http";

export const GET = (request: Request) => customerRoute(request, () => listTasks(validate(taskListFilter, query(request))));
export const POST = (request: Request) => customerRoute(request, async () => createTask(validate(taskCreate, await readJson(request))), 201);
