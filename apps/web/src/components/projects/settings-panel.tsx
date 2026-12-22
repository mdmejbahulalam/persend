"use client";
import { PersonLink } from "../person-link";
import { LABEL_COLORS, type LabelColor, PRIORITIES, type ProjectResponse } from "@persend/shared";
import { Alert, Button, Dialog, Input, Select, Textarea } from "@persend/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useAction } from "../../lib/queries";
import { PeoplePicker } from "../chat/dialogs";
import { PersonAvatar } from "../chat/message";
import { useWorkspace } from "../workspace";
import { LABEL_CLASS, PRIORITY } from "./common";

export function ProjectSettings({ project }: { project: ProjectResponse }) {
  const { org } = useWorkspace();
  const router = useRouter();
  const self = org.membership.memberId;
  const base = `/organizations/${org.id}/projects/${project.id}`;
  const keys = [["org", org.id, "project"], ["org", org.id, "projects"], ["org", org.id, "tasks"], ["org", org.id, "conversations"]];
  const [form, setForm] = useState({
    name: project.name, description: project.description ?? "", priority: project.priority,
    startDate: project.startDate ?? "", dueDate: project.dueDate ?? "",
  });
  const [adding, setAdding] = useState<string[] | null>(null);
  const [label, setLabel] = useState<{ name: string; color: LabelColor }>({ name: "", color: "indigo" });
  const save = useAction((body: object) => api(base, { method: "PATCH", body }), keys);
  const setMember = useAction((body: { memberId: string; isManager: boolean }) => api(`${base}/members`, { method: "PUT", body }), keys);
  const add = useAction(async () => {
    for (const memberId of adding!) await api(`${base}/members`, { method: "PUT", body: { memberId } });
    setAdding(null);
  }, keys);
  const removeMember = useAction(async (memberId: string) => {
    await api(`${base}/members/${memberId}`, { method: "DELETE" });
    if (memberId === self) router.push(`/w/${org.slug}/projects`);
  }, keys);
  const addLabel = useAction(async () => { await api(`${base}/labels`, { method: "POST", body: label }); setLabel({ ...label, name: "" }); }, keys);
  const removeLabel = useAction((id: string) => api(`${base}/labels/${id}`, { method: "DELETE" }), keys);
  const remove = useAction(async () => { await api(base, { method: "DELETE" }); router.push(`/w/${org.slug}/projects`); }, keys);
  const error = save.error ?? setMember.error ?? add.error ?? removeMember.error ?? addLabel.error ?? removeLabel.error ?? remove.error;
  const editable = project.canManage && !project.archived;

  return (
    <div className="flex flex-col gap-5 text-[14px]">
      {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
      {editable ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ ...form, description: form.description || null, startDate: form.startDate || null, dueDate: form.dueDate || null });
        }}>
          <Input label="Project name" required minLength={2} maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Textarea label="Description" maxLength={2000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <Select label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as ProjectResponse["priority"] })}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY[p]}</option>)}
          </Select>
          <Input label="Start date" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          <Input label="Deadline" type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
          <Button type="submit" variant="secondary" className="self-start" disabled={save.isPending}>Save project</Button>
        </form>
      ) : <p className="whitespace-pre-wrap">{project.description}</p>}

      <section aria-label="Project members">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="font-semibold">People · {project.members.length}</h3>
          {editable && <Button variant="secondary" size="sm" onClick={() => setAdding([])}>Add people</Button>}
        </div>
        <ul>
          {project.members.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-2 py-1">
              <PersonLink id={m.id} decorative><PersonAvatar person={m} showPresence className="size-7" /></PersonLink>
              <span className="min-w-0 flex-1 truncate"><PersonLink id={m.id}>{m.name}</PersonLink>{m.id === self && " (you)"}</span>
              {m.isManager && <span className="text-xs text-muted">Manager</span>}
              {editable && m.id !== self && (
                <>
                  <Button variant="ghost" size="sm" aria-label={`${m.isManager ? "Remove manager role from" : "Make manager"} ${m.name}`} onClick={() => setMember.mutate({ memberId: m.id, isManager: !m.isManager })}>{m.isManager ? "Demote" : "Promote"}</Button>
                  <Button variant="ghost" size="sm" aria-label={`Remove ${m.name}`} onClick={() => removeMember.mutate(m.id)}>Remove</Button>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      {!project.archived && (
        <section aria-label="Project labels">
          <h3 className="mb-1 font-semibold">Labels</h3>
          <ul className="mb-2 flex flex-wrap gap-1.5">
            {project.labels.map((l) => (
              <li key={l.id} className={`rounded px-2 text-xs ${LABEL_CLASS[l.color]}`}>
                {l.name}{project.canManage && <button className="ml-1" aria-label={`Delete label ${l.name}`} onClick={() => removeLabel.mutate(l.id)}>×</button>}
              </li>
            ))}
          </ul>
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); addLabel.mutate(); }}>
            <div className="min-w-0 flex-1"><Input label="New label" required maxLength={30} value={label.name} onChange={(e) => setLabel({ ...label, name: e.target.value })} /></div>
            <Select label="Colour" value={label.color} onChange={(e) => setLabel({ ...label, color: e.target.value as LabelColor })}>
              {LABEL_COLORS.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
            <Button type="submit" variant="secondary">Add</Button>
          </form>
        </section>
      )}

      <div className="flex flex-col items-start gap-2 border-t border-border pt-3">
        {project.members.some((m) => m.id === self) && <Button variant="secondary" onClick={() => confirm("Leave this project?") && removeMember.mutate(self)}>Leave project</Button>}
        {project.canManage && (
          <>
            <Button variant="ghost" onClick={() => confirm(project.archived ? "Reopen this project?" : "Archive this project? It becomes read-only.") && save.mutate({ archived: !project.archived })}>
              {project.archived ? "Unarchive project" : "Archive project"}
            </Button>
            <Button variant="ghost" className="text-danger" onClick={() => confirm(`Delete ${project.name} with its tasks and channel?`) && remove.mutate()}>Delete project</Button>
          </>
        )}
      </div>

      <Dialog open={adding !== null} title="Add people" onClose={() => setAdding(null)}>
        {adding !== null && (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
            <PeoplePicker selected={adding} onChange={setAdding} exclude={project.members.map((m) => m.id)} />
            <Button type="submit" disabled={!adding.length || add.isPending}>Add</Button>
          </form>
        )}
      </Dialog>
    </div>
  );
}
