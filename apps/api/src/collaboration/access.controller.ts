// Ways in from outside: incoming webhooks that post to a channel, SCIM directory
// provisioning, and the end date on a guest's access.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import {
  incomingMessageInput, incomingWebhookInput, memberExpiryInput, scimPatch, scimQuery, scimUser, type IncomingWebhookResponse, type ServerEnv,
} from "@persend/shared";
import { z } from "zod";
import { Entitlements } from "../billing/entitlements.js";
import { OrganizationGuard, Public, RateLimit, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AppRequest, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { joinDefaultChannel } from "../messaging/channels.js";
import { MessagingService } from "../messaging/messaging.service.js";
import { PostingService, textDocument } from "../messaging/posting.service.js";
import { OrganizationsService } from "../organizations/organizations.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE, ENV } from "../tokens.js";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const secret = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;
const forbidden: () => never = () => fail(403, "FORBIDDEN", "You don't have permission to do that");

@ApiTags("access")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId")
export class AccessController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  /** A webhook posts in the channel, so only its managers may hand one out. */
  private async managed(member: Membership, conversationId: string) {
    await this.db.withTenant(member.organizationId, async (tx) => {
      const row = await this.messaging.access(tx, member, conversationId);
      if (!this.messaging.rights(member, row).canManage) forbidden();
    });
  }

  @Get("conversations/:conversationId/webhooks")
  async webhooks(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string): Promise<IncomingWebhookResponse[]> {
    await this.managed(member, conversationId);
    const rows = await this.db.withTenant(member.organizationId, (tx) => tx.incomingWebhook.findMany({ where: { conversationId }, orderBy: { createdAt: "asc" } }));
    return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt?.toISOString() ?? null }));
  }

  /** The address is shown once; only its hash is kept. */
  @Post("conversations/:conversationId/webhooks")
  async createWebhook(@Auth() auth: AuthContext, @Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string,
    @Body(new Zod(incomingWebhookInput)) body: z.output<typeof incomingWebhookInput>) {
    await this.managed(member, conversationId);
    const { organizationId, memberId } = member;
    const token = secret("psh");
    const { id } = await this.db.withTenant(organizationId, async (tx) => {
      if ((await tx.incomingWebhook.count({ where: { conversationId } })) >= 20) fail(409, "TOO_MANY", "Delete a webhook first");
      const row = await tx.incomingWebhook.create({ data: { organizationId, conversationId, name: body.name, tokenHash: hash(token), createdById: memberId } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "webhook.incoming_created", targetType: "conversation", targetId: conversationId });
      return row;
    });
    return { id, url: `${this.env.WEB_ORIGIN}/api/v1/hooks/${token}` };
  }

  @Delete("conversations/:conversationId/webhooks/:id") @HttpCode(204)
  async deleteWebhook(@Member() member: Membership, @Param("conversationId", ParseUUIDPipe) conversationId: string, @Param("id", ParseUUIDPipe) id: string) {
    await this.managed(member, conversationId);
    const { count } = await this.db.withTenant(member.organizationId, (tx) => tx.incomingWebhook.deleteMany({ where: { id, conversationId } }));
    if (!count) fail(404, "NOT_FOUND", "Webhook not found");
  }

  @Put("members/:memberId/expiry") @HttpCode(204) @RequirePermission("member.remove")
  async expiry(@Auth() auth: AuthContext, @Member() member: Membership, @Param("memberId", ParseUUIDPipe) memberId: string,
    @Body(new Zod(memberExpiryInput)) body: z.output<typeof memberExpiryInput>) {
    if (memberId === member.memberId) fail(409, "CANNOT_CHANGE_SELF", "Ask another administrator to do this");
    const { organizationId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      await this.organizations.loadManageable(tx, member, memberId);
      const guest = await tx.memberRole.count({ where: { memberId, role: { key: "guest" } } });
      if (body.expiresAt && !guest) fail(409, "NOT_A_GUEST", "Only guest access can have an end date");
      await tx.organizationMember.update({ where: { id: memberId }, data: { expiresAt: body.expiresAt ? new Date(body.expiresAt) : null } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "member.expiry_changed", targetType: "member", targetId: memberId, metadata: { expiresAt: body.expiresAt } });
    });
    await this.realtime.revalidate();
  }

  @Get("security/scim") @RequirePermission("security.manage")
  async scim(@Member() member: Membership) {
    const row = await this.db.withTenant(member.organizationId, (tx) => tx.scimToken.findFirst());
    return {
      enabled: Boolean(row), baseUrl: `${this.env.WEB_ORIGIN}/api/v1/scim/v2`,
      createdAt: row?.createdAt.toISOString() ?? null, lastUsedAt: row?.lastUsedAt?.toISOString() ?? null,
    };
  }

  /** Making a new token retires the old one. */
  @Post("security/scim") @RequirePermission("security.manage")
  async enableScim(@Auth() auth: AuthContext, @Member() member: Membership) {
    const { organizationId } = member;
    const token = secret("pss");
    await this.db.withTenant(organizationId, async (tx) => {
      const data = { tokenHash: hash(token), createdAt: new Date(), lastUsedAt: null };
      await tx.scimToken.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "security.scim_token_created" });
    });
    return { token };
  }

  @Delete("security/scim") @HttpCode(204) @RequirePermission("security.manage")
  async disableScim(@Auth() auth: AuthContext, @Member() member: Membership) {
    const { organizationId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      await tx.scimToken.deleteMany({});
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "security.scim_disabled" });
    });
  }
}

