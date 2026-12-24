"use client";
import type { ConversationDetail, MessageResponse } from "@persend/shared";
import { CallButton } from "../../../../../../components/meetings/call-button";
import { Alert, Button, EmptyState, Loading } from "@persend/ui";
import { Info } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Composer } from "../../../../../../components/chat/composer";
import { DetailsPanel } from "../../../../../../components/chat/details";
import { Message, PersonAvatar } from "../../../../../../components/chat/message";
import { Pending } from "../../../../../../components/chat/pending";
import { ConversationIcon } from "../../../../../../components/chat/conversation-icon";
import { PersonLink } from "../../../../../../components/person-link";
import { ThreadPanel } from "../../../../../../components/chat/thread";
import { Page, useWorkspace } from "../../../../../../components/workspace";
import { api, errorMessage } from "../../../../../../lib/api";
import { emit, useLive } from "../../../../../../lib/live";
import { useConversation, useMessages, useOutbox, useSend } from "../../../../../../lib/messaging";
import { useAction } from "../../../../../../lib/queries";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

function Typing({ conversation }: { conversation: ConversationDetail }) {
  const typing = useLive((s) => s.typing[conversation.id]);
  const names = conversation.participants.filter((p) => typing?.[p.id]).map((p) => p.name);
  const text = names.length > 2 ? "Several people are typing…" : names.length ? `${names.join(" and ")} ${names.length > 1 ? "are" : "is"} typing…` : "";
  return <p aria-live="polite" className="h-5 px-2 text-xs text-muted">{text}</p>;
}

/** Sent, delivered or read, for your latest message in a direct or group conversation. */
function Receipt({ conversation, message, self }: { conversation: ConversationDetail; message: MessageResponse; self: string }) {
  const others = conversation.participants.filter((p) => p.id !== self);
  if (!others.length) return null;
  const read = others.every((p) => p.lastReadSeq >= message.seq);
  const delivered = others.every((p) => Math.max(p.lastDeliveredSeq, p.lastReadSeq) >= message.seq);
  return <p className="px-2 pl-14 text-xs text-muted">{read ? "Read" : delivered ? "Delivered" : "Sent"}</p>;
}

