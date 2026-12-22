import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import { saveItemInput, type SavedItemResponse } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard } from "../common/guards.js";
import { fail, Member, type Membership, Zod } from "../common/http.js";
import { attachment, messageInclude, MessagingService, presentMessage } from "../messaging/messaging.service.js";
import { DATABASE } from "../tokens.js";
import { FilesService } from "./files.service.js";

/** Personal: nobody else, whatever their role, can see someone's saved items. */
@ApiTags("saved")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/saved")
export class SavedController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  @Get()
  list(@Member() member: Membership): Promise<SavedItemResponse[]> {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const rows = await tx.savedItem.findMany({ where: { memberId: member.memberId }, orderBy: { createdAt: "desc" }, take: 200 });
      // Access is re-checked on every read, so saving something never outlives permission to see it.
      const messages = new Map((await tx.message.findMany({
        where: {
          id: { in: rows.flatMap((r) => r.messageId ?? []) }, deletedAt: null,
          conversation: { conversationMembers: { some: { memberId: member.memberId } } },
        },
        include: messageInclude,
      })).map((m) => [m.id, presentMessage(m)]));
      const files = new Map((await tx.file.findMany({ where: { AND: [{ id: { in: rows.flatMap((r) => r.fileId ?? []) } }, this.files.visibleTo(member)] } }))
        .map((f) => [f.id, attachment(f)]));
      return rows.map((r) => {
        const message = r.messageId ? (messages.get(r.messageId) ?? null) : null;
        const file = r.fileId ? (files.get(r.fileId) ?? null) : null;
        const title = r.type === "MESSAGE" ? (message ? `Message from ${message.sender.name}` : "Message no longer available")
          : r.type === "FILE" ? (file?.name ?? "File no longer available") : (r.title ?? "");
        return { id: r.id, type: r.type, title, body: r.body, url: r.url, message, file, createdAt: r.createdAt.toISOString() };
      });
    });
  }

  @Post() @HttpCode(204)
  async save(@Member() member: Membership, @Body(new Zod(saveItemInput)) body: z.output<typeof saveItemInput>) {
    const { organizationId, memberId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      if (body.type === "MESSAGE") {
        const message = await tx.message.findFirst({ where: { id: body.messageId, deletedAt: null } });
        if (!message) fail(404, "NOT_FOUND", "Message not found");
        await this.messaging.access(tx, member, message.conversationId);
      }
      if (body.type === "FILE" && !(await tx.file.findFirst({ where: { AND: [{ id: body.fileId }, this.files.visibleTo(member)] } }))) {
        fail(404, "NOT_FOUND", "File not found");
      }
      if (body.type === "MESSAGE" || body.type === "FILE") {
        if (await tx.savedItem.findFirst({ where: { memberId, ...body } })) return;
      }
      if ((await tx.savedItem.count({ where: { memberId } })) >= 500) fail(409, "SAVED_LIMIT", "Remove some saved items first");
      await tx.savedItem.create({ data: { organizationId, memberId, ...body } });
    });
  }

  @Delete(":itemId") @HttpCode(204)
  async remove(@Member() member: Membership, @Param("itemId", ParseUUIDPipe) id: string) {
    const { count } = await this.db.withTenant(member.organizationId, (tx) => tx.savedItem.deleteMany({ where: { id, memberId: member.memberId } }));
    if (!count) fail(404, "NOT_FOUND", "Item not found");
  }
}
