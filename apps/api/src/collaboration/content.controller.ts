// What a workspace shares: its own emoji, its documents and its workflows.
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiTags } from "@nestjs/swagger";
import type { Database, Prisma, TenantTransaction, Workflow } from "@persend/database";
import {
  documentInput, documentsQuery, documentUpdateInput, emojiForm, workflowInput, workflowRunInput,
  type CustomEmojiResponse, type DocumentResponse, type DocumentSummary, type RichNode, type WorkflowResponse, type WorkflowStep, type WorkflowTrigger,
} from "@persend/shared";
import type { Response } from "express";
import { z } from "zod";
import { OrganizationGuard, RateLimit, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, sendImage, storeImage, Zod } from "../common/http.js";
import { MessagingService, person, personSelect } from "../messaging/messaging.service.js";
import { json } from "../messaging/posting.service.js";
import type { Storage } from "../providers/storage.js";
import { DATABASE, STORAGE } from "../tokens.js";
import { nextRun, WorkflowsService } from "./workflows.service.js";

const forbidden: () => never = () => fail(403, "FORBIDDEN", "You don't have permission to do that");

const documentInclude = { conversation: { include: { conversationMembers: true, channel: true } } } satisfies Prisma.DocumentInclude;

@ApiTags("content")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId")
export class ContentController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(WorkflowsService) private readonly workflows: WorkflowsService,
  ) {}

  private tenant<T>(member: Membership, work: (tx: TenantTransaction) => Promise<T>) {
    return this.db.withTenant(member.organizationId, work);
  }

  // Emoji

  @Get("emojis")
  emojis(@Member() member: Membership): Promise<CustomEmojiResponse[]> {
    return this.tenant(member, async (tx) => (await tx.customEmoji.findMany({ orderBy: { name: "asc" }, take: 500 })).map((e) => ({
      id: e.id, name: e.name, canDelete: e.createdById === member.memberId || member.permissions.has("organization.update"),
    })));
  }

  @Post("emojis") @RequirePermission("channel.create") @RateLimit(30, 60)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 1024 * 1024, files: 1 } }))
  async addEmoji(@Member() member: Membership, @Body(new Zod(emojiForm)) body: z.output<typeof emojiForm>,
    @UploadedFile() file?: { buffer: Buffer }) {
    const { organizationId, memberId } = member;
    const taken = () => this.tenant(member, (tx) => tx.customEmoji.count({ where: { name: body.name } }));
    if (await taken()) fail(409, "NAME_TAKEN", "An emoji with that name already exists");
    const storageKey = await storeImage(this.storage, `org/${organizationId}/emojis`, file);
    const { id } = await this.tenant(member, (tx) => tx.customEmoji.create({ data: { organizationId, createdById: memberId, name: body.name, storageKey } }));
    return { id };
  }

  /** By name, so that a reaction stored as :name: can be drawn without a list. */
  @Get("emojis/:name/image")
  async emojiImage(@Member() member: Membership, @Param("name") name: string, @Res() res: Response) {
    const row = await this.tenant(member, (tx) => tx.customEmoji.findFirst({ where: { name: name.slice(0, 32) } }));
    await sendImage(this.storage, row?.storageKey, res);
  }

  @Delete("emojis/:id") @HttpCode(204)
  async removeEmoji(@Member() member: Membership, @Param("id", ParseUUIDPipe) id: string) {
    const key = await this.tenant(member, async (tx) => {
      const row = await tx.customEmoji.findUnique({ where: { id } });
      if (!row) fail(404, "NOT_FOUND", "Emoji not found");
      if (row.createdById !== member.memberId && !member.permissions.has("organization.update")) forbidden();
      await tx.customEmoji.delete({ where: { id } });
      await tx.messageReaction.deleteMany({ where: { emoji: `:${row.name}:` } });
      return row.storageKey;
    });
    await this.storage.delete(key);
  }

  // Documents

  /** A channel's documents belong to its members; the rest belong to the workspace, guests aside. */
  private documentScope(member: Membership): Prisma.DocumentWhereInput {
    return {
      deletedAt: null,
      OR: [
        { conversation: { conversationMembers: { some: { memberId: member.memberId } } } },
        ...(member.roles.includes("guest") ? [] : [{ conversationId: null }]),
      ],
    };
  }

  private async names(tx: TenantTransaction, ids: string[]) {
    const rows = await tx.organizationMember.findMany({ where: { id: { in: ids } }, select: personSelect });
    return new Map(rows.map((m) => [m.id, person(m).name]));
  }

  private async findDocument(tx: TenantTransaction, member: Membership, id: string) {
    const row = await tx.document.findFirst({ where: { AND: [{ id }, this.documentScope(member)] }, include: documentInclude });
    if (!row) fail(404, "NOT_FOUND", "Document not found");
    const membership = row.conversation?.conversationMembers.find((m) => m.memberId === member.memberId);
    const canEdit = member.permissions.has("message.send") && (!row.conversation || (!row.conversation.channel?.archivedAt && membership?.role !== "READONLY"));
    const canDelete = canEdit && (row.createdById === member.memberId || membership?.role === "MANAGER" || member.permissions.has("channel.manage"));
    return { row, canEdit, canDelete };
  }

  @Get("documents")
  documents(@Member() member: Membership, @Query(new Zod(documentsQuery)) query: z.output<typeof documentsQuery>): Promise<DocumentSummary[]> {
    return this.tenant(member, async (tx) => {
      const rows = await tx.document.findMany({
        where: { AND: [this.documentScope(member), query.conversationId ? { conversationId: query.conversationId } : {}] },
        orderBy: { updatedAt: "desc" }, take: 200,
      });
      const names = await this.names(tx, rows.map((r) => r.updatedById));
      return rows.map((r) => ({ id: r.id, title: r.title, conversationId: r.conversationId, updatedAt: r.updatedAt.toISOString(), updatedBy: names.get(r.updatedById) ?? "Someone" }));
    });
  }

  @Get("documents/:id")
  document(@Member() member: Membership, @Param("id", ParseUUIDPipe) id: string): Promise<DocumentResponse> {
    return this.tenant(member, async (tx) => {
      const { row, canEdit, canDelete } = await this.findDocument(tx, member, id);
      const names = await this.names(tx, [row.updatedById]);
      return {
        id: row.id, title: row.title, conversationId: row.conversationId, updatedAt: row.updatedAt.toISOString(), updatedBy: names.get(row.updatedById) ?? "Someone",
        content: row.content as unknown as RichNode, version: row.version, canEdit, canDelete,
      };
    });
  }

  @Post("documents") @RequirePermission("message.send")
  createDocument(@Member() member: Membership, @Body(new Zod(documentInput)) body: z.output<typeof documentInput>) {
    const { organizationId, memberId } = member;
    return this.tenant(member, async (tx) => {
      if (body.conversationId) {
        const row = await this.messaging.access(tx, member, body.conversationId);
        if (!this.messaging.rights(member, row).canPost) forbidden();
      } else if (member.roles.includes("guest")) forbidden();
      const { id } = await tx.document.create({
        data: {
          organizationId, title: body.title, conversationId: body.conversationId ?? null, createdById: memberId, updatedById: memberId,
          content: json({ type: "doc", content: [{ type: "paragraph" }] }),
        },
      });
      return { id };
    });
  }

  @Patch("documents/:id")
  updateDocument(@Member() member: Membership, @Param("id", ParseUUIDPipe) id: string,
    @Body(new Zod(documentUpdateInput)) body: z.output<typeof documentUpdateInput>) {
    return this.tenant(member, async (tx) => {
      if (!(await this.findDocument(tx, member, id)).canEdit) forbidden();
      const { count } = await tx.document.updateMany({
        where: { id, version: body.version },
        data: { title: body.title, content: json(body.content), version: { increment: 1 }, updatedById: member.memberId },
      });
      if (!count) fail(409, "STALE", "Someone else saved this document. Reload it to get their changes.");
      return { version: body.version + 1 };
    });
  }

  @Delete("documents/:id") @HttpCode(204)
  async deleteDocument(@Auth() auth: AuthContext, @Member() member: Membership, @Param("id", ParseUUIDPipe) id: string) {
    await this.tenant(member, async (tx) => {
      if (!(await this.findDocument(tx, member, id)).canDelete) forbidden();
      await tx.document.update({ where: { id }, data: { deletedAt: new Date() } });
      await audit(tx, { organizationId: member.organizationId, actorUserId: auth.userId, action: "document.deleted", targetType: "document", targetId: id });
    });
  }

  // Workflows

  private presentWorkflow(w: Workflow, member: Membership): WorkflowResponse & { canEdit: boolean } {
    return {
      id: w.id, name: w.name, trigger: w.trigger as unknown as WorkflowTrigger, steps: w.steps as unknown as WorkflowStep[], enabled: w.enabled,
      lastRunAt: w.lastRunAt?.toISOString() ?? null, lastError: w.lastError,
      canEdit: w.createdById === member.memberId || member.permissions.has("organization.update"),
    };
  }

  /** Your own, all of them for administrators, and the buttons in channels you belong to. */
  @Get("workflows")
  listWorkflows(@Member() member: Membership) {
    return this.tenant(member, async (tx) => {
      const rows = await tx.workflow.findMany({ orderBy: { createdAt: "asc" }, take: 200 });
      const mine = new Set((await tx.conversationMember.findMany({ where: { memberId: member.memberId }, select: { conversationId: true } })).map((m) => m.conversationId));
      return rows.map((w) => this.presentWorkflow(w, member))
        .filter((w) => w.canEdit || (w.enabled && w.trigger.type === "manual" && mine.has(w.trigger.conversationId)))
        // What a button does is the author's business; pressing it needs only its questions.
        .map((w) => (w.canEdit ? w : { ...w, steps: [], lastError: null }));
    });
  }

  private data(body: z.output<typeof workflowInput>) {
    return {
      name: body.name, trigger: json(body.trigger), steps: json(body.steps), enabled: body.enabled, lastError: null,
      nextRunAt: body.trigger.type === "schedule" ? nextRun(body.trigger) : null,
    };
  }

  @Post("workflows") @RequirePermission("channel.create")
  async createWorkflow(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(workflowInput)) body: z.output<typeof workflowInput>) {
    const { organizationId, memberId } = member;
    await this.workflows.check(member, body.trigger, body.steps);
    return this.tenant(member, async (tx) => {
      if ((await tx.workflow.count()) >= 100) fail(409, "TOO_MANY", "Delete a workflow first");
      const { id } = await tx.workflow.create({ data: { organizationId, createdById: memberId, ...this.data(body) } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "workflow.created", targetType: "workflow", targetId: id });
      return { id };
    });
  }

  private async editable(member: Membership, id: string) {
    const row = await this.tenant(member, (tx) => tx.workflow.findUnique({ where: { id } }));
    if (!row) fail(404, "NOT_FOUND", "Workflow not found");
    if (row.createdById !== member.memberId && !member.permissions.has("organization.update")) forbidden();
    return row;
  }

  @Patch("workflows/:id") @HttpCode(204) @RequirePermission("channel.create")
  async updateWorkflow(@Auth() auth: AuthContext, @Member() member: Membership, @Param("id", ParseUUIDPipe) id: string,
    @Body(new Zod(workflowInput)) body: z.output<typeof workflowInput>) {
    await this.editable(member, id);
    await this.workflows.check(member, body.trigger, body.steps);
    // It runs as whoever last wrote it, so nobody can put words in a colleague's mouth.
    await this.tenant(member, async (tx) => {
      await tx.workflow.update({ where: { id }, data: { ...this.data(body), createdById: member.memberId } });
      await audit(tx, { organizationId: member.organizationId, actorUserId: auth.userId, action: "workflow.updated", targetType: "workflow", targetId: id });
    });
  }

  @Delete("workflows/:id") @HttpCode(204)
  async deleteWorkflow(@Auth() auth: AuthContext, @Member() member: Membership, @Param("id", ParseUUIDPipe) id: string) {
    await this.editable(member, id);
    await this.tenant(member, async (tx) => {
      await tx.workflow.delete({ where: { id } });
      await audit(tx, { organizationId: member.organizationId, actorUserId: auth.userId, action: "workflow.deleted", targetType: "workflow", targetId: id });
    });
  }

  @Post("workflows/:id/run") @HttpCode(204) @RateLimit(30, 60)
  async runWorkflow(@Member() member: Membership, @Param("id", ParseUUIDPipe) id: string,
    @Body(new Zod(workflowRunInput)) body: z.output<typeof workflowRunInput>) {
    const workflow = await this.tenant(member, async (tx) => {
      const row = await tx.workflow.findUnique({ where: { id } });
      const trigger = row?.trigger as unknown as WorkflowTrigger | undefined;
      if (!row || !row.enabled || trigger?.type !== "manual") fail(404, "NOT_FOUND", "Workflow not found");
      await this.messaging.access(tx, member, trigger.conversationId);
      const missing = trigger.fields.filter((f) => !body.values[f]);
      if (missing.length) fail(400, "VALIDATION_FAILED", `Fill in: ${missing.join(", ")}`);
      return row;
    });
    const fields = (workflow.trigger as unknown as Extract<WorkflowTrigger, { type: "manual" }>).fields;
    const values = Object.fromEntries(fields.map((f) => [f, body.values[f]!]));
    const error = await this.workflows.run(workflow, member.memberId, values);
    if (error) fail(409, "WORKFLOW_FAILED", "The workflow couldn't finish. Its author can see why.");
  }
}
