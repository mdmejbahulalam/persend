import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import {
  conversationPreferenceInput, markReadInput, notificationPreferenceInput,
  type NotificationPreferenceResponse, type NotificationResponse,
} from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard } from "../common/guards.js";
import { Member, type Membership, Zod } from "../common/http.js";
import { MessagingService, person, personSelect } from "../messaging/messaging.service.js";
import { DATABASE } from "../tokens.js";

@ApiTags("notifications")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId")
export class NotificationsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
  ) {}

  @Get("notifications")
  list(@Member() member: Membership): Promise<{ data: NotificationResponse[]; unread: number }> {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const rows = await tx.notification.findMany({
        where: { recipientId: member.memberId }, include: { actor: { select: personSelect } }, orderBy: { createdAt: "desc" }, take: 50,
      });
      const unread = await tx.notification.count({ where: { recipientId: member.memberId, readAt: null } });
      const slug = (await tx.organization.findUniqueOrThrow({ where: { id: member.organizationId } })).slug;
      // Only conversations still joined: leaving one withdraws what it showed.
      const joined = await tx.conversation.findMany({
        where: { conversationMembers: { some: { memberId: member.memberId } } }, include: { channel: true },
      });
      const conversations = new Map(joined.map((c) => [c.id, c]));
      const messageIds = rows.map((r) => (r.data as { messageId?: string }).messageId).filter((id): id is string => Boolean(id));
      const messages = new Map((await tx.message.findMany({
        where: { id: { in: messageIds }, deletedAt: null, conversationId: { in: [...conversations.keys()] } },
      })).map((m) => [m.id, m.plainText]));
      const announcements = new Map((await tx.announcement.findMany({
        where: { id: { in: rows.filter((r) => r.entityType === "announcement").map((r) => r.entityId) }, deletedAt: null },
      })).map((a) => [a.id, a.title]));

      // Names come from projects still open to the reader.
      const mine = member.permissions.has("project.manage") ? {} : { projectMembers: { some: { memberId: member.memberId } } };
      const projects = new Map((await tx.project.findMany({
        where: { id: { in: rows.filter((r) => r.entityType === "project").map((r) => r.entityId) }, deletedAt: null, ...mine },
      })).map((p) => [p.id, p.name]));
      const tasks = new Map((await tx.task.findMany({
        where: { id: { in: rows.filter((r) => r.entityType === "task").map((r) => r.entityId) }, deletedAt: null, project: { deletedAt: null, ...mine } },
      })).map((t) => [t.id, t]));

      const meetings = new Map((await tx.meeting.findMany({
        where: { id: { in: rows.filter((r) => r.entityType === "meeting").map((r) => r.entityId) }, meetingParticipants: { some: { memberId: member.memberId, role: { not: "removed" } } } },
      })).map((m) => [m.id, m.title]));

      const data = rows.map((row): NotificationResponse => {
        const actor = row.actor ? person(row.actor) : null;
        const who = actor?.name ?? "Someone";
        const conversation = row.entityType === "conversation" ? conversations.get(row.entityId) : undefined;
        const where = conversation?.channel ? ` in #${conversation.channel.name}` : "";
        const messageId = (row.data as { messageId?: string }).messageId;
        const title = {
          DIRECT_MESSAGE: `${who} sent you a message`, GROUP_MESSAGE: `${who} posted${where || " in a group"}`,
          MENTION: `${who} mentioned you${where}`, THREAD_REPLY: `${who} replied in a thread${where}`,
          CHANNEL_INVITE: `${who} added you${where || " to a channel"}`, ANNOUNCEMENT: announcements.get(row.entityId) ?? "Announcement",
          TASK_ASSIGNED: `${who} assigned you a task`,
          PROJECT_UPDATE: row.entityType === "task" ? `${who} commented on a task` : `${who} added you to a project`,
          MEETING_INVITE: `${who} invited you to a meeting`,
          REMINDER: `Reminder${where}`,
        }[row.type as string] ?? "Notification";
        const task = row.entityType === "task" ? tasks.get(row.entityId) : undefined;
        const projectId = task?.projectId ?? (projects.has(row.entityId) ? row.entityId : undefined);
        return {
          id: row.id, type: row.type, actor, title,
          preview: (row.data as { note?: string }).note ?? (messageId ? (messages.get(messageId)?.slice(0, 160) ?? null) : (task?.title ?? projects.get(row.entityId) ?? meetings.get(row.entityId) ?? null)),
          link: meetings.has(row.entityId) ? `/w/${slug}/meetings/${row.entityId}` : projectId ? `/w/${slug}/projects/${projectId}${task ? `?task=${task.id}` : ""}` : row.entityType === "announcement" ? `/w/${slug}/announcements` : conversation ? `/w/${slug}/c/${row.entityId}` : `/w/${slug}/activity`,
          readAt: row.readAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(),
        };
      });
      return { data, unread };
    });
  }

  @Post("notifications/read") @HttpCode(204)
  async read(@Member() member: Membership, @Body(new Zod(markReadInput)) body: z.output<typeof markReadInput>) {
    await this.db.withTenant(member.organizationId, (tx) => tx.notification.updateMany({
      where: { recipientId: member.memberId, readAt: null, ...(body.ids && { id: { in: body.ids } }) }, data: { readAt: new Date() },
    }));
  }

  @Get("notification-preferences")
  async preferences(@Member() member: Membership): Promise<NotificationPreferenceResponse> {
    const row = await this.db.withTenant(member.organizationId, (tx) => tx.notificationPreference.findUnique({ where: { memberId: member.memberId } }));
    return {
      level: row?.level ?? "MENTIONS", emailEnabled: row?.emailEnabled ?? true, browserEnabled: row?.browserEnabled ?? false,
      dndStart: row?.dndStart ?? null, dndEnd: row?.dndEnd ?? null, dndTimeZone: row?.dndTimeZone ?? null,
    };
  }

  @Put("notification-preferences") @HttpCode(204)
  async setPreferences(@Member() member: Membership, @Body(new Zod(notificationPreferenceInput)) body: z.output<typeof notificationPreferenceInput>) {
    const { organizationId, memberId } = member;
    await this.db.withTenant(organizationId, (tx) => tx.notificationPreference.upsert({
      where: { memberId }, create: { organizationId, memberId, ...body }, update: body,
    }));
  }

  @Get("conversations/:conversationId/preferences")
  preference(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string) {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const mine = (await this.messaging.access(tx, member, conversationId)).conversationMembers[0]!;
      return { level: mine.notificationLevel, mutedUntil: mine.mutedUntil && mine.mutedUntil > new Date() ? mine.mutedUntil.toISOString() : null };
    });
  }

  @Put("conversations/:conversationId/preferences") @HttpCode(204)
  async setPreference(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string,
    @Body(new Zod(conversationPreferenceInput)) body: z.output<typeof conversationPreferenceInput>) {
    await this.db.withTenant(member.organizationId, async (tx) => {
      await this.messaging.access(tx, member, conversationId);
      await tx.conversationMember.update({
        where: { conversationId_memberId: { conversationId, memberId: member.memberId } },
        data: { notificationLevel: body.level, mutedUntil: body.muteMinutes ? new Date(Date.now() + body.muteMinutes * 60_000) : null },
      });
    });
  }
}
