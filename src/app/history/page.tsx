import type { Metadata } from "next";
import { HistoryView } from "@/components/history";

export const metadata: Metadata = { title: "历史记录" };

export default function HistoryPage() {
  return <HistoryView />;
}
