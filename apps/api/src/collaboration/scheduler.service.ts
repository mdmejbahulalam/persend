// Everything that happens because time passed: scheduled messages, reminders, scheduled
// workflows, expiring statuses and guest access. Each item is claimed before it is handled,
// so several servers can run this side by side.
import { Inject, Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import type { Database } from "@persend/database";
import type { RichNode } from "@persend/shared";
import { MessagingService } from "../messaging/messaging.service.js";
import { PostingService } from "../messaging/posting.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE } from "../tokens.js";
import { NotificationsService } from "../workplace/notifications.service.js";
import { WorkflowsService } from "./workflows.service.js";

const STALE_MS = 5 * 60_000;

@Injectable()
export class SchedulerService implements OnApplicationShutdown {
  private readonly logger = new Logger("Scheduler");
  private timer?: NodeJS.Timeout;
  private running: Promise<void> | null = null;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(PostingService) private readonly posting: PostingService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(WorkflowsService) private readonly workflows: WorkflowsService,
  ) {}

  start(everyMs = 15_000) {
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref();
  }

  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.running;
  }

  /** One pass. A pass already in progress is waited for rather than doubled. */
  async tick(now = new Date()) {
    await this.running;
    this.running = (async () => {
      for (const job of [this.messages, this.reminders, this.statuses, this.guests]) {
        await job.call(this, now).catch((error: Error) => this.logger.error(error.message));
      }
      await this.workflows.runDue(now).catch((error: Error) => this.logger.error(error.message));
    })();
    await this.running;
    this.running = null;
  }

  private async messages(now: Date) {
    const free = { OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(now.getTime() - STALE_MS) } }] };
    const due = await this.db.platform.scheduledMessage.findMany({ where: { sendAt: { lte: now }, error: null, ...free }, orderBy: { sendAt: "asc" }, take: 100 });
    for (const item of due) {
      const claimed = await this.db.platform.scheduledMessage.updateMany({ where: { id: item.id, claimedAt: item.claimedAt }, data: { claimedAt: now } });
      if (!claimed.count) continue;
      try {
        const member = await this.db.withTenant(item.organizationId, (tx) => this.messaging.membership(tx, item.organizationId, item.memberId));
        if (!member) throw new Error("You no longer have access");
        // The row's id is the message's id, so a retry after a crash cannot post it twice.
        await this.posting.post(member, item.conversationId, { clientMessageId: item.id, content: item.content as unknown as RichNode });
        await this.db.platform.scheduledMessage.deleteMany({ where: { id: item.id } });
      } catch (e) {
        const response = (e as { getResponse?: () => { message?: string } }).getResponse?.();
        await this.db.platform.scheduledMessage.updateMany({ where: { id: item.id }, data: { error: (response?.message ?? (e as Error).message).slice(0, 200) } });
      }
    }
  }

  private async reminders(now: Date) {
    const due = await this.db.platform.reminder.findMany({ where: { remindAt: { lte: now }, sentAt: null }, include: { message: true }, take: 200 });
    for (const reminder of due) {
      const claimed = await this.db.platform.reminder.updateMany({ where: { id: reminder.id, sentAt: null }, data: { sentAt: now } });
      if (!claimed.count) continue;
      const conversationId = reminder.message?.conversationId ?? reminder.conversationId;
      if (!conversationId) continue;
      await this.notifications.notify(reminder.organizationId, [reminder.memberId], {
        type: "REMINDER", actorId: null, entityType: "conversation", entityId: conversationId,
        data: { ...(reminder.messageId && { messageId: reminder.messageId }), ...(reminder.note && { note: reminder.note }) },
      });
    }
  }

  private async statuses(now: Date) {
    const expired = await this.db.platform.userStatusState.findMany({ where: { expiresAt: { lte: now } }, select: { userId: true }, take: 500 });
    for (const { userId } of expired) {
      await this.db.platform.userStatusState.updateMany({ where: { userId, expiresAt: { lte: now } }, data: { status: null, customText: null, emoji: null, expiresAt: null } });
      await this.realtime.statusChanged(userId);
    }
  }

  private async guests(now: Date) {
    const { count } = await this.db.platform.organizationMember.updateMany({ where: { expiresAt: { lte: now }, status: "ACTIVE" }, data: { status: "SUSPENDED" } });
    if (count) await this.realtime.revalidate();
  }
}
