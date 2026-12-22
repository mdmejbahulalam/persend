// Single sign-on with OpenID Connect. An organization may only sign in addresses on a domain it has proved it owns.
import { createHash } from "node:crypto";
import { Body, Controller, Get, HttpCode, Inject, Logger, Post, Query, Req, Res } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import { type ServerEnv, ssoTokenInput, type TokenResponse, twoFactorEnableInput } from "@persend/shared";
import type { Response } from "express";
import { jwtVerify, SignJWT } from "jose";
import * as oidc from "openid-client";
import type { z } from "zod";
import { WebhooksService } from "../integrations/webhooks.service.js";
import { Entitlements } from "../billing/entitlements.js";
import { Public, RateLimit } from "../common/guards.js";
import { type AppRequest, audit, fail, Zod } from "../common/http.js";
import { safeFetch } from "../common/safe-fetch.js";
import { open } from "../common/secrets.js";
import { tokenResponse } from "../native/native.controller.js";
import { clientOf, sessionCookies } from "../identity/auth.controller.js";
import { AuthService } from "../identity/auth.service.js";
import { joinDefaultChannel } from "../messaging/channels.js";
import { OrganizationsService } from "../organizations/organizations.service.js";
import { DATABASE, ENV } from "../tokens.js";
import { securityOf } from "./policy.js";
import { TwoFactorService } from "./two-factor.service.js";

const FLOW = "ps_sso";

export const callbackUrl = (env: ServerEnv) => `${new URL(env.WEB_ORIGIN).origin}/api/v1/auth/sso/callback`;

