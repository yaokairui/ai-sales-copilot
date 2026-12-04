import { CustomerDetailView } from "@/components/customer/detail";
import { isPublicDemo } from "@/lib/customer/app-mode";

export const metadata = { title: "客户详情" };
export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ insight?: string | string[] }>;
}) {
  const { insight } = await searchParams;
  return <CustomerDetailView id={(await params).id} insightId={typeof insight === "string" ? insight : undefined} readOnly={isPublicDemo()} />;
}
