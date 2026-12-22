import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, Prisma } from "@persend/database";
import { announcementInput, type AnnouncementResponse, type RichNode } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { person, personSelect } from "../messaging/messaging.service.js";
import { DATABASE } from "../tokens.js";
import { AnnouncementsService } from "./announcements.service.js";

const paragraphs = (body: string): RichNode => ({
  type: "doc",
  content: body.split(/\n/).map((line) => ({ type: "paragraph", ...(line && { content: [{ type: "text", text: line }] }) })),
});

@ApiTags("announcements")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/announcements")
export class AnnouncementsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AnnouncementsService) private readonly announcements: AnnouncementsService,
  ) {}

  @Get()
  async list(@Member() member: Membership): Promise<AnnouncementResponse[]> {
    await this.announcements.publishDue();
    const publisher = member.permissions.has("announcement.publish");
    return this.db.withTenant(member.organizationId, async (tx) => {
      const rows = await tx.announcement.findMany({
        where: await this.announcements.visibleTo(tx, member),
        include: {
          author: { select: personSelect },
          announcementTargets: { include: { department: true, team: true } },
          announcementAcknowledgements: { include: { member: { select: personSelect } } },
        },
        orderBy: [{ pinned: "desc" }, { createdAt: "desc" }], take: 100,
      });
      return rows.map((a) => {
        const target = a.announcementTargets[0];
        const expired = a.expiresAt !== null && a.expiresAt <= new Date();
        return {
          id: a.id, title: a.title, content: a.content as unknown as RichNode, author: person(a.author),
          target: target?.department?.name ?? target?.team?.name ?? "Everyone",
          status: expired ? "EXPIRED" : a.status,
          publishAt: a.publishAt?.toISOString() ?? null, publishedAt: a.publishedAt?.toISOString() ?? null, expiresAt: a.expiresAt?.toISOString() ?? null,
          pinned: a.pinned, requiresAck: a.requiresAck,
          acknowledged: a.announcementAcknowledgements.some((k) => k.memberId === member.memberId),
          acknowledgedBy: publisher && a.requiresAck ? a.announcementAcknowledgements.map((k) => person(k.member)) : null,
          canManage: publisher,
        };
      });
    });
  }

  @Post() @RequirePermission("announcement.publish")
  async create(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(announcementInput)) body: z.output<typeof announcementInput>) {
    const { organizationId } = member;
    const publishAt = body.publishAt ? new Date(body.publishAt) : null;
    const expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
    if (expiresAt && expiresAt <= (publishAt ?? new Date())) fail(400, "VALIDATION_FAILED", "It must expire after it is published");
    const later = publishAt !== null && publishAt > new Date();
    const id = await this.db.withTenant(organizationId, async (tx) => {
      const target: { departmentId?: string; teamId?: string } = {};
      if (body.target === "DEPARTMENT") {
        if (!body.targetId || !(await tx.department.findFirst({ where: { id: body.targetId, deletedAt: null } }))) fail(404, "NOT_FOUND", "Department not found");
        target.departmentId = body.targetId;
      }
      if (body.target === "TEAM") {
        if (!body.targetId || !(await tx.team.findFirst({ where: { id: body.targetId, deletedAt: null } }))) fail(404, "NOT_FOUND", "Team not found");
        target.teamId = body.targetId;
      }
      const row = await tx.announcement.create({
        data: {
          organizationId, authorId: member.memberId, title: body.title, content: paragraphs(body.body) as object as Prisma.InputJsonValue,
          plainText: body.body, pinned: body.pinned, requiresAck: body.requiresAck, publishAt, expiresAt, status: later ? "SCHEDULED" : "DRAFT",
        },
      });
      await tx.announcementTarget.create({ data: { ...target, organizationId, type: body.target, announcementId: row.id } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "announcement.created", targetType: "announcement", targetId: row.id });
      return row.id;
    });
    if (!later) await this.announcements.publish(organizationId, id);
    return { id };
  }

  @Post(":announcementId/acknowledge") @HttpCode(204)
  async acknowledge(@Member() member: Membership, @Param("announcementId", ParseUUIDPipe) announcementId: string) {
    const { organizationId, memberId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      const visible = await tx.announcement.findFirst({ where: { AND: [{ id: announcementId, status: "PUBLISHED" }, await this.announcements.visibleTo(tx, member)] } });
      if (!visible) fail(404, "NOT_FOUND", "Announcement not found");
      await tx.announcementAcknowledgement.createMany({ data: [{ organizationId, announcementId, memberId }], skipDuplicates: true });
      await tx.notification.updateMany({ where: { recipientId: memberId, entityId: announcementId, readAt: null }, data: { readAt: new Date() } });
    });
  }

  @Delete(":announcementId") @HttpCode(204) @RequirePermission("announcement.publish")
  async remove(@Auth() auth: AuthContext, @Member() member: Membership, @Param("announcementId", ParseUUIDPipe) id: string) {
    const { organizationId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      const { count } = await tx.announcement.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date() } });
      if (!count) fail(404, "NOT_FOUND", "Announcement not found");
      await tx.notification.deleteMany({ where: { entityId: id } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "announcement.deleted", targetType: "announcement", targetId: id });
    });
  }
}
