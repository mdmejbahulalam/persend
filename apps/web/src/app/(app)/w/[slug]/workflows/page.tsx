"use client";
import { useQuery } from "@tanstack/react-query";
import type { ConversationResponse, WorkflowResponse, WorkflowStep, WorkflowTrigger } from "@persend/shared";
import { Alert, Button, Dialog, EmptyState, Input, Loading, Select, Textarea } from "@persend/ui";
import { useState } from "react";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { useConversations } from "../../../../../lib/messaging";
import { useAction } from "../../../../../lib/queries";

type Workflow = WorkflowResponse & { canEdit: boolean };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TRIGGERS = { manual: "Someone presses a button", member_joined: "Someone joins a channel", reaction: "Someone reacts with an emoji", schedule: "At a set time" };
const STEPS = { post_message: "Post a message", direct_message: "Send that person a direct message", add_to_channel: "Add that person to a channel" };

interface Form {
  id: string | null;
  name: string;
  type: WorkflowTrigger["type"];
  conversationId: string;
  fields: string;
  emoji: string;
  time: string;
  days: number[];
  timeZone: string;
  steps: { type: WorkflowStep["type"]; conversationId: string; text: string }[];
  enabled: boolean;
}

const blank = (): Form => ({
  id: null, name: "", type: "manual", conversationId: "", fields: "", emoji: "✅", time: "09:00", days: [1, 2, 3, 4, 5],
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, steps: [{ type: "post_message", conversationId: "", text: "" }], enabled: true,
});

const fromWorkflow = (w: Workflow): Form => {
  const t = w.trigger;
  return {
    ...blank(), id: w.id, name: w.name, type: t.type, enabled: w.enabled,
    ...("conversationId" in t && { conversationId: t.conversationId }),
    ...(t.type === "manual" && { fields: t.fields.join(", ") }),
    ...(t.type === "reaction" && { emoji: t.emoji }),
    ...(t.type === "schedule" && { time: t.time, days: t.days, timeZone: t.timeZone }),
    steps: w.steps.map((s) => ({ type: s.type, conversationId: "conversationId" in s ? s.conversationId : "", text: "text" in s ? s.text : "" })),
  };
};

function toBody(f: Form) {
  const trigger = f.type === "schedule" ? { type: f.type, time: f.time, days: f.days, timeZone: f.timeZone }
    : f.type === "manual" ? { type: f.type, conversationId: f.conversationId, fields: f.fields.split(",").map((x) => x.trim()).filter(Boolean) }
    : f.type === "reaction" ? { type: f.type, conversationId: f.conversationId, emoji: f.emoji.trim() }
    : { type: f.type, conversationId: f.conversationId };
  const steps = f.steps.map((s) => (s.type === "post_message" ? s : s.type === "direct_message" ? { type: s.type, text: s.text } : { type: s.type, conversationId: s.conversationId }));
  return { name: f.name, trigger, steps, enabled: f.enabled };
}

