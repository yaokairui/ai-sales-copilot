import { FollowUpPage } from "@/components/customer/task-list";
import { isPublicDemo } from "@/lib/customer/app-mode";

export const metadata = { title: "跟进任务" };
export const dynamic = "force-dynamic";

export default function Page() {
  return <FollowUpPage readOnly={isPublicDemo()} />;
}
