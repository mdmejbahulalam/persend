import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, TenantTransaction } from "@persend/database";
import { createProjectInput, labelInput, projectMemberInput, updateProjectInput, type ProjectResponse } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { MessagingService } from "../messaging/messaging.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE } from "../tokens.js";
import { NotificationsService } from "../workplace/notifications.service.js";
import { presentLabel, projectInclude, ProjectsService } from "./projects.service.js";

const date = (value: string | null | undefined) => (value === undefined ? undefined : value === null ? null : new Date(value));

import { MeetingsService } from "../meetings/meetings.service.js";

import { Entitlements } from "../billing/entitlements.js";

@ApiTags("projects")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/projects")
export class ProjectsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  @Get()
  async list(@Member() member: Membership): Promise<ProjectResponse[]> {
    const rows = await this.db.withTenant(member.organizationId, (tx) =>
      tx.project.findMany({ where: this.projects.visibleTo(member), include: projectInclude, orderBy: [{ status: "asc" }, { name: "asc" }], take: 200 }));
    return rows.map((p) => this.projects.present(member, p));
  }

  @Get(":projectId")
  one(@Member() member: Membership, @Param("projectId", ParseUUIDPipe) projectId: string) {
    return this.db.withTenant(member.organizationId, async (tx) => this.projects.present(member, await this.projects.load(tx, member, projectId)));
  }

  private async checkTeam(tx: TenantTransaction, teamId: string) {
    const team = await tx.team.findFirst({ where: { id: teamId, deletedAt: null }, include: { teamMembers: { where: { member: { status: "ACTIVE" } } } } });
    if (!team) fail(404, "NOT_FOUND", "Team not found");
    return team;
  }

  @Post() @RequirePermission("project.create")
  async create(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(createProjectInput)) body: z.output<typeof createProjectInput>) {
    const { organizationId, memberId } = member;
    const { createChannel, startDate, dueDate, ...fields } = body;
    if (createChannel && !member.permissions.has("channel.create")) fail(403, "FORBIDDEN", "You can't create channels");
    const result = await this.db.withTenant(organizationId, async (tx) => {
      await this.entitlements.assertProjects(tx);
      const team = fields.teamId ? await this.checkTeam(tx, fields.teamId) : null;
      const project = await tx.project.create({
        data: { organizationId, createdById: memberId, ...fields, startDate: date(startDate), dueDate: date(dueDate) },
      });
      // The creator manages it; a chosen team starts on it.
      const memberIds = [...new Set([memberId, ...(team?.teamMembers.map((m) => m.memberId) ?? [])])];
      await tx.projectMember.createMany({ data: memberIds.map((id) => ({ organizationId, projectId: project.id, memberId: id, isManager: id === memberId })) });
      let channelId: string | null = null;
      if (createChannel) {
        const base = fields.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 34) || "project";
        const taken = await tx.channel.count({ where: { name: base, deletedAt: null } });
        const conversation = await tx.conversation.create({ data: { organizationId, type: "CHANNEL", createdById: memberId } });
        channelId = conversation.id;
        await tx.channel.create({
          data: { organizationId, conversationId: conversation.id, type: "PROJECT", projectId: project.id, name: taken ? `${base}-${project.id.slice(-4)}` : base },
        });
        await tx.conversationMember.createMany({
          data: memberIds.map((id) => ({ organizationId, conversationId: conversation.id, memberId: id, role: id === memberId ? "MANAGER" as const : "MEMBER" as const })),
        });
      }
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "project.created", targetType: "project", targetId: project.id });
      return { id: project.id, channelId, memberIds };
    });
    if (result.channelId) await this.realtime.added(organizationId, result.channelId, result.memberIds);
    await this.notifications.notify(organizationId, result.memberIds, { type: "PROJECT_UPDATE", actorId: memberId, entityType: "project", entityId: result.id });
    return { id: result.id };
  }

  @Patch(":projectId") @HttpCode(204)
  async update(@Auth() auth: AuthContext, @Member() member: Membership, @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body(new Zod(updateProjectInput)) body: z.output<typeof updateProjectInput>) {
    const { organizationId } = member;
    const { archived, startDate, dueDate, ...fields } = body;
    const project = await this.db.withTenant(organizationId, async (tx) => {
      const current = await this.projects.load(tx, member, projectId, { manage: true });
      if (current.status === "ARCHIVED" && archived !== false) fail(409, "ARCHIVED", "This project is archived");
      if (fields.teamId) await this.checkTeam(tx, fields.teamId);
      await tx.project.update({
        where: { id: projectId },
        data: { ...fields, startDate: date(startDate), dueDate: date(dueDate), ...(archived !== undefined && { status: archived ? "ARCHIVED" : "ACTIVE" }) },
      });
      if (archived !== undefined) {
        await tx.channel.updateMany({ where: { projectId }, data: { archivedAt: archived ? new Date() : null } });
        await audit(tx, { organizationId, actorUserId: auth.userId, action: archived ? "project.archived" : "project.unarchived", targetType: "project", targetId: projectId });
      }
      return current;
    });
    this.projects.changed(organizationId, project);
  }

  @Delete(":projectId") @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Member() member: Membership, @Param("projectId", ParseUUIDPipe) projectId: string) {
    const { organizationId } = member;
    const project = await this.db.withTenant(organizationId, async (tx) => {
      const current = await this.projects.load(tx, member, projectId, { manage: true });
      await tx.project.update({ where: { id: projectId }, data: { deletedAt: new Date() } });
      // Its channel and file shares go with it.
      await tx.channel.updateMany({ where: { projectId }, data: { deletedAt: new Date() } });
      await tx.fileShare.deleteMany({ where: { projectId } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "project.deleted", targetType: "project", targetId: projectId });
      return current;
    });
    await this.realtime.revalidate();
    await this.meetings.sweep(organizationId);
    this.projects.changed(organizationId, project);
  }

  @Put(":projectId/members") @HttpCode(204)
  async setMember(@Member() member: Membership, @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body(new Zod(projectMemberInput)) body: z.output<typeof projectMemberInput>) {
    const { organizationId } = member;
    const result = await this.db.withTenant(organizationId, async (tx) => {
      const project = await this.projects.load(tx, member, projectId, { manage: true, write: true });
      await this.messaging.activeMembers(tx, [body.memberId]);
      const existing = project.projectMembers.find((m) => m.memberId === body.memberId);
      if (existing?.isManager && !body.isManager) this.keepAManager(project, body.memberId);
      await tx.projectMember.upsert({
        where: { projectId_memberId: { projectId, memberId: body.memberId } },
        create: { organizationId, projectId, memberId: body.memberId, isManager: body.isManager },
        update: { isManager: body.isManager },
      });
      const channelId = project.channels[0]?.conversationId;
      if (channelId) {
        await tx.conversationMember.upsert({
          where: { conversationId_memberId: { conversationId: channelId, memberId: body.memberId } },
          create: { organizationId, conversationId: channelId, memberId: body.memberId, role: body.isManager ? "MANAGER" : "MEMBER" },
          update: { role: body.isManager ? "MANAGER" : "MEMBER" },
        });
      }
      return { project, channelId, added: !existing };
    });
    if (result.channelId) await this.realtime.added(organizationId, result.channelId, [body.memberId]);
    if (result.added) {
      await this.notifications.notify(organizationId, [body.memberId], { type: "PROJECT_UPDATE", actorId: member.memberId, entityType: "project", entityId: projectId });
    }
    this.projects.changed(organizationId, result.project, [body.memberId]);
  }

  private keepAManager(project: { projectMembers: { memberId: string; isManager: boolean }[] }, leaving: string) {
    if (!project.projectMembers.some((m) => m.isManager && m.memberId !== leaving)) fail(409, "LAST_MANAGER", "Make someone else a manager first");
  }

  @Delete(":projectId/members/:memberId") @HttpCode(204)
  async removeMember(@Member() member: Membership, @Param("projectId", ParseUUIDPipe) projectId: string, @Param("memberId", ParseUUIDPipe) memberId: string) {
    const { organizationId } = member;
    const project = await this.db.withTenant(organizationId, async (tx) => {
      // Anyone may leave; removing others takes a manager.
      const current = await this.projects.load(tx, member, projectId, { manage: memberId !== member.memberId });
      if (current.projectMembers.find((m) => m.memberId === memberId)?.isManager) this.keepAManager(current, memberId);
      await tx.projectMember.deleteMany({ where: { projectId, memberId } });
      await tx.taskAssignee.deleteMany({ where: { memberId, task: { projectId } } });
      const channelId = current.channels[0]?.conversationId;
      if (channelId) await tx.conversationMember.deleteMany({ where: { conversationId: channelId, memberId } });
      return current;
    });
    await this.realtime.revalidate();
    await this.meetings.sweep(organizationId);
    this.projects.changed(organizationId, project);
  }

  @Post(":projectId/labels")
  addLabel(@Member() member: Membership, @Param("projectId", ParseUUIDPipe) projectId: string, @Body(new Zod(labelInput)) body: z.output<typeof labelInput>) {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const project = await this.projects.load(tx, member, projectId, { write: true });
      if (project.taskLabels.some((l) => l.name.toLowerCase() === body.name.toLowerCase())) fail(409, "NAME_TAKEN", "That label already exists");
      if (project.taskLabels.length >= 30) fail(409, "LABEL_LIMIT", "Delete a label first");
      return presentLabel(await tx.taskLabel.create({ data: { organizationId: member.organizationId, projectId, ...body } }));
    });
  }

  @Delete(":projectId/labels/:labelId") @HttpCode(204)
  async removeLabel(@Member() member: Membership, @Param("projectId", ParseUUIDPipe) projectId: string, @Param("labelId", ParseUUIDPipe) labelId: string) {
    await this.db.withTenant(member.organizationId, async (tx) => {
      await this.projects.load(tx, member, projectId, { manage: true, write: true });
      await tx.taskLabel.deleteMany({ where: { id: labelId, projectId } });
    });
  }
}
