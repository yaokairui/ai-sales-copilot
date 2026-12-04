import { after } from "next/server";
import { inboxConfirm } from "@/lib/customer/inbox";
import { customerRoute } from "@/lib/server/customer/http";
import { confirmInbox, drainInbox } from "@/lib/server/customer/inbox";
import { readJson, validate } from "@/lib/server/http";

export const POST = (request: Request) => customerRoute(request, async () => {
  const result = confirmInbox(validate(inboxConfirm, await readJson(request)));
  after(drainInbox);
  return result;
}, 202);
