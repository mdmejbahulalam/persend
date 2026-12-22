import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, Prisma, TaskStatus, TenantTransaction } from "@persend/database";
import { attachInput, commentInput, createTaskInput, moveTaskInput, updateTaskInput, type TaskDetail, type TaskResponse } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard } from "../common/guards.js";
import { fail, Member, type Membership, Zod } from "../common/http.js";
import { attachment, person, personSelect } from "../messaging/messaging.service.js";
import { DATABASE } from "../tokens.js";
import { NotificationsService } from "../workplace/notifications.service.js";
import { presentTask, ProjectsService, taskInclude } from "./projects.service.js";
import { WebhooksService } from "../integrations/webhooks.service.js";

const forbidden: () => never = () => fail(403, "FORBIDDEN", "You don't have permission to do that");
const date = (value: string | null | undefined) => (value === undefined ? undefined : value === null ? null : new Date(value));
const document = (text: string) => ({ text }) as Prisma.InputJsonValue;
const position = (index: number) => String(index).padStart(8, "0");
const completedAt = (status: TaskStatus) => (status === "COMPLETED" ? new Date() : null);

@ApiTags("tasks")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId")
export class TasksController {
  constructor(
    @Inject(WebhooksService) private readonly webhooks: WebhooksService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  @Get("projects/:projectId/tasks")
  list(@Member() member: Membership, @Param("projectId", ParseUUIDPipe) projectId: string): Promise<TaskResponse[]> {
    return this.db.withTenant(member.organizationId, async (tx) => {
      await this.projects.load(tx, member, projectId);
      const rows = await tx.task.findMany({ where: { projectId, deletedAt: null }, include: taskInclude, orderBy: [{ position: "asc" }, { createdAt: "asc" }], take: 1000 });
      return rows.map(presentTask);
    });
  }

  /** Open tasks assigned to you (`mine`) or all dated tasks in your projects (calendar). */
  @Get("tasks")
  across(@Member() member: Membership, @Query("mine") mine?: string): Promise<TaskResponse[]> {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const rows = await tx.task.findMany({
        where: {
          deletedAt: null, project: { AND: [this.projects.visibleTo(member), { status: "ACTIVE" }] },
          ...(mine === "true"
            ? { taskAssignees: { some: { memberId: member.memberId } }, status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] } }
            : { dueDate: { not: null } }),
        },
        include: taskInclude, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 500,
      });
      return rows.map(presentTask);
    });
  }

  private async record(tx: TenantTransaction, member: Membership, taskId: string, action: string) {
    await tx.taskActivity.create({ data: { organizationId: member.organizationId, taskId, actorId: member.memberId, action } });
  }

  /** Assignees must be on the project and labels must belong to it. Returns who was newly assigned. */
  private async relate(tx: TenantTransaction, member: Membership, project: { id: string; projectMembers: { memberId: string }[]; taskLabels: { id: string }[] },
    taskId: string, body: { assigneeIds?: string[]; labelIds?: string[] }) {
    const { organizationId } = member;
    let added: string[] = [];
    if (body.assigneeIds) {
      const ids = [...new Set(body.assigneeIds)];
      if (ids.some((id) => !project.projectMembers.some((m) => m.memberId === id))) fail(400, "NOT_A_MEMBER", "Assignees must be on the project");
      const before = new Set((await tx.taskAssignee.findMany({ where: { taskId } })).map((a) => a.memberId));
      added = ids.filter((id) => !before.has(id));
      await tx.taskAssignee.deleteMany({ where: { taskId } });
      await tx.taskAssignee.createMany({ data: ids.map((memberId) => ({ organizationId, taskId, memberId })) });
    }
    if (body.labelIds) {
      const ids = [...new Set(body.labelIds)];
      if (ids.some((id) => !project.taskLabels.some((l) => l.id === id))) fail(404, "NOT_FOUND", "Label not found");
      await tx.taskLabelAssignment.deleteMany({ where: { taskId } });
      await tx.taskLabelAssignment.createMany({ data: ids.map((labelId) => ({ organizationId, taskId, labelId })) });
    }
    return added;
  }

  private notifyAssigned(member: Membership, taskId: string, recipients: string[]) {
    return this.notifications.notify(member.organizationId, recipients, { type: "TASK_ASSIGNED", actorId: member.memberId, entityType: "task", entityId: taskId });
  }

  @Post("projects/:projectId/tasks")
  async create(@Member() member: Membership, @Param("projectId", ParseUUIDPipe) projectId: string, @Body(new Zod(createTaskInput)) body: z.output<typeof createTaskInput>) {
    const { organizationId } = member;
    const result = await this.db.withTenant(organizationId, async (tx) => {
      const project = await this.projects.load(tx, member, projectId, { write: true });
      const { assigneeIds, labelIds, description, startDate, dueDate, parentId, status = "TODO", ...fields } = body;
      if (parentId) {
        const parent = await tx.task.findFirst({ where: { id: parentId, projectId, deletedAt: null } });
        if (!parent) fail(404, "NOT_FOUND", "Parent task not found");
        if (parent.parentId) fail(400, "TOO_DEEP", "Subtasks can't have their own subtasks");
      }
      const task = await tx.task.create({
        data: {
          organizationId, projectId, creatorId: member.memberId, parentId: parentId ?? null, status, ...fields,
          description: description ? document(description) : undefined, startDate: date(startDate), dueDate: date(dueDate),
          completedAt: completedAt(status), position: position((await tx.task.count({ where: { projectId, status } })) + 1),
        },
      });
      const added = await this.relate(tx, member, project, task.id, { assigneeIds, labelIds });
      await this.record(tx, member, task.id, "created this task");
      return { id: task.id, project, added };
    });
    await this.notifyAssigned(member, result.id, result.added);
    this.projects.changed(organizationId, result.project);
    await this.webhooks.emit(member.organizationId, "task.created", result.id);
    return { id: result.id };
  }

  @Get("tasks/:taskId")
  one(@Member() member: Membership, @Param("taskId", ParseUUIDPipe) taskId: string): Promise<TaskDetail> {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const { task, project } = await this.projects.task(tx, member, taskId);
      const manager = project.projectMembers.some((m) => m.memberId === member.memberId && m.isManager) || member.permissions.has("project.manage");
      const creator = await tx.organizationMember.findUniqueOrThrow({ where: { id: task.creatorId }, select: personSelect });
      const subtasks = await tx.task.findMany({ where: { parentId: taskId, deletedAt: null }, include: taskInclude, orderBy: { createdAt: "asc" } });
      const comments = await tx.taskComment.findMany({ where: { taskId, deletedAt: null }, include: { author: { select: personSelect } }, orderBy: { createdAt: "asc" }, take: 500 });
      const files = await tx.taskAttachment.findMany({ where: { taskId, file: { deletedAt: null } }, include: { file: true }, orderBy: { createdAt: "asc" } });
      const activity = await tx.taskActivity.findMany({ where: { taskId }, include: { actor: { select: personSelect } }, orderBy: { createdAt: "desc" }, take: 50 });
      return {
        ...presentTask(task),
        description: (task.description as { text?: string } | null)?.text ?? null,
        creator: person(creator),
        subtasks: subtasks.map(presentTask),
        comments: comments.map((c) => ({
          id: c.id, author: person(c.author), text: c.plainText, createdAt: c.createdAt.toISOString(), canDelete: manager || c.authorId === member.memberId,
        })),
        attachments: files.map((f) => attachment(f.file)),
        activity: activity.map((a) => ({ id: a.id, actor: person(a.actor), action: a.action, createdAt: a.createdAt.toISOString() })),
        canDelete: manager || task.creatorId === member.memberId,
      };
    });
  }

  @Patch("tasks/:taskId") @HttpCode(204)
  async update(@Member() member: Membership, @Param("taskId", ParseUUIDPipe) taskId: string, @Body(new Zod(updateTaskInput)) body: z.output<typeof updateTaskInput>) {
    const { organizationId } = member;
    const result = await this.db.withTenant(organizationId, async (tx) => {
      const { task, project } = await this.projects.task(tx, member, taskId, { write: true });
      const { assigneeIds, labelIds, description, startDate, dueDate, ...fields } = body;
      const start = startDate === undefined ? task.startDate : date(startDate);
      const due = dueDate === undefined ? task.dueDate : date(dueDate);
      if (start && due && start > due) fail(400, "VALIDATION_FAILED", "The due date is before the start date");
      const moved = fields.status && fields.status !== task.status;
      await tx.task.update({
        where: { id: taskId },
        data: {
          ...fields, startDate: date(startDate), dueDate: date(dueDate),
          ...(description !== undefined && { description: document(description ?? "") }),
          ...(moved && { completedAt: completedAt(fields.status!), position: position((await tx.task.count({ where: { projectId: task.projectId, status: fields.status } })) + 1) }),
        },
      });
      const added = await this.relate(tx, member, project, taskId, { assigneeIds, labelIds });
      const names: [unknown, string][] = [
        [moved, `moved this to ${fields.status?.replace("_", " ").toLowerCase()}`], [fields.title !== undefined, "renamed this"],
        [description !== undefined, "changed the description"], [fields.priority !== undefined, `set priority to ${fields.priority?.toLowerCase()}`],
        [startDate !== undefined || dueDate !== undefined, "changed the dates"], [assigneeIds, "changed who it is assigned to"], [labelIds, "changed the labels"],
      ];
      for (const [changed, action] of names) if (changed) await this.record(tx, member, taskId, action);
      return { project, added };
    });
    await this.notifyAssigned(member, taskId, result.added);
    this.projects.changed(organizationId, result.project);
    await this.webhooks.emit(organizationId, "task.updated", taskId);
  }

  @Put("tasks/:taskId/position") @HttpCode(204)
  async move(@Member() member: Membership, @Param("taskId", ParseUUIDPipe) taskId: string, @Body(new Zod(moveTaskInput)) body: z.output<typeof moveTaskInput>) {
    const { organizationId } = member;
    const project = await this.db.withTenant(organizationId, async (tx) => {
      const { task, project } = await this.projects.task(tx, member, taskId, { write: true });
      const column = (await tx.task.findMany({
        where: { projectId: task.projectId, status: body.status, deletedAt: null, id: { not: taskId } },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true },
      })).map((t) => t.id);
      const at = body.beforeId ? column.indexOf(body.beforeId) : -1;
      column.splice(at < 0 ? column.length : at, 0, taskId);
      for (const [index, id] of column.entries()) await tx.task.update({ where: { id }, data: { position: position(index + 1) } });
      if (body.status !== task.status) {
        await tx.task.update({ where: { id: taskId }, data: { status: body.status, completedAt: completedAt(body.status) } });
        await this.record(tx, member, taskId, `moved this to ${body.status.replace("_", " ").toLowerCase()}`);
      }
      return project;
    });
    this.projects.changed(organizationId, project);
    await this.webhooks.emit(organizationId, "task.updated", taskId);
  }

  @Delete("tasks/:taskId") @HttpCode(204)
  async remove(@Member() member: Membership, @Param("taskId", ParseUUIDPipe) taskId: string) {
    const { organizationId } = member;
    const project = await this.db.withTenant(organizationId, async (tx) => {
      const { task, project } = await this.projects.task(tx, member, taskId, { write: true });
      const manager = project.projectMembers.some((m) => m.memberId === member.memberId && m.isManager) || member.permissions.has("project.manage");
      if (!manager && task.creatorId !== member.memberId) forbidden();
      const ids = [taskId, ...(await tx.task.findMany({ where: { parentId: taskId }, select: { id: true } })).map((t) => t.id)];
      const files = (await tx.taskAttachment.findMany({ where: { taskId: { in: ids } } })).map((a) => a.fileId);
      await tx.taskAttachment.deleteMany({ where: { taskId: { in: ids } } });
      for (const fileId of files) await this.unshare(tx, task.projectId, fileId);
      await tx.task.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date() } });
      await tx.notification.deleteMany({ where: { entityId: { in: ids } } });
      return project;
    });
    this.projects.changed(organizationId, project);
  }

  @Post("tasks/:taskId/comments")
  async comment(@Member() member: Membership, @Param("taskId", ParseUUIDPipe) taskId: string, @Body(new Zod(commentInput)) body: z.output<typeof commentInput>) {
    const { organizationId } = member;
    const result = await this.db.withTenant(organizationId, async (tx) => {
      const { task, project } = await this.projects.task(tx, member, taskId, { write: true });
      const created = await tx.taskComment.create({ data: { organizationId, taskId, authorId: member.memberId, content: document(body.text), plainText: body.text } });
      // Only people still on the project hear about it.
      const interested = [task.creatorId, ...task.taskAssignees.map((a) => a.member.id)].filter((id) => project.projectMembers.some((m) => m.memberId === id));
      return { id: created.id, project, interested };
    });
    await this.notifications.notify(organizationId, result.interested, { type: "PROJECT_UPDATE", actorId: member.memberId, entityType: "task", entityId: taskId });
    this.projects.changed(organizationId, result.project);
    return { id: result.id };
  }

  @Delete("tasks/:taskId/comments/:commentId") @HttpCode(204)
  async removeComment(@Member() member: Membership, @Param("taskId", ParseUUIDPipe) taskId: string, @Param("commentId", ParseUUIDPipe) commentId: string) {
    await this.db.withTenant(member.organizationId, async (tx) => {
      const { project } = await this.projects.task(tx, member, taskId, { write: true });
      const comment = await tx.taskComment.findFirst({ where: { id: commentId, taskId, deletedAt: null } });
      if (!comment) fail(404, "NOT_FOUND", "Comment not found");
      const manager = project.projectMembers.some((m) => m.memberId === member.memberId && m.isManager) || member.permissions.has("project.manage");
      if (!manager && comment.authorId !== member.memberId) forbidden();
      await tx.taskComment.update({ where: { id: commentId }, data: { deletedAt: new Date(), plainText: "", content: {} } });
    });
  }

  @Post("tasks/:taskId/attachments") @HttpCode(204)
  async attach(@Member() member: Membership, @Param("taskId", ParseUUIDPipe) taskId: string, @Body(new Zod(attachInput)) body: z.output<typeof attachInput>) {
    const { organizationId } = member;
    const project = await this.db.withTenant(organizationId, async (tx) => {
      const { task, project } = await this.projects.task(tx, member, taskId, { write: true });
      // Only your own uploads, as with messages.
      const owned = await tx.file.count({ where: { id: body.fileId, uploaderId: member.memberId, status: "READY", deletedAt: null } });
      if (!owned) fail(404, "NOT_FOUND", "File not found");
      await tx.taskAttachment.createMany({ data: [{ organizationId, taskId, fileId: body.fileId }], skipDuplicates: true });
      if (!(await tx.fileShare.count({ where: { fileId: body.fileId, projectId: task.projectId } }))) {
        await tx.fileShare.create({ data: { organizationId, fileId: body.fileId, projectId: task.projectId, sharedById: member.memberId } });
      }
      await this.record(tx, member, taskId, "attached a file");
      return project;
    });
    this.projects.changed(organizationId, project);
  }

  @Delete("tasks/:taskId/attachments/:fileId") @HttpCode(204)
  async detach(@Member() member: Membership, @Param("taskId", ParseUUIDPipe) taskId: string, @Param("fileId", ParseUUIDPipe) fileId: string) {
    await this.db.withTenant(member.organizationId, async (tx) => {
      const { task } = await this.projects.task(tx, member, taskId, { write: true });
      const { count } = await tx.taskAttachment.deleteMany({ where: { taskId, fileId } });
      if (!count) fail(404, "NOT_FOUND", "File not found");
      await this.unshare(tx, task.projectId, fileId);
      await this.record(tx, member, taskId, "removed a file");
    });
  }

  private async unshare(tx: TenantTransaction, projectId: string, fileId: string) {
    if (!(await tx.taskAttachment.count({ where: { fileId, task: { projectId } } }))) await tx.fileShare.deleteMany({ where: { fileId, projectId } });
  }
}
