import { timingSafeEqual } from "node:crypto";
import { type CanActivate, type ExecutionContext, Inject, Injectable, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Database } from "@persend/database";
import { ALL_PERMISSIONS, type Permission, type ServerEnv } from "@persend/shared";
import { jwtVerify } from "jose";
import type { Redis } from "ioredis";
import { policyBlock } from "../security/policy.js";
import { DATABASE, ENV, REDIS } from "../tokens.js";
import { type AppRequest, fail } from "./http.js";

export const Public = () => SetMetadata("public", true);
export const RequirePermission = (permission: Permission) => SetMetadata("permission", permission);
export const RateLimit = (limit: number, windowSeconds: number) => SetMetadata("rateLimit", { limit, windowSeconds });

export const COOKIES = { access: "ps_access", refresh: "ps_refresh", csrf: "ps_csrf" } as const;
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly memory = new Map<string, { count: number; resetAt: number }>();

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(REDIS) private readonly redis: Redis | null,
  ) {}

  async canActivate(context: ExecutionContext) {
    if (this.env.RATE_LIMIT_DISABLED) return true;
    const req = context.switchToHttp().getRequest<AppRequest>();
    const rule = this.reflector.get<{ limit: number; windowSeconds: number } | undefined>("rateLimit", context.getHandler())
      ?? { limit: 600, windowSeconds: 60 };
    const specific = this.reflector.get("rateLimit", context.getHandler()) !== undefined;
    const scope = specific ? `${context.getClass().name}.${context.getHandler().name}` : "api";
    const keys = [`rate:${scope}:ip:${req.ip}`];
    // Also per address, so changing IP does not allow guessing at, or mail-bombing, one person.
    const email: unknown = req.body?.email;
    if (specific && typeof email === "string") keys.push(`rate:${scope}:email:${email.trim().toLowerCase().slice(0, 254)}`);
    for (const key of keys) {
      if ((await this.hit(key, rule.windowSeconds)) > rule.limit) {
        context.switchToHttp().getResponse().setHeader("Retry-After", String(rule.windowSeconds));
        fail(429, "RATE_LIMITED", "Too many attempts. Wait a moment and try again.");
      }
    }
    return true;
  }

  private async hit(key: string, windowSeconds: number) {
    if (this.redis) {
      const [[, count]] = (await this.redis.multi().incr(key).expire(key, windowSeconds, "NX").exec()) as [[null, number]];
      return count;
    }
    const now = Date.now();
    if (this.memory.size > 10_000) for (const [k, v] of this.memory) if (v.resetAt < now) this.memory.delete(k);
    const entry = this.memory.get(key);
    if (!entry || entry.resetAt < now) {
      this.memory.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
      return 1;
    }
    return ++entry.count;
  }
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The bearer token if the request names one, even an empty one; cookies are then ignored. */
const bearerOf = (req: AppRequest) => (req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : null);

/** Cross-site request forgery: the Origin must be ours, and signed-in writes must echo the CSRF cookie. */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: ServerEnv,
  ) {}

  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AppRequest>();
    if (SAFE.has(req.method)) return true;
    const origin = req.headers.origin;
    if (origin && origin !== new URL(this.env.WEB_ORIGIN).origin) fail(403, "BAD_ORIGIN", "Request blocked");
    if (this.reflector.getAllAndOverride("public", [context.getHandler(), context.getClass()])) return true;
    // A browser cannot be tricked into adding an Authorization header, and it then decides who the caller is.
    if (bearerOf(req) !== null) return true;
    const cookie = req.cookies?.[COOKIES.csrf];
    const header = req.headers["x-csrf-token"];
    if (!cookie || typeof header !== "string" || !same(cookie, header)) fail(403, "CSRF_FAILED", "Reload the page and try again");
    return true;
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly secret: Uint8Array;

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) env: ServerEnv,
  ) {
    this.secret = new TextEncoder().encode(env.JWT_SECRET);
  }

  async canActivate(context: ExecutionContext) {
    if (this.reflector.getAllAndOverride("public", [context.getHandler(), context.getClass()])) return true;
    const req = context.switchToHttp().getRequest<AppRequest>();
    const token = bearerOf(req) ?? req.cookies?.[COOKIES.access];
    const payload = token ? await jwtVerify(token, this.secret, { algorithms: ["HS256"] }).then((r) => r.payload, () => null) : null;
    // The session row is checked on every request, so revocation is immediate.
    const session = typeof payload?.sid === "string"
      ? await this.db.platform.userSession.findUnique({ where: { id: payload.sid }, include: { user: true } })
      : null;
    if (!session || session.revokedAt || session.expiresAt < new Date() || session.user.status !== "ACTIVE" || session.userId !== payload!.sub) {
      fail(401, "UNAUTHENTICATED", "Sign in to continue");
    }
    req.auth = {
      userId: session.userId, sessionId: session.id,
      email: session.user.email, emailVerified: session.user.emailVerifiedAt !== null,
      twoFactor: session.user.twoFactorEnabledAt !== null, ssoOrganizationId: session.ssoOrganizationId,
    };
    return true;
  }
}

/** Resolves the caller's membership in the organization named in the URL. Others get a 404. */
@Injectable()
export class OrganizationGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AppRequest>();
    const organizationId = String(req.params.organizationId ?? "");
    const notFound: () => never = () => fail(404, "NOT_FOUND", "Organization not found");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(organizationId) || !req.auth) notFound();

    const member = await this.db.withTenant(organizationId, (tx) =>
      tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId: req.auth!.userId } },
        include: { organization: { include: { settings: true } }, memberRoles: { include: { role: { include: { rolePermissions: true } } } } },
      }),
    );
    if (!member || member.status !== "ACTIVE" || member.organization.status !== "ACTIVE" || (member.expiresAt && member.expiresAt < new Date())) notFound();

    const blocked = policyBlock(organizationId, member.organization.settings?.security, req.auth!, member.memberRoles.map((m) => m.role.key));
    if (blocked) fail(403, blocked.code, blocked.message);

    const known = new Set<string>(ALL_PERMISSIONS);
    req.membership = {
      organizationId,
      memberId: member.id,
      roles: member.memberRoles.map((m) => m.role.key),
      permissions: new Set(member.memberRoles.flatMap((m) => m.role.rolePermissions.map((p) => p.permissionKey))
        .filter((k): k is Permission => known.has(k))),
    };
    const required = this.reflector.get<Permission | undefined>("permission", context.getHandler());
    if (required && !req.membership.permissions.has(required)) fail(403, "FORBIDDEN", "You don't have permission to do that");
    return true;
  }
}
