import { customerSummary } from "@/lib/server/customer/customers";
import { customerRoute } from "@/lib/server/customer/http";

export const GET = (request: Request) => customerRoute(request, customerSummary);
