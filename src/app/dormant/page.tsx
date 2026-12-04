import { DormantView } from "@/components/customer/dormant";
import { isPublicDemo } from "@/lib/customer/app-mode";

export const metadata = { title: "沉睡客户" };
export const dynamic = "force-dynamic";

export default function Page() {
  return <DormantView readOnly={isPublicDemo()} />;
}
