import { CustomerRoster } from "@/components/customer/roster";
import { isPublicDemo } from "@/lib/customer/app-mode";

export const metadata = { title: "客户管理" };
export const dynamic = "force-dynamic";

export default function CustomersPage() {
  return <CustomerRoster readOnly={isPublicDemo()} />;
}
