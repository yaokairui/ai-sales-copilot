import { customerCreate, listFilter } from "@/lib/customer/contracts";
import { createCustomer, listCustomers } from "@/lib/server/customer/customers";
import { customerRoute, query } from "@/lib/server/customer/http";
import { readJson, validate } from "@/lib/server/http";

export const GET = (request: Request) => customerRoute(request, () => listCustomers(validate(listFilter, query(request))));
export const POST = (request: Request) => customerRoute(request, async () => createCustomer(validate(customerCreate, await readJson(request))), 201);
