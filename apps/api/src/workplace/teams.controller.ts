import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, TenantTransaction } from "@persend/database";
import { teamInput, teamMembersInput, type TeamResponse } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { MessagingService, person, personSelect } from "../messaging/messaging.service.js";
import { DATABASE } from "../tokens.js";

@ApiTags("teams")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/teams")
export class TeamsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
  ) {}

  @Get() @RequirePermission("member.view")
  async list(@Member() member: Membership): Promise<TeamResponse[]> {
    const rows = await this.db.withTenant(member.organizationId, (tx) => tx.team.findMany({
      where: { deletedAt: null }, orderBy: { name: "asc" },
      include: { department: true, lead: { select: personSelect }, teamMembers: { where: { member: { status: "ACTIVE" } }, include: { member: { select: personSelect } } } },
    }));
    return rows.map((t) => ({
      id: t.id, name: t.name, description: t.description,
      department: t.department && !t.department.deletedAt ? { id: t.department.id, name: t.department.name } : null,
      lead: t.lead ? person(t.lead) : null,
      members: t.teamMembers.map((m) => person(m.member)),
      canManage: member.permissions.has("team.manage") && (this.anyTeam(member) || t.leadId === member.memberId),
    }));
  }

  /** Team leads manage the teams they lead; department and organization administrators manage any. */
  private anyTeam(member: Membership) {
    return member.permissions.has("department.manage") || member.permissions.has("announcement.publish");
  }

  private async load(tx: TenantTransaction, member: Membership, teamId: string) {
    const team = await tx.team.findFirst({ where: { id: teamId, deletedAt: null } });
    if (!team) fail(404, "NOT_FOUND", "Team not found");
    if (!this.anyTeam(member) && team.leadId !== member.memberId) fail(403, "FORBIDDEN", "You can only manage teams you lead");
    return team;
  }

  private async check(tx: TenantTransaction, body: { name?: string; departmentId?: string | null; leadId?: string | null }, teamId?: string) {
    if (body.departmentId && !(await tx.department.findFirst({ where: { id: body.departmentId, deletedAt: null } }))) fail(404, "NOT_FOUND", "Department not found");
    if (body.leadId) await this.messaging.activeMembers(tx, [body.leadId]);
    if (body.name && (await tx.team.findFirst({ where: { name: { equals: body.name, mode: "insensitive" }, deletedAt: null, id: teamId ? { not: teamId } : undefined } }))) {
      fail(409, "NAME_TAKEN", "A team with that name already exists");
    }
  }

  @Post() @RequirePermission("team.manage")
  create(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(teamInput)) body: z.output<typeof teamInput>) {
    const { organizationId } = member;
    return this.db.withTenant(organizationId, async (tx) => {
      // Someone who can only manage their own teams becomes the lead of what they create.
      const leadId = this.anyTeam(member) ? (body.leadId ?? member.memberId) : member.memberId;
      await this.check(tx, { ...body, leadId });
      const team = await tx.team.create({ data: { organizationId, ...body, leadId } });
      await tx.teamMember.create({ data: { organizationId, teamId: team.id, memberId: leadId } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "team.created", targetType: "team", targetId: team.id });
      return { id: team.id };
    });
  }

  @Patch(":teamId") @HttpCode(204) @RequirePermission("team.manage")
  async update(@Member() member: Membership, @Param("teamId", ParseUUIDPipe) teamId: string,
    @Body(new Zod(teamInput.partial())) body: Partial<z.output<typeof teamInput>>) {
    await this.db.withTenant(member.organizationId, async (tx) => {
      await this.load(tx, member, teamId);
      await this.check(tx, body, teamId);
      await tx.team.update({ where: { id: teamId }, data: body });
    });
  }

  @Put(":teamId/members") @HttpCode(204) @RequirePermission("team.manage")
  async members(@Member() member: Membership, @Param("teamId", ParseUUIDPipe) teamId: string,
    @Body(new Zod(teamMembersInput)) body: z.output<typeof teamMembersInput>) {
    const { organizationId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      await this.load(tx, member, teamId);
      const ids = await this.messaging.activeMembers(tx, body.memberIds);
      await tx.teamMember.deleteMany({ where: { teamId } });
      await tx.teamMember.createMany({ data: ids.map((memberId) => ({ organizationId, teamId, memberId })) });
    });
  }

  @Delete(":teamId") @HttpCode(204) @RequirePermission("team.manage")
  async remove(@Auth() auth: AuthContext, @Member() member: Membership, @Param("teamId", ParseUUIDPipe) teamId: string) {
    const { organizationId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      await this.load(tx, member, teamId);
      await tx.team.update({ where: { id: teamId }, data: { deletedAt: new Date() } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "team.deleted", targetType: "team", targetId: teamId });
    });
  }
}
