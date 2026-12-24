// The one way a message comes to exist, whether a person typed it, it was scheduled,
// forwarded, posted by a webhook or written by a workflow.
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Database, Prisma, TenantTransaction } from "@persend/database";
import type { MessageResponse, RichNode } from "@persend/shared";
import { fail, type Membership } from "../common/http.js";
import { WebhooksService } from "../integrations/webhooks.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE } from "../tokens.js";
import { NotificationsService } from "../workplace/notifications.service.js";
import { LinkPreviewService, linksIn } from "./link-preview.service.js";
import { messageInclude, MessagingService, presentMessage } from "./messaging.service.js";

export const json = (value: unknown) => value as Prisma.InputJsonValue;

export interface NewMessage {
  clientMessageId: string;
  content: RichNode;
  threadRootId?: string | null;
  fileIds?: string[];
  botName?: string;
  forwardedFromId?: string;
  poll?: { question: string; options: string[]; multiple: boolean };
}

/** A document of plain lines, for text that did not come from the editor. */
export const textDocument = (text: string): RichNode => ({
  type: "doc",
  content: text.split(/\r?\n/).map((line) => ({ type: "paragraph", ...(line && { content: [{ type: "text", text: line }] }) })),
});

@Injectable()
export class PostingService {
  private readonly logger = new Logger("Posting");
  private readonly working = new Set<Promise<unknown>>();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(WebhooksService) private readonly webhooks: WebhooksService,
    @Inject(LinkPreviewService) private readonly links: LinkPreviewService,
  ) {}

  private async load(tx: TenantTransaction, id: string) {
    return presentMessage(await tx.message.findUniqueOrThrow({ where: { id }, include: messageInclude }));
  }

  publish(organizationId: string, event: "message:created" | "message:updated", message: MessageResponse) {
    this.realtime.toConversation(organizationId, message.conversationId, event, message);
  }

  async post(member: Membership, conversationId: string, input: NewMessage) {
    const organizationId = member.organizationId;
    const result = await this.db.withTenant(organizationId, async (tx) => {
      const row = await this.messaging.access(tx, member, conversationId);
      if (!this.messaging.rights(member, row).canPost) fail(403, "FORBIDDEN", "You don't have permission to do that");
      // Taking the sequence number first locks the conversation, so a retry cannot slip past the check below.
      const { lastSeq } = await tx.conversation.update({ where: { id: conversationId }, data: { lastSeq: { increment: 1 }, lastMessageAt: new Date() } });
      const repeat = await tx.message.findUnique({ where: { senderId_clientMessageId: { senderId: member.memberId, clientMessageId: input.clientMessageId } }, include: messageInclude });
      if (repeat) {
        if (repeat.conversationId !== conversationId) fail(409, "DUPLICATE", "That message was already sent");
        await tx.conversation.update({ where: { id: conversationId }, data: { lastSeq: row.lastSeq, lastMessageAt: row.lastMessageAt } });
        return { message: presentMessage(repeat), root: null, repeated: true, mentioned: [] as string[] };
      }
      const threadRootId = input.threadRootId ?? null;
      if (threadRootId) {
        const root = await tx.message.findFirst({ where: { id: threadRootId, conversationId, threadRootId: null, deletedAt: null } });
        if (!root) fail(404, "NOT_FOUND", "Message not found");
      }
      const { content, text, hasLink, mentioned } = await this.messaging.resolveContent(tx, conversationId, input.content, (id) => this.realtime.isOnline(id));
      const created = await tx.message.create({
        data: {
          organizationId, conversationId, seq: lastSeq, senderId: member.memberId, clientMessageId: input.clientMessageId,
          content: json(content), plainText: text, hasLink, threadRootId, botName: input.botName, forwardedFromId: input.forwardedFromId,
        },
      });
      if (input.poll) await tx.poll.create({ data: { organizationId, messageId: created.id, ...input.poll, options: json(input.poll.options) } });
      if (mentioned.length) {
        await tx.messageMention.createMany({ data: mentioned.map((memberId) => ({ organizationId, messageId: created.id, type: "MEMBER" as const, memberId })) });
      }
      const fileIds = [...new Set(input.fileIds ?? [])];
      if (fileIds.length) {
        if (!member.permissions.has("file.upload")) fail(403, "FORBIDDEN", "You don't have permission to do that");
        // Only your own uploads can be attached; otherwise an id alone would hand out access.
        const owned = await tx.file.count({ where: { id: { in: fileIds }, uploaderId: member.memberId, status: "READY", deletedAt: null } });
        if (owned !== fileIds.length) fail(404, "NOT_FOUND", "File not found");
        await tx.messageAttachment.createMany({ data: fileIds.map((fileId, position) => ({ organizationId, messageId: created.id, fileId, position })) });
        await tx.fileShare.createMany({ data: fileIds.map((fileId) => ({ organizationId, fileId, conversationId, sharedById: member.memberId })) });
        await tx.message.update({ where: { id: created.id }, data: { hasAttachment: true } });
      }
      // What was being typed has now been said.
      await tx.draft.deleteMany({ where: { memberId: member.memberId, conversationId, threadKey: threadRootId ?? NO_THREAD } });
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
      this.publish(organizationId, "message:created", result.message);
      if (result.root) this.publish(organizationId, "message:updated", result.root);
      await this.notifications.forMessage(member, result.message, result.mentioned);
      await this.webhooks.emit(organizationId, "message.created", result.message.id);
      this.preview(organizationId, result.message.id, result.message.content!);
    }
    return result.message;
  }

  /** Looks up link titles after the message is already on screen: a slow site delays nobody. */
  preview(organizationId: string, messageId: string, content: RichNode) {
    if (!linksIn(content).length) return;
    const work = (async () => {
      const previews = await this.links.previews(content);
      if (!previews.length) return;
      const message = await this.db.withTenant(organizationId, async (tx) => {
        const { count } = await tx.message.updateMany({ where: { id: messageId, deletedAt: null }, data: { linkPreviews: json(previews) } });
        return count ? this.load(tx, messageId) : null;
      });
      if (message) this.publish(organizationId, "message:updated", message);
    })().catch((error: Error) => this.logger.warn(`no preview: ${error.message}`));
    this.working.add(work);
    void work.finally(() => this.working.delete(work));
  }

  /** Waits for background lookups, so shutting down does not cut one off. */
  async settle() {
    await Promise.all(this.working);
  }

  async onApplicationShutdown() {
    await this.settle();
  }
}

export const NO_THREAD = "00000000-0000-0000-0000-000000000000";
