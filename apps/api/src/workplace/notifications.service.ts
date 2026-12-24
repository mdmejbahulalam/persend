// Who is told about what. Content is never copied into a notification; it is read when shown.
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Database, NotificationType, TenantTransaction } from "@persend/database";
import type { MessageResponse, ServerEnv } from "@persend/shared";
import type { Membership } from "../common/http.js";
import type { Mailer } from "../providers/mail.js";
import { PushService } from "../native/push.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE, ENV, MAILER } from "../tokens.js";

interface Event {
  type: NotificationType;
  actorId: string | null;
  entityType: "conversation" | "announcement" | "project" | "task" | "meeting";
  entityId: string;
  data?: { messageId?: string; note?: string };
}

/** Whether `now` falls in a daily quiet period, which may run past midnight. */
export function inQuietHours(start: string | null, end: string | null, timeZone: string | null, now = new Date()) {
  if (!start || !end || start === end) return false;
  let time: string;
  try {
    time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timeZone ?? "UTC" }).format(now);
  } catch {
    return false;
  }
  return start < end ? time >= start && time < end : time >= start || time < end;
}

const EMAILED = new Set<NotificationType>(["MENTION", "DIRECT_MESSAGE", "ANNOUNCEMENT", "MEETING_INVITE"]);
const SUBJECT: Partial<Record<NotificationType, string>> = {
  MENTION: "You were mentioned", DIRECT_MESSAGE: "You have a direct message", ANNOUNCEMENT: "New announcement", MEETING_INVITE: "Meeting invitation", REMINDER: "Reminder",
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger("Notifications");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(MAILER) private readonly mail: Mailer,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(PushService) private readonly push: PushService,
  ) {}

  /** Notifying is secondary: a failure here never fails the action that caused it. */
  async notify(organizationId: string, recipientIds: string[], event: Event) {
    try {
      const recipients = [...new Set(recipientIds)].filter((id) => id !== event.actorId);
      if (!recipients.length) return;
      const created = await this.db.withTenant(organizationId, async (tx) => {
        const members = await tx.organizationMember.findMany({
          where: { id: { in: recipients }, status: "ACTIVE" },
          select: { id: true, userId: true, notificationPreference: true, organization: { select: { slug: true } } },
        });
        const results = [];
        for (const member of members) {
          const fresh = await this.store(tx, organizationId, member.id, event);
          results.push({ ...member, fresh });
        }
        return results;
      });
      for (const member of created) {
        const preference = member.notificationPreference;
        const quiet = inQuietHours(preference?.dndStart ?? null, preference?.dndEnd ?? null, preference?.dndTimeZone ?? null);
        this.realtime.toMember(organizationId, member.id, "notification:created", {
          type: event.type, push: !quiet && (preference?.browserEnabled ?? false), sound: !quiet,
          conversationId: event.entityType === "conversation" ? event.entityId : null,
        });
        // Says what kind of thing happened, never what was written: it shows on a lock screen.
        if (member.fresh && !quiet && !(await this.realtime.isOnline(member.id))) {
          await this.push.toUser(member.userId, {
            title: SUBJECT[event.type] ?? "New activity in PerSend",
            data: { organizationId, type: event.type, entityType: event.entityType, entityId: event.entityId },
          });
        }
        if (member.fresh && !quiet && (preference?.emailEnabled ?? true) && EMAILED.has(event.type) && !(await this.realtime.isOnline(member.id))) {
          const user = await this.db.platform.user.findUnique({ where: { id: member.userId }, select: { email: true } });
          if (user) this.mail.send({ to: user.email, subject: `PerSend: ${SUBJECT[event.type]}`, text: `Open PerSend to read it: ${this.env.WEB_ORIGIN}/w/${member.organization.slug}/activity` });
        }
      }
    } catch (error) {
      this.logger.error(`could not notify: ${(error as Error).message}`);
    }
  }

  /** A busy direct conversation is one unread notification, not one per message. */
  private async store(tx: TenantTransaction, organizationId: string, recipientId: string, event: Event) {
    const data = event.data ?? {};
    if (event.type === "DIRECT_MESSAGE" || event.type === "GROUP_MESSAGE") {
      const { count } = await tx.notification.updateMany({
        where: { recipientId, type: event.type, entityId: event.entityId, readAt: null },
        data: { data, actorId: event.actorId, createdAt: new Date() },
      });
      if (count) return false;
    }
    await tx.notification.create({
      data: { organizationId, recipientId, actorId: event.actorId, type: event.type, entityType: event.entityType, entityId: event.entityId, data },
    });
    return true;
  }

  async forMessage(member: Membership, message: MessageResponse, mentioned: string[]) {
    const { organizationId } = member;
    const plan = await this.db.withTenant(organizationId, async (tx) => {
      const conversation = await tx.conversation.findUniqueOrThrow({
        where: { id: message.conversationId },
        include: { conversationMembers: { include: { member: { select: { notificationPreference: true } } } } },
      });
      const inThread = message.threadRootId
        ? new Set((await tx.message.findMany({ where: { OR: [{ id: message.threadRootId }, { threadRootId: message.threadRootId }] }, select: { senderId: true } })).map((m) => m.senderId))
        : new Set<string>();
      const byType = new Map<NotificationType, string[]>();
      for (const other of conversation.conversationMembers) {
        if (other.memberId === member.memberId || (other.mutedUntil && other.mutedUntil > new Date())) continue;
        const level = other.notificationLevel ?? other.member.notificationPreference?.level ?? "MENTIONS";
        if (level === "NONE") continue;
        const type: NotificationType | null = mentioned.includes(other.memberId) ? "MENTION"
          : inThread.has(other.memberId) ? "THREAD_REPLY"
          : conversation.type === "DIRECT" ? "DIRECT_MESSAGE"
          : conversation.type === "GROUP" || level === "ALL" ? "GROUP_MESSAGE"
          : null;
        if (type) byType.set(type, [...(byType.get(type) ?? []), other.memberId]);
      }
      return byType;
    });
    for (const [type, recipients] of plan) {
      await this.notify(organizationId, recipients, {
        type, actorId: member.memberId, entityType: "conversation", entityId: message.conversationId, data: { messageId: message.id },
      });
    }
  }
}
