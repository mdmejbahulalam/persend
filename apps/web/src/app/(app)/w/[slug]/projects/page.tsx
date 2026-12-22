"use client";
import { useQuery } from "@tanstack/react-query";
import type { ProjectResponse, TaskResponse, TeamResponse } from "@persend/shared";
import { Alert, Button, Dialog, EmptyState, Input, Loading, Select, Textarea } from "@persend/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { shortDate } from "../../../../../components/projects/common";
import { Calendar, TaskList } from "../../../../../components/projects/views";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { useAction } from "../../../../../lib/queries";

function NewProject({ onDone }: { onDone: (id: string) => void }) {
  const { org, can } = useWorkspace();
  const [form, setForm] = useState({ name: "", description: "", dueDate: "", teamId: "", createChannel: can("channel.create") });
  const teams = useQuery({ queryKey: ["org", org.id, "teams"], enabled: can("member.view"), queryFn: () => api<TeamResponse[]>(`/organizations/${org.id}/teams`) });
  const create = useAction(async () => {
    const { id } = await api<{ id: string }>(`/organizations/${org.id}/projects`, {
      method: "POST", body: { ...form, description: form.description || null, dueDate: form.dueDate || null, teamId: form.teamId || null },
    });
    onDone(id);
  }, [["org", org.id, "projects"], ["org", org.id, "conversations"]]);
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
      {create.isError && <Alert>{errorMessage(create.error)}</Alert>}
      <Input label="Project name" required minLength={2} maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      <Textarea label="Description (optional)" maxLength={2000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      <Input label="Deadline (optional)" type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
      <Select label="Start with a team (optional)" value={form.teamId} onChange={(e) => setForm({ ...form, teamId: e.target.value })}>
        <option value="">Just me</option>
        {teams.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </Select>
      {can("channel.create") && (
        <label className="flex items-center gap-2 text-[14px]">
          <input type="checkbox" checked={form.createChannel} onChange={(e) => setForm({ ...form, createChannel: e.target.checked })} />Create a channel for this project
        </label>
      )}
      <Button type="submit" disabled={create.isPending}>Create project</Button>
    </form>
  );
}

const TABS = [["projects", "Projects"], ["mine", "My tasks"], ["calendar", "Calendar"]] as const;

export default function Projects() {
  const { org, can } = useWorkspace();
  const router = useRouter();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("projects");
  const [creating, setCreating] = useState(false);
  const base = `/organizations/${org.id}`;
  const projects = useQuery({ queryKey: ["org", org.id, "projects"], queryFn: () => api<ProjectResponse[]>(`${base}/projects`) });
  const mine = useQuery({ queryKey: ["org", org.id, "tasks", "mine"], enabled: tab === "mine", queryFn: () => api<TaskResponse[]>(`${base}/tasks?mine=true`) });
  const dated = useQuery({ queryKey: ["org", org.id, "tasks", "dated"], enabled: tab === "calendar", queryFn: () => api<TaskResponse[]>(`${base}/tasks`) });
  const open = (task: TaskResponse) => router.push(`/w/${org.slug}/projects/${task.projectId}?task=${task.id}`);
  const current = tab === "mine" ? mine : tab === "calendar" ? dated : projects;

  return (
    <Page title="Projects" actions={can("project.create") && <Button size="sm" onClick={() => setCreating(true)}>New project</Button>}>
      <div className="mx-auto flex max-w-4xl flex-col gap-3">
        <div role="tablist" aria-label="Projects view" className="flex gap-1">
          {TABS.map(([id, label]) => <Button key={id} role="tab" aria-selected={tab === id} size="sm" variant={tab === id ? "primary" : "secondary"} onClick={() => setTab(id)}>{label}</Button>)}
        </div>
        {current.isPending && <Loading />}
        {current.isError && <Alert>{errorMessage(current.error)}</Alert>}
        {tab === "projects" && (
          <>
            {projects.data?.length === 0 && <EmptyState title="No projects yet">Projects you belong to appear here.</EmptyState>}
            <ul className="grid gap-3 sm:grid-cols-2">
              {projects.data?.map((p) => (
                <li key={p.id}>
                  <Link href={`/w/${org.slug}/projects/${p.id}`} className="block rounded-xl border border-border bg-surface p-4 hover:border-primary">
                    <span className="block truncate text-[15px] font-semibold">{p.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {[p.archived && "Archived", p.team?.name, p.dueDate && `Deadline ${shortDate(p.dueDate)}`, `${p.members.length} ${p.members.length === 1 ? "person" : "people"}`].filter(Boolean).join(" · ")}
                    </span>
                    <progress className="mt-2 h-1.5 w-full" max={Math.max(p.taskCount, 1)} value={p.doneCount} aria-label={`${p.name} progress`} />
                    <span className="block text-xs text-muted">{p.doneCount} of {p.taskCount} tasks done</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === "mine" && mine.data && (mine.data.length
          ? <TaskList tasks={mine.data} onOpen={open} showProject />
          : <EmptyState title="Nothing assigned to you">Open tasks assigned to you appear here.</EmptyState>)}
        {tab === "calendar" && dated.data && <Calendar tasks={dated.data} onOpen={(id) => open(dated.data.find((t) => t.id === id)!)} />}
      </div>
      <Dialog open={creating} title="New project" onClose={() => setCreating(false)}>
        {creating && <NewProject onDone={(id) => router.push(`/w/${org.slug}/projects/${id}`)} />}
      </Dialog>
    </Page>
  );
}
