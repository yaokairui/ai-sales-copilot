import type { Metadata } from "next";
import { FollowUpHome } from "@/components/customer/follow-up-home";
import { isPublicDemo } from "@/lib/customer/app-mode";

export const metadata: Metadata = { title: "跟进首页" };
export const dynamic = "force-dynamic";

export default function Index() {
  return <FollowUpHome readOnly={isPublicDemo()} />;
}
