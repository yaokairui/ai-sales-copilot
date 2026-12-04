import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { isPublicDemo } from "@/lib/customer/app-mode";
import "./globals.css";
import "./customer.css";

export const metadata: Metadata = {
  title: { default: "AI Sales Copilot", template: "%s · AI Sales Copilot" },
  description: "上传产品素材，为微信朋友圈、小红书、抖音和商务场景生成可编辑的营销文案。",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="zh-CN"><body><Shell demo={isPublicDemo()}>{children}</Shell></body></html>;
}
