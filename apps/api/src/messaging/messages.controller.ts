import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, Prisma, TenantTransaction } from "@persend/database";
import { editMessageInput, messagesQuery, pinInput, reactionInput, sendMessageInput, type MessageResponse } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE } from "../tokens.js";
import { NotificationsService } from "../workplace/notifications.service.js";
import { messageInclude, MessagingService, presentMessage } from "./messaging.service.js";
import { WebhooksService } from "../integrations/webhooks.service.js";

const forbidden: () => never = () => fail(403, "FORBIDDEN", "You don't have permission to do that");
const json = (value: unknown) => value as Prisma.InputJsonValue;

@ApiTags("messages")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId")
export class MessagesController {
  constructor(
    @Inject(WebhooksService) private readonly webhooks: WebhooksService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private tenant<T>(member: Membership, work: (tx: TenantTransaction) => Promise<T>) {
    return this.db.withTenant(member.organizationId, work);
  }

  /** A message in a conversation the caller belongs to. */
  private async find(tx: TenantTransaction, member: Membership, messageId: string) {
    const message = await tx.message.findUnique({ where: { id: messageId }, include: messageInclude });
    if (!message) fail(404, "NOT_FOUND", "Message not found");
    const conversation = await this.messaging.access(tx, member, message.conversationId);
    return { message, conversation };
  }

  private async load(tx: TenantTransaction, id: string) {
    return presentMessage(await tx.message.findUniqueOrThrow({ where: { id }, include: messageInclude }));
  }

  private publish(member: Membership, event: "message:created" | "message:updated", message: MessageResponse) {
    this.realtime.toConversation(member.organizationId, message.conversationId, event, message);
  }

  @Get("conversations/:conversationId/messages")
  list(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string,
    @Query(new Zod(messagesQuery)) query: z.output<typeof messagesQuery>) {
    return this.tenant(member, async (tx) => {
      await this.messaging.access(tx, member, conversationId);
      const rows = await tx.message.findMany({
        where: { conversationId, threadRootId: null, ...(query.beforeSeq && { seq: { lt: query.beforeSeq } }) },
        include: messageInclude, orderBy: { seq: "desc" }, take: query.limit + 1,
      });
      const data = rows.slice(0, query.limit).reverse().map(presentMessage);
      return { data, nextBeforeSeq: rows.length > query.limit ? data[0]!.seq : null };
    });
  }

  @Post("conversations/:conversationId/messages")
  async send(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string,
    @Body(new Zod(sendMessageInput)) body: z.output<typeof sendMessageInput>) {
    const organizationId = member.organizationId;
    const result = await this.tenant(member, async (tx) => {
      const row = await this.messaging.access(tx, member, conversationId);
      if (!this.messaging.rights(member, row).canPost) forbidden();
      // Taking the sequence number first locks the conversation, so a retry cannot slip past the check below.
      const { lastSeq } = await tx.conversation.update({ where: { id: conversationId }, data: { lastSeq: { increment: 1 }, lastMessageAt: new Date() } });
      const repeat = await tx.message.findUnique({ where: { senderId_clientMessageId: { senderId: member.memberId, clientMessageId: body.clientMessageId } }, include: messageInclude });
      if (repeat) {
        if (repeat.conversationId !== conversationId) fail(409, "DUPLICATE", "That message was already sent");
        await tx.conversation.update({ where: { id: conversationId }, data: { lastSeq: row.lastSeq, lastMessageAt: row.lastMessageAt } });
        return { message: presentMessage(repeat), root: null, repeated: true, mentioned: [] as string[] };
      }
      const threadRootId = body.threadRootId ?? null;
      if (threadRootId) {
        const root = await tx.message.findFirst({ where: { id: threadRootId, conversationId, threadRootId: null, deletedAt: null } });
        if (!root) fail(404, "NOT_FOUND", "Message not found");
      }
      const { content, text, hasLink, mentioned } = await this.messaging.resolveContent(tx, conversationId, body.content);
      const created = await tx.message.create({
        data: { organizationId, conversationId, seq: lastSeq, senderId: member.memberId, clientMessageId: body.clientMessageId, content: json(content), plainText: text, hasLink, threadRootId },
      });
      if (mentioned.length) {
        await tx.messageMention.createMany({ data: mentioned.map((memberId) => ({ organizationId, messageId: created.id, type: "MEMBER" as const, memberId })) });
      }
      const fileIds = [...new Set(body.fileIds ?? [])];
      if (fileIds.length) {
        if (!member.permissions.has("file.upload")) forbidden();
        // Only your own uploads can be attached; otherwise an id alone would hand out access.
        const owned = await tx.file.count({ where: { id: { in: fileIds }, uploaderId: member.memberId, status: "READY", deletedAt: null } });
        if (owned !== fileIds.length) fail(404, "NOT_FOUND", "File not found");
        await tx.messageAttachment.createMany({ data: fileIds.map((fileId, position) => ({ organizationId, messageId: created.id, fileId, position })) });
        await tx.fileShare.createMany({ data: fileIds.map((fileId) => ({ organizationId, fileId, conversationId, sharedById: member.memberId })) });
        await tx.message.update({ where: { id: created.id }, data: { hasAttachment: true } });
      }
      if (threadRootId) {
        await tx.messageThread.upsert({
          where: { rootMessageId: threadRootId },
          create: { organizationId, rootMessageId: threadRootId, replyCount: 1, lastReplyAt: created.createdAt, lastReplyById: member.memberId },
          update: { replyCount: { increment: 1 }, lastReplyAt: created.createdAt, lastReplyById: member.memberId },
        });
      }
      return { message: await this.load(tx, created.id), root: threadRootId ? await this.load(tx, threadRootId) : null, repeated: false, mentioned };
    });
    if (!result.repeated) {
      this.publish(member, "message:created", result.message);
      if (result.root) this.publish(member, "message:updated", result.root);
      await this.notifications.forMessage(member, result.message, result.mentioned);
      await this.webhooks.emit(organizationId, "message.created", result.message.id);
    }
    return result.message;
  }

  @Get("conversations/:conversationId/pins")
  pins(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string) {
    return this.tenant(member, async (tx) => {
      await this.messaging.access(tx, member, conversationId);
      const rows = await tx.messagePin.findMany({ where: { conversationId }, include: { message: { include: messageInclude } }, orderBy: { createdAt: "desc" } });
      return rows.map((r) => presentMessage(r.message));
    });
  }

  @Get("messages/:messageId/thread")
  thread(@Member() member: Membership, @Param("messageId", ParseUUIDPipe) messageId: string) {
    return this.tenant(member, async (tx) => {
      const { message } = await this.find(tx, member, messageId);
      const rootId = message.threadRootId ?? message.id;
      const replies = await tx.message.findMany({ where: { threadRootId: rootId }, include: messageInclude, orderBy: { seq: "asc" }, take: 500 });
      return { root: await this.load(tx, rootId), replies: replies.map(presentMessage) };
    });
  }

  @Patch("messages/:messageId")
  async edit(@Member() member: Membership, @Param("messageId", ParseUUIDPipe) messageId: string,
    @Body(new Zod(editMessageInput)) body: z.output<typeof editMessageInput>) {
    const organizationId = member.organizationId;
    const updated = await this.tenant(member, async (tx) => {
      const { message, conversation } = await this.find(tx, member, messageId);
      if (message.senderId !== member.memberId || !this.messaging.rights(member, conversation).canPost) forbidden();
      if (message.deletedAt) fail(409, "DELETED", "That message was deleted");
      const { content, text, hasLink, mentioned } = await this.messaging.resolveContent(tx, message.conversationId, body.content);
      await tx.message.update({ where: { id: messageId }, data: { content: json(content), plainText: text, hasLink, editedAt: new Date() } });
      await tx.messageMention.deleteMany({ where: { messageId } });
      if (mentioned.length) {
        await tx.messageMention.createMany({ data: mentioned.map((memberId) => ({ organizationId, messageId, type: "MEMBER" as const, memberId })) });
      }
      return this.load(tx, messageId);
    });
    this.publish(member, "message:updated", updated);
    return updated;
  }

  @Delete("messages/:messageId") @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Member() member: Membership, @Param("messageId", ParseUUIDPipe) messageId: string) {
    const changed = await this.tenant(member, async (tx) => {
      const { message } = await this.find(tx, member, messageId);
      const own = message.senderId === member.memberId;
      if (!own && !member.permissions.has("message.moderate")) forbidden();
      if (message.deletedAt) return [];
      // The words are erased, not just hidden; the row stays so replies and ordering survive.
      await tx.message.update({ where: { id: messageId }, data: { deletedAt: new Date(), content: {}, plainText: "", hasLink: false } });
      await tx.messageMention.deleteMany({ where: { messageId } });
      await tx.messageReaction.deleteMany({ where: { messageId } });
      await tx.messagePin.deleteMany({ where: { messageId } });
      // The files stop being shared here unless another message in this conversation still carries them.
      const fileIds = message.messageAttachments.map((a) => a.fileId);
      await tx.messageAttachment.deleteMany({ where: { messageId } });
      for (const fileId of fileIds) {
        const elsewhere = await tx.messageAttachment.count({ where: { fileId, message: { conversationId: message.conversationId } } });
        if (!elsewhere) await tx.fileShare.deleteMany({ where: { fileId, conversationId: message.conversationId } });
      }
      await tx.notification.deleteMany({ where: { data: { path: ["messageId"], equals: messageId } } });
      if (message.threadRootId) {
        await tx.messageThread.update({ where: { rootMessageId: message.threadRootId }, data: { replyCount: { decrement: 1 } } });
      }
      if (!own) {
        await audit(tx, { organizationId: member.organizationId, actorUserId: auth.userId, action: "message.removed", targetType: "message", targetId: messageId });
      }
      return [await this.load(tx, messageId), ...(message.threadRootId ? [await this.load(tx, message.threadRootId)] : [])];
    });
    for (const message of changed) this.publish(member, "message:updated", message);
  }