@ApiTags("incoming webhooks")
@Controller("hooks")
export class HooksController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(PostingService) private readonly posting: PostingService,
  ) {}

  /** The address is the credential, as with other chat tools' incoming webhooks. */
  @Post(":token") @HttpCode(204) @Public() @RateLimit(60, 60)
  async receive(@Param("token") token: string, @Body(new Zod(incomingMessageInput)) body: z.output<typeof incomingMessageInput>) {
    const gone: () => never = () => fail(404, "NOT_FOUND", "Webhook not found");
    const hook = await this.db.platform.incomingWebhook.findUnique({ where: { tokenHash: hash(token) }, include: { organization: true } });
    if (!hook || hook.organization.status !== "ACTIVE") gone();
    const member = await this.db.withTenant(hook.organizationId, (tx) => this.messaging.membership(tx, hook.organizationId, hook.createdById));
    // Whoever made it has left, so nothing should still be speaking with their access.
    if (!member) gone();
    await this.posting.post(member, hook.conversationId, {
      clientMessageId: randomUUID(), botName: body.username ?? hook.name, content: textDocument(body.text),
    });
    await this.db.platform.incomingWebhook.updateMany({ where: { id: hook.id }, data: { lastUsedAt: new Date() } });
  }
}

const SCIM_USER = "urn:ietf:params:scim:schemas:core:2.0:User";

