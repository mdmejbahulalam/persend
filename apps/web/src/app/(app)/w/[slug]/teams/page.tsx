"use client";
import { PersonLink } from "../../../../../components/person-link";
import { useQuery } from "@tanstack/react-query";
import type { TeamResponse } from "@persend/shared";
import { Alert, Button, Dialog, EmptyState, Input, Loading, Select } from "@persend/ui";
import { useState } from "react";
import { PeoplePicker } from "../../../../../components/chat/dialogs";
import { PersonAvatar } from "../../../../../components/chat/message";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { useAction, useDepartments } from "../../../../../lib/queries";

export default function Teams() {
  const { org, can } = useWorkspace();
  const self = org.membership.memberId;
  const base = `/organizations/${org.id}/teams`;
  const teams = useQuery({ queryKey: ["org", org.id, "teams"], queryFn: () => api<TeamResponse[]>(base) });
  const departments = useDepartments(org.id, can("team.manage"));
  const keys = [["org", org.id, "teams"]];
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", departmentId: "" });
  const [editing, setEditing] = useState<{ team: TeamResponse; ids: string[] } | null>(null);
  const create = useAction(async () => {
    await api(base, { method: "POST", body: { name: form.name, description: form.description || null, departmentId: form.departmentId || null } });
    setForm({ name: "", description: "", departmentId: "" });
    setCreating(false);
  }, keys);
  const members = useAction(async () => {
    // The picker never lists you, so keep your own membership as it was.
    const mine = editing!.team.members.some((m) => m.id === self) ? [self] : [];
    await api(`${base}/${editing!.team.id}/members`, { method: "PUT", body: { memberIds: [...new Set([...editing!.ids, ...mine])] } });
    setEditing(null);
  }, keys);
  const remove = useAction((id: string) => api(`${base}/${id}`, { method: "DELETE" }), keys);

  return (
    <Page title="Teams" actions={can("team.manage") && <Button size="sm" onClick={() => setCreating(true)}>New team</Button>}>
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        {teams.isPending && <Loading />}
        {teams.isError && <Alert>{errorMessage(teams.error)}</Alert>}
        {remove.isError && <Alert>{errorMessage(remove.error)}</Alert>}
        {teams.data?.length === 0 && <EmptyState title="No teams yet">Teams group people who work together, within or across departments.</EmptyState>}
        {teams.data?.map((team) => (
          <article key={team.id} aria-label={team.name} className="rounded-xl border border-border bg-surface p-4">
            <h2 className="text-[15px] font-semibold">{team.name}</h2>
            <p className="text-xs text-muted">{team.department?.name}{team.lead && <>{team.department && " · "}Lead: <PersonLink id={team.lead.id}>{team.lead.name}</PersonLink></>}{team.description && `${team.department || team.lead ? " · " : ""}${team.description}`}</p>
            <ul className="mt-2 flex flex-wrap gap-3">
              {team.members.map((m) => <li key={m.id} className="flex items-center gap-1.5 text-[13px]"><PersonLink id={m.id} className="flex items-center gap-1.5 hover:underline"><PersonAvatar person={m} showPresence className="size-6" />{m.name}</PersonLink></li>)}
              {team.members.length === 0 && <li className="text-[13px] text-muted">No members.</li>}
            </ul>
            {team.canManage && (
              <div className="mt-3 flex gap-2">
                <Button variant="secondary" size="sm" aria-label={`Edit members of ${team.name}`} onClick={() => setEditing({ team, ids: team.members.map((m) => m.id) })}>Edit members</Button>
                <Button variant="ghost" size="sm" className="text-danger" aria-label={`Delete ${team.name}`} onClick={() => confirm(`Delete ${team.name}?`) && remove.mutate(team.id)}>Delete</Button>
              </div>
            )}
          </article>
        ))}
      </div>
      <Dialog open={creating} title="New team" onClose={() => setCreating(false)}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          {create.isError && <Alert>{errorMessage(create.error)}</Alert>}
          <Input label="Team name" required minLength={2} maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="Description (optional)" maxLength={250} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <Select label="Department (optional)" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
            <option value="">None</option>
            {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
          <Button type="submit" disabled={create.isPending}>Create team</Button>
        </form>
      </Dialog>
      <Dialog open={editing !== null} title="Team members" onClose={() => setEditing(null)}>
        {editing && (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); members.mutate(); }}>
            {members.isError && <Alert>{errorMessage(members.error)}</Alert>}
            <PeoplePicker selected={editing.ids} onChange={(ids) => setEditing({ ...editing, ids })} />
            <Button type="submit" disabled={members.isPending}>Save members</Button>
          </form>
        )}
      </Dialog>
    </Page>
  );
}
