"use client";
import type { ChannelColor, ConversationResponse } from "@persend/shared";
import { Hash, KanbanSquare, Lock, Megaphone } from "lucide-react";
import { useWorkspace } from "../workspace";

export const COLOR_CLASS: Record<ChannelColor, { text: string; fill: string }> = {
  red: { text: "text-red-500", fill: "bg-red-500" },
  orange: { text: "text-orange-500", fill: "bg-orange-500" },
  green: { text: "text-green-600", fill: "bg-green-600" },
  teal: { text: "text-teal-500", fill: "bg-teal-500" },
  blue: { text: "text-blue-500", fill: "bg-blue-500" },
  violet: { text: "text-violet-500", fill: "bg-violet-500" },
  pink: { text: "text-pink-500", fill: "bg-pink-500" },
};

export const pictureUrl = (orgId: string, c: ConversationResponse) => `/api/v1/organizations/${orgId}/conversations/${c.id}/picture?v=${c.picture}`;

/** The picture of a channel or group, or else the channel's symbol in its colour. */
export function ConversationIcon({ conversation: c, className = "size-4" }: { conversation: ConversationResponse; className?: string }) {
  const { org } = useWorkspace();
  if (c.picture) {
    // eslint-disable-next-line @next/next/no-img-element -- private, permission-checked file
    return <img src={pictureUrl(org.id, c)} alt="" className={`shrink-0 rounded object-cover ${className}`} />;
  }
  if (!c.channel) return <span className={`flex shrink-0 items-center justify-center rounded bg-border text-[10px] ${className}`}>{c.memberCount}</span>;
  const { type, color } = c.channel;
  const Icon = type === "PRIVATE" || type === "RESTRICTED" ? Lock : type === "ANNOUNCEMENT" ? Megaphone : type === "PROJECT" ? KanbanSquare : Hash;
  return <Icon className={`shrink-0 ${className} ${color ? COLOR_CLASS[color].text : ""}`} aria-hidden="true" />;
}
