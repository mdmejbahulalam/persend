"use client";
import { useQuery } from "@tanstack/react-query";
import { plainText, type ReminderResponse, type ScheduledMessageResponse } from "@persend/shared";
import { Alert, Button, EmptyState, Loading } from "@persend/ui";
import Link from "next/link";
import { Card } from "../../../../../components/settings-tabs";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { dateTime, useDrafts } from "../../../../../lib/collaboration";
import { useConversations } from "../../../../../lib/messaging";
import { useAction } from "../../../../../lib/queries";

export default function Later() {
  const { org } = useWorkspace();
  const base = `/organizations/${org.id}`;
  const conversations = useConversations(org.id);
  const drafts = useDrafts(org.id);
  const scheduled = useQuery({ queryKey: ["org", org.id, "scheduled"], queryFn: () => api<ScheduledMessageResponse[]>(`${base}/scheduled-messages`), refetchInterval: 30_000 });
  const reminders = useQuery({ queryKey: ["org", org.id, "reminders"], queryFn: () => api<ReminderResponse[]>(`${base}/reminders`), refetchInterval: 30_000 });
  const keys = [["org", org.id]];
  const sendNow = useAction((id: string) => api(`${base}/scheduled-messages/${id}/send`, { method: "POST" }), keys);
  const unschedule = useAction((id: string) => api(`${base}/scheduled-messages/${id}`, { method: "DELETE" }), keys);
  const forget = useAction((id: string) => api(`${base}/reminders/${id}`, { method: "DELETE" }), keys);
  const discard = useAction((d: { conversationId: string; threadRootId: string | null }) =>
    api(`${base}/conversations/${d.conversationId}/draft`, { method: "PUT", body: { content: null, threadRootId: d.threadRootId } }), keys);
  const where = (id: string) => {
    const c = conversations.data?.find((x) => x.id === id);
    return (
      <Link href={`/w/${org.slug}/c/${id}`} className="text-xs font-medium text-secondary">{c ? (c.channel ? `#${c.name}` : c.name) : "Open conversation"}</Link>
    );
  };
  const error = sendNow.error ?? unschedule.error ?? forget.error ?? discard.error;
  const empty = <p className="text-[13px] text-muted">Nothing here.</p>;

  return (
    <Page title="Later">
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
        {drafts.data?.length === 0 && scheduled.data?.length === 0 && reminders.data?.length === 0 && (
          <EmptyState title="Nothing waiting">Drafts, scheduled messages and reminders show up here.</EmptyState>
        )}
        <Card title="Scheduled messages">
          {scheduled.isPending ? <Loading /> : !scheduled.data?.length ? empty : (
            <ul className="divide-y divide-border">
              {scheduled.data.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    {where(m.conversationId)}
                    <span className="block truncate text-[14px]">{plainText(m.content)}</span>
                    <span className={`block text-xs ${m.error ? "text-danger" : "text-muted"}`}>{m.error ? `Not sent: ${m.error}` : `Sends ${dateTime(m.sendAt)}`}</span>
                  </span>
                  <Button variant="secondary" size="sm" onClick={() => sendNow.mutate(m.id)}>Send now</Button>
                  <Button variant="ghost" size="sm" onClick={() => unschedule.mutate(m.id)}>Delete</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Reminders">
          {reminders.isPending ? <Loading /> : !reminders.data?.length ? empty : (
            <ul className="divide-y divide-border">
              {reminders.data.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px]">{r.note || r.preview || "Reminder"}</span>
                    <span className="block text-xs text-muted">{dateTime(r.remindAt)}</span>
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => forget.mutate(r.id)}>Delete</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Drafts">
          {drafts.isPending ? <Loading /> : !drafts.data?.length ? empty : (
            <ul className="divide-y divide-border">
              {drafts.data.map((d) => (
                <li key={`${d.conversationId}:${d.threadRootId}`} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    {where(d.conversationId)}{d.threadRootId && <span className="text-xs text-muted"> · thread reply</span>}
                    <span className="block truncate text-[14px]">{plainText(d.content)}</span>
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => discard.mutate(d)}>Delete</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </Page>
  );
}
