"use client";
import { Button } from "@persend/ui";
import { Video } from "lucide-react";
import { useRouter } from "next/navigation";
import { api, errorMessage } from "../../lib/api";
import { useMeetings } from "../../lib/meetings";
import { useAction } from "../../lib/queries";
import { useWorkspace } from "../workspace";

/** Starts a call for a conversation, or joins the one already running. Absent until a video server is configured. */
export function CallButton({ conversationId, title, canStart }: { conversationId: string; title: string; canStart: boolean }) {
  const { org, can } = useWorkspace();
  const router = useRouter();
  const meetings = useMeetings(org.id).data;
  const running = meetings?.data.find((m) => m.conversationId === conversationId && m.status === "LIVE");
  const start = useAction(async () => {
    const { id } = await api<{ id: string }>(`/organizations/${org.id}/meetings`, { method: "POST", body: { title: title.slice(0, 120), conversationId } });
    router.push(`/w/${org.slug}/meetings/${id}`);
  }, [["org", org.id, "meetings"]]);

  if (!meetings?.available) return null;
  if (running) return <Button size="sm" onClick={() => router.push(`/w/${org.slug}/meetings/${running.id}`)}><Video className="size-4" />Join call</Button>;
  if (!canStart || !can("meeting.create")) return null;
  return (
    <>
      {start.isError && <span role="alert" className="text-xs text-danger">{errorMessage(start.error)}</span>}
      <Button variant="ghost" size="sm" aria-label="Start call" disabled={start.isPending} onClick={() => start.mutate()}><Video className="size-5" /></Button>
    </>
  );
}
