"use client";
import { useQuery } from "@tanstack/react-query";
import type { ConversationResponse } from "@persend/shared";
import { Alert, Button, EmptyState, Loading } from "@persend/ui";
import { useRouter } from "next/navigation";
import { ConversationIcon } from "../../../../../components/chat/conversation-icon";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { useAction } from "../../../../../lib/queries";

export default function Channels() {
  const { org } = useWorkspace();
  const router = useRouter();
  const channels = useQuery({ queryKey: ["org", org.id, "channels"], queryFn: () => api<ConversationResponse[]>(`/organizations/${org.id}/channels`) });
  const join = useAction(async (id: string) => {
    await api(`/organizations/${org.id}/conversations/${id}/join`, { method: "POST" });
    router.push(`/w/${org.slug}/c/${id}`);
  }, [["org", org.id, "conversations"], ["org", org.id, "channels"]]);

  return (
    <Page title="Browse channels">
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        {channels.isPending && <Loading />}
        {channels.isError && <Alert>{errorMessage(channels.error)}</Alert>}
        {join.isError && <Alert>{errorMessage(join.error)}</Alert>}
        {channels.data?.length === 0 && <EmptyState title="No channels yet">Channels you can join will appear here.</EmptyState>}
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface empty:hidden">
          {channels.data?.sort((a, b) => a.name.localeCompare(b.name)).map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-3">
              <ConversationIcon conversation={c} className={c.picture ? "size-6" : "size-4"} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium">{c.name}</span>
                <span className="block truncate text-xs text-muted">
                  {c.memberCount} {c.memberCount === 1 ? "member" : "members"}{c.channel!.archived && " · archived"}{c.channel!.description && ` · ${c.channel!.description}`}
                </span>
              </span>
              {c.joined
                ? <Button variant="secondary" size="sm" aria-label={`Open ${c.name}`} onClick={() => router.push(`/w/${org.slug}/c/${c.id}`)}>Open</Button>
                : <Button size="sm" aria-label={`Join ${c.name}`} disabled={c.channel!.archived || join.isPending} onClick={() => join.mutate(c.id)}>Join</Button>}
            </li>
          ))}
        </ul>
      </div>
    </Page>
  );
}
