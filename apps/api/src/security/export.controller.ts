// Organization export, one JSON record per line. Private channels and direct messages are not included.
import { Controller, Get, Inject, Res, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, TenantTransaction } from "@persend/database";
import type { Response } from "express";
import { OrganizationGuard, RateLimit, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, Member, type Membership } from "../common/http.js";
import { OPEN_CHANNEL } from "../integrations/visibility.js";
import { DATABASE } from "../tokens.js";

const PAGE = 500;

@ApiTags("security")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/export")
export class ExportController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get() @RequirePermission("organization.export") @RateLimit(5, 3600)
  async export(@Auth() auth: AuthContext, @Member() member: Membership, @Res() res: Response) {
    const { organizationId } = member;
    await this.db.withTenant(organizationId, (tx) => audit(tx, { organizationId, actorUserId: auth.userId, action: "organization.exported" }));
    res.setHeader("content-type", "application/x-ndjson; charset=utf-8");
    res.setHeader("content-disposition", `attachment; filename="persend-export-${new Date().toISOString().slice(0, 10)}.ndjson"`);
    res.setHeader("cache-control", "no-store");

    const write = async (type: string, rows: object[]) => {
      for (const row of rows) {
        const line = JSON.stringify({ type, ...row }, (_key, value) => (typeof value === "bigint" ? Number(value) : value));
        if (!res.write(`${line}\n`)) await new Promise<void>((resolve) => res.once("drain", () => resolve()).once("close", () => resolve()));
      }
    };
    /** Reads page by page, each in its own short transaction. */
    const all = async (type: string, read: (tx: TenantTransaction, page: { take: number; skip?: number; cursor?: { id: string } }) => Promise<{ id: string }[]>) => {
      let cursor: string | undefined;
      for (;;) {
        const rows = await this.db.withTenant(organizationId, (tx) => read(tx, { take: PAGE, ...(cursor && { skip: 1, cursor: { id: cursor } }) }));
        await write(type, rows);
        if (rows.length < PAGE || res.destroyed) return;
        cursor = rows.at(-1)!.id;
      }
    };
    const orderBy = { id: "asc" as const };
    const open = { conversation: { channel: OPEN_CHANNEL } };

    await write("organization", [await this.db.withTenant(organizationId, (tx) => tx.organization.findUniqueOrThrow({
      where: { id: organizationId }, select: { id: true, name: true, slug: true, createdAt: true },
    }))]);
    await all("member", async (tx, page) => (await tx.organizationMember.findMany({
      ...page, orderBy, select: { id: true, status: true, joinedAt: true, user: { select: { email: true, profile: { select: { fullName: true } } } }, memberRoles: { select: { role: { select: { name: true } } } } },
    })).map((m) => ({ id: m.id, name: m.user.profile?.fullName, email: m.user.email, status: m.status, joinedAt: m.joinedAt, roles: m.memberRoles.map((r) => r.role.name) })));
    await all("channel", (tx, page) => tx.channel.findMany({ ...page, orderBy, where: OPEN_CHANNEL, select: { id: true, conversationId: true, name: true, description: true } }));
    await all("message", (tx, page) => tx.message.findMany({
      ...page, orderBy, where: { ...open, deletedAt: null }, select: { id: true, conversationId: true, senderId: true, threadRootId: true, plainText: true, createdAt: true, editedAt: true },
    }));
    await all("project", (tx, page) => tx.project.findMany({ ...page, orderBy, where: { deletedAt: null }, select: { id: true, name: true, description: true, status: true, dueDate: true } }));
    await all("task", (tx, page) => tx.task.findMany({
      ...page, orderBy, where: { deletedAt: null, project: { deletedAt: null } }, select: { id: true, projectId: true, parentId: true, title: true, status: true, priority: true, dueDate: true, createdAt: true },
    }));
    await all("announcement", (tx, page) => tx.announcement.findMany({
      ...page, orderBy, where: { deletedAt: null, status: "PUBLISHED" }, select: { id: true, authorId: true, title: true, plainText: true, publishedAt: true },
    }));
    await all("file", (tx, page) => tx.file.findMany({
      ...page, orderBy, where: { deletedAt: null, status: "READY" }, select: { id: true, uploaderId: true, name: true, mimeType: true, sizeBytes: true, createdAt: true },
    }));
    await write("end", [{ complete: true }]);
    res.end();
  }
}
