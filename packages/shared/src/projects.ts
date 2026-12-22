// Projects and their tasks.
import { z } from "zod";
import type { PersonRef } from "./messaging.js";
import type { AttachmentResponse } from "./workplace.js";

export const TASK_STATUSES = ["TODO", "IN_PROGRESS", "IN_REVIEW", "COMPLETED", "CANCELLED"] as const;
export type TaskStatusName = (typeof TASK_STATUSES)[number];
export const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export type PriorityName = (typeof PRIORITIES)[number];
export const LABEL_COLORS = ["indigo", "blue", "cyan", "green", "amber", "red"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

const day = z.iso.date().nullable().optional();
const ordered = (v: { startDate?: string | null; dueDate?: string | null }) => !v.startDate || !v.dueDate || v.startDate <= v.dueDate;
const order = { path: ["dueDate"], message: "The due date is before the start date" };

const projectFields = z.strictObject({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(2000).nullable().optional(),
  priority: z.enum(PRIORITIES).optional(),
  startDate: day,
  dueDate: day,
  teamId: z.uuid().nullable().optional(),
});
export const createProjectInput = projectFields.extend({ createChannel: z.boolean().default(false) }).refine(ordered, order);
export const updateProjectInput = projectFields.partial().extend({ archived: z.boolean().optional() }).refine(ordered, order);
export const projectMemberInput = z.strictObject({ memberId: z.uuid(), isManager: z.boolean().default(false) });

const taskFields = z.strictObject({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(8000).nullable().optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  startDate: day,
  dueDate: day,
  assigneeIds: z.array(z.uuid()).max(20).optional(),
  labelIds: z.array(z.uuid()).max(10).optional(),
});
export const createTaskInput = taskFields.extend({ parentId: z.uuid().nullable().optional() }).refine(ordered, order);
export const updateTaskInput = taskFields.partial().refine(ordered, order);
/** Where a card lands: in this column, above `beforeId`, or at the end. */
export const moveTaskInput = z.strictObject({ status: z.enum(TASK_STATUSES), beforeId: z.uuid().nullable().optional() });
export const commentInput = z.strictObject({ text: z.string().trim().min(1).max(4000) });
export const labelInput = z.strictObject({ name: z.string().trim().min(1).max(30), color: z.enum(LABEL_COLORS) });
export const attachInput = z.strictObject({ fileId: z.uuid() });

export interface LabelResponse { id: string; name: string; color: LabelColor }
export interface ProjectResponse {
  id: string;
  name: string;
  description: string | null;
  priority: PriorityName;
  startDate: string | null;
  dueDate: string | null;
  team: { id: string; name: string } | null;
  archived: boolean;
  channelId: string | null;
  members: (PersonRef & { isManager: boolean })[];
  labels: LabelResponse[];
  canManage: boolean;
  taskCount: number;
  doneCount: number;
}
export interface TaskResponse {
  id: string;
  projectId: string;
  projectName: string;
  parentId: string | null;
  title: string;
  status: TaskStatusName;
  priority: PriorityName;
  startDate: string | null;
  dueDate: string | null;
  assignees: PersonRef[];
  labels: LabelResponse[];
  subtaskCount: number;
  commentCount: number;
}
export interface TaskDetail extends TaskResponse {
  description: string | null;
  creator: PersonRef;
  subtasks: TaskResponse[];
  comments: { id: string; author: PersonRef; text: string; createdAt: string; canDelete: boolean }[];
  attachments: AttachmentResponse[];
  activity: { id: string; actor: PersonRef; action: string; createdAt: string }[];
  canDelete: boolean;
}