@ApiTags("auth")
@Public()
@Controller("auth/sso")
export class SsoController {
  private readonly logger = new Logger("Sso");
  private readonly secret: Uint8Array;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(TwoFactorService) private readonly twoFactor: TwoFactorService,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(WebhooksService) private readonly webhooks: WebhooksService,
  ) {
    this.secret = new TextEncoder().encode(`sso:${env.JWT_SECRET}`);
  }

  private cookie(res: Response, value: object) {
    return new SignJWT({ ...value }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("10m").sign(this.secret).then((token) => {
      res.cookie(FLOW, token, { httpOnly: true, sameSite: "lax", secure: this.env.NODE_ENV === "production", path: "/api/v1/auth/sso", maxAge: 600_000 });
    });
  }

  private read(req: AppRequest) {
    return jwtVerify(req.cookies?.[FLOW] ?? "", this.secret, { algorithms: ["HS256"] }).then((r) => r.payload, () => null);
  }

  private back(res: Response, path: string) {
    res.redirect(303, `${new URL(this.env.WEB_ORIGIN).origin}${path}`);
  }

  private async provider(organizationId: string) {
    const settings = await this.db.platform.organizationSetting.findUnique({ where: { organizationId }, include: { organization: true } });
    const sso = securityOf(settings?.security).sso;
    if (!sso || settings!.organization.status !== "ACTIVE") throw new Error("single sign-on is not configured");
    const fetcher = safeFetch(this.env);
    const config = await oidc.discovery(new URL(sso.issuer), sso.clientId, open(this.env, sso.secret), undefined, {
      [oidc.customFetch]: (url, options) => fetcher(url, options as Parameters<typeof fetcher>[1]),
      ...(this.env.ALLOW_PRIVATE_URLS && { execute: [oidc.allowInsecureRequests] }),
    });
    return { config, sso, slug: settings!.organization.slug };
  }

  private async organizationFor(email: string) {
    const domain = email.split("@")[1]?.toLowerCase();
    return domain ? this.db.platform.organizationDomain.findFirst({ where: { domain, verifiedAt: { not: null } } }) : null;
  }

  @Get("start") @RateLimit(30, 900)
  async start(@Query("email") email: unknown, @Query("app_challenge") challenge: unknown, @Res() res: Response) {
    try {
      const domain = typeof email === "string" ? await this.organizationFor(email) : null;
      if (!domain) return this.back(res, "/login?sso=unavailable");
      const { config } = await this.provider(domain.organizationId);
      const app = typeof challenge === "string" && /^[\w-]{43}$/.test(challenge) ? challenge : undefined;
      const flow = { appChallenge: app, organizationId: domain.organizationId, state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier() };
      await this.cookie(res, flow);
      res.redirect(303, oidc.buildAuthorizationUrl(config, {
        redirect_uri: callbackUrl(this.env), scope: "openid email profile", state: flow.state, nonce: flow.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier), code_challenge_method: "S256", login_hint: email as string,
      }).href);
    } catch (error) {
      this.logger.warn(`could not start: ${(error as Error).message}`);
      this.back(res, "/login?sso=failed");
    }
  }

  @Get("callback") @RateLimit(30, 900)
  async callback(@Req() req: AppRequest, @Res() res: Response) {
    const flow = await this.read(req);
    if (!flow?.state) return this.back(res, "/login?sso=failed");
    try {
      const organizationId = String(flow.organizationId);
      const { config, sso, slug } = await this.provider(organizationId);
      const current = new URL(callbackUrl(this.env));
      current.search = new URL(req.url, current).search;
      const tokens = await oidc.authorizationCodeGrant(config, current, {
        expectedState: String(flow.state), expectedNonce: String(flow.nonce), pkceCodeVerifier: String(flow.verifier), idTokenExpected: true,
      });
      const claims = tokens.claims()!;
      const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
      if (!email || claims.email_verified === false) return this.back(res, "/login?sso=failed");
      // The provider speaks only for addresses on this organization's own domains.
      if ((await this.organizationFor(email))?.organizationId !== organizationId) return this.back(res, "/login?sso=domain");
      const userId = await this.admit(organizationId, email, typeof claims.name === "string" ? claims.name.slice(0, 80) : email.split("@")[0]!, sso.autoJoin);
      if (!userId) return this.back(res, "/login?sso=refused");
      const user = await this.db.platform.user.findUniqueOrThrow({ where: { id: userId } });
      if (flow.appChallenge) {
        // The app asks for any second factor itself when it exchanges the ticket.
        const ticket = await new SignJWT({ kind: "app", userId, organizationId, challenge: flow.appChallenge })
          .setProtectedHeader({ alg: "HS256" }).setExpirationTime("5m").sign(this.secret);
        res.clearCookie(FLOW, { path: "/api/v1/auth/sso" });
        return res.redirect(303, `${this.env.NATIVE_REDIRECT_URI}?ticket=${ticket}`);
      }
      if (user.twoFactorEnabledAt) {
        await this.cookie(res, { userId, organizationId, slug });
        return this.back(res, "/login?sso=code");
      }
      await this.signIn(req, res, userId, organizationId);
      this.back(res, `/w/${slug}`);
    } catch (error) {
      this.logger.warn(`sign-in failed: ${(error as Error).message}`);
      this.back(res, "/login?sso=failed");
    }
  }

  /** A second factor set up here is still asked for. */
  @Post("two-factor") @HttpCode(200) @RateLimit(10, 900)
  async code(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response, @Body(new Zod(twoFactorEnableInput)) body: z.output<typeof twoFactorEnableInput>) {
    const flow = await this.read(req);
    if (!flow?.userId || flow.kind) fail(401, "UNAUTHENTICATED", "Start signing in again");
    if (!(await this.twoFactor.consume(String(flow.userId), body.code))) fail(400, "WRONG_CODE", "That code isn't right");
    await this.signIn(req, res, String(flow.userId), String(flow.organizationId));
    return { slug: flow.slug };
  }

  @Post("token") @HttpCode(200) @RateLimit(10, 900)
  async token(@Req() req: AppRequest, @Body(new Zod(ssoTokenInput)) body: z.output<typeof ssoTokenInput>): Promise<TokenResponse> {
    const ticket = await jwtVerify(body.ticket, this.secret, { algorithms: ["HS256"] }).then((r) => r.payload, () => null);
    // The verifier proves this is the app that started, not another that caught the redirect.
    if (ticket?.kind !== "app" || createHash("sha256").update(body.verifier).digest("base64url") !== ticket.challenge) {
      fail(401, "UNAUTHENTICATED", "Start signing in again");
    }
    const user = await this.db.platform.user.findUniqueOrThrow({ where: { id: String(ticket.userId) } });
    if (user.status !== "ACTIVE") fail(401, "UNAUTHENTICATED", "Start signing in again");
    if (user.twoFactorEnabledAt) {
      if (!body.code) fail(401, "TWO_FACTOR_REQUIRED", "Enter the code from your authenticator app");
      if (!(await this.twoFactor.consume(user.id, body.code))) fail(400, "WRONG_CODE", "That code isn't right");
    }
    return tokenResponse(await this.auth.startSession(user.id, { ...clientOf(req), device: body.device }, String(ticket.organizationId)));
  }

  private async signIn(req: AppRequest, res: Response, userId: string, organizationId: string) {
    const tokens = await this.auth.startSession(userId, { ip: req.ip, userAgent: req.headers["user-agent"] }, organizationId);
    res.clearCookie(FLOW, { path: "/api/v1/auth/sso" });
    sessionCookies(this.env, res, tokens);
  }

  /** Returns the account to sign in, or null if this person may not. */
  private async admit(organizationId: string, email: string, fullName: string, autoJoin: boolean) {
    let user = await this.db.platform.user.findUnique({ where: { email } });
    // Platform staff are never signed in on a customer's say-so.
    if (user && (user.status !== "ACTIVE" || user.isPlatformAdmin)) return null;
    const membership = user && (await this.db.platform.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId: user.id } } }));
    if (membership?.status === "SUSPENDED") return null;
    const invitation = await this.db.platform.organizationInvitation.findFirst({
      where: { organizationId, email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    });
    if (membership?.status !== "ACTIVE" && !invitation && !autoJoin) return null;

    if (!user) user = await this.db.platform.user.create({ data: { email, emailVerifiedAt: new Date(), profile: { create: { fullName } } } });
    // Someone who registered this address but never proved it must not keep a password on it.
    else if (!user.emailVerifiedAt) user = await this.db.platform.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date(), passwordHash: null } });
    if (membership?.status === "ACTIVE") return user.id;

    const userId = user.id;
    await this.db.withTenant(organizationId, async (tx) => {
      await this.organizations.lock(tx, organizationId);
      await this.entitlements.assertMembers(tx, 1);
      const role = invitation
        ? await tx.role.findUniqueOrThrow({ where: { id: invitation.roleId } })
        : await tx.role.findFirstOrThrow({ where: { key: "employee" } });
      const member = await tx.organizationMember.upsert({
        where: { organizationId_userId: { organizationId, userId } }, create: { organizationId, userId }, update: { status: "ACTIVE", joinedAt: new Date() },
      });
      await tx.memberRole.deleteMany({ where: { memberId: member.id } });
      await tx.memberRole.create({ data: { organizationId, memberId: member.id, roleId: role.id } });
      if (invitation) await tx.organizationInvitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } });
      if (role.key !== "guest") await joinDefaultChannel(tx, organizationId, member.id);
      await audit(tx, { organizationId, actorUserId: userId, action: "member.joined", targetType: "member", targetId: member.id, metadata: { via: "sso" } });
    });
    const joined = await this.db.platform.organizationMember.findUniqueOrThrow({ where: { organizationId_userId: { organizationId, userId } } });
    await this.webhooks.emit(organizationId, "member.joined", joined.id);
    return userId;
  }
}