function Channel({ label, value, channels, onChange }: { label: string; value: string; channels: ConversationResponse[]; onChange: (id: string) => void }) {
  return (
    <Select label={label} required value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a channel</option>
      {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
    </Select>
  );
}

function Editor({ initial, onClose }: { initial: Form; onClose: () => void }) {
  const { org } = useWorkspace();
  const channels = useConversations(org.id).data?.filter((c) => c.channel && !c.channel.archived && c.joined) ?? [];
  const [form, setForm] = useState(initial);
  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }));
  const step = (i: number, change: Partial<Form["steps"][number]>) => set({ steps: form.steps.map((s, j) => (j === i ? { ...s, ...change } : s)) });
  const base = `/organizations/${org.id}/workflows`;
  const save = useAction(async () => {
    await api(form.id ? `${base}/${form.id}` : base, { method: form.id ? "PATCH" : "POST", body: toBody(form) });
    onClose();
  }, [["org", org.id, "workflows"]]);
  const scheduled = form.type === "schedule";
  const variables = ["{{person}}", ...(form.type === "manual" ? form.fields.split(",").map((x) => x.trim()).filter(Boolean).map((x) => `{{${x}}}`) : [])];

  return (
    <form className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto pr-1" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
      <Input label="Name" required maxLength={60} value={form.name} onChange={(e) => set({ name: e.target.value })} />
      <Select label="When" value={form.type} onChange={(e) => {
        const type = e.target.value as Form["type"];
        set({ type, ...(type === "schedule" && { steps: form.steps.map((s) => ({ ...s, type: "post_message" as const })) }) });
      }}>
        {Object.entries(TRIGGERS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>
      {!scheduled && <Channel label="In" value={form.conversationId} channels={channels} onChange={(conversationId) => set({ conversationId })} />}
      {form.type === "manual" && (
        <Input label="Ask for (optional)" hint="Names separated by commas, such as Title, Due date" value={form.fields} onChange={(e) => set({ fields: e.target.value })} />
      )}
      {form.type === "reaction" && <Input label="Emoji" required value={form.emoji} onChange={(e) => set({ emoji: e.target.value })} />}
      {scheduled && (
        <>
          <Input label={`Time (${form.timeZone})`} type="time" required value={form.time} onChange={(e) => set({ time: e.target.value })} />
          <fieldset className="flex flex-wrap gap-3 text-[14px]">
            <legend className="mb-1 text-[13px] font-medium">Days</legend>
            {DAYS.map((name, day) => (
              <label key={name} className="flex items-center gap-1">
                <input type="checkbox" checked={form.days.includes(day)} onChange={(e) => set({ days: e.target.checked ? [...form.days, day] : form.days.filter((d) => d !== day) })} />{name}
              </label>
            ))}
          </fieldset>
        </>
      )}
      {form.steps.map((s, i) => (
        <fieldset key={i} className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <legend className="px-1 text-[13px] font-medium">Step {i + 1}</legend>
          <Select label="Do" value={s.type} onChange={(e) => step(i, { type: e.target.value as WorkflowStep["type"] })}>
            {Object.entries(STEPS).filter(([value]) => !scheduled || value === "post_message").map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
          {s.type !== "direct_message" && <Channel label="Channel" value={s.conversationId} channels={channels} onChange={(conversationId) => step(i, { conversationId })} />}
          {s.type !== "add_to_channel" && (
            <Textarea label="Message" required maxLength={2000} rows={3} value={s.text} hint={scheduled ? undefined : `You can use ${variables.join(" ")}`}
              onChange={(e) => step(i, { text: e.target.value })} />
          )}
          {form.steps.length > 1 && <Button variant="ghost" size="sm" className="self-start" onClick={() => set({ steps: form.steps.filter((_, j) => j !== i) })}>Remove step</Button>}
        </fieldset>
      ))}
      {form.steps.length < 10 && <Button variant="secondary" size="sm" className="self-start" onClick={() => set({ steps: [...form.steps, { type: "post_message", conversationId: "", text: "" }] })}>Add a step</Button>}
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />Turned on</label>
      <Button type="submit" disabled={save.isPending || (scheduled && !form.days.length)}>Save workflow</Button>
    </form>
  );
}

function Run({ workflow, onClose }: { workflow: Workflow; onClose: () => void }) {
  const { org } = useWorkspace();
  const fields = workflow.trigger.type === "manual" ? workflow.trigger.fields : [];
  const [values, setValues] = useState<Record<string, string>>({});
  const run = useAction(() => api(`/organizations/${org.id}/workflows/${workflow.id}/run`, { method: "POST", body: { values } }), [["org", org.id]]);
  if (run.isSuccess) return <p role="status" className="text-[14px]">Done.</p>;
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); run.mutate(); }}>
      {run.isError && <Alert>{errorMessage(run.error)}</Alert>}
      {fields.map((f) => <Input key={f} label={f} required maxLength={500} value={values[f] ?? ""} onChange={(e) => setValues({ ...values, [f]: e.target.value })} />)}
      <div className="flex gap-2"><Button type="submit" disabled={run.isPending}>Run</Button><Button variant="secondary" onClick={onClose}>Cancel</Button></div>
    </form>
  );
}

export default function Workflows() {
  const { org, can } = useWorkspace();
  const base = `/organizations/${org.id}/workflows`;
  const workflows = useQuery({ queryKey: ["org", org.id, "workflows"], queryFn: () => api<Workflow[]>(base) });
  const conversations = useConversations(org.id).data;
  const [editing, setEditing] = useState<Form | null>(null);
  const [running, setRunning] = useState<Workflow | null>(null);
  const remove = useAction((id: string) => api(`${base}/${id}`, { method: "DELETE" }), [["org", org.id, "workflows"]]);
  const describe = (w: Workflow) => {
    const t = w.trigger;
    if (t.type === "schedule") return `At ${t.time} on ${[...t.days].sort().map((d) => DAYS[d]).join(", ")} (${t.timeZone})`;
    return `${TRIGGERS[t.type]} in #${conversations?.find((c) => c.id === t.conversationId)?.name ?? "a channel"}`;
  };

  return (
    <Page title="Workflows" actions={can("channel.create") && <Button size="sm" onClick={() => setEditing(blank())}>New workflow</Button>}>
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        {workflows.isPending && <Loading />}
        {workflows.isError && <Alert>{errorMessage(workflows.error)}</Alert>}
        {remove.isError && <Alert>{errorMessage(remove.error)}</Alert>}
        {workflows.data?.length === 0 && <EmptyState title="No workflows yet">Automate welcomes, reminders and simple request forms.</EmptyState>}
        {workflows.data?.map((w) => (
          <article key={w.id} aria-label={w.name} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-4">
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold">{w.name}{!w.enabled && <span className="text-muted"> (off)</span>}</span>
              <span className="block text-xs text-muted">{describe(w)}</span>
              {w.lastError && <span className="block text-xs text-danger">Last run failed: {w.lastError}</span>}
            </span>
            {w.trigger.type === "manual" && w.enabled && <Button size="sm" onClick={() => setRunning(w)}>Run</Button>}
            {w.canEdit && <Button variant="secondary" size="sm" onClick={() => setEditing(fromWorkflow(w))}>Edit</Button>}
            {w.canEdit && <Button variant="ghost" size="sm" onClick={() => confirm(`Delete ${w.name}?`) && remove.mutate(w.id)}>Delete</Button>}
          </article>
        ))}
      </div>
      <Dialog open={editing !== null} title={editing?.id ? "Edit workflow" : "New workflow"} onClose={() => setEditing(null)}>
        {editing && <Editor key={editing.id ?? "new"} initial={editing} onClose={() => setEditing(null)} />}
      </Dialog>
      <Dialog open={running !== null} title={running?.name ?? ""} onClose={() => setRunning(null)}>
        {running && <Run key={running.id} workflow={running} onClose={() => setRunning(null)} />}
      </Dialog>
    </Page>
  );
}
