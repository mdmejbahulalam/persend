"use client";
import { useQuery } from "@tanstack/react-query";
import type { ProjectResponse, TaskResponse, TaskStatusName } from "@persend/shared";
import { Alert, Button, EmptyState, Input, Loading } from "@persend/ui";
import { MessageSquare, Settings2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ProjectSettings } from "../../../../../../components/projects/settings-panel";
import { TaskPanel } from "../../../../../../components/projects/task-panel";
import { Board, Calendar, TaskList } from "../../../../../../components/projects/views";
import { Page, useWorkspace } from "../../../../../../components/workspace";
import { api, errorMessage } from "../../../../../../lib/api";
import { useAction } from "../../../../../../lib/queries";

const VIEWS = [["list", "List"], ["board", "Board"], ["calendar", "Calendar"]] as const;

function Project() {
  const { org } = useWorkspace();
  const { projectId } = useParams<{ projectId: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const view = params.get("view") ?? "list";
  const taskId = params.get("task");
  const [settings, setSettings] = useState(false);
  const [title, setTitle] = useState("");
  const base = `/organizations/${org.id}/projects/${projectId}`;
  const project = useQuery({ queryKey: ["org", org.id, "project", projectId], queryFn: () => api<ProjectResponse>(base), retry: false });
  const tasks = useQuery({ queryKey: ["org", org.id, "tasks", projectId], enabled: project.isSuccess, queryFn: () => api<TaskResponse[]>(`${base}/tasks`) });
  const keys = [["org", org.id, "tasks"], ["org", org.id, "project"], ["org", org.id, "projects"], ["org", org.id, "task"]];
  const add = useAction(async () => { await api(`${base}/tasks`, { method: "POST", body: { title } }); setTitle(""); }, keys);
  const move = useAction((v: { id: string; status: TaskStatusName; beforeId: string | null }) =>
    api(`/organizations/${org.id}/tasks/${v.id}/position`, { method: "PUT", body: { status: v.status, beforeId: v.beforeId } }), keys);

  // View and open task live in the address, so they can be linked to and survive a reload.
  const go = (next: { view?: string; task?: string | null }) => {
    const query = new URLSearchParams(params);
    if (next.view) query.set("view", next.view);
    if (next.task) query.set("task", next.task);
    else if (next.task === null) query.delete("task");
    router.replace(`?${query}`, { scroll: false });
  };
  const open = (id: string) => { setSettings(false); go({ task: id }); };

  if (project.isError) {
    return (
      <Page title="Project">
        <div className="mx-auto flex max-w-sm flex-col gap-3">
          <Alert>{errorMessage(project.error)}</Alert>
          <Link href={`/w/${org.slug}/projects`} className="text-[13px] text-secondary">Back to projects</Link>
        </div>
      </Page>
    );
  }
  if (!project.data) return <Page title="Project"><Loading /></Page>;
  const p = project.data;
  const all = tasks.data ?? [];
  const top = all.filter((t) => !t.parentId);

  return (
    <Page title={p.name}
      actions={(
        <>
          {p.channelId && p.members.some((m) => m.id === org.membership.memberId) && (
            <Link href={`/w/${org.slug}/c/${p.channelId}`} aria-label="Project channel" className="rounded-md p-1.5 hover:bg-sidebar"><MessageSquare className="size-5" /></Link>
          )}
          <Button variant="ghost" size="sm" aria-label="Project settings" aria-pressed={settings} onClick={() => { setSettings(!settings); go({ task: null }); }}><Settings2 className="size-5" /></Button>
        </>
      )}
      panel={taskId ? { title: "Task", onClose: () => go({ task: null }), content: <TaskPanel key={taskId} taskId={taskId} project={p} onOpen={open} onClose={() => go({ task: null })} /> }
        : settings ? { title: "Project", onClose: () => setSettings(false), content: <ProjectSettings project={p} /> } : undefined}>
      <div className="flex h-full min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <div role="tablist" aria-label="Task view" className="flex gap-1">
            {VIEWS.map(([id, label]) => <Button key={id} role="tab" aria-selected={view === id} size="sm" variant={view === id ? "primary" : "secondary"} onClick={() => go({ view: id })}>{label}</Button>)}
          </div>
          {!p.archived && (
            <form className="ml-auto flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
              <Input label="New task" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
              <Button type="submit" disabled={add.isPending}>Add task</Button>
            </form>
          )}
        </div>
        {p.archived && <Alert tone="info">This project is archived and read-only.</Alert>}
        {add.isError && <Alert>{errorMessage(add.error)}</Alert>}
        {move.isError && <Alert>{errorMessage(move.error)}</Alert>}
        {tasks.isPending && <Loading />}
        {tasks.isError && <Alert>{errorMessage(tasks.error)}</Alert>}
        {tasks.data && (
          <div className="min-h-0 flex-1">
            {view === "board" ? <Board tasks={top} readOnly={p.archived} onOpen={open} onMove={(id, status, beforeId) => move.mutate({ id, status, beforeId })} />
              : view === "calendar" ? <Calendar tasks={all} onOpen={open} />
              : top.length ? <TaskList tasks={top} onOpen={(t) => open(t.id)} />
              : <EmptyState title="No tasks yet">Add the first one above.</EmptyState>}
          </div>
        )}
      </div>
    </Page>
  );
}

export default function Route() {
  return <Suspense><Project /></Suspense>;
}
