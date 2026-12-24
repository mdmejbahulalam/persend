import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Res, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { ApiTags } from "@nestjs/swagger";
import type { Database, TenantTransaction } from "@persend/database";
import { addMembersInput, createChannelInput, directInput, updateConversationInput, type ConversationDetail } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, sendImage, storeImage, Zod } from "../common/http.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { uploadLimits } from "../identity/me.controller.js";
import type { Storage } from "../providers/storage.js";
import { DATABASE, STORAGE } from "../tokens.js";
import { NotificationsService } from "../workplace/notifications.service.js";
import { DEFAULT_CHANNEL } from "./channels.js";
import { MessagingService, person, personSelect } from "./messaging.service.js";

const forbidden: () => never = () => fail(403, "FORBIDDEN", "You don't have permission to do that");

import { MeetingsService } from "../meetings/meetings.service.js";

import { WorkflowsService } from "../collaboration/workflows.service.js";

@ApiTags("conversations")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId")
export class ConversationsController {
  constructor(
    @Inject(WorkflowsService) private readonly workflows: WorkflowsService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
    @Inject(STORAGE) private readonly storage: Storage,
  ) {}

  private tenant<T>(member: Membership, work: (tx: TenantTransaction) => Promise<T>) {
    return this.db.withTenant(member.organizationId, work);
  }

  @Get("conversations")
  mine(@Member() member: Membership) {
    return this.messaging.list(member, { conversationMembers: { some: { memberId: member.memberId } }, OR: [{ channel: null }, { channel: { is: { deletedAt: null } } }] });
  }

  /** Channels to browse: those already joined plus those the caller may join. */
  @Get("channels")
  async channels(@Member() member: Membership) {
    const open = await this.tenant(member, (tx) => this.messaging.discoverable(tx, member));
    return this.messaging.list(member, {
      channel: { is: { deletedAt: null, OR: [open, { conversation: { conversationMembers: { some: { memberId: member.memberId } } } }] } },
    });
  }

