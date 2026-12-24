import { memberListQuery } from "@persend/shared";
import { liveStatus } from "../messaging/messaging.service.js";
import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Put, Query, Res, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, Prisma } from "@persend/database";
import { memberRolesInput, memberStatusInput, updateMemberInput, type MemberResponse } from "@persend/shared";
import type { Response } from "express";
import type { z } from "zod";
import { OrganizationGuard, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, sendImage, Zod } from "../common/http.js";
import type { Storage } from "../providers/storage.js";
import { DATABASE, STORAGE } from "../tokens.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { OrganizationsService } from "./organizations.service.js";


const include = {
  user: {
    select: {
      id: true, email: true,
      profile: true,
      presence: true,
    },
  },
  memberRoles: { include: { role: true } },
  departmentMembers: { include: { department: true } },
} satisfies Prisma.OrganizationMemberInclude;

type Row = Prisma.OrganizationMemberGetPayload<{ include: typeof include }>;

const present = (m: Row): MemberResponse => {
  const profile = m.user.profile!;
  const department = m.departmentMembers.find((d) => !d.department.deletedAt)?.department;
  return {
    id: m.id, userId: m.userId, fullName: profile.fullName, email: m.user.email, status: m.status,
    jobTitle: m.jobTitle, employeeId: m.employeeId, workLocation: m.workLocation, hasAvatar: profile.avatarKey !== null,
    phone: profile.phone, timeZone: profile.timeZone, about: profile.about,
    presence: (m.user.presence?.status === "OFFLINE" ? null : m.user.presence?.status) ?? null,
    customText: liveStatus(m.user.presence)?.customText ?? null,
    statusEmoji: liveStatus(m.user.presence)?.emoji ?? null,
    expiresAt: m.expiresAt?.toISOString() ?? null,
    department: department ? { id: department.id, name: department.name } : null,
    roles: m.memberRoles.map(({ role }) => ({ id: role.id, key: role.key, name: role.name })),
    joinedAt: m.joinedAt.toISOString(),
  };
};

import { MeetingsService } from "../meetings/meetings.service.js";

import { Entitlements } from "../billing/entitlements.js";

