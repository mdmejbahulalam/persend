"use client";
import type { PriorityName, TaskResponse, TaskStatusName } from "@persend/shared";
import { PersonAvatar } from "../chat/message";

export const STATUS: Record<TaskStatusName, string> = {
  TODO: "To do", IN_PROGRESS: "In progress", IN_REVIEW: "In review", COMPLETED: "Completed", CANCELLED: "Cancelled",
};
export const PRIORITY: Record<PriorityName, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High", URGENT: "Urgent" };
export const LABEL_CLASS = {
  indigo: "bg-indigo-500/15", blue: "bg-blue-500/15", cyan: "bg-cyan-500/15", green: "bg-green-500/15", amber: "bg-amber-500/20", red: "bg-red-500/15",
};

/** Today in the reader's own time zone, as YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString("en-CA");
export const shortDate = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function TaskMeta({ task }: { task: TaskResponse }) {
  const overdue = task.dueDate !== null && task.dueDate < today() && task.status !== "COMPLETED" && task.status !== "CANCELLED";
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
      {task.labels.map((l) => <span key={l.id} className={`rounded px-1.5 text-text ${LABEL_CLASS[l.color]}`}>{l.name}</span>)}
      {(task.priority === "HIGH" || task.priority === "URGENT") && <span className="font-medium text-danger">{PRIORITY[task.priority]}</span>}
      {task.dueDate && <span className={overdue ? "font-medium text-danger" : ""}>{overdue ? "Overdue " : "Due "}{shortDate(task.dueDate)}</span>}
      {task.subtaskCount > 0 && <span>{task.subtaskCount} {task.subtaskCount === 1 ? "subtask" : "subtasks"}</span>}
      {task.commentCount > 0 && <span>{task.commentCount} {task.commentCount === 1 ? "comment" : "comments"}</span>}
      {task.assignees.map((a) => <PersonAvatar key={a.id} person={a} className="size-5 text-[9px]" />)}
    </span>
  );
}
