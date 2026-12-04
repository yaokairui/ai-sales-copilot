import { after } from "next/server";
import { customerRoute } from "@/lib/server/customer/http";
import { drainInbox, removeInboxChat, retryInboxChat } from "@/lib/server/customer/inbox";
import { routeId, type IdContext } from "@/lib/server/http";

export const DELETE = (request: Request, context: IdContext) => customerRoute(request, async () => removeInboxChat(await routeId(context)));
export const POST = (request: Request, context: IdContext) => customerRoute(request, async () => {
  const result = retryInboxChat(await routeId(context));
  after(drainInbox);
  return result;
}, 202);
