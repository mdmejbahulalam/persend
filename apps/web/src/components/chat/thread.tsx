"use client";
import { useQuery } from "@tanstack/react-query";
import type { PersonRef } from "@persend/shared";
import { Alert, Loading } from "@persend/ui";
import { useState } from "react";
import { api, errorMessage } from "../../lib/api";
import type { Thread } from "../../lib/live";
import { useOutbox, useSend } from "../../lib/messaging";
import { useWorkspace } from "../workspace";
import { Composer } from "./composer";
import { Message } from "./message";
import { Pending } from "./pending";

export function ThreadPanel({ conversationId, rootId, people, canPost }: { conversationId: string; rootId: string; people: PersonRef[]; canPost: boolean }) {
  const { org } = useWorkspace();
  const [editing, setEditing] = useState<string | null>(null);
  const { send } = useSend(org.id);
  const thread = useQuery({ queryKey: ["org", org.id, "thread", rootId], queryFn: () => api<Thread>(`/organizations/${org.id}/messages/${rootId}/thread`) });
  const pending = useOutbox((s) => s.items).filter((i) => i.threadRootId === rootId);
  if (thread.isError) return <Alert>{errorMessage(thread.error)}</Alert>;
  if (!thread.data) return <Loading />;
  const { root, replies } = thread.data;
  const props = (id: string) => ({ people, canPost, editing: editing === id, onEdit: setEditing });
  return (
    <div className="flex flex-col gap-1">
      <Message message={root} {...props(root.id)} />
      <p className="border-b border-border pb-1 text-xs text-muted">{root.replyCount} {root.replyCount === 1 ? "reply" : "replies"}</p>
      {replies.map((m) => <Message key={m.id} message={m} {...props(m.id)} />)}
      <Pending items={pending} />
      {canPost && !root.deletedAt && (
        <div className="mt-2"><Composer conversationId={conversationId} threadRootId={rootId} label="Reply in thread" people={people} autoFocus onSubmit={(content, files) => send(conversationId, content, files, rootId)} /></div>
      )}
    </div>
  );
}
