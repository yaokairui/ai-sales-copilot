import type { Metadata } from "next";
import { SettingsView } from "@/components/settings";

export const metadata: Metadata = { title: "模型设置" };

export default function SettingsPage() {
  return <SettingsView />;
}
