"use client";
import type { ConversationResponse } from "@persend/shared";
import { Hash, KanbanSquare, Lock, Megaphone, Plus, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useConversations } from "../../lib/messaging";
import { useShell, useWorkspace } from "../workspace";
import { NewChannelDialog, NewMessageDialog } from "./dialogs";
import { PersonAvatar } from "./message";

export function ChannelIcon({ type, className = "size-4" }: { type: string; className?: string }) {
  const Icon = type === "PRIVATE" || type === "RESTRICTED" ? Lock : type === "ANNOUNCEMENT" ? Megaphone : type === "PROJECT" ? KanbanSquare : Hash;
  return <Icon className={`shrink-0 ${className}`} aria-hidden="true" />;
}

export function SidebarConversations() {
  const { org, can } = useWorkspace();
  const path = usePathname();
  const close = useShell((s) => s.setDrawer);
  const conversations = useConversations(org.id);
  const [dialog, setDialog] = useState<"channel" | "message" | null>(null);
  const base = `/w/${org.slug}`;
  const all = conversations.data ?? [];
  const channels = all.filter((c) => c.type === "CHANNEL" && !c.channel?.archived).sort((a, b) => a.name.localeCompare(b.name));
  const direct = all.filter((c) => c.type !== "CHANNEL");

  const row = (c: ConversationResponse) => {
    const href = `${base}/c/${c.id}`;
    const active = path === href;
    // Channels badge mentions; direct messages badge everything unread.
    const badge = active ? 0 : c.type === "CHANNEL" ? c.mentionCount : c.unreadCount;
    return (
      <li key={c.id}>
        <Link href={href} onClick={() => close(false)} aria-current={active ? "page" : undefined}
          className={`flex items-center gap-2 rounded-md px-2 py-1 text-[14px] ${active ? "bg-primary/12 font-medium text-primary" : c.unreadCount ? "font-semibold hover:bg-surface" : "text-muted hover:bg-surface hover:text-text"}`}>
          {c.channel ? <ChannelIcon type={c.channel.type} /> : c.people[0] && c.type === "DIRECT"
            ? <PersonAvatar person={c.people[0]} showPresence className="size-5 text-[9px]" />
            : <span className="flex size-5 items-center justify-center rounded bg-border text-[10px]">{c.memberCount}</span>}
          <span className="min-w-0 flex-1 truncate">{c.name}</span>
          {badge > 0 && <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold text-on-primary" aria-label={`${badge} unread`}>{badge > 99 ? "99+" : badge}</span>}
        </Link>
      </li>
    );
  };
  const heading = (title: string, action: string, show: boolean, onClick: () => void) => (
    <div className="mt-3 flex items-center justify-between pl-2">
      <h2 className="text-xs font-medium text-muted">{title}</h2>
      {show && <button onClick={onClick} aria-label={action} className="rounded p-1 text-muted hover:bg-surface hover:text-text"><Plus className="size-4" /></button>}
    </div>
  );

  return (
    <>
      {heading("Channels", "New channel", can("channel.create"), () => setDialog("channel"))}
      <ul>{channels.map(row)}</ul>
      {can("channel.join") && (
        <Link href={`${base}/channels`} onClick={() => close(false)} className="flex items-center gap-2 rounded-md px-2 py-1 text-[13px] text-muted hover:bg-surface hover:text-text">
          <Search className="size-3.5" />Browse channels
        </Link>
      )}
      {heading("Direct messages", "New message", can("member.view") && can("message.send"), () => setDialog("message"))}
      <ul>{direct.map(row)}</ul>
      <NewChannelDialog open={dialog === "channel"} onClose={() => setDialog(null)} />
      <NewMessageDialog open={dialog === "message"} onClose={() => setDialog(null)} />
    </>
  );
}
