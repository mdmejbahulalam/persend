// The only place that knows which payment provider is used.
import type { ServerEnv } from "@persend/shared";
import Stripe from "stripe";

export interface ProviderSubscription {
  id: string; customerId: string; priceId: string; organizationId: string | null;
  status: "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELED" | "INCOMPLETE";
  interval: string | null; periodStart: Date | null; periodEnd: Date | null; trialEndsAt: Date | null; cancelAtPeriodEnd: boolean;
}
export interface ProviderInvoice {
  id: string; number: string | null; status: "DRAFT" | "OPEN" | "PAID" | "VOID" | "UNCOLLECTIBLE";
  amountDueCents: number; amountPaidCents: number; currency: string; hostedUrl: string | null; issuedAt: Date | null; dueAt: Date | null; attempts: number;
}
export interface ProviderEvent { id: string; type: string; subscriptionId: string | null; invoice: ProviderInvoice | null }

export interface PaymentProvider {
  name: string;
  checkout(input: { organizationId: string; priceId: string; trialDays: number; customerId: string | null; email: string; successUrl: string; cancelUrl: string }): Promise<string>;
  portal(customerId: string, returnUrl: string): Promise<string>;
  changePrice(subscriptionId: string, priceId: string): Promise<void>;
  setCancelAtPeriodEnd(subscriptionId: string, cancel: boolean): Promise<void>;
  subscription(id: string): Promise<ProviderSubscription>;
  /** Throws unless the body carries the provider's signature. */
  parseWebhook(body: Buffer, signature: string): ProviderEvent;
}

const at = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);
const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));
const STATUS: Record<string, ProviderSubscription["status"]> = {
  trialing: "TRIALING", active: "ACTIVE", past_due: "PAST_DUE", unpaid: "PAST_DUE", canceled: "CANCELED", incomplete_expired: "CANCELED",
};

export function stripePayments(env: ServerEnv): PaymentProvider | null {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET) return null;
  const stripe = new Stripe(env.STRIPE_SECRET_KEY);
  const secret = env.STRIPE_WEBHOOK_SECRET;
  return {
    name: "stripe",
    async checkout(input) {
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [{ price: input.priceId, quantity: 1 }],
        client_reference_id: input.organizationId,
        ...(input.customerId ? { customer: input.customerId } : { customer_email: input.email }),
        subscription_data: { metadata: { organizationId: input.organizationId }, ...(input.trialDays && { trial_period_days: input.trialDays }) },
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
      });
      return session.url!;
    },
    portal: async (customer, return_url) => (await stripe.billingPortal.sessions.create({ customer, return_url })).url,
    async changePrice(id, price) {
      const current = await stripe.subscriptions.retrieve(id);
      await stripe.subscriptions.update(id, { items: [{ id: current.items.data[0]!.id, price }], proration_behavior: "create_prorations" });
    },
    async setCancelAtPeriodEnd(id, cancel) {
      await stripe.subscriptions.update(id, { cancel_at_period_end: cancel });
    },
    async subscription(id) {
      const s = await stripe.subscriptions.retrieve(id);
      const item = s.items.data[0]!;
      return {
        id: s.id, customerId: idOf(s.customer)!, priceId: item.price.id, organizationId: s.metadata.organizationId ?? null,
        status: STATUS[s.status] ?? "INCOMPLETE", interval: item.price.recurring?.interval ?? null,
        periodStart: at(item.current_period_start), periodEnd: at(item.current_period_end), trialEndsAt: at(s.trial_end),
        cancelAtPeriodEnd: s.cancel_at_period_end,
      };
    },
    parseWebhook(body, signature) {
      const event = stripe.webhooks.constructEvent(body, signature, secret);
      const result: ProviderEvent = { id: event.id, type: event.type, subscriptionId: null, invoice: null };
      if (event.type === "checkout.session.completed") result.subscriptionId = idOf(event.data.object.subscription);
      else if (event.type.startsWith("customer.subscription.")) result.subscriptionId = (event.data.object as Stripe.Subscription).id;
      else if (event.type.startsWith("invoice.")) {
        const i = event.data.object as Stripe.Invoice;
        result.subscriptionId = idOf(i.parent?.subscription_details?.subscription);
        if (i.id) {
          result.invoice = {
            id: i.id, number: i.number, status: (i.status?.toUpperCase() ?? "DRAFT") as ProviderInvoice["status"],
            amountDueCents: i.amount_due, amountPaidCents: i.amount_paid, currency: i.currency, hostedUrl: i.hosted_invoice_url ?? null,
            issuedAt: at(i.status_transitions?.finalized_at), dueAt: at(i.due_date), attempts: i.attempt_count,
          };
        }
      }
      return result;
    },
  };
}
