"use client";
import type { MemberResponse } from "@persend/shared";
import { Alert, Avatar, Button } from "@persend/ui";
import Link from "next/link";
import { useLive } from "../lib/live";
import { errorMessage } from "../lib/api";
import { GuestAccess } from "./collaboration-settings";
import { useStartConversation } from "./chat/dialogs";
import { PRESENCE, useWorkspace } from "./workspace";

export const photo = (orgId: string, m: MemberResponse) => (m.hasAvatar ? `/api/v1/organizations/${orgId}/members/${m.id}/avatar` : undefined);

export function Profile({ member }: { member: MemberResponse }) {
  const { org, can } = useWorkspace();
  const start = useStartConversation();
  const state = useLive((s) => s.presence[member.id]);
  const self = member.id === org.membership.memberId;
  const rows = [
    ["Email", member.email], ["Phone", member.phone], ["Department", member.department?.name], ["Location", member.workLocation],
    ["Employee ID", member.employeeId], ["Time zone", member.timeZone], ["Role", member.roles.map((r) => r.name).join(", ")],
  ].filter((r): r is [string, string] => Boolean(r[1]));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Avatar name={member.fullName} src={photo(org.id, member)} presence={state ? PRESENCE[state]!.presence : undefined} className="size-16 text-lg" />
        <div className="min-w-0">
          <p className="truncate text-[17px] font-semibold">{member.fullName}{self && " (you)"}</p>
          <p className="text-[13px] text-muted">{member.jobTitle ?? "No title yet"}</p>
          {(member.statusEmoji || member.customText) && <p className="text-[13px]">{member.statusEmoji} {member.customText}</p>}
        </div>
      </div>
      {can("member.view") && can("message.send") && member.status === "ACTIVE" && !self && (
        <Button disabled={start.isPending} onClick={() => start.mutate([member.id])}>Send message</Button>
      )}
      {self && <Link href={`/w/${org.slug}/account`} className="text-[13px] text-secondary">Edit your profile</Link>}
      {start.isError && <Alert>{errorMessage(start.error)}</Alert>}
      {can("member.remove") && !self && member.roles.some((r) => r.name === "Guest") && <GuestAccess key={member.expiresAt} member={member} />}
      {member.about && <p className="text-[14px]">{member.about}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
        {rows.map(([term, value]) => (
          <div key={term} className="contents"><dt className="text-muted">{term}</dt><dd className="break-words">{value}</dd></div>
        ))}
      </dl>
    </div>
  );
}
