"use client";
import { TASK_STATUSES, type TaskResponse, type TaskStatusName } from "@persend/shared";
import { Button, EmptyState } from "@persend/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { type DragEvent, useState } from "react";
import { STATUS, TaskMeta, today } from "./common";

type Open = (taskId: string) => void;

export function TaskList({ tasks, onOpen, showProject }: { tasks: TaskResponse[]; onOpen: (task: TaskResponse) => void; showProject?: boolean }) {
  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-surface empty:hidden">
      {tasks.map((t) => (
        <li key={t.id}>
          <button className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left hover:bg-sidebar" onClick={() => onOpen(t)}>
            <span className={`min-w-0 flex-1 text-[14px] font-medium ${t.status === "COMPLETED" || t.status === "CANCELLED" ? "text-muted line-through" : ""}`}>{t.title}</span>
            <span className="text-xs text-muted">{showProject ? t.projectName : STATUS[t.status]}</span>
            <TaskMeta task={t} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Cards move by dragging, or with the status menu on each card for keyboard and touch. */
export function Board({ tasks, onOpen, onMove, readOnly }: {
  tasks: TaskResponse[]; onOpen: Open; readOnly: boolean;
  onMove: (taskId: string, status: TaskStatusName, beforeId: string | null) => void;
}) {
  // The card travels in the drag data, so dropping never depends on a re-render having happened.
  const drop = (event: DragEvent, status: TaskStatusName, beforeId: string | null) => {
    event.preventDefault();
    event.stopPropagation();
    const id = event.dataTransfer.getData("text/plain");
    if (!readOnly && id !== beforeId && tasks.some((t) => t.id === id)) onMove(id, status, beforeId);
  };
  return (
    <div className="flex h-full gap-3 overflow-x-auto pb-2">
      {TASK_STATUSES.map((status) => {
        const column = tasks.filter((t) => t.status === status);
        return (
          <section key={status} aria-label={STATUS[status]} className="flex min-w-52 flex-1 flex-col gap-2 rounded-xl bg-sidebar p-2"
            onDragOver={(e) => !readOnly && e.preventDefault()} onDrop={(e) => drop(e, status, null)}>
            <h2 className="px-1 text-[13px] font-semibold">{STATUS[status]} <span className="text-muted">{column.length}</span></h2>
            <ul className="flex min-h-10 flex-col gap-2 overflow-y-auto">
              {column.map((t) => (
                <li key={t.id} draggable={!readOnly} aria-label={t.title} className="rounded-lg border border-border bg-surface p-2.5"
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}
                  onDrop={(e) => drop(e, status, t.id)}>
                  {/* Not a <button>: Safari and Firefox do not start a drag from one. */}
                  <div role="button" tabIndex={0} className="cursor-pointer text-[14px] font-medium hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                    onClick={() => onOpen(t.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(t.id); } }}>{t.title}</div>
                  <div className="my-1"><TaskMeta task={t} /></div>
                  {!readOnly && (
                    <select aria-label={`Move ${t.title}`} value={t.status} onChange={(e) => onMove(t.id, e.target.value as TaskStatusName, null)}
                      className="w-full rounded-md border border-border bg-surface px-1.5 py-0.5 text-xs">
                      {TASK_STATUSES.map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
                    </select>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function Calendar({ tasks, onOpen }: { tasks: TaskResponse[]; onOpen: Open }) {
  const [month, setMonth] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1); });
  const step = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const lead = (month.getDay() + 6) % 7; // weeks start on Monday
  const prefix = month.toLocaleDateString("en-CA").slice(0, 8);
  const inMonth = tasks.filter((t) => t.dueDate?.startsWith(prefix)).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const title = month.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" aria-label="Previous month" onClick={() => step(-1)}><ChevronLeft className="size-4" /></Button>
        <h2 aria-live="polite" className="min-w-40 text-center text-[15px] font-semibold">{title}</h2>
        <Button variant="secondary" size="sm" aria-label="Next month" onClick={() => step(1)}><ChevronRight className="size-4" /></Button>
      </div>
      {inMonth.length === 0 && <EmptyState title="Nothing due this month">Tasks with a due date appear here.</EmptyState>}
      {/* A grid on wider screens; a dated list on phones, where seven columns would be unreadable. */}
      <ul className="flex flex-col gap-1 sm:hidden">
        {inMonth.map((t) => (
          <li key={t.id}><button className="w-full rounded-lg border border-border bg-surface p-2 text-left text-[14px]" onClick={() => onOpen(t.id)}>{t.dueDate} · {t.title}</button></li>
        ))}
      </ul>
      <div className="hidden grid-cols-7 overflow-hidden rounded-xl border border-border bg-surface sm:grid">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="border-b border-border px-2 py-1 text-xs text-muted">{d}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={`lead-${i}`} className="min-h-24 border-b border-border" />)}
        {Array.from({ length: days }, (_, i) => {
          const date = `${prefix}${String(i + 1).padStart(2, "0")}`;
          return (
            <div key={date} data-date={date} className="min-h-24 min-w-0 border-b border-l border-border p-1">
              <span className={`text-xs ${date === today() ? "rounded-full bg-primary px-1.5 text-white" : "text-muted"}`}>{i + 1}</span>
              {inMonth.filter((t) => t.dueDate === date).map((t) => (
                <button key={t.id} title={t.title} onClick={() => onOpen(t.id)}
                  className={`mt-0.5 block w-full truncate rounded bg-primary/12 px-1 text-left text-xs ${t.status === "COMPLETED" ? "line-through" : ""}`}>{t.title}</button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
