"use client";
import { useQuery } from "@tanstack/react-query";
import type { MemberResponse } from "@persend/shared";
import { Alert, Loading } from "@persend/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Profile } from "../../../../../../components/profile";
import { Page, useWorkspace } from "../../../../../../components/workspace";
import { api, errorMessage } from "../../../../../../lib/api";

export default function Route() {
  const { memberId } = useParams<{ memberId: string }>();
  const { org } = useWorkspace();
  const member = useQuery({ queryKey: ["org", org.id, "member", memberId], queryFn: () => api<MemberResponse>(`/organizations/${org.id}/members/${memberId}`) });
  return (
    <Page title="Profile">
      <div className="mx-auto flex max-w-md flex-col gap-4">
        {member.isPending && <Loading />}
        {member.isError && <Alert>{errorMessage(member.error)}</Alert>}
        {member.data && <div className="rounded-xl border border-border bg-surface p-5"><Profile member={member.data} /></div>}
        <Link href={`/w/${org.slug}/people`} className="text-[13px] text-secondary">All people</Link>
      </div>
    </Page>
  );
}
