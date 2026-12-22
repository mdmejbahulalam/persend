// Read-only API for an organization's own integrations, authenticated by API key instead of a session.
import { type CanActivate, Controller, type ExecutionContext, Get, Inject, Injectable, Param, ParseUUIDPipe, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import { Public, RateLimit } from "../common/guards.js";
import { type AppRequest, fail } from "../common/http.js";
import { digest } from "../identity/auth.service.js";
import { OPEN_CHANNEL } from "./visibility.js";
import { DATABASE } from "../tokens.js";

type ExternalRequest = AppRequest & { organizationId: string };

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<ExternalRequest>();
    const key = /^Bearer (ps_[\w-]{20,100})$/.exec(req.headers.authorization ?? "")?.[1];
    const row = key && (await this.db.platform.apiKey.findUnique({ where: { keyHash: digest(key) }, include: { organization: true } }));
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt < new Date()) || row.organization.status !== "ACTIVE") {
      fail(401, "INVALID_API_KEY", "Invalid API key");
    }
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
      await this.db.platform.apiKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
    }
    req.organizationId = row.organizationId;
    return true;
  }
}

const page = (after: unknown) => ({
  take: 100, orderBy: { id: "asc" as const },
  ...(typeof after === "string" && /^[0-9a-f-]{36}$/i.test(after) && { where: { id: { gt: after } } }),
});

@ApiTags("external")
@Public()
@UseGuards(ApiKeyGuard)
@RateLimit(600, 60)
@Controller("external")
export class ExternalController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get("members")
  members(@Req() req: ExternalRequest, @Query("after") after: unknown) {
    const { where, ...rest } = page(after);
    return this.db.withTenant(req.organizationId, async (tx) => (await tx.organizationMember.findMany({
      ...rest, where: { ...where, status: "ACTIVE" }, include: { user: { include: { profile: true } } },
    })).map((m) => ({ id: m.id, name: m.user.profile?.fullName, email: m.user.email })));
  }

  @Get("channels")
  channels(@Req() req: ExternalRequest, @Query("after") after: unknown) {
    const { where, ...rest } = page(after);
    return this.db.withTenant(req.organizationId, (tx) => tx.channel.findMany({
      ...rest, where: { ...where, ...OPEN_CHANNEL }, select: { id: true, name: true, description: true },
    }));
  }

  @Get("channels/:channelId/messages")
  messages(@Req() req: ExternalRequest, @Param("channelId", ParseUUIDPipe) id: string, @Query("after") after: unknown) {
    const { where, ...rest } = page(after);
    return this.db.withTenant(req.organizationId, async (tx) => {
      const channel = await tx.channel.findFirst({ where: { id, ...OPEN_CHANNEL } });
      if (!channel) fail(404, "NOT_FOUND", "Channel not found");
      return tx.message.findMany({
        ...rest, where: { ...where, conversationId: channel.conversationId, deletedAt: null },
        select: { id: true, senderId: true, threadRootId: true, plainText: true, createdAt: true },
      });
    });
  }

  @Get("tasks")
  tasks(@Req() req: ExternalRequest, @Query("after") after: unknown) {
    const { where, ...rest } = page(after);
    return this.db.withTenant(req.organizationId, (tx) => tx.task.findMany({
      ...rest, where: { ...where, deletedAt: null, project: { deletedAt: null } },
      select: { id: true, projectId: true, title: true, status: true, priority: true, dueDate: true },
    }));
  }
}