  @Put("messages/:messageId/reactions") @HttpCode(204)
  async react(@Member() member: Membership, @Param("messageId", ParseUUIDPipe) messageId: string,
    @Body(new Zod(reactionInput)) body: z.output<typeof reactionInput>) {
    const updated = await this.tenant(member, async (tx) => {
      const { message, conversation } = await this.find(tx, member, messageId);
      if (message.deletedAt || conversation.channel?.archivedAt || !member.permissions.has("message.send")) forbidden();
      const key = { messageId, memberId: member.memberId, emoji: body.emoji };
      if (body.on) await tx.messageReaction.createMany({ data: [{ organizationId: member.organizationId, ...key }], skipDuplicates: true });
      else await tx.messageReaction.deleteMany({ where: key });
      return this.load(tx, messageId);
    });
    this.publish(member, "message:updated", updated);
  }

  @Put("messages/:messageId/pin") @HttpCode(204)
  async pin(@Member() member: Membership, @Param("messageId", ParseUUIDPipe) messageId: string,
    @Body(new Zod(pinInput)) body: z.output<typeof pinInput>) {
    const updated = await this.tenant(member, async (tx) => {
      const { message, conversation } = await this.find(tx, member, messageId);
      if (message.deletedAt || !this.messaging.rights(member, conversation).canPost) forbidden();
      const { conversationId } = message;
      if (body.on) {
        if ((await tx.messagePin.count({ where: { conversationId } })) >= 50) fail(409, "PIN_LIMIT", "Unpin something first");
        await tx.messagePin.createMany({ data: [{ organizationId: member.organizationId, conversationId, messageId, pinnedById: member.memberId }], skipDuplicates: true });
      } else {
        await tx.messagePin.deleteMany({ where: { messageId } });
      }
      return this.load(tx, messageId);
    });
    this.publish(member, "message:updated", updated);
  }
}
