"use client";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import type { MemberResponse } from "@persend/shared";
import { Alert, Avatar, Button, EmptyState, Input, Loading, Select } from "@persend/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useDeferredValue, useState } from "react";
import { Page, PRESENCE, useWorkspace } from "../../../../../components/workspace";
import { useStartConversation } from "../../../../../components/chat/dialogs";
import { useLive } from "../../../../../lib/live";
import { api, errorMessage } from "../../../../../lib/api";
import { useDepartments } from "../../../../../lib/queries";

const photo = (orgId: string, m: MemberResponse) => (m.hasAvatar ? `/api/v1/organizations/${orgId}/members/${m.id}/avatar` : undefined);

function Profile({ orgId, member }: { orgId: string; member: MemberResponse }) {
  const { org, can } = useWorkspace();
  const start = useStartConversation();
  const state = useLive((s) => s.presence[member.id]);
  const rows = [
    ["Email", member.email], ["Phone", member.phone], ["Department", member.department?.name], ["Location", member.workLocation],
    ["Employee ID", member.employeeId], ["Time zone", member.timeZone], ["Role", member.roles.map((r) => r.name).join(", ")],
  ].filter((r): r is [string, string] => Boolean(r[1]));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Avatar name={member.fullName} src={photo(orgId, member)} presence={state ? PRESENCE[state]!.presence : undefined} className="size-16 text-lg" />
        <div className="min-w-0">
          <p className="truncate text-[17px] font-semibold">{member.fullName}</p>
          <p className="text-[13px] text-muted">{member.jobTitle ?? "No title yet"}</p>
          {member.customText && <p className="text-[13px]">{member.customText}</p>}
        </div>
      </div>
      {can("member.view") && can("message.send") && member.status === "ACTIVE" && member.id !== org.membership.memberId && (
        <Button disabled={start.isPending} onClick={() => start.mutate([member.id])}>Send message</Button>
      )}
      {start.isError && <Alert>{errorMessage(start.error)}</Alert>}
      {member.about && <p className="text-[14px]">{member.about}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
        {rows.map(([term, value]) => (
          <div key={term} className="contents"><dt className="text-muted">{term}</dt><dd className="break-words">{value}</dd></div>
        ))}
      </dl>
    </div>
  );
}

function People() {
  const { org } = useWorkspace();
  const router = useRouter();
  const presence = useLive((s) => s.presence);
  const departmentId = useSearchParams().get("department") ?? "";
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<MemberResponse | null>(null);
  const q = useDeferredValue(search.trim());
  const departments = useDepartments(org.id);
  const members = useInfiniteQuery({
    queryKey: ["org", org.id, "members", q, departmentId],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ ...(q && { q }), ...(departmentId && { departmentId }), ...(pageParam && { cursor: pageParam }) });
      return api<{ data: MemberResponse[]; nextCursor: string | null }>(`/organizations/${org.id}/members?${params}`);
    },
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
  const people = members.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Page title="People" panel={selected ? { title: "Profile", onClose: () => setSelected(null), content: <Profile orgId={org.id} member={selected} /> } : undefined}>
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><Input label="Search people" type="search" placeholder="Name, email or title" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          <Select label="Department" value={departmentId} onChange={(e) => router.replace(`/w/${org.slug}/people${e.target.value ? `?department=${e.target.value}` : ""}`)}>
            <option value="">All departments</option>
            {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </div>
        {members.isError && <Alert>{errorMessage(members.error)}</Alert>}
        {members.isPending && <Loading />}
        {members.data && people.length === 0 && <EmptyState title="No one matches">Try a different name or department.</EmptyState>}
        {people.length > 0 && (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
            {people.map((m) => (
              <li key={m.id}>
                <button onClick={() => setSelected(m)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-sidebar focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
                  <Avatar name={m.fullName} src={photo(org.id, m)} presence={presence[m.id] ? PRESENCE[presence[m.id]!]!.presence : undefined} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{m.fullName}{m.status !== "ACTIVE" && <span className="ml-2 text-xs text-danger">{m.status.toLowerCase()}</span>}</span>
                    <span className="block truncate text-xs text-muted">{[m.jobTitle, m.email].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="hidden text-xs text-muted sm:block">{m.department?.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {members.hasNextPage && <Button variant="secondary" onClick={() => members.fetchNextPage()}>Load more</Button>}
      </div>
    </Page>
  );
}

export default function Route() {
  return <Suspense fallback={<Loading />}><People /></Suspense>;
}
