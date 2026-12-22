// A project is visible to its members and to people who manage all projects. Everyone else gets 404.
import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, TenantTransaction } from "@persend/database";
import type { ProjectResponse, TaskResponse } from "@persend/shared";
import { fail, type Membership } from "../common/http.js";
import { person, personSelect } from "../messaging/messaging.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";

export const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;

export const projectInclude = {
  team: true,
  channels: { where: { deletedAt: null }, select: { conversationId: true } },
  projectMembers: { where: { member: { status: "ACTIVE" } }, include: { member: { select: personSelect } }, orderBy: { createdAt: "asc" } },
  taskLabels: { orderBy: { name: "asc" } },
  tasks: { where: { deletedAt: null, status: { not: "CANCELLED" } }, select: { status: true } },
} satisfies Prisma.ProjectInclude;
type ProjectRow = Prisma.ProjectGetPayload<{ include: typeof projectInclude }>;

export const taskInclude = {
  project: { select: { name: true } },
  taskAssignees: { include: { member: { select: personSelect } } },
  taskLabelAssignments: { include: { label: true } },
  _count: { select: { tasks: { where: { deletedAt: null } }, taskComments: { where: { deletedAt: null } } } },
} satisfies Prisma.TaskInclude;
type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

export const presentLabel = (l: { id: string; name: string; color: string }) => ({ id: l.id, name: l.name, color: l.color as "indigo" });

export function presentTask(t: TaskRow): TaskResponse {
  return {
    id: t.id, projectId: t.projectId, projectName: t.project.name, parentId: t.parentId, title: t.title,
    status: t.status, priority: t.priority, startDate: day(t.startDate), dueDate: day(t.dueDate),
    assignees: t.taskAssignees.map((a) => person(a.member)),
    labels: t.taskLabelAssignments.map((a) => presentLabel(a.label)),
    subtaskCount: t._count.tasks, commentCount: t._count.taskComments,
  };
}

@Injectable()
export class ProjectsService {
  constructor(@Inject(RealtimeService) private readonly realtime: RealtimeService) {}

  visibleTo(member: Membership): Prisma.ProjectWhereInput {
    return { deletedAt: null, ...(!member.permissions.has("project.manage") && { projectMembers: { some: { memberId: member.memberId } } }) };
  }

  present(member: Membership, p: ProjectRow): ProjectResponse {
    return {
      id: p.id, name: p.name, description: p.description, priority: p.priority,
      startDate: day(p.startDate), dueDate: day(p.dueDate),
      team: p.team && !p.team.deletedAt ? { id: p.team.id, name: p.team.name } : null,
      archived: p.status === "ARCHIVED",
      channelId: p.channels[0]?.conversationId ?? null,
      members: p.projectMembers.map((m) => ({ ...person(m.member), isManager: m.isManager })),
      labels: p.taskLabels.map(presentLabel),
      canManage: this.manages(member, p),
      taskCount: p.tasks.length,
      doneCount: p.tasks.filter((t) => t.status === "COMPLETED").length,
    };
  }

  private manages(member: Membership, p: { projectMembers: { memberId: string; isManager: boolean }[] }) {
    return member.permissions.has("project.manage") || p.projectMembers.some((m) => m.memberId === member.memberId && m.isManager);
  }

  async load(tx: TenantTransaction, member: Membership, projectId: string, need: { manage?: boolean; write?: boolean } = {}) {
    const project = await tx.project.findFirst({ where: { AND: [{ id: projectId }, this.visibleTo(member)] }, include: projectInclude });
    if (!project) fail(404, "NOT_FOUND", "Project not found");
    if (need.manage && !this.manages(member, project)) fail(403, "FORBIDDEN", "Only project managers can do that");
    if (need.write && project.status === "ARCHIVED") fail(409, "ARCHIVED", "This project is archived");
    return project;
  }

  /** Loads a task through its project, so task ids never bypass project access. */
  async task(tx: TenantTransaction, member: Membership, taskId: string, need: { write?: boolean } = {}) {
    const task = await tx.task.findFirst({ where: { id: taskId, deletedAt: null, project: this.visibleTo(member) }, include: taskInclude });
    if (!task) fail(404, "NOT_FOUND", "Task not found");
    const project = await this.load(tx, member, task.projectId, need);
    return { task, project };
  }

  changed(organizationId: string, project: { id: string; projectMembers: { memberId: string }[] }, extra: string[] = []) {
    for (const memberId of new Set([...project.projectMembers.map((m) => m.memberId), ...extra])) {
      this.realtime.toMember(organizationId, memberId, "project:changed", { projectId: project.id });
    }
  }
}
