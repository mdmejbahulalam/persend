// The only way a payment changes anything: a notice the provider has signed.
import { Controller, Get, Headers, HttpCode, Inject, Logger, Post, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import type { PublicPlan } from "@persend/shared";
import { Public } from "../common/guards.js";
import { type AppRequest, audit, fail } from "../common/http.js";
import type { PaymentProvider, ProviderEvent, ProviderSubscription } from "../providers/payments.js";
import { DATABASE, PAYMENTS } from "../tokens.js";
import { LIVE, publicPlan } from "./entitlements.js";

@ApiTags("billing")
@Public()
@Controller()
export class BillingPublicController {
  private readonly logger = new Logger("Billing");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(PAYMENTS) private readonly payments: PaymentProvider | null,
  ) {}

  @Get("plans")
  async plans(): Promise<PublicPlan[]> {
    const rows = await this.db.platform.subscriptionPlan.findMany({ where: { isActive: true, isPublic: true }, orderBy: { sortOrder: "asc" } });
    return rows.map(publicPlan);
  }

  @Post("webhooks/stripe") @HttpCode(200)
  async stripe(@Req() req: AppRequest & { rawBody?: Buffer }, @Headers("stripe-signature") signature?: string) {
    if (!this.payments) fail(503, "PAYMENTS_UNAVAILABLE", "Payments are not set up on this server");
    let event: ProviderEvent;
    try {
      event = this.payments.parseWebhook(req.rawBody ?? Buffer.alloc(0), signature ?? "");
    } catch {
      fail(400, "BAD_SIGNATURE", "Signature check failed");
    }
    const key = { provider_providerEventId: { provider: this.payments.name, providerEventId: event.id } };
    const seen = await this.db.platform.billingEvent.upsert({
      where: key, update: {},
      create: { provider: this.payments.name, providerEventId: event.id, type: event.type, payload: { subscriptionId: event.subscriptionId, invoiceId: event.invoice?.id ?? null } },
    });
    if (seen.processedAt) return { received: true };
    try {
      await this.apply(event);
      await this.db.platform.billingEvent.update({ where: key, data: { processedAt: new Date(), error: null } });
    } catch (error) {
      // Recorded, and answered with an error so the provider sends it again.
      this.logger.error(`event ${event.id} (${event.type}) failed: ${(error as Error).message}`);
      await this.db.platform.billingEvent.update({ where: key, data: { error: (error as Error).message.slice(0, 500) } });
      throw error;
    }
    return { received: true };
  }

  private async apply(event: ProviderEvent) {
    if (!event.subscriptionId) return;
    // Read the subscription as it is now, so notices arriving out of order cannot roll it back.
    const organizationId = await this.sync(await this.payments!.subscription(event.subscriptionId));
    const invoice = event.invoice;
    if (!invoice || !organizationId) return;
    const subscription = await this.db.platform.subscription.findUnique({ where: { organizationId } });
    if (!subscription) return;
    const { id: providerInvoiceId, attempts, ...fields } = invoice;
    const existing = await this.db.platform.invoice.findUnique({ where: { providerInvoiceId } });
    // A late "open" notice never undoes a payment.
    const data = existing?.status === "PAID" && fields.status === "OPEN" ? {} : fields;
    const row = await this.db.platform.invoice.upsert({
      where: { providerInvoiceId }, update: data,
      create: { ...fields, providerInvoiceId, organizationId, subscriptionId: subscription.id },
    });
    if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
      const failed = event.type === "invoice.payment_failed";
      const providerPaymentId = `${providerInvoiceId}:${failed ? `failed:${attempts}` : "paid"}`;
      await this.db.platform.payment.upsert({
        where: { providerPaymentId }, update: {},
        create: {
          organizationId, invoiceId: row.id, providerPaymentId, currency: invoice.currency, status: failed ? "FAILED" : "SUCCEEDED",
          amountCents: failed ? invoice.amountDueCents : invoice.amountPaidCents,
        },
      });
    }
  }

  private async sync(s: ProviderSubscription) {
    const known = await this.db.platform.subscription.findUnique({ where: { providerSubscriptionId: s.id } });
    const organizationId = known?.organizationId ?? s.organizationId;
    if (!organizationId || !(await this.db.platform.organization.findUnique({ where: { id: organizationId } }))) return null;
    const current = await this.db.platform.subscription.findUnique({ where: { organizationId } });
    // News that an old subscription ended must not replace the one now running.
    if (current?.providerSubscriptionId && current.providerSubscriptionId !== s.id && !(LIVE as readonly string[]).includes(s.status)) return null;
    const plan = await this.db.platform.subscriptionPlan.findFirst({ where: { OR: [{ stripePriceMonthlyId: s.priceId }, { stripePriceYearlyId: s.priceId }] } });
    // A plan's price may have been replaced since someone subscribed to the old one; they keep their plan.
    const planId = plan?.id ?? (current?.providerSubscriptionId === s.id ? current.planId : null);
    if (!planId) throw new Error(`no plan uses price ${s.priceId}`);
    const data = {
      planId, status: s.status, provider: this.payments!.name, providerSubscriptionId: s.id, providerCustomerId: s.customerId,
      interval: s.interval, currentPeriodStart: s.periodStart, currentPeriodEnd: s.periodEnd, trialEndsAt: s.trialEndsAt, cancelAtPeriodEnd: s.cancelAtPeriodEnd,
    };
    await this.db.platform.subscription.upsert({ where: { organizationId }, update: data, create: { organizationId, ...data } });
    if (!current || current.status !== s.status || current.planId !== planId) {
      await audit(this.db.platform, { organizationId, action: "billing.subscription_updated", metadata: { status: s.status } });
    }
    return organizationId;
  }
}
