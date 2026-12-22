import { createHmac } from "node:crypto";
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, Prisma, TenantTransaction } from "@persend/database";
import { domainInput, policyInput, retentionInput, type SecurityResponse, type ServerEnv, ssoInput } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, RateLimit, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { seal } from "../common/secrets.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE, DNS, ENV } from "../tokens.js";
import { type SecuritySettings, securityOf } from "./policy.js";
import { callbackUrl } from "./sso.controller.js";

export type ResolveTxt = (name: string) => Promise<string[][]>;

@ApiTags("security")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/security")
export class SecurityController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(DNS) private readonly resolveTxt: ResolveTxt,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  /** What the owner of a domain publishes to prove it. */
  private record(organizationId: string, domain: string) {
    const proof = createHmac("sha256", this.env.JWT_SECRET).update(`domain:${organizationId}:${domain}`).digest("base64url").slice(0, 32);
    return { recordName: `_persend.${domain}`, recordValue: `persend-verify=${proof}` };
  }

  private settings(tx: TenantTransaction, organizationId: string) {
    return tx.organizationSetting.upsert({ where: { organizationId }, create: { organizationId }, update: {} });
  }

  private async change(auth: AuthContext, member: Membership, action: string, edit: (s: SecuritySettings, tx: TenantTransaction) => Promise<void> | void) {
    const { organizationId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      const value = securityOf((await this.settings(tx, organizationId)).security);
      await edit(value, tx);
      await tx.organizationSetting.update({ where: { organizationId }, data: { security: value as unknown as Prisma.InputJsonValue } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action });
    });
  }

  @Get() @RequirePermission("security.manage")
  async get(@Member() member: Membership): Promise<SecurityResponse> {
    const { organizationId } = member;
    return this.db.withTenant(organizationId, async (tx) => {
      const row = await this.settings(tx, organizationId);
      const value = securityOf(row.security);
      const domains = await tx.organizationDomain.findMany({ orderBy: { domain: "asc" } });
      return {
        policy: { requireTwoFactor: value.requireTwoFactor ?? false, requireSso: value.requireSso ?? false },
        sso: value.sso ? { issuer: value.sso.issuer, clientId: value.sso.clientId, autoJoin: value.sso.autoJoin, hasSecret: true, callbackUrl: callbackUrl(this.env) } : null,
        domains: domains.map((d) => ({ id: d.id, domain: d.domain, verified: d.verifiedAt !== null, ...this.record(organizationId, d.domain) })),
        retention: { messageRetentionDays: row.messageRetentionDays, fileRetentionDays: row.fileRetentionDays },
      };
    });
  }

  @Put("policy") @HttpCode(204) @RequirePermission("security.manage")
  async policy(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(policyInput)) body: z.output<typeof policyInput>) {
    await this.change(auth, member, "security.policy_changed", async (value, tx) => {
      if (body.requireTwoFactor && !auth.twoFactor && auth.ssoOrganizationId !== member.organizationId) {
        fail(409, "SET_UP_FIRST", "Turn on two-factor sign-in for your own account first");
      }
      if (body.requireSso && (!value.sso || !(await tx.organizationDomain.count({ where: { verifiedAt: { not: null } } })))) {
        fail(409, "SSO_NOT_READY", "Configure single sign-on and verify a domain first");
      }
      Object.assign(value, body);
    });
    await this.realtime.revalidate();
  }

  @Put("sso") @HttpCode(204) @RequirePermission("security.manage")
  async sso(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(ssoInput)) body: z.output<typeof ssoInput>) {
    if (!this.env.ALLOW_PRIVATE_URLS && !body.issuer.startsWith("https://")) fail(400, "HTTPS_REQUIRED", "The issuer must use https");
    await this.change(auth, member, "security.sso_changed", (value) => {
      const secret = body.clientSecret ? seal(this.env, body.clientSecret) : value.sso?.secret;
      // A stored secret is never sent to a different provider.
      if (!secret || (!body.clientSecret && value.sso!.issuer !== body.issuer)) fail(400, "SECRET_REQUIRED", "Enter the client secret");
      value.sso = { issuer: body.issuer, clientId: body.clientId, secret, autoJoin: body.autoJoin };
    });
  }

  @Delete("sso") @HttpCode(204) @RequirePermission("security.manage")
  async removeSso(@Auth() auth: AuthContext, @Member() member: Membership) {
    await this.change(auth, member, "security.sso_removed", (value) => {
      delete value.sso;
      value.requireSso = false;
    });
  }

  @Post("domains") @RequirePermission("security.manage")
  async addDomain(@Member() member: Membership, @Body(new Zod(domainInput)) body: z.output<typeof domainInput>) {
    const { organizationId } = member;
    const { id } = await this.db.withTenant(organizationId, (tx) => tx.organizationDomain.create({ data: { organizationId, domain: body.domain } }));
    return { id };
  }

  @Post("domains/:domainId/verify") @HttpCode(204) @RequirePermission("security.manage") @RateLimit(20, 600)
  async verifyDomain(@Auth() auth: AuthContext, @Member() member: Membership, @Param("domainId", ParseUUIDPipe) id: string) {
    const { organizationId } = member;
    const row = await this.db.withTenant(organizationId, (tx) => tx.organizationDomain.findUnique({ where: { id } }));
    if (!row) fail(404, "NOT_FOUND", "Domain not found");
    const { recordName, recordValue } = this.record(organizationId, row.domain);
    const records = await this.resolveTxt(recordName).catch(() => []);
    if (!records.some((parts) => parts.join("") === recordValue)) fail(409, "RECORD_NOT_FOUND", "The DNS record isn't visible yet. It can take a while to appear.");
    if (await this.db.platform.organizationDomain.findFirst({ where: { domain: row.domain, organizationId: { not: organizationId }, verifiedAt: { not: null } } })) {
      fail(409, "DOMAIN_TAKEN", "Another organization has verified this domain. Contact support.");
    }
    await this.db.withTenant(organizationId, async (tx) => {
      await tx.organizationDomain.update({ where: { id }, data: { verifiedAt: new Date() } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "security.domain_verified", metadata: { domain: row.domain } });
    });
  }

  @Delete("domains/:domainId") @HttpCode(204) @RequirePermission("security.manage")
  async removeDomain(@Member() member: Membership, @Param("domainId", ParseUUIDPipe) id: string) {
    await this.db.withTenant(member.organizationId, (tx) => tx.organizationDomain.deleteMany({ where: { id } }));
  }

  @Put("retention") @HttpCode(204) @RequirePermission("security.manage")
  async retention(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(retentionInput)) body: z.output<typeof retentionInput>) {
    const { organizationId } = member;
    await this.db.withTenant(organizationId, async (tx) => {
      await this.settings(tx, organizationId);
      await tx.organizationSetting.update({ where: { organizationId }, data: body });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "security.retention_changed", metadata: body });
    });
  }
}