@ApiTags("members")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/members")
export class MembersController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  @Get() @RequirePermission("member.view")
  async list(@Member() member: Membership, @Query(new Zod(memberListQuery)) query: z.output<typeof memberListQuery>) {
    // Suspended and removed people are only visible to those who can act on them.
    const activeOnly = !member.permissions.has("member.remove");
    const where: Prisma.OrganizationMemberWhereInput = {
      ...(activeOnly && { status: "ACTIVE" }),
      ...(query.departmentId && { departmentMembers: { some: { departmentId: query.departmentId } } }),
      ...(query.q && { OR: [
        { jobTitle: { contains: query.q, mode: "insensitive" } },
        { user: { profile: { is: { fullName: { contains: query.q, mode: "insensitive" } } } } },
        { user: { email: { contains: query.q, mode: "insensitive" } } },
      ] }),
    };
    const rows = await this.db.withTenant(member.organizationId, (tx) =>
      tx.organizationMember.findMany({
        where, include, orderBy: { id: "asc" }, take: query.limit + 1,
        ...(query.cursor && { cursor: { id: query.cursor }, skip: 1 }),
      }));
    const page = rows.slice(0, query.limit);
    return { data: page.map(present), nextCursor: rows.length > query.limit ? page.at(-1)!.id : null };
  }

  @Get(":memberId") @RequirePermission("member.view")
  async one(@Member() member: Membership, @Param("memberId", ParseUUIDPipe) memberId: string) {
    const row = await this.db.withTenant(member.organizationId, (tx) => tx.organizationMember.findUnique({ where: { id: memberId }, include }));
    // The same people the list shows.
    if (!row || (row.status !== "ACTIVE" && !member.permissions.has("member.remove"))) fail(404, "NOT_FOUND", "Person not found");
    return present(row);
  }

  @Get(":memberId/avatar")
  async avatar(@Member() member: Membership, @Param("memberId", ParseUUIDPipe) memberId: string, @Res() res: Response) {
    const target = await this.db.withTenant(member.organizationId, (tx) => tx.organizationMember.findUnique({ where: { id: memberId }, include }));
    await sendImage(this.storage, target?.user.profile?.avatarKey, res);
  }

  @Patch(":memberId") @HttpCode(204)
  async update(@Auth() auth: AuthContext, @Member() member: Membership, @Param("memberId", ParseUUIDPipe) memberId: string,
    @Body(new Zod(updateMemberInput)) body: z.output<typeof updateMemberInput>) {
    const { departmentId, ...fields } = body;
    const organizationId = member.organizationId;
    // Everyone may edit their own title and location; employment data needs permission.
    const self = memberId === member.memberId;
    if (!member.permissions.has("member.update") && (!self || departmentId !== undefined || fields.employeeId !== undefined)) {
      fail(403, "FORBIDDEN", "You don't have permission to do that");
    }
    await this.db.withTenant(organizationId, async (tx) => {
      await this.organizations.loadManageable(tx, member, memberId);
      await tx.organizationMember.update({ where: { id: memberId }, data: fields });
      if (departmentId !== undefined) {
        if (departmentId && !(await tx.department.findFirst({ where: { id: departmentId, deletedAt: null } }))) {
          fail(404, "NOT_FOUND", "Department not found");
        }
        await tx.departmentMember.deleteMany({ where: { memberId } });
        // Department channels follow the department.
        await tx.conversationMember.deleteMany({
          where: { memberId, conversation: { channel: { is: { type: "DEPARTMENT", ...(departmentId && { departmentId: { not: departmentId } }) } } } },
        });
        if (departmentId) await tx.departmentMember.create({ data: { organizationId, memberId, departmentId } });
      }
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "member.updated", targetType: "member", targetId: memberId });
    });
    await this.realtime.revalidate();
    await this.meetings.sweep(member.organizationId);
  }

  @Put(":memberId/status") @HttpCode(204) @RequirePermission("member.remove")
  async status(@Auth() auth: AuthContext, @Member() member: Membership, @Param("memberId", ParseUUIDPipe) memberId: string,
    @Body(new Zod(memberStatusInput)) body: z.output<typeof memberStatusInput>) {
    if (memberId === member.memberId) fail(409, "CANNOT_CHANGE_SELF", "Ask another administrator to do this");
    const organizationId = member.organizationId;
    await this.db.withTenant(organizationId, async (tx) => {
      await this.organizations.lock(tx, organizationId);
      await this.organizations.loadManageable(tx, member, memberId);
      if (body.status === "ACTIVE") {
        const active = await tx.organizationMember.count({ where: { id: memberId, status: "ACTIVE" } });
        if (!active) await this.entitlements.assertMembers(tx, 1);
      }
      await tx.organizationMember.update({ where: { id: memberId }, data: { status: body.status } });
      // Someone who is removed and later re-invited does not regain private channels.
      if (body.status === "REMOVED") {
        await tx.conversationMember.deleteMany({ where: { memberId, conversation: { type: { not: "DIRECT" } } } });
        await tx.projectMember.deleteMany({ where: { memberId } });
        await tx.taskAssignee.deleteMany({ where: { memberId } });
      }
      await this.organizations.assertAnOwnerRemains(tx);
      await audit(tx, { organizationId, actorUserId: auth.userId, action: `member.${body.status.toLowerCase()}`, targetType: "member", targetId: memberId });
    });
    await this.realtime.revalidate();
    await this.meetings.sweep(member.organizationId);
  }

  @Put(":memberId/roles") @HttpCode(204) @RequirePermission("role.manage")
  async roles(@Auth() auth: AuthContext, @Member() member: Membership, @Param("memberId", ParseUUIDPipe) memberId: string,
    @Body(new Zod(memberRolesInput)) body: z.output<typeof memberRolesInput>) {
    const organizationId = member.organizationId;
    await this.db.withTenant(organizationId, async (tx) => {
      await this.organizations.lock(tx, organizationId);
      await this.organizations.loadManageable(tx, member, memberId);
      const roles = await this.organizations.loadGrantableRoles(tx, member, body.roleIds);
      await tx.memberRole.deleteMany({ where: { memberId } });
      await tx.memberRole.createMany({ data: roles.map((r) => ({ organizationId, memberId, roleId: r.id })) });
      await this.organizations.assertAnOwnerRemains(tx);
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "member.roles_changed", targetType: "member", targetId: memberId,
        metadata: { roles: roles.map((r) => r.key) } });
    });
  }
}