/** The parts of SCIM 2.0 that identity providers use to add and remove people. */
@ApiTags("scim")
@Public()
@Controller("scim/v2/Users")
export class ScimController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  private async organization(req: AppRequest) {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : "";
    const row = token ? await this.db.platform.scimToken.findUnique({ where: { tokenHash: hash(token) }, include: { organization: true } }) : null;
    if (!row || row.organization.status !== "ACTIVE") fail(401, "UNAUTHENTICATED", "A valid SCIM token is required");
    await this.db.platform.scimToken.updateMany({ where: { organizationId: row.organizationId }, data: { lastUsedAt: new Date() } });
    return row.organizationId;
  }

  private async resource(organizationId: string, memberId: string) {
    const member = await this.db.withTenant(organizationId, (tx) => tx.organizationMember.findUnique({
      where: { id: memberId }, include: { user: { select: { email: true, profile: { select: { fullName: true } } } } },
    }));
    if (!member || member.status === "REMOVED") fail(404, "NOT_FOUND", "User not found");
    const name = member.user.profile?.fullName ?? "";
    return {
      schemas: [SCIM_USER], id: member.id, userName: member.user.email, displayName: name, name: { formatted: name },
      emails: [{ value: member.user.email, primary: true }], active: member.status === "ACTIVE", meta: { resourceType: "User" },
    };
  }

  @Get()
  async list(@Req() req: AppRequest, @Query(new Zod(scimQuery)) query: z.output<typeof scimQuery>) {
    const organizationId = await this.organization(req);
    const email = /^userName eq "([^"]+)"$/i.exec(query.filter ?? "")?.[1]?.toLowerCase();
    if (query.filter && !email) fail(400, "UNSUPPORTED_FILTER", "Only userName eq is supported");
    const where = { status: { not: "REMOVED" as const }, ...(email && { user: { email } }) };
    const { total, ids } = await this.db.withTenant(organizationId, async (tx) => ({
      total: await tx.organizationMember.count({ where }),
      ids: (await tx.organizationMember.findMany({ where, select: { id: true }, orderBy: { id: "asc" }, skip: query.startIndex - 1, take: query.count })).map((m) => m.id),
    }));
    const resources = await Promise.all(ids.map((id) => this.resource(organizationId, id)));
    return { schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"], totalResults: total, startIndex: query.startIndex, itemsPerPage: resources.length, Resources: resources };
  }

  @Get(":id")
  async one(@Req() req: AppRequest, @Param("id", ParseUUIDPipe) id: string) {
    return this.resource(await this.organization(req), id);
  }

  @Post()
  async create(@Req() req: AppRequest, @Body(new Zod(scimUser)) body: z.output<typeof scimUser>) {
    const organizationId = await this.organization(req);
    const domain = body.userName.split("@")[1]!;
    // An organization may only create accounts for addresses it has proved it owns.
    const owned = await this.db.platform.organizationDomain.count({ where: { organizationId, domain, verifiedAt: { not: null } } });
    if (!owned) fail(403, "DOMAIN_NOT_VERIFIED", "Verify this email domain for the organization first");
    let user = await this.db.platform.user.findUnique({ where: { email: body.userName } });
    if (user && (user.status !== "ACTIVE" || user.isPlatformAdmin)) fail(409, "CONFLICT", "That account can't be provisioned");
    const fullName = body.displayName || body.name?.formatted || [body.name?.givenName, body.name?.familyName].filter(Boolean).join(" ") || body.userName;
    user ??= await this.db.platform.user.create({ data: { email: body.userName, emailVerifiedAt: new Date(), profile: { create: { fullName: fullName.slice(0, 120) } } } });
    const userId = user.id;
    const memberId = await this.db.withTenant(organizationId, async (tx) => {
      await this.organizations.lock(tx, organizationId);
      const existing = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } } });
      if (existing && existing.status !== "REMOVED") fail(409, "uniqueness", "That user already exists");
      await this.entitlements.assertMembers(tx, 1);
      const role = await tx.role.findFirstOrThrow({ where: { key: "employee" } });
      const member = await tx.organizationMember.upsert({
        where: { organizationId_userId: { organizationId, userId } },
        create: { organizationId, userId, status: body.active ? "ACTIVE" : "SUSPENDED" },
        update: { status: body.active ? "ACTIVE" : "SUSPENDED", joinedAt: new Date(), expiresAt: null },
      });
      await tx.memberRole.deleteMany({ where: { memberId: member.id } });
      await tx.memberRole.create({ data: { organizationId, memberId: member.id, roleId: role.id } });
      await joinDefaultChannel(tx, organizationId, member.id);
      await audit(tx, { organizationId, action: "member.provisioned", targetType: "member", targetId: member.id });
      return member.id;
    });
    return this.resource(organizationId, memberId);
  }

  private async setActive(organizationId: string, id: string, active: boolean) {
    await this.db.withTenant(organizationId, async (tx) => {
      await this.organizations.lock(tx, organizationId);
      const member = await tx.organizationMember.findUnique({ where: { id } });
      if (!member || member.status === "REMOVED") fail(404, "NOT_FOUND", "User not found");
      if ((member.status === "ACTIVE") === active) return;
      if (active) await this.entitlements.assertMembers(tx, 1);
      await tx.organizationMember.update({ where: { id }, data: { status: active ? "ACTIVE" : "SUSPENDED" } });
      await this.organizations.assertAnOwnerRemains(tx);
      await audit(tx, { organizationId, action: active ? "member.active" : "member.suspended", targetType: "member", targetId: id, metadata: { via: "scim" } });
    });
    await this.realtime.revalidate();
  }

  @Patch(":id")
  async patch(@Req() req: AppRequest, @Param("id", ParseUUIDPipe) id: string, @Body(new Zod(scimPatch)) body: z.output<typeof scimPatch>) {
    const organizationId = await this.organization(req);
    for (const operation of body.Operations) {
      // Providers send either path "active" or a value object, with booleans sometimes as words.
      const value = operation.path?.toLowerCase() === "active" ? operation.value : (operation.value as { active?: unknown } | undefined)?.active;
      if (value !== undefined) await this.setActive(organizationId, id, value === true || String(value).toLowerCase() === "true");
    }
    return this.resource(organizationId, id);
  }

  @Put(":id")
  async replace(@Req() req: AppRequest, @Param("id", ParseUUIDPipe) id: string, @Body(new Zod(scimUser)) body: z.output<typeof scimUser>) {
    const organizationId = await this.organization(req);
    await this.setActive(organizationId, id, body.active);
    return this.resource(organizationId, id);
  }

  @Delete(":id") @HttpCode(204)
  async remove(@Req() req: AppRequest, @Param("id", ParseUUIDPipe) id: string) {
    await this.setActive(await this.organization(req), id, false);
  }
}
