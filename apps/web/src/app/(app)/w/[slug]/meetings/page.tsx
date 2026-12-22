"use client";
import type { MeetingResponse } from "@persend/shared";
import { Alert, Button, Dialog, EmptyState, Loading } from "@persend/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { NewMeeting } from "../../../../../components/meetings/new-meeting";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { errorMessage } from "../../../../../lib/api";
import { useMeetings } from "../../../../../lib/meetings";

const when = (m: MeetingResponse) => new Date(m.scheduledStart ?? m.startedAt ?? m.endedAt!).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function Meetings() {
  const { org, can } = useWorkspace();
  const router = useRouter();
  const meetings = useMeetings(org.id);
  const [creating, setCreating] = useState<"now" | "later" | null>(null);
  const all = meetings.data?.data ?? [];
  const groups: [string, MeetingResponse[]][] = [
    ["Happening now", all.filter((m) => m.status === "LIVE")],
    ["Upcoming", all.filter((m) => m.status === "SCHEDULED").sort((a, b) => a.scheduledStart!.localeCompare(b.scheduledStart!))],
    ["Past", all.filter((m) => m.status === "ENDED" || m.status === "CANCELLED")],
  ];
  const canStart = meetings.data?.available && can("meeting.create");

  return (
    <Page title="Meetings" actions={canStart && (
      <>
        <Button variant="secondary" size="sm" onClick={() => setCreating("later")}>Schedule</Button>
        <Button size="sm" onClick={() => setCreating("now")}>Start meeting</Button>
      </>
    )}>
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        {meetings.isPending && <Loading />}
        {meetings.isError && <Alert>{errorMessage(meetings.error)}</Alert>}
        {meetings.data && !meetings.data.available && (
          <Alert tone="info">Meetings are not set up on this server. An administrator needs to connect a video server.</Alert>
        )}
        {meetings.data?.available && all.length === 0 && <EmptyState title="No meetings yet">Meetings you host or are invited to appear here.</EmptyState>}
        {groups.filter(([, list]) => list.length).map(([title, list]) => (
          <section key={title} aria-label={title}>
            <h2 className="mb-1 text-[13px] font-semibold text-muted">{title}</h2>
            <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
              {list.map((m) => (
                <li key={m.id}>
                  <Link href={`/w/${org.slug}/meetings/${m.id}`} className="block px-4 py-2.5 hover:bg-sidebar">
                    <span className="block truncate text-[14px] font-medium">{m.title}</span>
                    <span className="text-xs text-muted">{when(m)} · Hosted by {m.isHost ? "you" : m.host.name}{m.status === "CANCELLED" && " · Cancelled"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <Dialog open={creating !== null} title={creating === "later" ? "Schedule a meeting" : "Start a meeting"} onClose={() => setCreating(null)}>
        {creating && <NewMeeting scheduled={creating === "later"} onDone={(id) => (creating === "now" ? router.push(`/w/${org.slug}/meetings/${id}`) : setCreating(null))} />}
      </Dialog>
    </Page>
  );
}
