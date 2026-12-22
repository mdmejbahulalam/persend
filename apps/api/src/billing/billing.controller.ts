import { Body, Controller, Get, HttpCode, Inject, Post, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database, TenantTransaction } from "@persend/database";
import { type BillingResponse, checkoutInput, type ServerEnv, supportTicketInput, type TicketResponse } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, RateLimit, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import type { PaymentProvider } from "../providers/payments.js";
import { DATABASE, ENV, PAYMENTS } from "../tokens.js";
import { Entitlements, LIVE, publicPlan } from "./entitlements.js";

@ApiTags("billing")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId")
export class BillingController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(PAYMENTS) private readonly payments: PaymentProvider | null,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  private configured() {
    if (!this.payments) fail(503, "PAYMENTS_UNAVAILABLE", "Payments are not set up on this server");
    return this.payments;
  }

  @Get("billing") @RequirePermission("billing.manage")
  get(@Member() member: Membership): Promise<BillingResponse> {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const subscription = await tx.subscription.findFirst({ include: { plan: true } });
      const plans = await tx.subscriptionPlan.findMany({ where: { isActive: true, isPublic: true }, orderBy: { sortOrder: "asc" } });
      const invoices = await tx.invoice.findMany({ orderBy: { createdAt: "desc" }, take: 50 });
      return {
        plan: publicPlan(await this.entitlements.plan(tx)),
        subscription: subscription && {
          planName: subscription.plan.name, status: subscription.status, interval: subscription.interval,
          currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null, trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd, managedByProvider: subscription.providerSubscriptionId !== null,
        },
        usage: await this.entitlements.usage(tx),
        paymentsAvailable: this.payments !== null,
        plans: plans.map((p) => ({ ...publicPlan(p), purchasable: { month: p.stripePriceMonthlyId !== null, year: p.stripePriceYearlyId !== null } })),
        invoices: invoices.map((i) => ({
          id: i.id, number: i.number, status: i.status, amountDueCents: i.amountDueCents, amountPaidCents: i.amountPaidCents,
          currency: i.currency, hostedUrl: i.hostedUrl, issuedAt: i.issuedAt?.toISOString() ?? null,
        })),
      };
    });
  }

  private async price(tx: TenantTransaction, body: z.output<typeof checkoutInput>) {
    const plan = await tx.subscriptionPlan.findFirst({ where: { key: body.planKey, isActive: true, isPublic: true } });
    const priceId = plan && (body.interval === "month" ? plan.stripePriceMonthlyId : plan.stripePriceYearlyId);
    if (!plan || !priceId) fail(400, "NOT_PURCHASABLE", "That plan can't be bought online");
    return { plan, priceId };
  }

  private current(tx: TenantTransaction) {
    return tx.subscription.findFirst();
  }

  /** The live provider subscription, which changes and cancellations act on. */
  private async live(member: Membership) {
    const subscription = await this.db.withTenant(member.organizationId, (tx) => this.current(tx));
    if (!subscription?.providerSubscriptionId || !(LIVE as readonly string[]).includes(subscription.status)) {
      fail(409, "NO_SUBSCRIPTION", "There is no active subscription to change");
    }
    return subscription.providerSubscriptionId;
  }

  private back(member: Membership) {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const { slug } = await tx.organization.findUniqueOrThrow({ where: { id: member.organizationId } });
      return `${new URL(this.env.WEB_ORIGIN).origin}/w/${slug}/billing`;
    });
  }

  private record(auth: AuthContext, member: Membership, action: string, metadata?: object) {
    return this.db.withTenant(member.organizationId, (tx) => audit(tx, { organizationId: member.organizationId, actorUserId: auth.userId, action, metadata }));
  }

  /** Sends the buyer to the provider. Nothing changes here until the provider's signed notice arrives. */
  @Post("billing/checkout") @HttpCode(200) @RequirePermission("billing.manage") @RateLimit(20, 600)
  async checkout(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(checkoutInput)) body: z.output<typeof checkoutInput>) {
    const payments = this.configured();
    const { plan, priceId, subscription } = await this.db.withTenant(member.organizationId, async (tx) => ({
      ...(await this.price(tx, body)), subscription: await this.current(tx),
    }));
    if (subscription?.providerSubscriptionId && (LIVE as readonly string[]).includes(subscription.status)) {
      fail(409, "ALREADY_SUBSCRIBED", "Change the existing subscription instead");
    }
    const back = await this.back(member);
    const url = await payments.checkout({
      organizationId: member.organizationId, priceId, email: auth.email, customerId: subscription?.providerCustomerId ?? null,
      // One trial per organization.
      trialDays: subscription ? 0 : plan.trialDays,
      successUrl: `${back}?checkout=done`, cancelUrl: back,
    });
    await this.record(auth, member, "billing.checkout_started", { plan: plan.key });
    return { url };
  }

  @Post("billing/change") @HttpCode(202) @RequirePermission("billing.manage") @RateLimit(10, 600)
  async change(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(checkoutInput)) body: z.output<typeof checkoutInput>) {
    const payments = this.configured();
    const { plan, priceId } = await this.db.withTenant(member.organizationId, (tx) => this.price(tx, body));
    await payments.changePrice(await this.live(member), priceId);
    await this.record(auth, member, "billing.plan_change_requested", { plan: plan.key });
  }

  @Post("billing/cancel") @HttpCode(202) @RequirePermission("billing.manage")
  async cancel(@Auth() auth: AuthContext, @Member() member: Membership) {
    await this.configured().setCancelAtPeriodEnd(await this.live(member), true);
    await this.record(auth, member, "billing.cancel_requested");
  }

  @Post("billing/resume") @HttpCode(202) @RequirePermission("billing.manage")
  async resume(@Auth() auth: AuthContext, @Member() member: Membership) {
    await this.configured().setCancelAtPeriodEnd(await this.live(member), false);
    await this.record(auth, member, "billing.resume_requested");
  }

  @Post("billing/portal") @HttpCode(200) @RequirePermission("billing.manage")
  async portal(@Member() member: Membership) {
    const payments = this.configured();
    const subscription = await this.db.withTenant(member.organizationId, (tx) => this.current(tx));
    if (!subscription?.providerCustomerId) fail(409, "NO_SUBSCRIPTION", "There is no billing account yet");
    return { url: await payments.portal(subscription.providerCustomerId, await this.back(member)) };
  }

  @Get("support") @RequirePermission("organization.update")
  async tickets(@Member() member: Membership): Promise<TicketResponse[]> {
    const rows = await this.db.withTenant(member.organizationId, (tx) => tx.supportTicket.findMany({ orderBy: { createdAt: "desc" }, take: 50 }));
    return rows.map((t) => ({ id: t.id, subject: t.subject, body: t.body, status: t.status, createdAt: t.createdAt.toISOString() }));
  }

  @Post("support") @HttpCode(201) @RequirePermission("organization.update") @RateLimit(10, 3600)
  async open(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(supportTicketInput)) body: z.output<typeof supportTicketInput>) {
    const { id } = await this.db.withTenant(member.organizationId, (tx) =>
      tx.supportTicket.create({ data: { organizationId: member.organizationId, requesterUserId: auth.userId, ...body } }));
    return { id };
  }
}
