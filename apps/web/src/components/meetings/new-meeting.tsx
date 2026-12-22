"use client";
import { Alert, Button, Input } from "@persend/ui";
import { useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useAction } from "../../lib/queries";
import { PeoplePicker } from "../chat/dialogs";
import { useWorkspace } from "../workspace";

export function NewMeeting({ scheduled, onDone }: { scheduled: boolean; onDone: (id: string) => void }) {
  const { org } = useWorkspace();
  const [title, setTitle] = useState("");
  const [start, setStart] = useState("");
  const [minutes, setMinutes] = useState("30");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const create = useAction(async () => {
    const from = scheduled ? new Date(start) : null;
    const { id } = await api<{ id: string }>(`/organizations/${org.id}/meetings`, {
      method: "POST",
      body: {
        title, memberIds,
        scheduledStart: from?.toISOString() ?? null,
        scheduledEnd: from ? new Date(from.getTime() + Number(minutes) * 60_000).toISOString() : null,
      },
    });
    onDone(id);
  }, [["org", org.id, "meetings"]]);
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
      {create.isError && <Alert>{errorMessage(create.error)}</Alert>}
      <Input label="Meeting title" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
      {scheduled && (
        <>
          <Input label="Starts" type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} />
          <Input label="Length in minutes" type="number" min={5} max={480} required value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </>
      )}
      <PeoplePicker selected={memberIds} onChange={setMemberIds} exclude={[org.membership.memberId]} />
      <Button type="submit" disabled={create.isPending}>{scheduled ? "Schedule meeting" : "Start meeting"}</Button>
    </form>
  );
}