function Conversation({ conversation }: { conversation: ConversationDetail }) {
  const { org } = useWorkspace();
  const self = org.membership.memberId;
  const { id } = conversation;
  const [panel, setPanel] = useState<{ thread: string } | "details" | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const messages = useMessages(org.id, id, conversation.joined);
  const connected = useLive((s) => s.connected);
  const pending = useOutbox((s) => s.items).filter((i) => i.conversationId === id && !i.threadRootId);
  const { send } = useSend(org.id);
  const join = useAction(() => api(`/organizations/${org.id}/conversations/${id}/join`, { method: "POST" }), [["org", org.id]]);
  const list = messages.data ? [...messages.data.pages].reverse().flatMap((p) => p.data) : [];
  const people = conversation.participants;
  // Where reading stopped when the conversation was opened.
  const [unreadFrom] = useState(conversation.lastReadSeq);
  const firstUnread = list.find((m) => m.seq > unreadFrom && m.sender.id !== self)?.id;
  const mine = [...list].reverse().find((m) => m.sender.id === self && !m.deletedAt);

  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [list.length, pending.length]);

  // Mark as read once the newest message is actually on screen.
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible");
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const newest = Math.max(conversation.lastSeq, list.at(-1)?.seq ?? 0);
  useEffect(() => {
    if (visible && connected && conversation.joined && newest > 0 && atBottom.current) void emit("read:mark", { conversationId: id, seq: newest });
  }, [visible, connected, conversation.joined, id, newest]);

  const description = conversation.channel?.topic;
  const direct = conversation.type === "DIRECT" ? conversation.people[0] : undefined;

  return (
    <Page flush
      title={direct ? <PersonLink id={direct.id}>{conversation.name}</PersonLink> : conversation.name}
      icon={direct ? <PersonLink id={direct.id} decorative><PersonAvatar person={direct} className="size-7" /></PersonLink>
        : <ConversationIcon conversation={conversation} className={conversation.channel && !conversation.picture ? "size-4" : "size-7"} />}
      actions={conversation.joined && (
        <>
          <CallButton conversationId={id} title={conversation.name} canStart={conversation.canPost} />
          <Button variant="ghost" size="sm" aria-label="Conversation details" aria-pressed={panel === "details"} onClick={() => setPanel(panel === "details" ? null : "details")}>
            <Info className="size-5" />
          </Button>
        </>
      )}
      panel={panel === null ? undefined : {
        title: panel === "details" ? "Details" : "Thread",
        onClose: () => setPanel(null),
        content: panel === "details"
          ? <DetailsPanel conversation={conversation} />
          : <ThreadPanel key={panel.thread} conversationId={id} rootId={panel.thread} people={people} canPost={conversation.canPost} />,
      }}>
      {description && <p className="truncate border-b border-border px-4 py-1 text-xs text-muted">{description}</p>}
      {!connected && <p role="status" className="bg-warning/15 px-4 py-1 text-xs">Connecting… new messages may be delayed.</p>}
      {!conversation.joined ? (
        <div className="flex flex-col items-center gap-3 p-10 text-center">
          <p className="text-[14px] text-muted">{conversation.channel?.description ?? "You haven't joined this channel."}</p>
          {join.isError && <Alert>{errorMessage(join.error)}</Alert>}
          <Button onClick={() => join.mutate()}>Join channel</Button>
        </div>
      ) : (
        <>
          <div ref={scroller} role="log" aria-label="Messages" className="min-h-0 flex-1 overflow-y-auto px-2 py-3"
            // Pictures arrive after their message; stay at the bottom when one grows the list.
            onLoadCapture={() => { const el = scroller.current; if (el && atBottom.current) el.scrollTop = el.scrollHeight; }}
            onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
            {messages.hasNextPage && (
              <div className="mb-2 text-center">
                <Button variant="secondary" size="sm" disabled={messages.isFetchingNextPage} onClick={() => messages.fetchNextPage()}>Load earlier messages</Button>
              </div>
            )}
            {messages.isPending && <Loading />}
            {messages.isError && <Alert>{errorMessage(messages.error)}</Alert>}
            {messages.data && list.length === 0 && pending.length === 0 && <EmptyState title="No messages yet">Start the conversation.</EmptyState>}
            {list.map((m, i) => (
              <Fragment key={m.id}>
                {(i === 0 || day(m.createdAt) !== day(list[i - 1]!.createdAt)) && <p className="my-2 text-center text-xs font-medium text-muted">{day(m.createdAt)}</p>}
                {m.id === firstUnread && <p className="my-1 border-t border-danger pt-0.5 text-right text-xs font-medium text-danger">New</p>}
                <Message message={m} people={people} canPost={conversation.canPost} editing={editing === m.id} onEdit={setEditing}
                  onOpenThread={(rootId) => setPanel({ thread: rootId })} />
              </Fragment>
            ))}
            {conversation.type !== "CHANNEL" && mine && mine.id === list.at(-1)?.id && <Receipt conversation={conversation} message={mine} self={self} />}
            <Pending items={pending} />
          </div>
          <div className="shrink-0 px-3 pb-2">
            <Typing conversation={conversation} />
            {conversation.canPost ? (
              <Composer key={id} conversationId={id} label={`Message ${conversation.channel ? "#" : ""}${conversation.name}`} people={people.filter((p) => p.id !== self)}
                onSubmit={(content, files) => { atBottom.current = true; send(id, content, files); }}
                onTyping={(typing) => void emit(typing ? "typing:start" : "typing:stop", { conversationId: id })}
                onEditLast={() => mine && setEditing(mine.id)} />
            ) : (
              <p className="rounded-xl border border-border bg-surface p-3 text-center text-[13px] text-muted">
                {conversation.channel?.archived ? "This channel is archived." : conversation.channel?.type === "ANNOUNCEMENT" ? "Only announcers can post here." : "You can read but not post here."}
              </p>
            )}
          </div>
        </>
      )}
    </Page>
  );
}

export default function Route() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const { org } = useWorkspace();
  const conversation = useConversation(org.id, conversationId);
  if (conversation.data && !conversation.isError) return <Conversation key={conversationId} conversation={conversation.data} />;
  return (
    <Page title="Conversation">
      {conversation.isError ? (
        <div className="mx-auto flex max-w-sm flex-col gap-3">
          <Alert>{errorMessage(conversation.error)}</Alert>
          <Link href={`/w/${org.slug}`} className="text-[13px] text-secondary">Back to home</Link>
        </div>
      ) : <Loading />}
    </Page>
  );
}
