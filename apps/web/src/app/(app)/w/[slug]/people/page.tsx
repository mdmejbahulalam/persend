"use client";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import type { MemberResponse } from "@persend/shared";
import { Alert, Avatar, Button, EmptyState, Input, Loading, Select } from "@persend/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useDeferredValue, useState } from "react";
import { PersonLink } from "../../../../../components/person-link";
import { photo } from "../../../../../components/profile";
import { Page, PRESENCE, useWorkspace } from "../../../../../components/workspace";
import { useLive } from "../../../../../lib/live";
import { api, errorMessage } from "../../../../../lib/api";
import { useDepartments } from "../../../../../lib/queries";

function People() {
  const { org } = useWorkspace();
  const router = useRouter();
  const presence = useLive((s) => s.presence);
  const departmentId = useSearchParams().get("department") ?? "";
  const [search, setSearch] = useState("");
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
    <Page title="People">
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
                <PersonLink id={m.id} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-sidebar focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
                  <Avatar name={m.fullName} src={photo(org.id, m)} presence={presence[m.id] ? PRESENCE[presence[m.id]!]!.presence : undefined} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{m.fullName}{m.status !== "ACTIVE" && <span className="ml-2 text-xs text-danger">{m.status.toLowerCase()}</span>}</span>
                    <span className="block truncate text-xs text-muted">{[m.jobTitle, m.email].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="hidden text-xs text-muted sm:block">{m.department?.name}</span>
                </PersonLink>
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
