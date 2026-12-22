"use client";
import { useQuery } from "@tanstack/react-query";
import type { SavedItemResponse } from "@persend/shared";
import { Alert, Button, EmptyState, Input, Loading, Textarea } from "@persend/ui";
import Link from "next/link";
import { useState } from "react";
import { Attachments } from "../../../../../components/chat/attachments";
import { RichText } from "../../../../../components/chat/rich-text";
import { Card } from "../../../../../components/settings-tabs";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { useAction } from "../../../../../lib/queries";

export default function Saved() {
  const { org } = useWorkspace();
  const base = `/organizations/${org.id}/saved`;
  const [form, setForm] = useState({ title: "", url: "", body: "" });
  const items = useQuery({ queryKey: ["org", org.id, "saved"], queryFn: () => api<SavedItemResponse[]>(base) });
  const keys = [["org", org.id, "saved"]];
  const add = useAction(async () => {
    await api(base, {
      method: "POST",
      body: form.url ? { type: "LINK", title: form.title, url: form.url } : { type: "NOTE", title: form.title, body: form.body },
    });
    setForm({ title: "", url: "", body: "" });
  }, keys);
  const remove = useAction((id: string) => api(`${base}/${id}`, { method: "DELETE" }), keys);

  return (
    <Page title="Saved">
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        <p className="text-[13px] text-muted">Only you can see what you save.</p>
        {items.isPending && <Loading />}
        {items.isError && <Alert>{errorMessage(items.error)}</Alert>}
        {remove.isError && <Alert>{errorMessage(remove.error)}</Alert>}
        {items.data?.length === 0 && <EmptyState title="Nothing saved yet">Use “Save for later” on a message, or add a note below.</EmptyState>}
        {items.data?.map((item) => (
          <article key={item.id} aria-label={item.title} className="rounded-xl border border-border bg-surface p-4">
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-[14px] font-semibold">{item.title}</h2>
              <Button variant="ghost" size="sm" aria-label={`Remove ${item.title}`} onClick={() => remove.mutate(item.id)}>Remove</Button>
            </div>
            {item.url && <a href={item.url} target="_blank" rel="noopener noreferrer nofollow" className="text-[14px] break-all text-secondary hover:underline">{item.url}</a>}
            {item.body && <p className="text-[14px] whitespace-pre-wrap">{item.body}</p>}
            {item.message?.content && (
              <div className="text-[15px]">
                <RichText node={item.message.content} />
                <Attachments files={item.message.attachments} />
                <Link href={`/w/${org.slug}/c/${item.message.conversationId}`} className="text-xs text-secondary">Open conversation</Link>
              </div>
            )}
            {item.file && <Attachments files={[item.file]} />}
          </article>
        ))}
        <Card title="Add a note or link">
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
            {add.isError && <Alert>{errorMessage(add.error)}</Alert>}
            <Input label="Title" required maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <Input label="Link (optional)" type="url" maxLength={2000} value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
            {!form.url && <Textarea label="Note" maxLength={5000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />}
            <Button type="submit" className="self-start" disabled={add.isPending}>Save</Button>
          </form>
        </Card>
      </div>
    </Page>
  );
}
