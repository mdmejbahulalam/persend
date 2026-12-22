import { randomBytes } from "node:crypto";
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import { apiKeyInput, type ApiKeyResponse, type ServerEnv, webhookInput, type WebhookResponse } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { seal } from "../common/secrets.js";
import { digest } from "../identity/auth.service.js";
import { DATABASE, ENV } from "../tokens.js";

const MAX = 10;

@ApiTags("integrations")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId")
export class IntegrationsController {
  constructor(@Inject(DATABASE) private readonly db: Database, @Inject(ENV) private readonly env: ServerEnv) {}

  @Get("api-keys") @RequirePermission("integration.manage")
  async keys(@Member() member: Membership): Promise<ApiKeyResponse[]> {
    const rows = await this.db.withTenant(member.organizationId, (tx) => tx.apiKey.findMany({ where: { revokedAt: null }, orderBy: { id: "desc" } }));
    return rows.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, createdAt: k.createdAt.toISOString(), lastUsedAt: k.lastUsedAt?.toISOString() ?? null }));
  }

  /** The key is shown once; only its digest is kept. */
  @Post("api-keys") @RequirePermission("integration.manage")
  async createKey(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(apiKeyInput)) body: z.output<typeof apiKeyInput>) {
    const { organizationId } = member;
    const key = `ps_${randomBytes(32).toString("base64url")}`;
    await this.db.withTenant(organizationId, async (tx) => {
      if ((await tx.apiKey.count({ where: { revokedAt: null } })) >= MAX) fail(409, "TOO_MANY", `Revoke a key first (${MAX} at most)`);
      const row = await tx.apiKey.create({ data: { organizationId, name: body.name, prefix: key.slice(0, 9), keyHash: digest(key), scopes: ["read"], createdById: member.memberId } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "api_key.created", targetType: "api_key", targetId: row.id });
    });
    return { key };
  }

  @Delete("api-keys/:keyId") @HttpCode(204) @RequirePermission("integration.manage")
  async revokeKey(@Auth() auth: AuthContext, @Member() member: Membership, @Param("keyId", ParseUUIDPipe) id: string) {
    const { organizationId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      const { count } = await tx.apiKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (!count) fail(404, "NOT_FOUND", "Key not found");
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "api_key.revoked", targetType: "api_key", targetId: id });
    });
  }

  @Get("webhooks") @RequirePermission("integration.manage")
  async webhooks(@Member() member: Membership): Promise<WebhookResponse[]> {
    const rows = await this.db.withTenant(member.organizationId, (tx) =>
      tx.webhookEndpoint.findMany({ include: { webhookDeliveries: { orderBy: { createdAt: "desc" }, take: 5 } }, orderBy: { id: "asc" } }));
    return rows.map((e) => ({
      id: e.id, url: e.url, enabled: e.enabled,
      deliveries: e.webhookDeliveries.map((d) => ({ id: d.id, eventType: d.eventType, status: d.status, attempts: d.attempts, responseStatus: d.responseStatus, createdAt: d.createdAt.toISOString() })),
    }));
  }

  private checkUrl(url: string) {
    if (!this.env.ALLOW_PRIVATE_URLS && !url.startsWith("https://")) fail(400, "HTTPS_REQUIRED", "The address must use https");
  }

  @Post("webhooks") @RequirePermission("integration.manage")
  async addWebhook(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(webhookInput)) body: z.output<typeof webhookInput>) {
    this.checkUrl(body.url);
    const { organizationId } = member;
    const secret = `whsec_${randomBytes(32).toString("base64url")}`;
    await this.db.withTenant(organizationId, async (tx) => {
      if ((await tx.webhookEndpoint.count()) >= MAX) fail(409, "TOO_MANY", `Remove a webhook first (${MAX} at most)`);
      const row = await tx.webhookEndpoint.create({ data: { organizationId, url: body.url, enabled: body.enabled, encryptedSecret: seal(this.env, secret) } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "webhook.created", targetType: "webhook", targetId: row.id });
    });
    return { secret };
  }

  @Patch("webhooks/:webhookId") @HttpCode(204) @RequirePermission("integration.manage")
  async updateWebhook(@Member() member: Membership, @Param("webhookId", ParseUUIDPipe) id: string, @Body(new Zod(webhookInput)) body: z.output<typeof webhookInput>) {
    this.checkUrl(body.url);
    const { count } = await this.db.withTenant(member.organizationId, (tx) => tx.webhookEndpoint.updateMany({ where: { id }, data: { url: body.url, enabled: body.enabled } }));
    if (!count) fail(404, "NOT_FOUND", "Webhook not found");
  }

  @Delete("webhooks/:webhookId") @HttpCode(204) @RequirePermission("integration.manage")
  async removeWebhook(@Auth() auth: AuthContext, @Member() member: Membership, @Param("webhookId", ParseUUIDPipe) id: string) {
    const { organizationId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      await tx.webhookDelivery.deleteMany({ where: { endpointId: id } });
      const { count } = await tx.webhookEndpoint.deleteMany({ where: { id } });
      if (!count) fail(404, "NOT_FOUND", "Webhook not found");
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "webhook.removed", targetType: "webhook", targetId: id });
    });
  }
}
