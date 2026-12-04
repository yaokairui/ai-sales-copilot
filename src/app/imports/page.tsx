import type { Metadata } from "next";
import { ImportsWorkspace } from "@/components/customer/imports";
import { isPublicDemo } from "@/lib/customer/app-mode";

export const metadata: Metadata = { title: "数据导入" };
export const dynamic = "force-dynamic";

export default function ImportsPage() {
  return <ImportsWorkspace readOnly={isPublicDemo()} />;
}
