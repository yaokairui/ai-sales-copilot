import { ChatInbox } from "@/components/customer/chat-inbox";
import { isPublicDemo } from "@/lib/customer/app-mode";

export const metadata = { title: "聊天收件箱" };
export const dynamic = "force-dynamic";

export default function InboxPage() {
  return <ChatInbox readOnly={isPublicDemo()} />;
}
