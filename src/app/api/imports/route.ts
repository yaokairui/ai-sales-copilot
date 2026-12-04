import { customerRoute } from "@/lib/server/customer/http";
import { getImports } from "@/lib/server/customer/imports";

export const GET = (request: Request) => customerRoute(request, getImports);
