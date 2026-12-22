import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, TenantTransaction } from "@persend/database";
import { createMeetingInput, meetingInviteInput, type MeetingList, type MeetingResponse, type MeetingTicket } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, RateLimit, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { MessagingService, personSelect } from "../messaging/messaging.service.js";
import { DATABASE } from "../tokens.js";
import { NotificationsService } from "../workplace/notifications.service.js";
import { ATTENDEE, INVITED, meetingInclude, MeetingsService, REMOVED } from "./meetings.service.js";

const forbidden: () => never = () => fail(403, "FORBIDDEN", "Only the host can do that");

import { Entitlements } from "../billing/entitlements.js";

@ApiTags("meetings")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/meetings")
export class MeetingsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  @Get()
  async list(@Member() member: Membership): Promise<MeetingList> {
    const rows = await this.db.withTenant(member.organizationId, (tx) => tx.meeting.findMany({
      where: this.meetings.visibleTo(member), include: meetingInclude, orderBy: [{ createdAt: "desc" }], take: 100,
    }));
    const included = await this.db.withTenant(member.organizationId, (tx) => this.entitlements.meetings(tx));
    return { available: Boolean(this.meetings.provider) && included, data: rows.map((m) => this.meetings.present(member, m)) };
  }

  @Get(":meetingId")
  one(@Member() member: Membership, @Param("meetingId", ParseUUIDPipe) meetingId: string): Promise<MeetingResponse> {
    return this.db.withTenant(member.organizationId, async (tx) => this.meetings.present(member, await this.meetings.load(tx, member, meetingId)));
  }

  private async invite(tx: TenantTransaction, member: Membership, meetingId: string, memberIds: string[]) {
    // Inviting someone, even again, grants access and lifts an earlier removal.
    const ids = memberIds.length ? await this.messaging.activeMembers(tx, memberIds) : [];
    await tx.meetingParticipant.createMany({
      data: ids.map((memberId) => ({ organizationId: member.organizationId, meetingId, memberId })), skipDuplicates: true,
    });
    await tx.meetingParticipant.updateMany({ where: { meetingId, memberId: { in: ids } }, data: { role: INVITED } });
    return ids;
  }

  private tell(member: Membership, meetingId: string, recipients: string[]) {
    return this.notifications.notify(member.organizationId, recipients, { type: "MEETING_INVITE", actorId: member.memberId, entityType: "meeting", entityId: meetingId });
  }

  /** Without a start time the meeting is for now. A conversation has at most one call running. */
  @Post() @RequirePermission("meeting.create") @RateLimit(30, 60)
  async create(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(createMeetingInput)) body: z.output<typeof createMeetingInput>) {
    this.meetings.configured();
    const { organizationId, memberId } = member;
    const result = await this.db.withTenant(organizationId, async (tx) => {
      await this.entitlements.assertMeetings(tx);
      let ringing: string[] = [];
      if (body.conversationId) {
        const conversation = await this.messaging.access(tx, member, body.conversationId);
        if (!this.messaging.rights(member, conversation).canPost) fail(403, "FORBIDDEN", "You can't start a call here");
        if (!body.scheduledStart) {
          const running = await tx.meeting.findFirst({ where: { conversationId: body.conversationId, status: "LIVE" } });
          if (running) return { id: running.id, notify: [] };
        }
        // A call in a direct or group conversation rings the people in it.
        if (conversation.type !== "CHANNEL") {
          ringing = (await tx.conversationMember.findMany({ where: { conversationId: body.conversationId } })).map((c) => c.memberId);
        }
      }
      const meeting = await tx.meeting.create({
        data: {
          organizationId, hostId: memberId, title: body.title, conversationId: body.conversationId ?? null,
          status: body.scheduledStart ? "SCHEDULED" : "LIVE", startedAt: body.scheduledStart ? null : new Date(),
          scheduledStart: body.scheduledStart ? new Date(body.scheduledStart) : null,
          scheduledEnd: body.scheduledEnd ? new Date(body.scheduledEnd) : null,
        },
      });
      const ids = await this.invite(tx, member, meeting.id, [...new Set([memberId, ...body.memberIds])]);
      await tx.meetingParticipant.createMany({
        data: ringing.map((id) => ({ organizationId, meetingId: meeting.id, memberId: id, role: ATTENDEE })), skipDuplicates: true,
      });
      await tx.meetingEvent.create({ data: { organizationId, meetingId: meeting.id, type: "created" } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "meeting.created", targetType: "meeting", targetId: meeting.id });
      return { id: meeting.id, notify: [...new Set([...ids, ...ringing])] };
    });
    await this.tell(member, result.id, result.notify);
    await this.announce(member, result.id);
    return { id: result.id };
  }

  private async announce(member: Membership, meetingId: string) {
    const meeting = await this.db.withTenant(member.organizationId, (tx) => tx.meeting.findUniqueOrThrow({ where: { id: meetingId }, include: meetingInclude }));
    await this.meetings.changed(member.organizationId, meeting);
  }

  @Post(":meetingId/invitations") @HttpCode(204)
  async add(@Member() member: Membership, @Param("meetingId", ParseUUIDPipe) meetingId: string, @Body(new Zod(meetingInviteInput)) body: z.output<typeof meetingInviteInput>) {
    const ids = await this.db.withTenant(member.organizationId, async (tx) => {
      const meeting = await this.meetings.load(tx, member, meetingId);
      if (meeting.hostId !== member.memberId) forbidden();
      if (meeting.status === "ENDED" || meeting.status === "CANCELLED") fail(409, "OVER", "This meeting is over");
      return this.invite(tx, member, meetingId, body.memberIds);
    });
    await this.tell(member, meetingId, ids);
    await this.announce(member, meetingId);
  }

  @Post(":meetingId/join") @HttpCode(200) @RateLimit(60, 60)
  async join(@Member() member: Membership, @Param("meetingId", ParseUUIDPipe) meetingId: string): Promise<MeetingTicket> {
    const provider = this.meetings.configured();
    const { organizationId, memberId } = member;
    const meeting = await this.db.withTenant(organizationId, async (tx) => {
      const found = await this.meetings.load(tx, member, meetingId);
      await this.entitlements.assertMeetings(tx);
      if (found.status === "ENDED" || found.status === "CANCELLED") fail(409, "OVER", "This meeting is over");
      const now = new Date();
      if (found.status === "SCHEDULED") await tx.meeting.update({ where: { id: meetingId }, data: { status: "LIVE", startedAt: now } });
      await tx.meetingParticipant.upsert({
        where: { meetingId_memberId: { meetingId, memberId } },
        create: { organizationId, meetingId, memberId, joinedAt: now, role: ATTENDEE }, update: { joinedAt: now, leftAt: null },
      });
      await tx.meetingEvent.create({ data: { organizationId, meetingId, type: "joined", data: { memberId } } });
      return found;
    });
    const me = await this.db.withTenant(organizationId, (tx) => tx.organizationMember.findUniqueOrThrow({ where: { id: memberId }, select: personSelect }));
    await this.announce(member, meetingId);
    return provider.ticket(this.meetings.room(meeting), memberId, me.user.profile?.fullName ?? "Member");
  }

  @Post(":meetingId/leave") @HttpCode(204)
  async leave(@Member() member: Membership, @Param("meetingId", ParseUUIDPipe) meetingId: string) {
    const { organizationId, memberId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      await this.meetings.load(tx, member, meetingId);
      const { count } = await tx.meetingParticipant.updateMany({ where: { meetingId, memberId, leftAt: null, joinedAt: { not: null } }, data: { leftAt: new Date() } });
      if (count) await tx.meetingEvent.create({ data: { organizationId, meetingId, type: "left", data: { memberId } } });
    });
    await this.announce(member, meetingId);
  }

  @Post(":meetingId/end") @HttpCode(204)
  async end(@Auth() auth: AuthContext, @Member() member: Membership, @Param("meetingId", ParseUUIDPipe) meetingId: string) {
    const status = await this.db.withTenant(member.organizationId, async (tx) => {
      const meeting = await this.meetings.load(tx, member, meetingId);
      if (meeting.hostId !== member.memberId) forbidden();
      if (meeting.status === "ENDED" || meeting.status === "CANCELLED") fail(409, "OVER", "This meeting is over");
      await audit(tx, { organizationId: member.organizationId, actorUserId: auth.userId, action: "meeting.ended", targetType: "meeting", targetId: meetingId });
      return meeting.status === "LIVE" ? "ENDED" as const : "CANCELLED" as const;
    });
    await this.meetings.finish(member.organizationId, meetingId, status);
  }

  /** The host puts someone out, and they cannot come back unless invited again. */
  @Delete(":meetingId/participants/:memberId") @HttpCode(204)
  async remove(@Member() member: Membership, @Param("meetingId", ParseUUIDPipe) meetingId: string, @Param("memberId", ParseUUIDPipe) memberId: string) {
    const { organizationId } = member;
    const meeting = await this.db.withTenant(organizationId, async (tx) => {
      const found = await this.meetings.load(tx, member, meetingId);
      if (found.hostId !== member.memberId) forbidden();
      if (memberId === member.memberId) fail(400, "HOST", "End the meeting instead");
      await this.messaging.activeMembers(tx, [memberId]);
      await tx.meetingParticipant.upsert({
        where: { meetingId_memberId: { meetingId, memberId } },
        create: { organizationId, meetingId, memberId, role: REMOVED }, update: { role: REMOVED, leftAt: new Date() },
      });
      return found;
    });
    await this.meetings.provider?.remove(this.meetings.room(meeting), memberId);
    await this.announce(member, meetingId);
  }
}
