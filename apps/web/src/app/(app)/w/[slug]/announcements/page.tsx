"use client";
import { PersonLink } from "../../../../../components/person-link";
import { useQuery } from "@tanstack/react-query";
import type { AnnouncementResponse, TeamResponse } from "@persend/shared";
import { Alert, Button, Dialog, EmptyState, Input, Loading, Select, Textarea } from "@persend/ui";
import { useState } from "react";
import { RichText } from "../../../../../components/chat/rich-text";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { useAction, useDepartments } from "../../../../../lib/queries";

const blank = { title: "", body: "", audience: "ORGANIZATION", publishAt: "", expiresAt: "", pinned: false, requiresAck: false };
const iso = (local: string) => (local ? new Date(local).toISOString() : null);

function NewAnnouncement({ onClose }: { onClose: () => void }) {
  const { org } = useWorkspace();
  const [form, setForm] = useState(blank);
  const departments = useDepartments(org.id, true);
  const teams = useQuery({ queryKey: ["org", org.id, "teams"], queryFn: () => api<TeamResponse[]>(`/organizations/${org.id}/teams`) });
  const create = useAction(async () => {
    const [target, targetId] = form.audience.split(":");
    await api(`/organizations/${org.id}/announcements`, {
      method: "POST",
      body: { title: form.title, body: form.body, target, targetId: targetId ?? null, pinned: form.pinned, requiresAck: form.requiresAck, publishAt: iso(form.publishAt), expiresAt: iso(form.expiresAt) },
    });
    onClose();
  }, [["org", org.id, "announcements"]]);
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
      {create.isError && <Alert>{errorMessage(create.error)}</Alert>}
      <Input label="Title" required minLength={2} maxLength={140} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
      <Textarea label="Message" required maxLength={8000} rows={5} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
      <Select label="Audience" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}>
        <option value="ORGANIZATION">Everyone</option>
        {departments.data?.map((d) => <option key={d.id} value={`DEPARTMENT:${d.id}`}>Department: {d.name}</option>)}
        {teams.data?.map((t) => <option key={t.id} value={`TEAM:${t.id}`}>Team: {t.name}</option>)}
      </Select>
      <Input label="Publish at (empty means now)" type="datetime-local" value={form.publishAt} onChange={(e) => setForm({ ...form, publishAt: e.target.value })} />
      <Input label="Expires (optional)" type="datetime-local" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} />Pin to the top</label>
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={form.requiresAck} onChange={(e) => setForm({ ...form, requiresAck: e.target.checked })} />Ask people to acknowledge</label>
      <Button type="submit" disabled={create.isPending}>{form.publishAt ? "Schedule" : "Publish"}</Button>
    </form>
  );
}

export default function Announcements() {
  const { org, can } = useWorkspace();
  const [creating, setCreating] = useState(false);
  const base = `/organizations/${org.id}/announcements`;
  const list = useQuery({ queryKey: ["org", org.id, "announcements"], queryFn: () => api<AnnouncementResponse[]>(base) });
  const keys = [["org", org.id, "announcements"], ["org", org.id, "notifications"]];
  const acknowledge = useAction((id: string) => api(`${base}/${id}/acknowledge`, { method: "POST" }), keys);
  const remove = useAction((id: string) => api(`${base}/${id}`, { method: "DELETE" }), keys);
  const error = acknowledge.error ?? remove.error;

  return (
    <Page title="Announcements" actions={can("announcement.publish") && <Button size="sm" onClick={() => setCreating(true)}>New announcement</Button>}>
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        {list.isPending && <Loading />}
        {list.isError && <Alert>{errorMessage(list.error)}</Alert>}
        {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
        {list.data?.length === 0 && <EmptyState title="No announcements">News for your organization will appear here.</EmptyState>}
        {list.data?.map((a) => (
          <article key={a.id} aria-label={a.title} className="rounded-xl border border-border bg-surface p-4">
            <h2 className="text-[16px] font-semibold">{a.title}</h2>
            <p className="mb-2 text-xs text-muted">
              <PersonLink id={a.author.id}>{a.author.name}</PersonLink> · {a.target} · {a.status === "SCHEDULED" ? `scheduled for ${new Date(a.publishAt!).toLocaleString()}` : a.status === "EXPIRED" ? "expired" : new Date(a.publishedAt!).toLocaleString()}
              {a.pinned && " · pinned"}
            </p>
            <div className="text-[15px]"><RichText node={a.content} /></div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {a.requiresAck && a.status === "PUBLISHED" && (a.acknowledged
                ? <span className="text-xs font-medium text-success">You acknowledged this</span>
                : <Button size="sm" disabled={acknowledge.isPending} onClick={() => acknowledge.mutate(a.id)}>Acknowledge</Button>)}
              {a.acknowledgedBy && <span className="text-xs text-muted" title={a.acknowledgedBy.map((p) => p.name).join(", ")}>{a.acknowledgedBy.length} acknowledged</span>}
              {a.canManage && <Button variant="ghost" size="sm" className="ml-auto text-danger" aria-label={`Delete ${a.title}`} onClick={() => confirm("Delete this announcement?") && remove.mutate(a.id)}>Delete</Button>}
            </div>
          </article>
        ))}
      </div>
      <Dialog open={creating} title="New announcement" onClose={() => setCreating(false)}>
        {creating && <NewAnnouncement onClose={() => setCreating(false)} />}
      </Dialog>
    </Page>
  );
}
