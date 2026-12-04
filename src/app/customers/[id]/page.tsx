import { CustomerDetailView } from "@/components/customer/detail";
import { isPublicDemo } from "@/lib/customer/app-mode";

export const metadata = { title: "客户详情" };
export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <CustomerDetailView id={(await params).id} readOnly={isPublicDemo()} />;
}
