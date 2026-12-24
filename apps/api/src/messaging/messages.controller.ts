import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, TenantTransaction } from "@persend/database";
import { editMessageInput, forwardInput, messagesQuery, pinInput, pollInput, pollVoteInput, reactionInput, sendMessageInput, type MessageResponse, type RichNode } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE } from "../tokens.js";
import { WorkflowsService } from "../collaboration/workflows.service.js";
import { messageInclude, MessagingService, presentMessage } from "./messaging.service.js";
import { json, PostingService, textDocument } from "./posting.service.js";

const forbidden: () => never = () => fail(403, "FORBIDDEN", "You don't have permission to do that");

@ApiTags("messages")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId")
export class MessagesController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(PostingService) private readonly posting: PostingService,
    @Inject(WorkflowsService) private readonly workflows: WorkflowsService,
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
  send(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string,
    @Body(new Zod(sendMessageInput)) body: z.output<typeof sendMessageInput>) {
    return this.posting.post(member, conversationId, body);
  }

  /** Copies a message the caller can read into a conversation they can post in, quoted and attributed. */
  @Post("messages/:messageId/forward")
  async forward(@Member() member: Membership, @Param("messageId", ParseUUIDPipe) messageId: string,
    @Body(new Zod(forwardInput)) body: z.output<typeof forwardInput>) {
    const source = await this.tenant(member, async (tx) => (await this.find(tx, member, messageId)).message);
    if (source.deletedAt) fail(409, "DELETED", "That message was deleted");
    const original = source.content as unknown as RichNode;
    // Quoted words must not notify the people they named a second time.
    const quiet = (node: RichNode): RichNode => node.type === "mention" ? { type: "text", text: `@${String(node.attrs?.label)}` }
      : { ...node, ...(node.content && { content: node.content.map(quiet) }) };
    const comment = body.comment ? textDocument(body.comment).content! : [];
    const names = source.messageAttachments.map((a) => a.file.name);
    const quoted = [...(source.plainText ? original.content ?? [] : []).map(quiet),
      ...(names.length ? textDocument(`Attached: ${names.join(", ")}`).content! : [])];
    return this.posting.post(member, body.conversationId, {
      clientMessageId: body.clientMessageId, forwardedFromId: source.forwardedFromId ?? source.id,
      content: { type: "doc", content: [...comment, { type: "blockquote", content: quoted.length ? quoted : [{ type: "paragraph" }] }] },
    });
  }

  @Post("conversations/:conversationId/polls")
  poll(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string,
    @Body(new Zod(pollInput)) body: z.output<typeof pollInput>) {
    const { clientMessageId, ...poll } = body;
    return this.posting.post(member, conversationId, { clientMessageId, poll, content: textDocument(`📊 ${poll.question}`) });
  }

  @Put("messages/:messageId/poll/vote") @HttpCode(204)
  async vote(@Member() member: Membership, @Param("messageId", ParseUUIDPipe) messageId: string,
    @Body(new Zod(pollVoteInput)) body: z.output<typeof pollVoteInput>) {
    const updated = await this.tenant(member, async (tx) => {
      const { message, conversation } = await this.find(tx, member, messageId);
      const poll = message.poll;
      if (message.deletedAt || !poll) fail(404, "NOT_FOUND", "Poll not found");
      if (poll.closedAt || conversation.channel?.archivedAt || !member.permissions.has("message.send")) fail(409, "CLOSED", "This poll is closed");
      if (body.option >= (poll.options as string[]).length) fail(404, "NOT_FOUND", "Choice not found");
      const key = { messageId, memberId: member.memberId };
      // With one choice, picking another moves the vote.
      if (body.on && !poll.multiple) await tx.pollVote.deleteMany({ where: key });
      if (body.on) await tx.pollVote.createMany({ data: [{ organizationId: member.organizationId, ...key, option: body.option }], skipDuplicates: true });
      else await tx.pollVote.deleteMany({ where: { ...key, option: body.option } });
      return this.load(tx, messageId);
    });
    this.publish(member, "message:updated", updated);
  }

  @Post("messages/:messageId/poll/close") @HttpCode(204)
  async closePoll(@Member() member: Membership, @Param("messageId", ParseUUIDPipe) messageId: string) {
    const updated = await this.tenant(member, async (tx) => {
      const { message } = await this.find(tx, member, messageId);
      if (message.deletedAt || !message.poll) fail(404, "NOT_FOUND", "Poll not found");
      if (message.senderId !== member.memberId && !member.permissions.has("message.moderate")) forbidden();
      await tx.poll.update({ where: { messageId }, data: { closedAt: message.poll.closedAt ?? new Date() } });
      return this.load(tx, messageId);
    });
    this.publish(member, "message:updated", updated);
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
      const { content, text, hasLink, mentioned } = await this.messaging.resolveContent(tx, message.conversationId, body.content, (id) => this.realtime.isOnline(id));
      await tx.message.update({ where: { id: messageId }, data: { content: json(content), plainText: text, hasLink, editedAt: new Date(), linkPreviews: [] } });
      await tx.messageMention.deleteMany({ where: { messageId } });
      if (mentioned.length) {
        await tx.messageMention.createMany({ data: mentioned.map((memberId) => ({ organizationId, messageId, type: "MEMBER" as const, memberId })) });
      }
      return this.load(tx, messageId);
    });
    this.publish(member, "message:updated", updated);
    this.posting.preview(member.organizationId, messageId, updated.content!);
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
      await tx.message.update({ where: { id: messageId }, data: { deletedAt: new Date(), content: {}, plainText: "", hasLink: false, linkPreviews: [] } });
      await tx.poll.deleteMany({ where: { messageId } });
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
      if (body.on && body.emoji.startsWith(":") && !(await tx.customEmoji.count({ where: { name: body.emoji.slice(1, -1) } }))) {
        fail(404, "NOT_FOUND", "Emoji not found");
      }
      const key = { messageId, memberId: member.memberId, emoji: body.emoji };
      if (body.on) await tx.messageReaction.createMany({ data: [{ organizationId: member.organizationId, ...key }], skipDuplicates: true });
      else await tx.messageReaction.deleteMany({ where: key });
      return this.load(tx, messageId);
    });
    this.publish(member, "message:updated", updated);
    if (body.on) await this.workflows.reacted(member, updated.conversationId, body.emoji);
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
