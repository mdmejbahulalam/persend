"use client";
import { useQuery } from "@tanstack/react-query";
import type { DocumentSummary } from "@persend/shared";
import { Alert, Button, Dialog, EmptyState, Input, Loading, Select } from "@persend/ui";
import { FileText } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { dateTime } from "../../../../../lib/collaboration";
import { useConversations } from "../../../../../lib/messaging";
import { useAction } from "../../../../../lib/queries";

export default function Documents() {
  const { org, can } = useWorkspace();
  const router = useRouter();
  const base = `/organizations/${org.id}/documents`;
  const documents = useQuery({ queryKey: ["org", org.id, "documents"], queryFn: () => api<DocumentSummary[]>(base) });
  const channels = useConversations(org.id).data?.filter((c) => c.channel && !c.channel.archived && c.joined) ?? [];
  const guest = org.membership.roles.includes("guest");
  const [form, setForm] = useState<{ title: string; conversationId: string } | null>(null);
  const create = useAction(async () => {
    const { id } = await api<{ id: string }>(base, { method: "POST", body: { title: form!.title, conversationId: form!.conversationId || null } });
    setForm(null);
    router.push(`/w/${org.slug}/docs/${id}`);
  }, [["org", org.id, "documents"]]);
  const where = (id: string | null) => (id ? `#${channels.find((c) => c.id === id)?.name ?? "channel"}` : "Everyone");

  return (
    <Page title="Documents" actions={can("message.send") && <Button size="sm" onClick={() => setForm({ title: "", conversationId: "" })}>New document</Button>}>
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        {documents.isPending && <Loading />}
        {documents.isError && <Alert>{errorMessage(documents.error)}</Alert>}
        {documents.data?.length === 0 && <EmptyState title="No documents yet">Write notes, plans and checklists your team can edit.</EmptyState>}
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface empty:hidden">
          {documents.data?.map((d) => (
            <li key={d.id}>
              <Link href={`/w/${org.slug}/docs/${d.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sidebar">
                <FileText className="size-4 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{d.title}</span>
                  <span className="block text-xs text-muted">{where(d.conversationId)} · {d.updatedBy}, {dateTime(d.updatedAt)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <Dialog open={form !== null} title="New document" onClose={() => setForm(null)}>
        {form && (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
            {create.isError && <Alert>{errorMessage(create.error)}</Alert>}
            <Input label="Title" required maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <Select label="Who can see it" value={form.conversationId} onChange={(e) => setForm({ ...form, conversationId: e.target.value })}>
              {!guest && <option value="">Everyone in the workspace</option>}
              {guest && <option value="">Choose a channel</option>}
              {channels.map((c) => <option key={c.id} value={c.id}>Members of #{c.name}</option>)}
            </Select>
            <Button type="submit" disabled={create.isPending || !form.title.trim()}>Create</Button>
          </form>
        )}
      </Dialog>
    </Page>
  );
}
