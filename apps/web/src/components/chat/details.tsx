"use client";
import { useQuery } from "@tanstack/react-query";
import type { ConversationDetail, DocumentSummary, MessageResponse } from "@persend/shared";
import { Alert, Button, Dialog, Input, Loading, Select } from "@persend/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useAction } from "../../lib/queries";
import { ChannelWebhooks } from "../collaboration-settings";
import { useWorkspace } from "../workspace";
import { PersonLink } from "../person-link";
import { Appearance } from "./appearance";
import { PeoplePicker } from "./dialogs";
import { PersonAvatar, time } from "./message";
import { RichText } from "./rich-text";

function NotifyPreference({ base }: { base: string }) {
  const key = ["preference", base];
  const current = useQuery({ queryKey: key, queryFn: () => api<{ level: string | null; mutedUntil: string | null }>(`${base}/preferences`) });
  const save = useAction((body: object) => api(`${base}/preferences`, { method: "PUT", body }), [key]);
  if (!current.data) return null;
  const { level, mutedUntil } = current.data;
  const value = mutedUntil ? "MUTED" : (level ?? "");
  return (
    <div>
      {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
      <Select label="Notify me" value={value} disabled={save.isPending}
        onChange={(e) => save.mutate(e.target.value === "MUTED"
          ? { level, muteMinutes: 60 * 24 * 7 }
          : { level: e.target.value || null, muteMinutes: null })}>
        <option value="">Use my default</option>
        <option value="ALL">About every message</option>
        <option value="MENTIONS">About mentions and replies</option>
        <option value="NONE">Never</option>
        <option value="MUTED">Mute for a week</option>
      </Select>
    </div>
  );
}

function ChannelDocuments({ conversationId }: { conversationId: string }) {
  const { org } = useWorkspace();
  const documents = useQuery({ queryKey: ["org", org.id, "documents"], queryFn: () => api<DocumentSummary[]>(`/organizations/${org.id}/documents`) });
  const own = documents.data?.filter((d) => d.conversationId === conversationId) ?? [];
  return (
    <section>
      <h3 className="mb-1 font-semibold">Documents</h3>
      {own.map((d) => <Link key={d.id} href={`/w/${org.slug}/docs/${d.id}`} className="block truncate py-0.5 text-secondary">{d.title}</Link>)}
      {documents.data && !own.length && <p className="text-muted">None yet. Create one under Documents.</p>}
    </section>
  );
}

export function DetailsPanel({ conversation }: { conversation: ConversationDetail }) {
  const { org } = useWorkspace();
  const router = useRouter();
  const base = `/organizations/${org.id}/conversations/${conversation.id}`;
  const keys = [["org", org.id, "conversation", conversation.id], ["org", org.id, "conversations"], ["org", org.id, "channels"]];
  const channel = conversation.channel;
  const self = org.membership.memberId;
  const [adding, setAdding] = useState<string[] | null>(null);
  const [topic, setTopic] = useState(channel?.topic ?? "");
  const pins = useQuery({ queryKey: ["org", org.id, "pins", conversation.id], queryFn: () => api<MessageResponse[]>(`${base}/pins`) });
  const save = useAction((body: object) => api(base, { method: "PATCH", body }), keys);
  const add = useAction(async () => {
    await api(`${base}/members`, { method: "POST", body: { memberIds: adding } });
    setAdding(null);
  }, keys);
  const remove = useAction(async (memberId: string) => {
    await api(`${base}/members/${memberId}`, { method: "DELETE" });
    if (memberId === self) router.push(`/w/${org.slug}`);
  }, keys);
  const error = save.error ?? add.error ?? remove.error;
  // Project channels follow project membership.
  const fixed = !channel || channel.isDefault || channel.type === "PROJECT";

  return (
    <div className="flex flex-col gap-5 text-[14px]">
      {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
      {channel?.description && <p>{channel.description}</p>}
      {channel && conversation.canManage && (
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ topic: topic || null }); }}>
          <div className="flex-1"><Input label="Topic" maxLength={120} value={topic} onChange={(e) => setTopic(e.target.value)} /></div>
          <Button type="submit" variant="secondary">Set</Button>
        </form>
      )}

      {(channel ? conversation.canManage : conversation.type === "GROUP") && <Appearance conversation={conversation} />}

      <NotifyPreference base={base} />

      <section>
        <h3 className="mb-1 font-semibold">Pinned</h3>
        {pins.isPending && <Loading />}
        {pins.data?.length === 0 && <p className="text-muted">Nothing pinned.</p>}
        {pins.data?.map((m) => (
          <div key={m.id} className="mb-2 rounded-lg border border-border p-2">
            <p className="text-xs text-muted"><PersonLink id={m.sender.id}>{m.sender.name}</PersonLink> · {time(m.createdAt)}</p>
            {m.content && <RichText node={m.content} />}
          </div>
        ))}
      </section>

      {channel && <ChannelDocuments conversationId={conversation.id} />}
      {channel && !channel.archived && conversation.canManage && <ChannelWebhooks base={base} />}

      <section>
        <div className="mb-1 flex items-center justify-between">
          <h3 className="font-semibold">People · {conversation.participants.length}</h3>
          {channel && !channel.archived && channel.type !== "PROJECT" && <Button variant="secondary" size="sm" onClick={() => setAdding([])}>Add people</Button>}
        </div>
        <ul>
          {conversation.participants.map((p) => (
            <li key={p.id} className="group flex items-center gap-2 py-1">
              <PersonLink id={p.id} decorative><PersonAvatar person={p} showPresence className="size-7" /></PersonLink>
              <span className="min-w-0 flex-1 truncate"><PersonLink id={p.id}>{p.name}</PersonLink>{p.id === self && " (you)"}</span>
              {p.role === "MANAGER" && <span className="text-xs text-muted">Manager</span>}
              {!fixed && conversation.canManage && p.id !== self && (
                <Button variant="ghost" size="sm" aria-label={`Remove ${p.name}`} onClick={() => remove.mutate(p.id)}>Remove</Button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {!fixed && (
        <div className="flex flex-col items-start gap-2 border-t border-border pt-3">
          <Button variant="secondary" onClick={() => confirm(`Leave #${conversation.name}?`) && remove.mutate(self)}>Leave channel</Button>
          {conversation.canManage && (
            <Button variant="ghost" className="text-danger" onClick={() => confirm(channel.archived ? "Reopen this channel?" : "Archive this channel? No one will be able to post.") && save.mutate({ archived: !channel.archived })}>
              {channel.archived ? "Unarchive channel" : "Archive channel"}
            </Button>
          )}
        </div>
      )}

      <Dialog open={adding !== null} title="Add people" onClose={() => setAdding(null)}>
        {adding !== null && (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
            <PeoplePicker selected={adding} onChange={setAdding} exclude={conversation.participants.map((p) => p.id)} />
            <Button type="submit" disabled={!adding.length || add.isPending}>Add</Button>
          </form>
        )}
      </Dialog>
    </div>
  );
}
