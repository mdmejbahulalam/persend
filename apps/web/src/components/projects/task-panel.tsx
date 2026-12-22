"use client";
import { PersonLink } from "../person-link";
import { useQuery } from "@tanstack/react-query";
import { type FileResponse, MAX_FILE_BYTES, PRIORITIES, type ProjectResponse, TASK_STATUSES, type TaskDetail } from "@persend/shared";
import { Alert, Button, Input, Loading, Select, Textarea } from "@persend/ui";
import { useRef, useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useAction } from "../../lib/queries";
import { fileUrl } from "../chat/attachments";
import { useWorkspace } from "../workspace";
import { PRIORITY, STATUS } from "./common";

const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));

function Editor({ task, project, onOpen, onClose }: { task: TaskDetail; project: ProjectResponse; onOpen: (id: string) => void; onClose: () => void }) {
  const { org, can } = useWorkspace();
  const base = `/organizations/${org.id}/tasks/${task.id}`;
  const keys = [["org", org.id, "task"], ["org", org.id, "tasks"], ["org", org.id, "projects"], ["org", org.id, "project"]];
  const [form, setForm] = useState({
    title: task.title, description: task.description ?? "", status: task.status, priority: task.priority,
    startDate: task.startDate ?? "", dueDate: task.dueDate ?? "",
    assigneeIds: task.assignees.map((a) => a.id), labelIds: task.labels.map((l) => l.id),
  });
  const [comment, setComment] = useState("");
  const [subtask, setSubtask] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const readOnly = project.archived;

  const save = useAction(() => api(base, {
    method: "PATCH",
    body: { ...form, description: form.description || null, startDate: form.startDate || null, dueDate: form.dueDate || null },
  }), keys);
  const remove = useAction(async () => { await api(base, { method: "DELETE" }); onClose(); }, keys);
  const addComment = useAction(async () => { await api(`${base}/comments`, { method: "POST", body: { text: comment } }); setComment(""); }, keys);
  const removeComment = useAction((id: string) => api(`${base}/comments/${id}`, { method: "DELETE" }), keys);
  const addSubtask = useAction(async () => {
    await api(`/organizations/${org.id}/projects/${project.id}/tasks`, { method: "POST", body: { title: subtask, parentId: task.id } });
    setSubtask("");
  }, keys);
  const attach = useAction(async (file: File) => {
    if (file.size > MAX_FILE_BYTES) throw new Error("too large");
    const body = new FormData();
    body.append("file", file);
    const saved = await api<FileResponse>(`/organizations/${org.id}/files`, { method: "POST", body });
    await api(`${base}/attachments`, { method: "POST", body: { fileId: saved.id } });
  }, keys);
  const detach = useAction((fileId: string) => api(`${base}/attachments/${fileId}`, { method: "DELETE" }), keys);
  const error = save.error ?? remove.error ?? addComment.error ?? removeComment.error ?? addSubtask.error ?? detach.error;

  return (
    <div className="flex flex-col gap-5 text-[14px]">
      {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
      {attach.isError && <Alert>{attach.error.message === "too large" ? "That file is larger than 10 MB." : errorMessage(attach.error)}</Alert>}
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <fieldset disabled={readOnly} className="flex flex-col gap-3">
          <Input label="Task title" required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <Textarea label="Description" maxLength={8000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <div className="grid grid-cols-2 gap-2">
            <Select label="Status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as TaskDetail["status"] })}>
              {TASK_STATUSES.map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
            </Select>
            <Select label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as TaskDetail["priority"] })}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY[p]}</option>)}
            </Select>
            <Input label="Start date" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
            <Input label="Due date" type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
          </div>
          <div role="group" aria-label="Assignees">
            <p className="mb-1 font-medium">Assignees</p>
            {project.members.map((m) => (
              <label key={m.id} className="flex items-center gap-2 py-0.5">
                <input type="checkbox" checked={form.assigneeIds.includes(m.id)} onChange={(e) => setForm({ ...form, assigneeIds: toggle(form.assigneeIds, m.id, e.target.checked) })} />{m.name}
              </label>
            ))}
          </div>
          {project.labels.length > 0 && (
            <div role="group" aria-label="Labels">
              <p className="mb-1 font-medium">Labels</p>
              {project.labels.map((l) => (
                <label key={l.id} className="mr-3 inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={form.labelIds.includes(l.id)} onChange={(e) => setForm({ ...form, labelIds: toggle(form.labelIds, l.id, e.target.checked) })} />{l.name}
                </label>
              ))}
            </div>
          )}
          {!readOnly && (
            <div className="flex items-center gap-2">
              <Button type="submit" disabled={save.isPending}>Save task</Button>
              {save.isSuccess && <span role="status" className="text-xs text-success">Saved</span>}
              {task.canDelete && <Button variant="ghost" className="ml-auto text-danger" onClick={() => confirm("Delete this task and its subtasks?") && remove.mutate()}>Delete</Button>}
            </div>
          )}
        </fieldset>
      </form>

      {!task.parentId && (
        <section aria-label="Subtasks">
          <h3 className="mb-1 font-semibold">Subtasks</h3>
          <ul>
            {task.subtasks.map((s) => (
              <li key={s.id}>
                <button className="w-full py-0.5 text-left hover:underline" onClick={() => onOpen(s.id)}>
                  <span className={s.status === "COMPLETED" ? "text-muted line-through" : ""}>{s.title}</span> <span className="text-xs text-muted">{STATUS[s.status]}</span>
                </button>
              </li>
            ))}
          </ul>
          {!readOnly && (
            <form className="mt-1 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); addSubtask.mutate(); }}>
              <div className="flex-1"><Input label="New subtask" required maxLength={200} value={subtask} onChange={(e) => setSubtask(e.target.value)} /></div>
              <Button type="submit" variant="secondary" disabled={addSubtask.isPending}>Add</Button>
            </form>
          )}
        </section>
      )}
      {task.parentId && <button className="self-start text-xs text-secondary" onClick={() => onOpen(task.parentId!)}>Back to parent task</button>}

      <section aria-label="Files">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="font-semibold">Files</h3>
          {!readOnly && can("file.upload") && <Button variant="secondary" size="sm" disabled={attach.isPending} onClick={() => picker.current?.click()}>{attach.isPending ? "Uploading…" : "Attach"}</Button>}
        </div>
        <input ref={picker} type="file" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) attach.mutate(file); e.target.value = ""; }} />
        <ul>
          {task.attachments.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2 py-0.5">
              <a href={fileUrl(org.id, f.id)} target="_blank" rel="noopener" download={f.isImage ? undefined : f.name} className="min-w-0 truncate hover:underline">{f.name}</a>
              {!readOnly && <Button variant="ghost" size="sm" aria-label={`Remove ${f.name}`} onClick={() => detach.mutate(f.id)}>Remove</Button>}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Comments">
        <h3 className="mb-1 font-semibold">Comments</h3>
        {task.comments.map((c) => (
          <div key={c.id} className="mb-2">
            <p className="text-xs text-muted">
              <PersonLink id={c.author.id}>{c.author.name}</PersonLink> · {new Date(c.createdAt).toLocaleString()}
              {c.canDelete && !readOnly && <button className="ml-2 text-danger" onClick={() => removeComment.mutate(c.id)}>Delete</button>}
            </p>
            <p className="whitespace-pre-wrap">{c.text}</p>
          </div>
        ))}
        {!readOnly && (
          <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); addComment.mutate(); }}>
            <Textarea label="Add a comment" required maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} />
            <Button type="submit" variant="secondary" className="self-start" disabled={addComment.isPending}>Comment</Button>
          </form>
        )}
      </section>

      <section aria-label="History">
        <h3 className="mb-1 font-semibold">History</h3>
        <ul className="text-xs text-muted">
          {task.activity.map((a) => <li key={a.id} className="py-0.5">{a.actor.name} {a.action} · {new Date(a.createdAt).toLocaleString()}</li>)}
        </ul>
      </section>
    </div>
  );
}

export function TaskPanel({ taskId, project, onOpen, onClose }: { taskId: string; project: ProjectResponse; onOpen: (id: string) => void; onClose: () => void }) {
  const { org } = useWorkspace();
  const task = useQuery({ queryKey: ["org", org.id, "task", taskId], queryFn: () => api<TaskDetail>(`/organizations/${org.id}/tasks/${taskId}`), retry: false });
  if (task.isError) return <Alert>{errorMessage(task.error)}</Alert>;
  if (!task.data) return <Loading />;
  return <Editor key={task.data.id} task={task.data} project={project} onOpen={onOpen} onClose={onClose} />;
}
