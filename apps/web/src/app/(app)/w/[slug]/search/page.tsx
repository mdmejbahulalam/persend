"use client";
import { PersonLink } from "../../../../../components/person-link";
import { useQuery } from "@tanstack/react-query";
import type { SearchResponse } from "@persend/shared";
import { Alert, Button, EmptyState, Input, Loading } from "@persend/ui";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { fileUrl } from "../../../../../components/chat/attachments";
import { useStartConversation } from "../../../../../components/chat/dialogs";
import { RichText } from "../../../../../components/chat/rich-text";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (!count) return null;
  return (
    <section aria-label={title}>
      <h2 className="mb-1 text-[13px] font-semibold text-muted">{title}</h2>
      <ul className="divide-y divide-border rounded-xl border border-border bg-surface">{children}</ul>
    </section>
  );
}

export default function Search() {
  const { org } = useWorkspace();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const start = useStartConversation();
  const results = useQuery({
    queryKey: ["org", org.id, "search", q], enabled: q.length > 0,
    queryFn: () => api<SearchResponse>(`/organizations/${org.id}/search?q=${encodeURIComponent(q)}`),
  });
  const data = results.data;
  const none = data && !(data.messages.length + data.people.length + data.channels.length + data.files.length + data.announcements.length + data.tasks.length);
  const base = `/w/${org.slug}`;

  return (
    <Page title="Search">
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <form role="search" className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); setQ(text.trim()); }}>
          <div className="flex-1"><Input label="Search this workspace" type="search" maxLength={200} autoFocus value={text} onChange={(e) => setText(e.target.value)} hint="Narrow messages with from:name, in:#channel, after:2026-01-31, before:, has:file or has:link" /></div>
          <Button type="submit" className="self-center">Search</Button>
        </form>
        {start.isError && <Alert>{errorMessage(start.error)}</Alert>}
        {results.isFetching && <Loading label="Searching…" />}
        {results.isError && <Alert>{errorMessage(results.error)}</Alert>}
        {none && !results.isFetching && <EmptyState title="No results">Try different words.</EmptyState>}
        {data && (
          <>
            <Group title="Messages" count={data.messages.length}>
              {data.messages.map((m) => (
                <li key={m.id} className="px-4 py-2">
                  <Link href={`${base}/c/${m.conversationId}`} className="text-xs font-medium text-secondary">{m.conversationName}</Link>
                  <p className="text-xs text-muted"><PersonLink id={m.sender.id}>{m.sender.name}</PersonLink> · {new Date(m.createdAt).toLocaleString()}</p>
                  <div className="text-[14px]">{m.content && <RichText node={m.content} />}</div>
                </li>
              ))}
            </Group>
            <Group title="People" count={data.people.length}>
              {data.people.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-2 text-[14px]">
                  <span className="min-w-0 truncate"><PersonLink id={p.id}>{p.name}</PersonLink> <span className="text-xs text-muted">{p.jobTitle ?? p.email}</span></span>
                  {p.id !== org.membership.memberId && <Button variant="secondary" size="sm" aria-label={`Message ${p.name}`} onClick={() => start.mutate([p.id])}>Message</Button>}
                </li>
              ))}
            </Group>
            <Group title="Channels" count={data.channels.length}>
              {data.channels.map((c) => (
                <li key={c.id} className="px-4 py-2 text-[14px]">
                  <Link href={`${base}/c/${c.id}`} className="font-medium hover:underline">#{c.name}</Link>
                  <span className="text-xs text-muted"> {c.joined ? "" : "· not joined "}{c.description}</span>
                </li>
              ))}
            </Group>
            <Group title="Files" count={data.files.length}>
              {data.files.map((f) => (
                <li key={f.id} className="px-4 py-2 text-[14px]">
                  <a href={fileUrl(org.id, f.id)} target="_blank" rel="noopener" download={f.isImage ? undefined : f.name} className="hover:underline">{f.name}</a>
                </li>
              ))}
            </Group>
            <Group title="Tasks" count={data.tasks.length}>
              {data.tasks.map((t) => (
                <li key={t.id} className="px-4 py-2 text-[14px]">
                  <Link href={`${base}/projects/${t.projectId}?task=${t.id}`} className="hover:underline">{t.title}</Link>
                  <span className="text-xs text-muted"> · {t.projectName}</span>
                </li>
              ))}
            </Group>
            <Group title="Announcements" count={data.announcements.length}>
              {data.announcements.map((a) => <li key={a.id} className="px-4 py-2 text-[14px]"><Link href={`${base}/announcements`} className="hover:underline">{a.title}</Link></li>)}
            </Group>
          </>
        )}
      </div>
    </Page>
  );
}
