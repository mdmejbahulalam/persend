// Operating the service. Shows counts and settings, never anyone's messages or files.
import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Put, Query, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, Prisma } from "@persend/database";
import {
  type AdminPlan, assignPlanInput, type InvoiceResponse, organizationStatusInput, type PlatformOrganization, type PlatformOverview,
  platformSettingsInput, type PlatformSystem, type PlatformUser, type ServerEnv, type TicketResponse, ticketStatusInput,
  updatePlanInput, userStatusInput,
} from "@persend/shared";
import type { Redis } from "ioredis";
import type { z } from "zod";
import { LIVE, publicPlan } from "../billing/entitlements.js";
import { Auth, audit, type AuthContext, fail, Zod } from "../common/http.js";
import { MeetingsService } from "../meetings/meetings.service.js";
import type { PaymentProvider } from "../providers/payments.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE, ENV, PAYMENTS, REDIS } from "../tokens.js";
import { PlatformGuard } from "./platform.guard.js";
import { platformSettings, SETTINGS_KEY } from "./settings.js";

const PAGE = 50;
const since = () => new Date(Date.now() - 30 * 86_400_000);

@ApiTags("platform")
@UseGuards(PlatformGuard)
@Controller("platform")
export class PlatformController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(REDIS) private readonly redis: Redis | null,
    @Inject(PAYMENTS) private readonly payments: PaymentProvider | null,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
  ) {}

  private record(auth: AuthContext, action: string, targetType: string, targetId: string, extra: { organizationId?: string; metadata?: object } = {}) {
    return audit(this.db.platform, { actorUserId: auth.userId, action: `platform.${action}`, targetType, targetId, ...extra });
  }

  @Get("overview")
  async overview(): Promise<PlatformOverview> {
    const db = this.db.platform;
    const recent = { createdAt: { gt: since() } };
    const [byStatus, newOrgs, users, newUsers, activeUsers, plans, subscriptions, storage, canceled, openTickets] = await Promise.all([
      db.organization.groupBy({ by: ["status"], _count: true }),
      db.organization.count({ where: recent }),
      db.user.count({ where: { status: { not: "DELETED" } } }),
      db.user.count({ where: recent }),
      db.userSession.groupBy({ by: ["userId"], where: { lastUsedAt: { gt: since() } } }),
      db.subscriptionPlan.findMany({ orderBy: { sortOrder: "asc" } }),
      db.subscription.findMany({ where: { status: { in: [...LIVE] } }, include: { plan: true } }),
      db.file.aggregate({ where: { deletedAt: null }, _sum: { sizeBytes: true } }),
      db.subscription.count({ where: { status: "CANCELED", updatedAt: { gt: since() } } }),
      db.supportTicket.count({ where: { status: { in: ["OPEN", "PENDING"] } } }),
    ]);
    const count = (status: string) => byStatus.find((s) => s.status === status)?._count ?? 0;
    const total = byStatus.reduce((sum, s) => sum + s._count, 0);
    const mrr = new Map<string, number>();
    // Only what the provider actually bills: not trials, and not plans assigned by hand.
    for (const s of subscriptions) {
      if (!s.providerSubscriptionId || s.status === "TRIALING") continue;
      const monthly = s.interval === "year" ? (s.plan.priceYearlyCents ?? 0) / 12 : (s.plan.priceMonthlyCents ?? 0);
      mrr.set(s.plan.currency, (mrr.get(s.plan.currency) ?? 0) + Math.round(monthly));
    }
    const paid = new Map<string, number>();
    for (const s of subscriptions) paid.set(s.plan.key, (paid.get(s.plan.key) ?? 0) + 1);
    return {
      organizations: { total, active: count("ACTIVE"), suspended: count("SUSPENDED"), new30Days: newOrgs },
      users: { total: users, active30Days: activeUsers.length, new30Days: newUsers },
      mrr: [...mrr].map(([currency, cents]) => ({ currency, cents })),
      plans: plans.map((p) => ({ key: p.key, name: p.name, organizations: (paid.get(p.key) ?? 0) + (p.key === "free" ? total - subscriptions.length : 0) })),
      storageBytes: Number(storage._sum.sizeBytes ?? 0),
      canceled30Days: canceled,
      openTickets,
    };
  }

  @Get("organizations")
  async organizations(@Query("search") search = ""): Promise<PlatformOrganization[]> {
    const q = String(search).slice(0, 100);
    const rows = await this.db.platform.organization.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { slug: { contains: q.toLowerCase() } }] } : {},
      include: { subscription: { include: { plan: true } } }, orderBy: { createdAt: "desc" }, take: PAGE,
    });
    const ids = rows.map((o) => o.id);
    const [members, files] = await Promise.all([
      this.db.platform.organizationMember.groupBy({ by: ["organizationId"], where: { organizationId: { in: ids }, status: "ACTIVE" }, _count: true }),
      this.db.platform.file.groupBy({ by: ["organizationId"], where: { organizationId: { in: ids }, deletedAt: null }, _sum: { sizeBytes: true } }),
    ]);
    return rows.map((o) => {
      const s = o.subscription;
      return {
        id: o.id, name: o.name, slug: o.slug, status: o.status, createdAt: o.createdAt.toISOString(),
        members: members.find((m) => m.organizationId === o.id)?._count ?? 0,
        storageBytes: Number(files.find((f) => f.organizationId === o.id)?._sum.sizeBytes ?? 0),
        planKey: s && (LIVE as readonly string[]).includes(s.status) ? s.plan.key : "free",
        subscriptionStatus: s?.status ?? null,
      };
    });
  }

  private async organization(id: string) {
    const found = await this.db.platform.organization.findUnique({ where: { id }, include: { subscription: true } });
    if (!found || found.status === "DELETED") fail(404, "NOT_FOUND", "Organization not found");
    return found;
  }

  @Put("organizations/:id/status") @HttpCode(204)
  async status(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string, @Body(new Zod(organizationStatusInput)) body: z.output<typeof organizationStatusInput>) {
    await this.organization(id);
    await this.db.platform.organization.update({ where: { id }, data: { status: body.status } });
    await this.record(auth, `organization_${body.status.toLowerCase()}`, "organization", id, { organizationId: id });
    if (body.status === "SUSPENDED") {
      const live = await this.db.platform.meeting.findMany({ where: { organizationId: id, status: "LIVE" }, select: { id: true } });
      for (const meeting of live) await this.meetings.finish(id, meeting.id, "ENDED");
    }
    await this.realtime.revalidate();
  }

  /** Gives a plan by hand, for agreements made outside online checkout. */
  @Put("organizations/:id/plan") @HttpCode(204)
  async assign(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string, @Body(new Zod(assignPlanInput)) body: z.output<typeof assignPlanInput>) {
    const { subscription } = await this.organization(id);
    if (subscription?.providerSubscriptionId && (LIVE as readonly string[]).includes(subscription.status)) {
      fail(409, "PROVIDER_MANAGED", "This organization pays online. Change or cancel it with the payment provider.");
    }
    const plan = await this.db.platform.subscriptionPlan.findUnique({ where: { key: body.planKey } });
    if (!plan) fail(404, "NOT_FOUND", "Plan not found");
    const data = { planId: plan.id, status: "ACTIVE" as const, provider: null, providerSubscriptionId: null, interval: null, currentPeriodEnd: null, trialEndsAt: null, cancelAtPeriodEnd: false };
    await this.db.platform.subscription.upsert({ where: { organizationId: id }, update: data, create: { organizationId: id, ...data } });
    await this.record(auth, "plan_assigned", "organization", id, { organizationId: id, metadata: { plan: plan.key } });
  }

  @Get("users")
  async users(@Query("search") search = ""): Promise<PlatformUser[]> {
    const q = String(search).slice(0, 100);
    const rows = await this.db.platform.user.findMany({
      where: q ? { OR: [{ email: { contains: q, mode: "insensitive" } }, { profile: { is: { fullName: { contains: q, mode: "insensitive" } } } }] } : {},
      include: { profile: true, members: { where: { status: "ACTIVE" }, select: { id: true } } }, orderBy: { createdAt: "desc" }, take: PAGE,
    });
    return rows.map((u) => ({
      id: u.id, email: u.email, fullName: u.profile?.fullName ?? "", status: u.status, verified: u.emailVerifiedAt !== null,
      organizations: u.members.length, isPlatformAdmin: u.isPlatformAdmin, createdAt: u.createdAt.toISOString(),
    }));
  }

  @Put("users/:id/status") @HttpCode(204)
  async userStatus(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string, @Body(new Zod(userStatusInput)) body: z.output<typeof userStatusInput>) {
    const user = await this.db.platform.user.findUnique({ where: { id } });
    if (!user || user.status === "DELETED") fail(404, "NOT_FOUND", "User not found");
    if (user.isPlatformAdmin) fail(409, "PLATFORM_ADMIN", "Remove their platform access on the server first");
    await this.db.platform.user.update({ where: { id }, data: { status: body.status } });
    if (body.status === "SUSPENDED") {
      await this.db.platform.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "suspended" } });
    }
    await this.record(auth, `user_${body.status.toLowerCase()}`, "user", id);
    await this.realtime.revalidate();
    await this.meetings.sweep();
  }

  @Get("plans")
  async plans(): Promise<AdminPlan[]> {
    const rows = await this.db.platform.subscriptionPlan.findMany({ orderBy: { sortOrder: "asc" } });
    return rows.map((p) => ({ ...publicPlan(p), stripePriceMonthlyId: p.stripePriceMonthlyId, stripePriceYearlyId: p.stripePriceYearlyId, isPublic: p.isPublic }));
  }

  @Patch("plans/:key") @HttpCode(204)
  async plan(@Auth() auth: AuthContext, @Param("key") key: string, @Body(new Zod(updatePlanInput)) body: z.output<typeof updatePlanInput>) {
    const plan = await this.db.platform.subscriptionPlan.findUnique({ where: { key: String(key) } });
    if (!plan) fail(404, "NOT_FOUND", "Plan not found");
    await this.db.platform.subscriptionPlan.update({ where: { id: plan.id }, data: body });
    await this.record(auth, "plan_updated", "plan", plan.id, { metadata: { plan: plan.key } });
  }

  @Get("invoices")
  async invoices(): Promise<(InvoiceResponse & { organization: string })[]> {
    const rows = await this.db.platform.invoice.findMany({ orderBy: { createdAt: "desc" }, take: PAGE });
    const names = new Map((await this.db.platform.organization.findMany({ where: { id: { in: rows.map((r) => r.organizationId) } } })).map((o) => [o.id, o.name]));
    return rows.map((i) => ({
      id: i.id, number: i.number, status: i.status, amountDueCents: i.amountDueCents, amountPaidCents: i.amountPaidCents, currency: i.currency,
      hostedUrl: i.hostedUrl, issuedAt: i.issuedAt?.toISOString() ?? null, organization: names.get(i.organizationId) ?? "",
    }));
  }

  @Get("support")
  async tickets(): Promise<TicketResponse[]> {
    const rows = await this.db.platform.supportTicket.findMany({ orderBy: [{ status: "asc" }, { createdAt: "desc" }], take: PAGE });
    const [orgs, users] = await Promise.all([
      this.db.platform.organization.findMany({ where: { id: { in: rows.flatMap((r) => r.organizationId ?? []) } } }),
      this.db.platform.user.findMany({ where: { id: { in: rows.map((r) => r.requesterUserId) } } }),
    ]);
    return rows.map((t) => ({
      id: t.id, subject: t.subject, body: t.body, status: t.status, createdAt: t.createdAt.toISOString(),
      organization: orgs.find((o) => o.id === t.organizationId)?.name ?? null, requester: users.find((u) => u.id === t.requesterUserId)?.email,
    }));
  }

  @Put("support/:id") @HttpCode(204)
  async ticket(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string, @Body(new Zod(ticketStatusInput)) body: z.output<typeof ticketStatusInput>) {
    const { count } = await this.db.platform.supportTicket.updateMany({ where: { id }, data: { status: body.status } });
    if (!count) fail(404, "NOT_FOUND", "Request not found");
    await this.record(auth, "ticket_updated", "ticket", id, { metadata: { status: body.status } });
  }

  @Get("system")
  async system(): Promise<PlatformSystem> {
    const database = await this.db.platform.$queryRaw`SELECT 1`.then(() => true, () => false);
    const redis = !this.redis ? "not_configured" as const : await this.redis.ping().then(() => "up" as const, () => "down" as const);
    const rows = await this.db.platform.auditLog.findMany({
      where: { OR: [{ action: { startsWith: "platform." } }, { action: { startsWith: "billing." } }] } satisfies Prisma.AuditLogWhereInput,
      orderBy: { createdAt: "desc" }, take: PAGE,
    });
    const actors = await this.db.platform.user.findMany({ where: { id: { in: rows.flatMap((r) => r.actorUserId ?? []) } } });
    return {
      database, redis, email: Boolean(this.env.SMTP_URL || this.env.RESEND_API_KEY), meetings: this.meetings.provider !== null, payments: this.payments !== null,
      ...(await platformSettings(this.db)),
      audit: rows.map((r) => ({
        id: r.id, action: r.action, actor: actors.find((u) => u.id === r.actorUserId)?.email ?? null,
        target: r.targetType && `${r.targetType} ${r.targetId}`, createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  @Put("settings") @HttpCode(204)
  async settings(@Auth() auth: AuthContext, @Body(new Zod(platformSettingsInput)) body: z.output<typeof platformSettingsInput>) {
    await this.db.platform.systemSetting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value: body }, update: { value: body } });
    await this.record(auth, "settings_updated", "settings", SETTINGS_KEY, { metadata: body });
  }
}
