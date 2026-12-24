// What one person keeps for later: drafts, scheduled messages and reminders.
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import {
  draftInput, reminderInput, scheduleMessageInput,
  type DraftResponse, type ReminderResponse, type RichNode, type ScheduledMessageResponse,
} from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, RateLimit } from "../common/guards.js";
import { fail, Member, type Membership, Zod } from "../common/http.js";
import { MessagingService } from "../messaging/messaging.service.js";
import { json, NO_THREAD, PostingService } from "../messaging/posting.service.js";
import { DATABASE } from "../tokens.js";
import { SchedulerService } from "./scheduler.service.js";

@ApiTags("personal")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId")
export class PersonalController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(PostingService) private readonly posting: PostingService,
    @Inject(SchedulerService) private readonly scheduler: SchedulerService,
  ) {}

  @Get("drafts")
  drafts(@Member() member: Membership): Promise<DraftResponse[]> {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const rows = await tx.draft.findMany({
        // Leaving a conversation takes its drafts out of reach.
        where: { memberId: member.memberId, conversation: { conversationMembers: { some: { memberId: member.memberId } } } },
        orderBy: { updatedAt: "desc" }, take: 200,
      });
      return rows.map((r) => ({
        conversationId: r.conversationId, threadRootId: r.threadKey === NO_THREAD ? null : r.threadKey,
        content: r.content as unknown as RichNode, updatedAt: r.updatedAt.toISOString(),
      }));
    });
  }

  @Put("conversations/:conversationId/draft") @HttpCode(204)
  async saveDraft(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string,
    @Body(new Zod(draftInput)) body: z.output<typeof draftInput>) {
    const { organizationId, memberId } = member;
    const threadKey = body.threadRootId ?? NO_THREAD;
    const key = { memberId_conversationId_threadKey: { memberId, conversationId, threadKey } };
    await this.db.withTenant(organizationId, async (tx) => {
      await this.messaging.access(tx, member, conversationId);
      if (!body.content || !JSON.stringify(body.content).includes('"text"')) {
        await tx.draft.deleteMany({ where: { memberId, conversationId, threadKey } });
        return;
      }
      const content = json(body.content);
      await tx.draft.upsert({ where: key, create: { organizationId, memberId, conversationId, threadKey, content }, update: { content } });
    });
  }

  @Get("scheduled-messages")
  scheduled(@Member() member: Membership): Promise<ScheduledMessageResponse[]> {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const rows = await tx.scheduledMessage.findMany({ where: { memberId: member.memberId }, orderBy: { sendAt: "asc" }, take: 200 });
      return rows.map((r) => ({
        id: r.id, conversationId: r.conversationId, content: r.content as unknown as RichNode, sendAt: r.sendAt.toISOString(), error: r.error,
      }));
    });
  }

  @Post("conversations/:conversationId/scheduled-messages") @RateLimit(60, 60)
  schedule(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string,
    @Body(new Zod(scheduleMessageInput)) body: z.output<typeof scheduleMessageInput>) {
    const { organizationId, memberId } = member;
    return this.db.withTenant(organizationId, async (tx) => {
      const row = await this.messaging.access(tx, member, conversationId);
      if (!this.messaging.rights(member, row).canPost) fail(403, "FORBIDDEN", "You don't have permission to do that");
      if ((await tx.scheduledMessage.count({ where: { memberId } })) >= 100) fail(409, "TOO_MANY", "Send or delete some scheduled messages first");
      const { id } = await tx.scheduledMessage.create({
        data: { organizationId, memberId, conversationId, content: json(body.content), sendAt: new Date(body.sendAt) },
      });
      await tx.draft.deleteMany({ where: { memberId, conversationId, threadKey: NO_THREAD } });
      return { id };
    });
  }

  @Post("scheduled-messages/:id/send") @HttpCode(204)
  async sendNow(@Member() member: Membership, @Param("id", ParseUUIDPipe) id: string) {
    const item = await this.db.withTenant(member.organizationId, (tx) => tx.scheduledMessage.findFirst({ where: { id, memberId: member.memberId } }));
    if (!item) fail(404, "NOT_FOUND", "Scheduled message not found");
    await this.posting.post(member, item.conversationId, { clientMessageId: item.id, content: item.content as unknown as RichNode });
    await this.db.withTenant(member.organizationId, (tx) => tx.scheduledMessage.deleteMany({ where: { id } }));
  }

  @Delete("scheduled-messages/:id") @HttpCode(204)
  async unschedule(@Member() member: Membership, @Param("id", ParseUUIDPipe) id: string) {
    const { count } = await this.db.withTenant(member.organizationId, (tx) => tx.scheduledMessage.deleteMany({ where: { id, memberId: member.memberId } }));
    if (!count) fail(404, "NOT_FOUND", "Scheduled message not found");
  }

  @Get("reminders")
  reminders(@Member() member: Membership): Promise<ReminderResponse[]> {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const rows = await tx.reminder.findMany({
        where: { memberId: member.memberId, sentAt: null }, orderBy: { remindAt: "asc" }, take: 200,
        include: { message: { include: { conversation: { include: { conversationMembers: { where: { memberId: member.memberId } } } } } } },
      });
      return rows.map((r) => ({
        id: r.id, messageId: r.messageId, note: r.note, remindAt: r.remindAt.toISOString(),
        preview: r.message && !r.message.deletedAt && r.message.conversation.conversationMembers.length ? r.message.plainText.slice(0, 160) : null,
      }));
    });
  }

  @Post("reminders") @RateLimit(60, 60)
  remind(@Member() member: Membership, @Body(new Zod(reminderInput)) body: z.output<typeof reminderInput>) {
    const { organizationId, memberId } = member;
    return this.db.withTenant(organizationId, async (tx) => {
      let conversationId = body.conversationId;
      if (body.messageId) {
        const message = await tx.message.findFirst({ where: { id: body.messageId, deletedAt: null } });
        if (!message) fail(404, "NOT_FOUND", "Message not found");
        conversationId = message.conversationId;
      }
      await this.messaging.access(tx, member, conversationId!);
      const { id } = await tx.reminder.create({
        data: { organizationId, memberId, messageId: body.messageId, conversationId, note: body.note, remindAt: new Date(body.remindAt) },
      });
      return { id };
    });
  }

  @Delete("reminders/:id") @HttpCode(204)
  async forget(@Member() member: Membership, @Param("id", ParseUUIDPipe) id: string) {
    const { count } = await this.db.withTenant(member.organizationId, (tx) => tx.reminder.deleteMany({ where: { id, memberId: member.memberId } }));
    if (!count) fail(404, "NOT_FOUND", "Reminder not found");
  }
}
