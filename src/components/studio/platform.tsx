import { BriefcaseBusiness, MessageCircle, Music2, NotebookText } from "lucide-react";
import { platformLabels, type Platform } from "@/lib/contracts";

export const platformIcons = { wechat: MessageCircle, xiaohongshu: NotebookText, douyin: Music2, business: BriefcaseBusiness };

export function PlatformBadge({ platform }: { platform: Platform }) {
  const Icon = platformIcons[platform];
  return <span className={`platform-badge platform-${platform}`}><Icon size={13} />{platformLabels[platform]}</span>;
}