  @Post("channels")
  async createChannel(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(createChannelInput)) body: z.output<typeof createChannelInput>) {
    if (!member.permissions.has("channel.create")) forbidden();
    if (body.type === "ANNOUNCEMENT" && !member.permissions.has("announcement.publish")) forbidden();
    const organizationId = member.organizationId;
    const departmentId = body.type === "DEPARTMENT" ? body.departmentId : null;
    const created = await this.tenant(member, async (tx) => {
      let members = [member.memberId];
      if (body.type === "DEPARTMENT") {
        const department = departmentId ? await tx.department.findFirst({ where: { id: departmentId, deletedAt: null }, include: { departmentMembers: { include: { member: true } } } }) : null;
        if (!department) fail(404, "NOT_FOUND", "Department not found");
        const inside = department.departmentMembers.some((d) => d.memberId === member.memberId);
        if (!inside && !member.permissions.has("department.manage")) forbidden();
        members = [...new Set([...members, ...department.departmentMembers.filter((d) => d.member.status === "ACTIVE").map((d) => d.memberId)])];
      }
      if (await tx.channel.findFirst({ where: { name: body.name, deletedAt: null } })) fail(409, "NAME_TAKEN", "A channel with that name already exists");
      const conversation = await tx.conversation.create({ data: { organizationId, type: "CHANNEL", createdById: member.memberId } });
      await tx.channel.create({ data: { organizationId, conversationId: conversation.id, name: body.name, type: body.type, description: body.description, departmentId } });
      await tx.conversationMember.createMany({
        data: members.map((memberId) => ({ organizationId, conversationId: conversation.id, memberId, role: memberId === member.memberId ? "MANAGER" as const : "MEMBER" as const })),
      });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "channel.created", targetType: "conversation", targetId: conversation.id, metadata: { type: body.type } });
      return { conversation: await this.messaging.one(tx, member, conversation.id), members };
    });
    await this.realtime.added(organizationId, created.conversation.id, created.members);
    return created.conversation;
  }

  /** Opens the direct or group conversation with these people, creating it the first time. */
  @Post("direct") @HttpCode(200)
  async direct(@Member() member: Membership, @Body(new Zod(directInput)) body: z.output<typeof directInput>) {
    if (!member.permissions.has("member.view") || !member.permissions.has("message.send")) forbidden();
    const organizationId = member.organizationId;
    const ids = [...new Set([member.memberId, ...body.memberIds])].sort();
    const direct = ids.length <= 2;
    const directKey = direct ? ids.join(":") : null;
    const result = await this.tenant(member, async (tx) => {
      await this.messaging.activeMembers(tx, ids);
      const existing = directKey ? await tx.conversation.findUnique({ where: { organizationId_directKey: { organizationId, directKey } } }) : null;
      if (existing) return { conversation: await this.messaging.one(tx, member, existing.id), created: false };
      const conversation = await tx.conversation.create({ data: { organizationId, type: direct ? "DIRECT" : "GROUP", directKey, createdById: member.memberId } });
      await tx.conversationMember.createMany({ data: ids.map((memberId) => ({ organizationId, conversationId: conversation.id, memberId })) });
      return { conversation: await this.messaging.one(tx, member, conversation.id), created: true };
    });
    if (result.created) await this.realtime.added(organizationId, result.conversation.id, ids);
    return result.conversation;
  }

  @Get("conversations/:conversationId")
  detail(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) id: string): Promise<ConversationDetail> {
    return this.tenant(member, async (tx) => {
      const conversation = await this.messaging.one(tx, member, id);
      // Who is in a channel is shown to its members only.
      const rows = conversation.joined
        ? await tx.conversationMember.findMany({ where: { conversationId: id, member: { status: "ACTIVE" } }, include: { member: { select: personSelect } }, orderBy: { createdAt: "asc" }, take: 500 })
        : [];
      const receipts = conversation.type !== "CHANNEL";
      return {
        ...conversation,
        participants: rows.map((r) => ({
          ...person(r.member), role: r.role,
          lastReadSeq: receipts ? Number(r.lastReadSeq) : 0, lastDeliveredSeq: receipts ? Number(r.lastDeliveredSeq) : 0,
        })),
      };
    });
  }

  @Patch("conversations/:conversationId") @HttpCode(204)
  async update(@Auth() auth: AuthContext, @Member() member: Membership, @Param("conversationId", ParseUUIDPipe) id: string,
    @Body(new Zod(updateConversationInput)) body: z.output<typeof updateConversationInput>) {
    const organizationId = member.organizationId;
    await this.tenant(member, async (tx) => {
      const row = await this.messaging.access(tx, member, id);
      if (!row.channel) {
        if (row.type !== "GROUP" || body.title === undefined) forbidden();
        await tx.conversation.update({ where: { id }, data: { title: body.title || null } });
        return;
      }
      if (!this.messaging.rights(member, row).canManage) forbidden();
      const { name, topic, description, archived, color } = body;
      const renaming = name !== undefined && name !== row.channel.name;
      if (row.channel.name === DEFAULT_CHANNEL && (renaming || archived)) fail(409, "DEFAULT_CHANNEL", "#general can't be renamed or archived");
      if (renaming && (await tx.channel.findFirst({ where: { name, deletedAt: null } }))) fail(409, "NAME_TAKEN", "A channel with that name already exists");
      await tx.channel.update({
        where: { id: row.channel.id },
        data: { name, topic, description, color, ...(archived !== undefined && { archivedAt: archived ? new Date() : null }) },
      });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "channel.updated", targetType: "conversation", targetId: id });
    });
    this.realtime.toConversation(organizationId, id, "conversation:changed", { conversationId: id });
  }

  @Put("conversations/:conversationId/picture") @HttpCode(204) @UseInterceptors(FileInterceptor("file", uploadLimits))
  async setPicture(@Auth() auth: AuthContext, @Member() member: Membership, @Param("conversationId", ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File) {
    // Checked before anything is written to storage, then again where it is recorded.
    await this.tenant(member, (tx) => this.editable(tx, member, id));
    const key = await storeImage(this.storage, `org/${member.organizationId}/conversations/${id}`, file);
    await this.replacePicture(auth, member, id, key);
  }

  @Delete("conversations/:conversationId/picture") @HttpCode(204)
  removePicture(@Auth() auth: AuthContext, @Member() member: Membership, @Param("conversationId", ParseUUIDPipe) id: string) {
    return this.replacePicture(auth, member, id, null);
  }

  @Get("conversations/:conversationId/picture")
  async picture(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) id: string, @Res() res: Response) {
    const row = await this.tenant(member, (tx) => this.messaging.access(tx, member, id, { joinable: true }));
    await sendImage(this.storage, row.avatarKey, res);
  }

  /** A channel's picture belongs to its managers, a group's to its people. Direct conversations show the person. */
  private async editable(tx: TenantTransaction, member: Membership, id: string) {
    const row = await this.messaging.access(tx, member, id);
    if (row.channel ? !this.messaging.rights(member, row).canManage : row.type !== "GROUP") forbidden();
    return row;
  }

  private async replacePicture(auth: AuthContext, member: Membership, id: string, avatarKey: string | null) {
    const organizationId = member.organizationId;
    const old = await this.tenant(member, async (tx) => {
      const row = await this.editable(tx, member, id);
      await tx.conversation.update({ where: { id }, data: { avatarKey } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "channel.updated", targetType: "conversation", targetId: id });
      return row.avatarKey;
    });
    if (old) await this.storage.delete(old);
    this.realtime.toConversation(organizationId, id, "conversation:changed", { conversationId: id });
  }

  @Post("conversations/:conversationId/join") @HttpCode(204)
  async join(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) id: string) {
    const organizationId = member.organizationId;
    const joined = await this.tenant(member, async (tx) => {
      const row = await this.messaging.access(tx, member, id, { joinable: true });
      if (row.conversationMembers[0]) return false;
      if (row.channel?.archivedAt) fail(409, "ARCHIVED", "This channel is archived");
      await tx.conversationMember.create({ data: { organizationId, conversationId: id, memberId: member.memberId, lastReadSeq: row.lastSeq } });
      return true;
    });
    await this.realtime.added(organizationId, id, [member.memberId]);
    this.realtime.toConversation(organizationId, id, "conversation:changed", { conversationId: id });
    if (joined) await this.workflows.joined(organizationId, id, [member.memberId]);
  }

  @Post("conversations/:conversationId/members") @HttpCode(204)
  async add(@Auth() auth: AuthContext, @Member() member: Membership, @Param("conversationId", ParseUUIDPipe) id: string,
    @Body(new Zod(addMembersInput)) body: z.output<typeof addMembersInput>) {
    const organizationId = member.organizationId;
    const memberIds = await this.tenant(member, async (tx) => {
      const row = await this.messaging.access(tx, member, id);
      // Direct and group membership is fixed: a different set of people is a different conversation.
      if (!row.channel) fail(409, "FIXED_MEMBERSHIP", "Start a new conversation to include more people");
      const { canManage } = this.messaging.rights(member, row);
      if (row.channel.type === "PROJECT") fail(409, "PROJECT_CHANNEL", "Change who is here from the project");
      const anyoneMayAdd = row.channel.type === "PUBLIC" || row.channel.type === "PRIVATE" || row.channel.type === "ANNOUNCEMENT";
      if (!canManage && !(anyoneMayAdd && member.permissions.has("member.view"))) forbidden();
      const ids = await this.messaging.activeMembers(tx, body.memberIds);
      const already = new Set((await tx.conversationMember.findMany({ where: { conversationId: id, memberId: { in: ids } } })).map((m) => m.memberId));
      await tx.conversationMember.createMany({
        data: ids.map((memberId) => ({ organizationId, conversationId: id, memberId, lastReadSeq: row.lastSeq })), skipDuplicates: true,
      });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "channel.members_added", targetType: "conversation", targetId: id, metadata: { memberIds: ids } });
      return { ids, joined: ids.filter((memberId) => !already.has(memberId)) };
    });
    await this.realtime.added(organizationId, id, memberIds.ids);
    this.realtime.toConversation(organizationId, id, "conversation:changed", { conversationId: id });
    await this.notifications.notify(organizationId, memberIds.ids, { type: "CHANNEL_INVITE", actorId: member.memberId, entityType: "conversation", entityId: id });
    await this.workflows.joined(organizationId, id, memberIds.joined);
  }

  @Delete("conversations/:conversationId/members/:memberId") @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Member() member: Membership, @Param("conversationId", ParseUUIDPipe) id: string,
    @Param("memberId", ParseUUIDPipe) memberId: string) {
    const organizationId = member.organizationId;
    await this.tenant(member, async (tx) => {
      const row = await this.messaging.access(tx, member, id);
      if (!row.channel) fail(409, "FIXED_MEMBERSHIP", "You can't leave a direct conversation");
      if (row.channel.name === DEFAULT_CHANNEL) fail(409, "DEFAULT_CHANNEL", "Everyone stays in #general");
      if (row.channel.type === "PROJECT") fail(409, "PROJECT_CHANNEL", "Change who is here from the project");
      if (memberId !== member.memberId && !this.messaging.rights(member, row).canManage) forbidden();
      const { count } = await tx.conversationMember.deleteMany({ where: { conversationId: id, memberId } });
      if (!count) fail(404, "NOT_FOUND", "Person not found");
      // A channel with people in it always has someone who can manage it.
      if (!(await tx.conversationMember.count({ where: { conversationId: id, role: "MANAGER" } }))) {
        const next = await tx.conversationMember.findFirst({ where: { conversationId: id }, orderBy: { createdAt: "asc" } });
        if (next) await tx.conversationMember.update({ where: { conversationId_memberId: { conversationId: id, memberId: next.memberId } }, data: { role: "MANAGER" } });
      }
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "channel.member_removed", targetType: "conversation", targetId: id, metadata: { memberId } });
    });
    this.realtime.removed(organizationId, id, [memberId]);
    await this.meetings.sweep(organizationId);
  }
}
