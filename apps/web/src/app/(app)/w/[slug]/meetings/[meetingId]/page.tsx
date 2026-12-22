"use client";
import { PersonLink } from "../../../../../../components/person-link";
import { useQuery } from "@tanstack/react-query";
import type { MeetingResponse } from "@persend/shared";
import { Alert, Button, Dialog, Loading } from "@persend/ui";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { PeoplePicker } from "../../../../../../components/chat/dialogs";
import { PersonAvatar } from "../../../../../../components/chat/message";
import { Page, useWorkspace } from "../../../../../../components/workspace";
import { api, errorMessage } from "../../../../../../lib/api";
import { useMeetings } from "../../../../../../lib/meetings";
import { useAction } from "../../../../../../lib/queries";

const Call = dynamic(() => import("../../../../../../components/meetings/call"), { ssr: false, loading: () => <Loading /> });
const STATUS = { SCHEDULED: "Scheduled", LIVE: "Happening now", ENDED: "Ended", CANCELLED: "Cancelled" };

export default function Meeting() {
  const { org } = useWorkspace();
  const { meetingId } = useParams<{ meetingId: string }>();
  const base = `/organizations/${org.id}/meetings/${meetingId}`;
  const self = org.membership.memberId;
  const meeting = useQuery({ queryKey: ["org", org.id, "meeting", meetingId], queryFn: () => api<MeetingResponse>(base), retry: false });
  const available = useMeetings(org.id).data?.available;
  const [inCall, setInCall] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviting, setInviting] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);
  const keys = [["org", org.id, "meeting"], ["org", org.id, "meetings"]];
  const end = useAction(() => api(`${base}/end`, { method: "POST", body: {} }), keys);
  const invite = useAction(async () => { await api(`${base}/invitations`, { method: "POST", body: { memberIds: inviting } }); setInviting(null); }, keys);
  const remove = useAction((memberId: string) => api(`${base}/participants/${memberId}`, { method: "DELETE" }), keys);
  const back = <Link href={`/w/${org.slug}/meetings`} className="text-[13px] text-secondary">All meetings</Link>;

  if (meeting.isError) {
    return (
      <Page title="Meeting">
        <div className="mx-auto flex max-w-sm flex-col gap-3">{notice && <Alert tone="info">{notice}</Alert>}<Alert>{errorMessage(meeting.error)}</Alert>{back}</div>
      </Page>
    );
  }
  if (!meeting.data) return <Page title="Meeting"><Loading /></Page>;
  const m = meeting.data;
  const open = m.status === "LIVE" || m.status === "SCHEDULED";
  const error = end.error ?? remove.error;

  return (
    <Page title={m.title} flush={inCall}>
      {inCall && open ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {m.isHost && (
            <div className="flex justify-end gap-2 border-b border-border px-3 py-1.5">
              <Button variant="secondary" size="sm" onClick={() => setInviting([])}>Invite people</Button>
              <Button variant="secondary" size="sm" className="text-danger" onClick={() => confirm("End the meeting for everyone?") && end.mutate()}>End for everyone</Button>
            </div>
          )}
          <div className="min-h-0 flex-1">
            <Call base={base} name={m.participants.find((p) => p.id === self)?.name ?? m.title}
              onExit={(message) => { setInCall(false); setNotice(message ?? null); void meeting.refetch(); }} />
          </div>
        </div>
      ) : (
        <div className="mx-auto flex max-w-xl flex-col gap-4">
          {back}
          {notice && <Alert tone="info">{notice}</Alert>}
          {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
          <p className="text-[14px] text-muted">
            {STATUS[m.status]} · Hosted by {m.isHost ? "you" : <PersonLink id={m.host.id}>{m.host.name}</PersonLink>}
            {m.scheduledStart && ` · ${new Date(m.scheduledStart).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })}`}
          </p>
          <div className="flex flex-wrap gap-2">
            {open && available && <Button onClick={() => { setNotice(null); setInCall(true); }}>Join meeting</Button>}
            {open && (
              <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(location.href).then(() => setCopied(true))}>
                {copied ? "Link copied" : "Copy link"}
              </Button>
            )}
            {open && m.isHost && <Button variant="secondary" onClick={() => setInviting([])}>Invite people</Button>}
            {open && m.isHost && (
              <Button variant="ghost" className="text-danger" onClick={() => confirm(m.status === "LIVE" ? "End the meeting for everyone?" : "Cancel this meeting?") && end.mutate()}>
                {m.status === "LIVE" ? "End meeting" : "Cancel meeting"}
              </Button>
            )}
          </div>
          <section aria-label="People">
            <h2 className="mb-1 text-[13px] font-semibold text-muted">People · {m.participants.length}</h2>
            <ul>
              {m.participants.map((p) => (
                <li key={p.id} className="flex items-center gap-2 py-1 text-[14px]">
                  <PersonLink id={p.id} decorative><PersonAvatar person={p} showPresence className="size-7" /></PersonLink>
                  <span className="min-w-0 flex-1 truncate"><PersonLink id={p.id}>{p.name}</PersonLink>{p.id === self && " (you)"}</span>
                  {p.joined && <span className="text-xs text-success">In the call</span>}
                  {open && m.isHost && p.id !== self && <Button variant="ghost" size="sm" aria-label={`Remove ${p.name}`} onClick={() => remove.mutate(p.id)}>Remove</Button>}
                </li>
              ))}
            </ul>
          </section>
          <p className="text-xs text-muted">Only the people listed, and members of the conversation a call was started in, can join. Chat inside a call is not saved.</p>
        </div>
      )}
      <Dialog open={inviting !== null} title="Invite people" onClose={() => setInviting(null)}>
        {inviting !== null && (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); invite.mutate(); }}>
            {invite.isError && <Alert>{errorMessage(invite.error)}</Alert>}
            <PeoplePicker selected={inviting} onChange={setInviting} exclude={m.participants.map((p) => p.id)} />
            <Button type="submit" disabled={!inviting.length || invite.isPending}>Invite</Button>
          </form>
        )}
      </Dialog>
    </Page>
  );
}
