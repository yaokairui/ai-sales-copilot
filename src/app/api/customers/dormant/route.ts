import { dormantFilter } from "@/lib/customer/contracts";
import { dormantCustomers } from "@/lib/server/customer/customers";
import { customerRoute, query } from "@/lib/server/customer/http";
import { validate } from "@/lib/server/http";

export const GET = (request: Request) => customerRoute(request, () => dormantCustomers(validate(dormantFilter, query(request))));
